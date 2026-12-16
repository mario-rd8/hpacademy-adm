import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  FileDown,
  Loader2,
  Maximize2,
  MessageCircle,
  School as SchoolIcon,
  TrendingDown,
  X,
} from 'lucide-react';
import { admDb } from '../services/supabaseClient';
import type {
  ChurnEvent,
  ChurnReason,
  Course,
  Enrollment,
  Installment,
  School,
  Student,
  Subject,
  Teacher,
  TeacherRentPayment,
} from '../types/database.types';
import { formatCurrencyBr, MONTHS_SHORT } from '../utils/format';
import { AppModal } from './AppModal';
import { PrintSheet } from './PrintSheet';

interface InstallmentItemRow {
  installment_id: string;
  subject_id: string;
  net_amount: number;
}

export function DashboardView() {
  const currentYear = new Date().getFullYear();
  const [academicYear, setAcademicYear] = useState<number>(currentYear);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    admDb()
      .from('settings')
      .select('default_academic_year')
      .eq('id', true)
      .maybeSingle()
      .then(({ data }) => {
        if (data?.default_academic_year) {
          setAcademicYear(Number(data.default_academic_year) || currentYear);
        }
      });
  }, [currentYear]);

  const [students, setStudents] = useState<Student[]>([]);
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [installments, setInstallments] = useState<Installment[]>([]);
  const [installmentItems, setInstallmentItems] = useState<InstallmentItemRow[]>([]);
  const [rentPayments, setRentPayments] = useState<TeacherRentPayment[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [schools, setSchools] = useState<School[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [churnEvents, setChurnEvents] = useState<ChurnEvent[]>([]);
  const [churnReasons, setChurnReasons] = useState<ChurnReason[]>([]);

  const [partnerSubjectFilter, setPartnerSubjectFilter] = useState<string>('ALL');
  const [activeModal, setActiveModal] = useState<
    null | 'delinquent' | 'scholarship' | 'schools' | 'churn'
  >(null);
  const [zoomChart, setZoomChart] = useState<null | 'hp' | 'partner'>(null);

  useEffect(() => {
    let active = true;
    async function loadDashboard() {
      setLoading(true);
      const [stuRes, enrRes, instRes, rentRes, subRes, crsRes, schRes, teaRes, churnEvRes, churnReasonRes] =
        await Promise.all([
          admDb().from('students').select('*'),
          admDb()
            .from('enrollments')
            .select('*')
            .eq('academic_year', academicYear)
            .eq('status', 'active'),
          admDb()
            .from('installments')
            .select('*')
            .eq('academic_year', academicYear)
            .neq('status', 'cancelled'),
          admDb()
            .from('teacher_rent_payments')
            .select('*')
            .eq('academic_year', academicYear),
          admDb().from('subjects').select('*').eq('active', true).order('position'),
          admDb().from('courses').select('*'),
          admDb().from('schools').select('*'),
          admDb().from('teachers').select('*').eq('active', true),
          admDb()
            .from('churn_events')
            .select('*')
            .eq('event_type', 'cancelled')
            .gte('effective_date', `${academicYear}-01-01`)
            .lte('effective_date', `${academicYear}-12-31`),
          admDb().from('churn_reasons').select('*'),
        ]);

      if (!active) return;

      const instList = (instRes.data ?? []) as Installment[];
      setStudents((stuRes.data ?? []) as Student[]);
      setEnrollments((enrRes.data ?? []) as Enrollment[]);
      setInstallments(instList);
      setRentPayments((rentRes.data ?? []) as TeacherRentPayment[]);
      setSubjects((subRes.data ?? []) as Subject[]);
      setCourses((crsRes.data ?? []) as Course[]);
      setSchools((schRes.data ?? []) as School[]);
      setTeachers((teaRes.data ?? []) as Teacher[]);
      setChurnEvents((churnEvRes.data ?? []) as ChurnEvent[]);
      setChurnReasons((churnReasonRes.data ?? []) as ChurnReason[]);

      const ssaPaidIds = instList
        .filter((i) => i.billing_scope === 'SSA' && i.status === 'paid')
        .map((i) => i.id);

      if (ssaPaidIds.length > 0) {
        const { data: items } = await admDb()
          .from('installment_items')
          .select('installment_id, subject_id, net_amount')
          .in('installment_id', ssaPaidIds);
        if (active) setInstallmentItems((items ?? []) as InstallmentItemRow[]);
      } else {
        setInstallmentItems([]);
      }

      setLoading(false);
    }

    loadDashboard();
    return () => {
      active = false;
    };
  }, [academicYear]);

  const studentMap = useMemo(() => new Map(students.map((s) => [s.id, s])), [students]);
  const courseMap = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);
  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const schoolMap = useMemo(() => new Map(schools.map((s) => [s.id, s])), [schools]);

  // 1. Contadores do topo (alinhados com MiniDashboard: apenas alunos ativos)
  const headerCounts = useMemo(() => {
    const activeStu = students.filter((s) => s.active);
    const activeIds = new Set(activeStu.map((s) => s.id));
    const activeEnrs = enrollments.filter((e) => activeIds.has(e.student_id));
    const enemSet = new Set<string>();
    const ssaSet = new Set<string>();
    const bySub = new Map<string, number>();

    for (const e of activeEnrs) {
      if (e.modality === 'ENEM') enemSet.add(e.student_id);
      if (e.modality.startsWith('SSA')) ssaSet.add(e.student_id);
      const subId = courseMap.get(e.course_id)?.subject_id;
      if (subId) bySub.set(subId, (bySub.get(subId) ?? 0) + 1);
    }

    return {
      totalStudents: activeStu.length,
      enem: enemSet.size,
      ssa: ssaSet.size,
      totalEnrollments: activeEnrs.length,
      bySubject: subjects.map((s) => ({ code: s.code, count: bySub.get(s.id) ?? 0 })),
    };
  }, [students, enrollments, courses, subjects, courseMap]);

  // 2. FATURAMENTO REAL HP (SSA pago + Aluguel recebido, SEM ENEM/Particular)
  const hpMonthlySeries = useMemo(() => {
    return MONTHS_SHORT.map((label, idx) => {
      const m = idx + 1;
      const ssaPaid = installments
        .filter((i) => i.billing_scope === 'SSA' && i.status === 'paid' && i.reference_month === m)
        .reduce((acc, i) => acc + Number(i.paid_amount ?? i.net_amount), 0);

      // Taxa de matrícula SSA (substitui Janeiro): se paga antes do início do academicYear (ex.: dez/2026 p/ 2027),
      // entra na barra de JAN (1); se paga durante o próprio academicYear, entra no mês real do pagamento.
      const ssaMatPaid = installments
        .filter((i) => {
          if (i.billing_scope !== 'SSA' || i.status !== 'paid' || i.reference_month !== 0) {
            return false;
          }
          if (!i.paid_at) return m === 1;
          const paidDate = new Date(i.paid_at);
          const paidYear = paidDate.getFullYear();
          const payMonth = paidYear < academicYear ? 1 : paidDate.getMonth() + 1;
          return payMonth === m;
        })
        .reduce((acc, i) => acc + Number(i.paid_amount ?? i.net_amount), 0);

      const rentPaid = rentPayments
        .filter((r) => r.status === 'paid' && r.reference_month === m)
        .reduce((acc, r) => acc + Number(r.paid_amount ?? r.expected_amount), 0);

      const ssaStudentsInMonth = new Set(
        installments
          .filter(
            (i) =>
              i.billing_scope === 'SSA' &&
              (m === 1 ? i.reference_month === 0 || i.reference_month === 1 : i.reference_month === m) &&
              i.status !== 'not_applicable'
          )
          .map((i) => i.student_id)
      ).size;

      return {
        label,
        revenue: ssaPaid + ssaMatPaid + rentPaid,
        students: ssaStudentsInMonth,
      };
    });
  }, [installments, rentPayments, academicYear]);

  const hpSummary = useMemo(() => {
    const totalRevenue = hpMonthlySeries.reduce((a, b) => a + b.revenue, 0);
    const totalRent = rentPayments
      .filter((r) => r.status === 'paid')
      .reduce((a, r) => a + Number(r.paid_amount ?? r.expected_amount), 0);
    const activeSsaEnrollments = enrollments.filter((e) => e.modality.startsWith('SSA')).length;
    const avgPayout =
      teachers.length > 0
        ? teachers.reduce((a, t) => a + Number(t.ssa_payout_per_student || 100), 0) / teachers.length
        : 100;
    const monthlySsaPayoutEstimate = activeSsaEnrollments * avgPayout;
    return { totalRevenue, totalRent, monthlySsaPayoutEstimate, activeSsaEnrollments };
  }, [hpMonthlySeries, rentPayments, enrollments, teachers]);

  // 3. Pizza: Faturamento SSA por Matéria (Acumulado)
  const subjectPie = useMemo(() => {
    const totals = new Map<string, number>();
    for (const item of installmentItems) {
      totals.set(item.subject_id, (totals.get(item.subject_id) ?? 0) + Number(item.net_amount));
    }
    const entries = subjects
      .map((s) => ({
        id: s.id,
        code: s.code,
        name: s.name,
        color: s.color,
        value: totals.get(s.id) ?? 0,
      }))
      .filter((e) => e.value > 0);

    const sum = entries.reduce((a, b) => a + b.value, 0);
    return {
      sum,
      slices: entries.map((e) => ({
        ...e,
        pct: sum > 0 ? Math.round((e.value / sum) * 100) : 0,
      })),
    };
  }, [installmentItems, subjects]);

  // 4. ESTIMATIVA PARCEIROS (ENEM + Particular — separado do caixa HP)
  const partnerMonthlySeries = useMemo(() => {
    const enrollmentToSubject = new Map<string, string>();
    for (const e of enrollments) {
      const subId = courseMap.get(e.course_id)?.subject_id;
      if (subId) enrollmentToSubject.set(e.id, subId);
    }

    return MONTHS_SHORT.map((label, idx) => {
      const m = idx + 1;
      const matching = installments.filter((i) => {
        if (i.billing_scope === 'SSA') return false;
        // Em JAN (m === 1), soma a Taxa de Matrícula (reference_month = 0) que substitui Janeiro
        const monthMatches =
          m === 1 ? i.reference_month === 0 || i.reference_month === 1 : i.reference_month === m;
        if (!monthMatches) return false;
        if (i.status === 'not_applicable') return false;
        if (partnerSubjectFilter !== 'ALL') {
          const subId = i.enrollment_id ? enrollmentToSubject.get(i.enrollment_id) : null;
          if (subId !== partnerSubjectFilter) return false;
        }
        return true;
      });

      const revenue = matching.reduce((a, i) => a + Number(i.net_amount), 0);
      const uniqueStudents = new Set(matching.map((i) => i.student_id)).size;
      return { label, revenue, students: uniqueStudents };
    });
  }, [installments, enrollments, courseMap, partnerSubjectFilter]);

  // 5. Inadimplentes (parcelas pending/overdue com vencimento passado)
  const delinquents = useMemo(() => {
    const todayIso = new Date().toISOString().slice(0, 10);
    const byStudent = new Map<
      string,
      { student: Student; count: number; totalDue: number; labels: string[] }
    >();

    for (const inst of installments) {
      if (inst.status !== 'pending' && inst.status !== 'overdue') continue;
      if (!inst.due_date || inst.due_date >= todayIso) continue;
      const stu = studentMap.get(inst.student_id);
      if (!stu || !stu.active) continue;

      const monthLbl = inst.reference_month === 0 ? 'MAT' : MONTHS_SHORT[inst.reference_month - 1];
      const tag = `${inst.billing_scope} ${monthLbl}`;
      const cur = byStudent.get(stu.id) || { student: stu, count: 0, totalDue: 0, labels: [] };
      cur.count += 1;
      cur.totalDue += Number(inst.net_amount);
      cur.labels.push(tag);
      byStudent.set(stu.id, cur);
    }

    return Array.from(byStudent.values()).sort((a, b) => b.totalDue - a.totalDue);
  }, [installments, studentMap]);

  // 6. Bolsistas (alunos com qualquer desconto > 0)
  const scholarships = useMemo(() => {
    const byStudent = new Map<string, { student: Student; items: string[] }>();
    for (const enr of enrollments) {
      if (Number(enr.discount_pct) <= 0) continue;
      const stu = studentMap.get(enr.student_id);
      if (!stu || !stu.active) continue;
      const crs = courseMap.get(enr.course_id);
      const sub = crs ? subjectMap.get(crs.subject_id) : null;
      const itemLabel = `${sub?.code || 'MAT'} (${enr.modality.replace('_', ' ')}): ${enr.discount_pct}%`;
      const cur = byStudent.get(stu.id) || { student: stu, items: [] };
      cur.items.push(itemLabel);
      byStudent.set(stu.id, cur);
    }
    return Array.from(byStudent.values());
  }, [enrollments, studentMap, courseMap, subjectMap]);

  // 7. Ranking de Escolas de Origem
  const schoolRanking = useMemo(() => {
    const counts = new Map<string, number>();
    for (const stu of students) {
      if (!stu.active) continue;
      const name = stu.school_id ? schoolMap.get(stu.school_id)?.name || 'Outro' : 'Não informada';
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);
  }, [students, schoolMap]);

  // 8. Churn Rate & Ranking de Motivos de Cancelamento
  const churnSummary = useMemo(() => {
    const reasonMap = new Map(churnReasons.map((r) => [r.id, r.name]));
    const activeCount = students.filter((s) => s.active).length;

    // Conta eventos de cancelamento registrados em churn_events; fallback para alunos inativos caso ainda não haja evento
    const totalCancelled =
      churnEvents.length > 0
        ? churnEvents.length
        : students.filter((s) => !s.active).length;

    const base = activeCount + totalCancelled;
    const ratePct = base > 0 ? Number(((totalCancelled / base) * 100).toFixed(1)) : 0;

    const counts = new Map<string, number>();
    if (churnEvents.length > 0) {
      for (const ev of churnEvents) {
        const label = ev.reason_id ? reasonMap.get(ev.reason_id) || 'Outro motivo' : 'Não informado';
        counts.set(label, (counts.get(label) ?? 0) + 1);
      }
    } else {
      for (const s of students) {
        if (s.active) continue;
        const label = s.last_churn_reason_id
          ? reasonMap.get(s.last_churn_reason_id) || 'Outro motivo'
          : 'Não informado';
        counts.set(label, (counts.get(label) ?? 0) + 1);
      }
    }

    const ranking = Array.from(counts.entries())
      .map(([name, count]) => ({
        name,
        count,
        pct: totalCancelled > 0 ? Math.round((count / totalCancelled) * 100) : 0,
      }))
      .sort((a, b) => b.count - a.count);

    return { totalCancelled, ratePct, ranking };
  }, [churnEvents, churnReasons, students]);

  function handlePrintPdf() {
    window.print();
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-sm text-[#5a6577] gap-2">
        <Loader2 className="h-5 w-5 animate-spin text-[#012d63]" />
        Calculando indicadores financeiros...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Cabeçalho com contadores + seletor de Ano Letivo */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#e5e9f0]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold text-[#5a6577]">
          <span>
            TOTAL DE ALUNOS <strong className="text-[#012d63]">{headerCounts.totalStudents}</strong>
          </span>
          <span className="text-[#cbd5e1]">|</span>
          <span>
            ENEM <strong className="text-[#012d63]">{headerCounts.enem}</strong>
          </span>
          <span className="text-[#cbd5e1]">|</span>
          <span>
            SSA <strong className="text-[#012d63]">{headerCounts.ssa}</strong>
          </span>
          <span className="text-[#cbd5e1]">|</span>
          <span>
            MATRÍCULAS <strong className="text-[#eb5b29]">{headerCounts.totalEnrollments}</strong>
          </span>
          <span className="text-[#cbd5e1]">|</span>
          {headerCounts.bySubject.map((s) => (
            <span key={s.code}>
              {s.code} <strong className="text-[#0f1f38]">{s.count}</strong>
            </span>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handlePrintPdf}
            title="Exportar relatório do Dashboard em PDF (1 folha A4)"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#012d63] bg-white hover:bg-[#012d63] text-[#012d63] hover:text-white px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer"
          >
            <FileDown className="h-3.5 w-3.5" />
            PDF (A4)
          </button>

          <select
            value={academicYear}
            onChange={(e) => setAcademicYear(Number(e.target.value))}
            className="rounded-lg border border-[#d0d9e6] bg-white px-3 py-1.5 text-xs font-bold text-[#012d63]"
          >
            {[currentYear - 1, currentYear, currentYear + 1].map((y) => (
              <option key={y} value={y}>
                Ano {y}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* KPIs rápidos do Caixa Real HP — Azul chapado para contraste e hierarquia */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-2xl border border-[#012d63] bg-[#012d63] p-4 text-white">
          <p className="text-[11px] font-bold uppercase tracking-wider text-white/75">
            Faturamento Real HP ({academicYear})
          </p>
          <p className="text-2xl font-extrabold text-white mt-1">
            {formatCurrencyBr(hpSummary.totalRevenue)}
          </p>
          <p className="text-[11px] text-white/70 mt-0.5">SSA recebido + Aluguéis recebidos</p>
        </div>
        <div className="rounded-2xl border border-[#012d63] bg-[#012d63] p-4 text-white">
          <p className="text-[11px] font-bold uppercase tracking-wider text-white/75">
            Aluguéis Recebidos ({academicYear})
          </p>
          <p className="text-2xl font-extrabold text-emerald-300 mt-1">
            {formatCurrencyBr(hpSummary.totalRent)}
          </p>
          <p className="text-[11px] text-white/70 mt-0.5">Sem retenção (controle separado)</p>
        </div>
        <div className="rounded-2xl border border-[#012d63] bg-[#012d63] p-4 text-white">
          <p className="text-[11px] font-bold uppercase tracking-wider text-white/75">
            Repasse SSA Integral / Mês
          </p>
          <p className="text-2xl font-extrabold text-[#ff966f] mt-1">
            {formatCurrencyBr(hpSummary.monthlySsaPayoutEstimate)}
          </p>
          <p className="text-[11px] text-white/70 mt-0.5">
            {hpSummary.activeSsaEnrollments} matrículas SSA ativas
          </p>
        </div>
      </div>

      {/* Grid Principal: Gráficos à esquerda (8 cols) + Pizza/Cards à direita (4 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 space-y-5">
          {/* Bloco 1: Faturamento Mês a Mês HP (clicável para Zoom) */}
          <section className="hp-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#012d63]">
                  Faturamento Mês a Mês HP (Sem ENEM)
                </h3>
                <p className="text-[11px] text-[#8a94a6]">
                  Caixa real: mensalidades/matrículas SSA pagas + aluguel recebido
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-[#012d63]/8 px-2.5 py-0.5 text-[10px] font-bold text-[#012d63]">
                  Caixa Real HP
                </span>
                <button
                  type="button"
                  onClick={() => setZoomChart('hp')}
                  title="Ampliar gráfico"
                  className="p-1.5 rounded-lg border border-[#d0d9e6] bg-[#f6f7f9] hover:border-[#012d63] text-[#012d63] transition-colors cursor-pointer"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div onClick={() => setZoomChart('hp')} className="cursor-zoom-in">
              <ComboBarLineChart data={hpMonthlySeries} barColor="#eb5b29" lineColor="#012d63" />
            </div>
          </section>

          {/* Bloco 2: Estimativa dos Cursos Parceiros (clicável para Zoom) */}
          <section className="hp-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#012d63]">
                  Estimativa de Faturamento dos Cursos Parceiros (ENEM + Particular)
                </h3>
                <p className="text-[11px] text-[#8a94a6]">
                  Saúde dos professores parceiros — não entra no faturamento real do HP
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => setPartnerSubjectFilter('ALL')}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-bold border transition-colors cursor-pointer ${
                    partnerSubjectFilter === 'ALL'
                      ? 'bg-[#012d63] text-white border-[#012d63]'
                      : 'bg-[#f6f7f9] text-[#5a6577] border-[#d0d9e6]'
                  }`}
                >
                  TODAS
                </button>
                {subjects.map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => setPartnerSubjectFilter(sub.id)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-bold border transition-colors cursor-pointer ${
                      partnerSubjectFilter === sub.id
                        ? 'bg-[#012d63] text-white border-[#012d63]'
                        : 'bg-[#f6f7f9] text-[#5a6577] border-[#d0d9e6]'
                    }`}
                  >
                    {sub.code}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setZoomChart('partner')}
                  title="Ampliar gráfico"
                  className="ml-1 p-1.5 rounded-lg border border-[#d0d9e6] bg-[#f6f7f9] hover:border-[#012d63] text-[#012d63] transition-colors cursor-pointer"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div onClick={() => setZoomChart('partner')} className="cursor-zoom-in">
              <ComboBarLineChart data={partnerMonthlySeries} barColor="#012d63" lineColor="#eb5b29" />
            </div>
          </section>
        </div>

        {/* Coluna Direita: Pizza por Matéria + Inadimplência + Churn Rate + Bolsistas + Ranking Origem */}
        <div className="lg:col-span-4 space-y-4">
          {/* Faturamento por Matéria (Acumulado SSA) */}
          <section className="hp-card p-4 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#012d63]">
              Faturamento SSA por Matéria (Acumulado)
            </h3>

            {subjectPie.sum === 0 ? (
              <p className="text-xs text-[#8a94a6] py-6 text-center">
                Ainda sem recebimentos SSA registrados em {academicYear}.
              </p>
            ) : (
              <div className="space-y-3">
                <DonutChart slices={subjectPie.slices} />
                <div className="space-y-1.5">
                  {subjectPie.slices.map((sl) => (
                    <div key={sl.id} className="flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-2 font-semibold text-[#0f1f38]">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: sl.color }}
                        />
                        {sl.code} ({sl.pct}%)
                      </span>
                      <span className="font-bold text-[#012d63]">
                        {formatCurrencyBr(sl.value)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Cards Clicáveis: Inadimplência, Churn Rate & Bolsistas */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setActiveModal('delinquent')}
              className="text-left hp-card hover:border-red-300 p-3.5 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-1.5 text-red-600 mb-1">
                <AlertTriangle className="h-4 w-4" />
                <span className="text-[11px] font-bold uppercase">Inadimplência</span>
              </div>
              <p className="text-lg font-bold text-[#0f1f38]">{delinquents.length} alunos</p>
              <p className="text-[10px] text-[#8a94a6] mt-0.5">Ver lista e cobrar</p>
            </button>

            <button
              type="button"
              onClick={() => setActiveModal('scholarship')}
              className="text-left hp-card hover:border-[#012d63]/50 p-3.5 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-1.5 text-[#012d63] mb-1">
                <Award className="h-4 w-4 text-[#eb5b29]" />
                <span className="text-[11px] font-bold uppercase">Bolsistas</span>
              </div>
              <p className="text-lg font-bold text-[#0f1f38]">{scholarships.length} alunos</p>
              <p className="text-[10px] text-[#8a94a6] mt-0.5">Ver descontos</p>
            </button>

            {/* Card Churn Rate */}
            <button
              type="button"
              onClick={() => setActiveModal('churn')}
              className="col-span-2 text-left hp-card hover:border-amber-400 p-3.5 transition-colors cursor-pointer flex items-center justify-between gap-2"
            >
              <div>
                <div className="flex items-center gap-1.5 text-amber-700 mb-0.5">
                  <TrendingDown className="h-4 w-4" />
                  <span className="text-[11px] font-bold uppercase">Churn Rate ({academicYear})</span>
                </div>
                <p className="text-lg font-bold text-[#0f1f38]">
                  {churnSummary.ratePct}%{' '}
                  <span className="text-xs font-semibold text-[#5a6577]">
                    ({churnSummary.totalCancelled}{' '}
                    {churnSummary.totalCancelled === 1 ? 'cancelamento' : 'cancelamentos'})
                  </span>
                </p>
              </div>
              <span className="text-[10px] font-bold text-[#012d63] rounded-lg bg-[#f6f7f9] border border-[#d0d9e6] px-2.5 py-1 shrink-0">
                Ver motivos
              </span>
            </button>
          </div>

          {/* Ranking de Origem */}
          <button
            type="button"
            onClick={() => setActiveModal('schools')}
            className="w-full text-left hp-card hover:border-[#012d63]/50 p-4 space-y-2 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#012d63]">
                <SchoolIcon className="h-4 w-4 text-[#eb5b29]" />
                Ranking de Origem
              </span>
              <span className="text-[10px] font-semibold text-[#8a94a6]">Ver tudo</span>
            </div>

            {schoolRanking.length === 0 ? (
              <p className="text-xs text-[#8a94a6]">Sem escolas registradas ainda.</p>
            ) : (
              <div className="space-y-1.5 pt-1">
                {schoolRanking.slice(0, 3).map((item, idx) => (
                  <div key={item.name} className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#0f1f38] truncate pr-2">
                      <strong className="text-[#eb5b29] mr-1.5">{idx + 1}.</strong>
                      {item.name}
                    </span>
                    <span className="font-bold text-[#012d63]">{item.count}</span>
                  </div>
                ))}
              </div>
            )}
          </button>
        </div>
      </div>

      {/* Modais: Inadimplência, Bolsistas, Churn e Ranking de Origem (via Portal) */}
      <AppModal
        open={Boolean(activeModal)}
        onClose={() => setActiveModal(null)}
        maxWidthClass="max-w-lg"
      >
        {activeModal && (
          <div className="p-5 flex flex-col max-h-[85dvh]">
            <div className="flex items-center justify-between pb-3 border-b border-[#e5e9f0]">
              <h3 className="text-base font-bold text-[#012d63]">
                {activeModal === 'delinquent' && `Alunos Inadimplentes (${delinquents.length})`}
                {activeModal === 'scholarship' && `Alunos Bolsistas (${scholarships.length})`}
                {activeModal === 'schools' && `Ranking Completo de Escolas (${schoolRanking.length})`}
                {activeModal === 'churn' &&
                  `Ranking de Motivos de Cancelamento (${churnSummary.totalCancelled})`}
              </h3>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="p-1.5 rounded-lg text-[#8a94a6] hover:bg-[#f6f7f9] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto py-3 space-y-2">
              {activeModal === 'delinquent' &&
                (delinquents.length === 0 ? (
                  <p className="text-xs text-center text-[#8a94a6] py-6">
                    Nenhum aluno inadimplente no momento!
                  </p>
                ) : (
                  delinquents.map((d) => {
                    const waPhone = (d.student.guardian_whatsapp || d.student.whatsapp || '').replace(
                      /\D/g,
                      ''
                    );
                    return (
                      <div
                        key={d.student.id}
                        className="rounded-xl border border-[#d8e0ec] p-3 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#0f1f38] truncate">
                            {d.student.full_name}
                          </p>
                          <p className="text-[11px] text-[#5a6577] truncate">
                            {d.labels.join(', ')} ·{' '}
                            <strong className="text-red-600">{formatCurrencyBr(d.totalDue)}</strong>
                          </p>
                        </div>
                        {waPhone && (
                          <a
                            href={`https://wa.me/${waPhone}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 text-[11px] font-bold shrink-0"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                            WhatsApp
                          </a>
                        )}
                      </div>
                    );
                  })
                ))}

              {activeModal === 'scholarship' &&
                (scholarships.length === 0 ? (
                  <p className="text-xs text-center text-[#8a94a6] py-6">
                    Nenhum aluno bolsista registrado em {academicYear}.
                  </p>
                ) : (
                  scholarships.map((s) => (
                    <div
                      key={s.student.id}
                      className="rounded-xl border border-[#d8e0ec] p-3 space-y-0.5"
                    >
                      <p className="text-xs font-bold text-[#012d63]">{s.student.full_name}</p>
                      <p className="text-[11px] text-[#5a6577]">{s.items.join(' · ')}</p>
                    </div>
                  ))
                ))}

              {activeModal === 'schools' &&
                schoolRanking.map((sc, idx) => (
                  <div
                    key={sc.name}
                    className="rounded-xl border border-[#d8e0ec] px-3.5 py-2.5 flex items-center justify-between text-xs"
                  >
                    <span className="font-semibold text-[#0f1f38]">
                      <strong className="text-[#eb5b29] mr-2">{idx + 1}.</strong>
                      {sc.name}
                    </span>
                    <span className="font-bold text-[#012d63]">{sc.count} alunos</span>
                  </div>
                ))}

              {activeModal === 'churn' &&
                (churnSummary.ranking.length === 0 ? (
                  <p className="text-xs text-center text-[#8a94a6] py-6">
                    Nenhum cancelamento registrado em {academicYear}.
                  </p>
                ) : (
                  churnSummary.ranking.map((item, idx) => (
                    <div
                      key={item.name}
                      className="rounded-xl border border-[#d8e0ec] p-3 space-y-1.5"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-[#0f1f38]">
                          <strong className="text-[#eb5b29] mr-1.5">{idx + 1}.</strong>
                          {item.name}
                        </span>
                        <span className="font-bold text-[#012d63]">
                          {item.count} ({item.pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[#eef1f5] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-amber-500"
                          style={{ width: `${Math.max(6, item.pct)}%` }}
                        />
                      </div>
                    </div>
                  ))
                ))}
            </div>
          </div>
        )}
      </AppModal>

      {/* Modal Ampliado de Zoom para Gráficos */}
      <AppModal
        open={Boolean(zoomChart)}
        onClose={() => setZoomChart(null)}
        maxWidthClass="max-w-5xl"
        zoom
      >
        {zoomChart && (
          <div className="p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[#e5e9f0] pb-3">
              <div>
                <h3 className="text-sm font-bold uppercase tracking-wider text-[#012d63]">
                  {zoomChart === 'hp'
                    ? `Faturamento Mês a Mês HP (Sem ENEM) — ${academicYear}`
                    : `Estimativa de Faturamento dos Cursos Parceiros — ${academicYear}`}
                </h3>
                <p className="text-xs text-[#5a6577]">
                  {zoomChart === 'hp'
                    ? 'Caixa real: mensalidades/matrículas SSA pagas + aluguel recebido'
                    : 'Saúde dos professores parceiros — não entra no faturamento real do HP'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setZoomChart(null)}
                className="p-1.5 rounded-lg text-[#8a94a6] hover:bg-[#f6f7f9] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <ComboBarLineChart
              data={zoomChart === 'hp' ? hpMonthlySeries : partnerMonthlySeries}
              barColor={zoomChart === 'hp' ? '#eb5b29' : '#012d63'}
              lineColor={zoomChart === 'hp' ? '#012d63' : '#eb5b29'}
            />
          </div>
        )}
      </AppModal>

      {/* =================================================================== */}
      {/* EXPORTAÇÃO PDF A4 (1 ÚNICA FOLHA) — ORDEM EXATA SOLICITADA          */}
      {/* =================================================================== */}
      <PrintSheet>
      <div className="dashboard-print-sheet text-[#0f1f38] space-y-3">
        {/* 1. Cabeçalho + Logotipo HP Academy */}
        <div className="flex items-center justify-between border-b-2 border-[#012d63] pb-2">
          <div className="flex items-center gap-3">
            <img src="/assets/HPAcademy_horizontal.svg" alt="HP Academy" className="h-7 w-auto" />
            <div>
              <h1 className="text-sm font-extrabold text-[#012d63] uppercase">
                Dashboard Financeiro — Ano {academicYear}
              </h1>
              <p className="text-[10px] text-[#5a6577]">
                Alunos Ativos: <strong>{headerCounts.totalStudents}</strong> | ENEM:{' '}
                <strong>{headerCounts.enem}</strong> | SSA: <strong>{headerCounts.ssa}</strong> |
                Matrículas: <strong>{headerCounts.totalEnrollments}</strong>
              </p>
            </div>
          </div>
          <span className="text-[10px] text-[#5a6577]">
            Emitido em {new Date().toLocaleDateString('pt-BR')}
          </span>
        </div>

        {/* 2. Linha com os 3 cards de faturamento (azul chapado) */}
        <div className="grid grid-cols-3 gap-2.5">
          <div className="rounded-xl bg-[#012d63] text-white p-3">
            <p className="text-[9px] font-bold uppercase text-white/75">
              Faturamento Real HP ({academicYear})
            </p>
            <p className="text-base font-extrabold mt-0.5">
              {formatCurrencyBr(hpSummary.totalRevenue)}
            </p>
            <p className="text-[9px] text-white/70">SSA recebido + Aluguéis</p>
          </div>
          <div className="rounded-xl bg-[#012d63] text-white p-3">
            <p className="text-[9px] font-bold uppercase text-white/75">
              Aluguéis Recebidos ({academicYear})
            </p>
            <p className="text-base font-extrabold text-emerald-300 mt-0.5">
              {formatCurrencyBr(hpSummary.totalRent)}
            </p>
            <p className="text-[9px] text-white/70">Sem retenção</p>
          </div>
          <div className="rounded-xl bg-[#012d63] text-white p-3">
            <p className="text-[9px] font-bold uppercase text-white/75">
              Repasse SSA Integral / Mês
            </p>
            <p className="text-base font-extrabold text-[#ff966f] mt-0.5">
              {formatCurrencyBr(hpSummary.monthlySsaPayoutEstimate)}
            </p>
            <p className="text-[9px] text-white/70">
              {hpSummary.activeSsaEnrollments} matrículas SSA ativas
            </p>
          </div>
        </div>

        {/* 3. Bloco com: Faturamento por matéria, Inadimplência, Churn, Bolsistas e Escolas */}
        <div className="grid grid-cols-5 gap-2">
          <div className="rounded-xl border border-[#d0d9e6] p-2.5">
            <p className="text-[9px] font-bold uppercase text-[#012d63] mb-1">SSA por Matéria</p>
            {subjectPie.slices.length === 0 ? (
              <p className="text-[9px] text-[#8a94a6]">Sem dados</p>
            ) : (
              <div className="space-y-0.5">
                {subjectPie.slices.slice(0, 5).map((sl) => (
                  <div key={sl.id} className="flex justify-between text-[9px]">
                    <span className="font-semibold">{sl.code}</span>
                    <span className="font-bold text-[#012d63]">{sl.pct}%</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-[#d0d9e6] p-2.5">
            <p className="text-[9px] font-bold uppercase text-red-600 mb-1">Inadimplência</p>
            <p className="text-base font-extrabold text-[#0f1f38]">{delinquents.length}</p>
            <p className="text-[9px] text-[#5a6577]">aluno(s) em aberto</p>
          </div>

          <div className="rounded-xl border border-[#d0d9e6] p-2.5">
            <p className="text-[9px] font-bold uppercase text-amber-700 mb-1">Churn Rate</p>
            <p className="text-base font-extrabold text-[#0f1f38]">{churnSummary.ratePct}%</p>
            <p className="text-[9px] text-[#5a6577]">{churnSummary.totalCancelled} cancel.</p>
          </div>

          <div className="rounded-xl border border-[#d0d9e6] p-2.5">
            <p className="text-[9px] font-bold uppercase text-[#012d63] mb-1">Bolsistas</p>
            <p className="text-base font-extrabold text-[#0f1f38]">{scholarships.length}</p>
            <p className="text-[9px] text-[#5a6577]">com desconto</p>
          </div>

          <div className="rounded-xl border border-[#d0d9e6] p-2.5">
            <p className="text-[9px] font-bold uppercase text-[#012d63] mb-1">Top Escolas</p>
            <div className="space-y-0.5">
              {schoolRanking.slice(0, 3).map((sc, i) => (
                <div key={sc.name} className="flex justify-between text-[9px] gap-1">
                  <span className="truncate">
                    {i + 1}. {sc.name}
                  </span>
                  <strong>{sc.count}</strong>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* 4. Gráfico de barras de Faturamento mês a mês */}
        <div className="rounded-xl border border-[#d0d9e6] p-2.5">
          <p className="text-[10px] font-bold uppercase text-[#012d63] mb-1">
            Faturamento Mês a Mês HP (Sem ENEM)
          </p>
          <ComboBarLineChart data={hpMonthlySeries} barColor="#eb5b29" lineColor="#012d63" />
        </div>

        {/* 5. Gráfico de Estimativa dos parceiros */}
        <div className="rounded-xl border border-[#d0d9e6] p-2.5">
          <p className="text-[10px] font-bold uppercase text-[#012d63] mb-1">
            Estimativa de Faturamento dos Cursos Parceiros (ENEM + Particular)
          </p>
          <ComboBarLineChart data={partnerMonthlySeries} barColor="#012d63" lineColor="#eb5b29" />
        </div>
      </div>
      </PrintSheet>
    </div>
  );
}

/**
 * Gráfico Combinado SVG leve (Barras = Faturamento, Linha = Alunos), zero dependências pesadas.
 */
function ComboBarLineChart({
  data,
  barColor,
  lineColor,
}: {
  data: Array<{ label: string; revenue: number; students: number }>;
  barColor: string;
  lineColor: string;
}) {
  const maxRev = Math.max(...data.map((d) => d.revenue), 100);
  const maxStu = Math.max(...data.map((d) => d.students), 5);

  const w = 600;
  const h = 190;
  const padL = 42;
  const padR = 28;
  const padT = 16;
  const padB = 26;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;
  const step = innerW / data.length;
  const barW = step * 0.56;

  const linePoints = data
    .map((d, i) => {
      const cx = padL + i * step + step / 2;
      const cy = padT + innerH - (d.students / maxStu) * innerH;
      return `${cx},${cy}`;
    })
    .join(' ');

  return (
    <div className="w-full overflow-x-auto">
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full min-w-[420px] h-auto">
        {[0, 0.5, 1].map((ratio) => {
          const y = padT + innerH * (1 - ratio);
          return (
            <g key={ratio}>
              <line
                x1={padL}
                x2={w - padR}
                y1={y}
                y2={y}
                stroke="#e5e9f0"
                strokeDasharray="3 3"
              />
              <text x={padL - 6} y={y + 3} textAnchor="end" fontSize="9" fill="#8a94a6">
                {Math.round((maxRev * ratio) / 1000)}k
              </text>
              <text x={w - padR + 6} y={y + 3} textAnchor="start" fontSize="9" fill="#8a94a6">
                {Math.round(maxStu * ratio)}
              </text>
            </g>
          );
        })}

        {data.map((d, i) => {
          const barH = (d.revenue / maxRev) * innerH;
          const x = padL + i * step + (step - barW) / 2;
          const y = padT + innerH - barH;
          return (
            <g key={d.label}>
              <rect x={x} y={y} width={barW} height={Math.max(barH, 1)} rx="4" fill={barColor} opacity="0.88">
                <title>
                  {d.label}: {formatCurrencyBr(d.revenue)} · {d.students} alunos
                </title>
              </rect>
              <text
                x={padL + i * step + step / 2}
                y={h - 8}
                textAnchor="middle"
                fontSize="9"
                fontWeight="600"
                fill="#5a6577"
              >
                {d.label}
              </text>
            </g>
          );
        })}

        <polyline fill="none" stroke={lineColor} strokeWidth="2" points={linePoints} />
        {data.map((d, i) => {
          const cx = padL + i * step + step / 2;
          const cy = padT + innerH - (d.students / maxStu) * innerH;
          return (
            <circle key={d.label} cx={cx} cy={cy} r="3.2" fill="#ffffff" stroke={lineColor} strokeWidth="2" />
          );
        })}
      </svg>

      <div className="flex items-center justify-center gap-4 text-[10px] font-semibold text-[#5a6577] mt-1">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs" style={{ backgroundColor: barColor }} />
          Faturamento (R$)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full border-2" style={{ borderColor: lineColor }} />
          Alunos
        </span>
      </div>
    </div>
  );
}

function DonutChart({
  slices,
}: {
  slices: Array<{ id: string; color: string; pct: number }>;
}) {
  const r = 42;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div className="flex justify-center">
      <svg viewBox="0 0 120 120" className="h-32 w-32 -rotate-90">
        {slices.map((s) => {
          const dash = (s.pct / 100) * circ;
          const currentOffset = offset;
          offset += dash;
          return (
            <circle
              key={s.id}
              cx="60"
              cy="60"
              r={r}
              fill="transparent"
              stroke={s.color}
              strokeWidth="18"
              strokeDasharray={`${dash} ${circ - dash}`}
              strokeDashoffset={-currentOffset}
            />
          );
        })}
      </svg>
    </div>
  );
}
