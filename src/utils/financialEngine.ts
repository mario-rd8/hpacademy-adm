import { admDb } from '../services/supabaseClient';
import type {
  BillingScope,
  ComboRule,
  Course,
  Enrollment,
  Installment,
  Modality,
  ModalityGroup,
} from '../types/database.types';

export interface SelectedCourseInput {
  courseId: string;
  classId: string | null;
  teacherId: string | null;
  modality: Modality;
  discountPct: number;
  customEnrollmentFee?: number | null;
  customNetMonthlyFee?: number | null;
}

export interface PricedCourseLine extends SelectedCourseInput {
  subjectId: string;
  baseMonthlyFee: number;
  comboMonthlyFee: number;
  discountAmount: number;
  netMonthlyFee: number;
  enrollmentFee: number;
  maxDiscountPct: number;
  exceedsMaxDiscount: boolean;
}

export function modalityToBillingScope(modality: Modality): BillingScope {
  if (modality === 'SSA_1' || modality === 'SSA_2' || modality === 'SSA_3') return 'SSA';
  if (modality === 'ENEM') return 'ENEM';
  return 'PARTICULAR';
}

export function modalityToComboGroup(modality: Modality): ModalityGroup | null {
  if (modality === 'SSA_1' || modality === 'SSA_2' || modality === 'SSA_3') return 'SSA';
  if (modality === 'ENEM') return 'ENEM';
  return null;
}

function roundMoney(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

/**
 * Calcula valores unitários aplicando a tabela de combos SEPARADAMENTE por modalidade (SSA vs ENEM),
 * respeitando o desconto individual por matéria e sinalizando quando ultrapassa a margem máxima.
 */
export function calculateSelectionPricing(
  selections: SelectedCourseInput[],
  courses: Course[],
  comboRules: ComboRule[]
): PricedCourseLine[] {
  const courseMap = new Map(courses.map((c) => [c.id, c]));

  // Conta matérias distintas por grupo de modalidade (SSA vs ENEM)
  const ssaCount = selections.filter((s) => modalityToComboGroup(s.modality) === 'SSA').length;
  const enemCount = selections.filter((s) => modalityToComboGroup(s.modality) === 'ENEM').length;

  return selections.map((sel) => {
    const course = courseMap.get(sel.courseId);
    const subjectId = course?.subject_id ?? '';
    const baseMonthlyFee = Number(course?.monthly_fee ?? 0);
    const defaultEnrollmentFee = Number(course?.enrollment_fee ?? 0);
    const enrollmentFee =
      sel.customEnrollmentFee != null && Number.isFinite(Number(sel.customEnrollmentFee))
        ? roundMoney(Math.max(0, Number(sel.customEnrollmentFee)))
        : defaultEnrollmentFee;
    const maxDiscountPct = Number(course?.max_discount_pct ?? 20);

    const group = modalityToComboGroup(sel.modality);
    const groupCount = group === 'SSA' ? ssaCount : group === 'ENEM' ? enemCount : 1;

    let comboMonthlyFee = baseMonthlyFee;
    if (group && groupCount >= 2 && subjectId) {
      const tier = (groupCount >= 4 ? 4 : groupCount) as 2 | 3 | 4;
      const rule = comboRules.find(
        (r) =>
          r.modality_group === group &&
          r.subject_id === subjectId &&
          r.min_subjects === tier
      );
      if (rule && Number(rule.unit_monthly_price) > 0) {
        comboMonthlyFee = Number(rule.unit_monthly_price);
      }
    }

    let clampedPct = Math.min(100, Math.max(0, Number(sel.discountPct) || 0));
    let discountAmount = roundMoney((comboMonthlyFee * clampedPct) / 100);
    let netMonthlyFee = roundMoney(Math.max(0, comboMonthlyFee - discountAmount));

    if (sel.customNetMonthlyFee != null && Number.isFinite(Number(sel.customNetMonthlyFee))) {
      netMonthlyFee = roundMoney(Math.max(0, Number(sel.customNetMonthlyFee)));
      discountAmount = roundMoney(Math.max(0, comboMonthlyFee - netMonthlyFee));
      clampedPct =
        comboMonthlyFee > 0
          ? roundMoney(Math.min(100, Math.max(0, (discountAmount / comboMonthlyFee) * 100)))
          : 0;
    }

    return {
      ...sel,
      subjectId,
      baseMonthlyFee,
      comboMonthlyFee,
      discountPct: clampedPct,
      discountAmount,
      netMonthlyFee,
      enrollmentFee,
      maxDiscountPct,
      exceedsMaxDiscount: clampedPct > maxDiscountPct,
    };
  });
}

function buildDueDate(year: number, month: number, dueDay: number): string {
  const safeMonth = String(Math.min(12, Math.max(1, month))).padStart(2, '0');
  const safeDay = String(Math.min(28, Math.max(1, dueDay))).padStart(2, '0');
  return `${year}-${safeMonth}-${safeDay}`;
}

/**
 * Meses de cobrança do ano letivo:
 * 0 = MAT (Taxa de Matrícula — substitui Janeiro) + 2..12 = FEV a DEZ (12 parcelas no total).
 */
export const ACADEMIC_BILLING_MONTHS = [0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

/**
 * Determina o mês inicial de cobrança de mensalidade (2..12) com base na data da matrícula.
 * - Se enrolledAt for de ano anterior ao academicYear (ou janeiro do mesmo ano) -> começa em Fevereiro (2).
 * - Se enrolledAt for de Fev..Dez do mesmo academicYear -> começa no mês da matrícula (meses anteriores = not_applicable).
 * - Nota: MAT (reference_month = 0) é SEMPRE cobrado, mesmo entrando em meses posteriores.
 */
function getStartMonthForYear(enrolledAt: string, academicYear: number): number {
  const parts = enrolledAt.split('-').map(Number);
  if (parts.length < 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) return 2;
  const [y, m] = parts;
  if (y < academicYear) return 2;
  if (y > academicYear) return 13;
  return Math.min(12, Math.max(2, m));
}

/**
 * Sincroniza os cards financeiros (MAT + JAN–DEZ) do aluno para o ano letivo,
 * preservando integralmente o snapshot de qualquer card já pago/isento.
 */
export async function syncStudentInstallments(params: {
  studentId: string;
  academicYear: number;
  enrolledAt: string;
  dueDay: number;
  activeEnrollments: Enrollment[];
  courses: Course[];
}): Promise<void> {
  const { studentId, academicYear, enrolledAt, dueDay, activeEnrollments, courses } = params;
  const courseMap = new Map(courses.map((c) => [c.id, c]));

  const { data: existingRows } = await admDb()
    .from('installments')
    .select('*')
    .eq('student_id', studentId)
    .eq('academic_year', academicYear);

  const existing = (existingRows ?? []) as Installment[];
  const startMonth = getStartMonthForYear(enrolledAt, academicYear);

  // Cancela eventuais parcelas antigas de Janeiro (mês 1) ainda não pagas/isentas,
  // pois a Taxa de Matrícula (MAT = 0) substitui Janeiro (12 parcelas: MAT + FEV..DEZ).
  const legacyJanIds = existing
    .filter(
      (r) =>
        r.reference_month === 1 &&
        r.status !== 'paid' &&
        r.status !== 'waived' &&
        r.status !== 'cancelled'
    )
    .map((r) => r.id);
  if (legacyJanIds.length > 0) {
    await admDb()
      .from('installments')
      .update({ status: 'cancelled' })
      .in('id', legacyJanIds);
  }

  // ---------------------------------------------------------------------------
  // 1. BLOCO SSA (consolidado: 1 bloco único MAT + FEV..DEZ por aluno/ano)
  // ---------------------------------------------------------------------------
  const ssaEnrollments = activeEnrollments.filter(
    (e) => modalityToBillingScope(e.modality) === 'SSA' && e.status === 'active'
  );

  if (ssaEnrollments.length > 0) {
    const ssaGrossMonthly = roundMoney(
      ssaEnrollments.reduce((acc, e) => acc + Number(e.combo_monthly_fee), 0)
    );
    const ssaDiscountMonthly = roundMoney(
      ssaEnrollments.reduce((acc, e) => acc + Number(e.discount_amount), 0)
    );
    const ssaNetMonthly = roundMoney(
      ssaEnrollments.reduce((acc, e) => acc + Number(e.net_monthly_fee), 0)
    );
    // Taxa de matrícula consolidada do SSA = SOMA da matrícula de cada matéria SSA contratada
    const ssaEnrollmentFee = roundMoney(
      ssaEnrollments.reduce((acc, e) => acc + (Number(e.enrollment_fee) || 0), 0)
    );
    // SSA 3 encerra em novembro (prova em novembro) → Dezembro não se aplica
    const isOnlySsa3 = ssaEnrollments.every((e) => e.modality === 'SSA_3');

    for (const m of ACADEMIC_BILLING_MONTHS) {
      const kind = m === 0 ? 'enrollment_fee' : 'tuition';
      const found = existing.find(
        (r) => r.billing_scope === 'SSA' && r.reference_month === m && r.kind === kind
      );

      // Snapshot protegido: nunca altera cards já pagos ou isentos
      if (found && (found.status === 'paid' || found.status === 'waived')) {
        continue;
      }

      const isBeforeEnrollment = m > 0 && m < startMonth;
      const isDecemberExcluded = m === 12 && isOnlySsa3;
      const status = isBeforeEnrollment || isDecemberExcluded ? 'not_applicable' : 'pending';
      const gross = m === 0 ? ssaEnrollmentFee : ssaGrossMonthly;
      const discount = m === 0 ? 0 : ssaDiscountMonthly;
      const net = m === 0 ? ssaEnrollmentFee : ssaNetMonthly;
      const dueDate = m === 0 ? enrolledAt : buildDueDate(academicYear, m, dueDay);

      let instId = found?.id;
      if (found) {
        await admDb()
          .from('installments')
          .update({
            gross_amount: gross,
            discount_amount: discount,
            net_amount: net,
            due_date: dueDate,
            status,
          })
          .eq('id', found.id);
      } else {
        const { data: inserted } = await admDb()
          .from('installments')
          .insert({
            student_id: studentId,
            academic_year: academicYear,
            billing_scope: 'SSA',
            enrollment_id: null,
            teacher_id: null,
            kind,
            reference_month: m,
            due_date: dueDate,
            gross_amount: gross,
            discount_amount: discount,
            net_amount: net,
            status,
          })
          .select('id')
          .single();
        instId = inserted?.id;
      }

      // Grava detalhamento por matéria para o card SSA (usado no gráfico Pizza por Matéria)
      if (instId && m > 0 && status === 'pending') {
        await admDb().from('installment_items').delete().eq('installment_id', instId);
        const itemRows = ssaEnrollments
          .map((e) => {
            const c = courseMap.get(e.course_id);
            if (!c) return null;
            return {
              installment_id: instId,
              enrollment_id: e.id,
              subject_id: c.subject_id,
              gross_amount: Number(e.combo_monthly_fee),
              discount_amount: Number(e.discount_amount),
              net_amount: Number(e.net_monthly_fee),
            };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null);
        if (itemRows.length > 0) {
          await admDb().from('installment_items').insert(itemRows);
        }
      }
    }
  } else {
    // Se aluno removeu todas as matérias SSA, cancela apenas parcelas SSA ainda pendentes
    const pendingSsaIds = existing
      .filter((r) => r.billing_scope === 'SSA' && r.status === 'pending')
      .map((r) => r.id);
    if (pendingSsaIds.length > 0) {
      await admDb()
        .from('installments')
        .update({ status: 'cancelled' })
        .in('id', pendingSsaIds);
    }
  }

  // ---------------------------------------------------------------------------
  // 2. BLOCOS ENEM / PARTICULAR (1 bloco independente MAT + FEV..DEZ por matéria)
  // ---------------------------------------------------------------------------
  const partnerEnrollments = activeEnrollments.filter(
    (e) => modalityToBillingScope(e.modality) !== 'SSA' && e.status === 'active'
  );

  for (const enr of partnerEnrollments) {
    const scope = modalityToBillingScope(enr.modality);
    const enrStartMonth = getStartMonthForYear(enr.enrolled_at || enrolledAt, academicYear);

    for (const m of ACADEMIC_BILLING_MONTHS) {
      const kind = m === 0 ? 'enrollment_fee' : 'tuition';
      const found = existing.find(
        (r) => r.enrollment_id === enr.id && r.reference_month === m && r.kind === kind
      );

      if (found && (found.status === 'paid' || found.status === 'waived')) {
        continue;
      }

      const isBeforeEnrollment = m > 0 && m < enrStartMonth;
      const status = isBeforeEnrollment ? 'not_applicable' : 'pending';
      const gross = m === 0 ? Number(enr.enrollment_fee) : Number(enr.combo_monthly_fee);
      const discount = m === 0 ? 0 : Number(enr.discount_amount);
      const net = m === 0 ? Number(enr.enrollment_fee) : Number(enr.net_monthly_fee);
      const dueDate = m === 0 ? enr.enrolled_at || enrolledAt : buildDueDate(academicYear, m, dueDay);

      if (found) {
        await admDb()
          .from('installments')
          .update({
            teacher_id: enr.teacher_id,
            gross_amount: gross,
            discount_amount: discount,
            net_amount: net,
            due_date: dueDate,
            status,
          })
          .eq('id', found.id);
      } else {
        await admDb().from('installments').insert({
          student_id: studentId,
          academic_year: academicYear,
          billing_scope: scope,
          enrollment_id: enr.id,
          teacher_id: enr.teacher_id,
          kind,
          reference_month: m,
          due_date: dueDate,
          gross_amount: gross,
          discount_amount: discount,
          net_amount: net,
          status,
        });
      }
    }
  }

  // Cancela parcelas pendentes de matrículas ENEM/Particular que foram desmarcadas
  const activePartnerIds = new Set(partnerEnrollments.map((e) => e.id));
  const orphanPendingIds = existing
    .filter(
      (r) =>
        r.billing_scope !== 'SSA' &&
        r.enrollment_id &&
        !activePartnerIds.has(r.enrollment_id) &&
        r.status === 'pending'
    )
    .map((r) => r.id);

  if (orphanPendingIds.length > 0) {
    await admDb()
      .from('installments')
      .update({ status: 'cancelled' })
      .in('id', orphanPendingIds);
  }
}
