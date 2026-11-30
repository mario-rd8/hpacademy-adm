import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Download,
  Loader2,
  MessageCircle,
  School as SchoolIcon,
  X,
} from 'lucide-react';
import { admDb } from '../services/supabaseClient';
import type {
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

interface InstallmentItemRow {
  installment_id: string;
  subject_id: string;
  net_amount: number;
}

export function DashboardView() {
  const currentYear = new Date().getFullYear();
  const [academicYear, setAcademicYear] = useState<number>(currentYear);
  const [loading, setLoading] = useState(true);

  const [students, setStudents] = useState<Student[]>([]);
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [installments, setInstallments] = useState<Installment[]>([]);
  const [installmentItems, setInstallmentItems] = useState<InstallmentItemRow[]>([]);
  const [rentPayments, setRentPayments] = useState<TeacherRentPayment[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [schools, setSchools] = useState<School[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);

  const [partnerSubjectFilter, setPartnerSubjectFilter] = useState<string>('ALL');
  const [activeModal, setActiveModal] = useState<null | 'delinquent' | 'scholarship' | 'schools'>(
    null
  );

  useEffect(() => {
    let active = true;
    async function loadDashboard() {
      setLoading(true);
      const [stuRes, enrRes, instRes, rentRes, subRes, crsRes, schRes, teaRes] = await Promise.all([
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

  // 1. Contadores do topo
  const headerCounts = useMemo(() => {
    const activeStu = students.filter((s) => s.active);
    const enemSet = new Set<string>();
    const ssaSet = new Set<string>();
    const bySub = new Map<string, number>();

    for (const e of enrollments) {
      if (e.modality === 'ENEM') enemSet.add(e.student_id);
      if (e.modality.startsWith('SSA')) ssaSet.add(e.student_id);
      const subId = courseMap.get(e.course_id)?.subject_id;
      if (subId) bySub.set(subId, (bySub.get(subId) ?? 0) + 1);
    }

    return {
      totalStudents: activeStu.length,
      enem: enemSet.size,
      ssa: ssaSet.size,
      totalEnrollments: enrollments.length,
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

      // Taxa de matrícula SSA paga cai no mês do paid_at (ou Jan se sem data)
      const ssaMatPaid = installments
        .filter((i) => {
          if (i.billing_scope !== 'SSA' || i.status !== 'paid' || i.reference_month !== 0) {
            return false;
          }
          const payMonth = i.paid_at ? new Date(i.paid_at).getMonth() + 1 : 1;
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
              i.reference_month === m &&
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
  }, [installments, rentPayments]);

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
        if (i.reference_month !== m) return false;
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

  function handleDownloadCsv() {
    const lines: string[] = [];
    lines.push(`HP ACADEMY ADM - RELATORIO DASHBOARD (${academicYear})`);
    lines.push('');
    lines.push('RESUMO GERAL;VALOR');
    lines.push(`Total de Alunos Ativos;${headerCounts.totalStudents}`);
    lines.push(`Alunos ENEM;${headerCounts.enem}`);
    lines.push(`Alunos SSA;${headerCounts.ssa}`);
    lines.push(`Total de Matriculas;${headerCounts.totalEnrollments}`);
    lines.push(`Faturamento Real HP (${academicYear});${hpSummary.totalRevenue.toFixed(2)}`);
    lines.push(`Alugueis Recebidos (${academicYear});${hpSummary.totalRent.toFixed(2)}`);
    lines.push(`Repasse SSA Integral / Mes;${hpSummary.monthlySsaPayoutEstimate.toFixed(2)}`);
    lines.push('');
    lines.push('MES;FATURAMENTO REAL HP (R$);ALUNOS SSA;ESTIMATIVA PARCEIROS (R$);ALUNOS PARCEIROS');
    hpMonthlySeries.forEach((hp, idx) => {
      const p = partnerMonthlySeries[idx];
      lines.push(
        `${hp.label};${hp.revenue.toFixed(2)};${hp.students};${(p?.revenue ?? 0).toFixed(2)};${p?.students ?? 0}`
      );
    });
    lines.push('');
    lines.push('INADIMPLENTES;PENDENCIAS;TOTAL EM ABERTO (R$)');
    delinquents.forEach((d) => {
      lines.push(
        `"${d.student.full_name.replace(/"/g, '""')}";"${d.labels.join(', ')}";${d.totalDue.toFixed(2)}`
      );
    });
    lines.push('');
    lines.push('RANKING ESCOLAS DE ORIGEM;ALUNOS');
    schoolRanking.forEach((sc) => {
      lines.push(`"${sc.name.replace(/"/g, '""')}";${sc.count}`);
    });

    const csv = '\uFEFF' + lines.join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dashboard-hp-academy-${academicYear}.csv`;
    a.click();
    URL.revokeObjectURL(url);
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
            onClick={handleDownloadCsv}
            title="Baixar relatório do Dashboard em CSV (Excel)"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#012d63] bg-white hover:bg-[#012d63] text-[#012d63] hover:text-white px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Download
          </button>

          <select
            value={academicYear}
            onChange={(e) => setAcademicYear(Number(e.target.value))}
            className="rounded-lg border border-[#e5e9f0] bg-[#f6f7f9] px-3 py-1.5 text-xs font-bold text-[#012d63]"
          >
            {[currentYear - 1, currentYear, currentYear + 1].map((y) => (
              <option key={y} value={y}>
                Ano {y}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* KPIs rápidos do Caixa Real HP */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-2xl border border-[#e5e9f0] bg-white p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#5a6577]">
            Faturamento Real HP ({academicYear})
          </p>
          <p className="text-xl font-bold text-[#012d63] mt-1">
            {formatCurrencyBr(hpSummary.totalRevenue)}
          </p>
          <p className="text-[11px] text-[#8a94a6] mt-0.5">SSA recebido + Aluguéis recebidos</p>
        </div>
        <div className="rounded-2xl border border-[#e5e9f0] bg-white p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#5a6577]">
            Aluguéis Recebidos ({academicYear})
          </p>
          <p className="text-xl font-bold text-emerald-600 mt-1">
            {formatCurrencyBr(hpSummary.totalRent)}
          </p>
          <p className="text-[11px] text-[#8a94a6] mt-0.5">Sem retenção (controle separado)</p>
        </div>
        <div className="rounded-2xl border border-[#e5e9f0] bg-white p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#5a6577]">
            Repasse SSA Integral / Mês
          </p>
          <p className="text-xl font-bold text-[#eb5b29] mt-1">
            {formatCurrencyBr(hpSummary.monthlySsaPayoutEstimate)}
          </p>
          <p className="text-[11px] text-[#8a94a6] mt-0.5">
            {hpSummary.activeSsaEnrollments} matrículas SSA ativas
          </p>
        </div>
      </div>

      {/* Grid Principal: Gráficos à esquerda (8 cols) + Pizza/Cards à direita (4 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 space-y-5">
          {/* Bloco 1: Faturamento Mês a Mês HP (sem ENEM) */}
          <section className="rounded-2xl border border-[#e5e9f0] bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#012d63]">
                  Faturamento Mês a Mês HP (Sem ENEM)
                </h3>
                <p className="text-[11px] text-[#8a94a6]">
                  Caixa real: mensalidades/matrículas SSA pagas + aluguel recebido
                </p>
              </div>
              <span className="rounded-full bg-[#012d63]/8 px-2.5 py-0.5 text-[10px] font-bold text-[#012d63]">
                Caixa Real HP
              </span>
            </div>
            <ComboBarLineChart data={hpMonthlySeries} barColor="#eb5b29" lineColor="#012d63" />
          </section>

          {/* Bloco 2: Estimativa dos Cursos Parceiros (ENEM + Particular) */}
          <section className="rounded-2xl border border-[#e5e9f0] bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#012d63]">
                  Estimativa de Faturamento dos Cursos Parceiros (ENEM + Particular)
                </h3>
                <p className="text-[11px] text-[#8a94a6]">
                  Saúde dos professores parceiros — não entra no faturamento real do HP
                </p>
              </div>

              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => setPartnerSubjectFilter('ALL')}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-bold border transition-all cursor-pointer ${
                    partnerSubjectFilter === 'ALL'
                      ? 'bg-[#012d63] text-white border-[#012d63]'
                      : 'bg-[#f6f7f9] text-[#5a6577] border-[#e5e9f0]'
                  }`}
                >
                  TODAS
                </button>
                {subjects.map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => setPartnerSubjectFilter(sub.id)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-bold border transition-all cursor-pointer ${
                      partnerSubjectFilter === sub.id
                        ? 'bg-[#012d63] text-white border-[#012d63]'
                        : 'bg-[#f6f7f9] text-[#5a6577] border-[#e5e9f0]'
                    }`}
                  >
                    {sub.code}
                  </button>
                ))}
              </div>
            </div>

            <ComboBarLineChart data={partnerMonthlySeries} barColor="#012d63" lineColor="#eb5b29" />
          </section>
        </div>

        {/* Coluna Direita: Pizza por Matéria + Inadimplência + Bolsistas + Ranking Origem */}
        <div className="lg:col-span-4 space-y-4">
          {/* Faturamento por Matéria (Acumulado SSA) */}
          <section className="rounded-2xl border border-[#e5e9f0] bg-white p-4 space-y-3">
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

          {/* Cards Clicáveis: Inadimplência & Bolsistas */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setActiveModal('delinquent')}
              className="text-left rounded-2xl border border-[#e5e9f0] hover:border-red-300 bg-white p-3.5 transition-all cursor-pointer"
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
              className="text-left rounded-2xl border border-[#e5e9f0] hover:border-[#012d63]/40 bg-white p-3.5 transition-all cursor-pointer"
            >
              <div className="flex items-center gap-1.5 text-[#012d63] mb-1">
                <Award className="h-4 w-4 text-[#eb5b29]" />
                <span className="text-[11px] font-bold uppercase">Bolsistas</span>
              </div>
              <p className="text-lg font-bold text-[#0f1f38]">{scholarships.length} alunos</p>
              <p className="text-[10px] text-[#8a94a6] mt-0.5">Ver descontos</p>
            </button>
          </div>

          {/* Ranking de Origem */}
          <button
            type="button"
            onClick={() => setActiveModal('schools')}
            className="w-full text-left rounded-2xl border border-[#e5e9f0] hover:border-[#012d63]/40 bg-white p-4 space-y-2 transition-all cursor-pointer"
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

      {/* Modais: Inadimplência, Bolsistas e Ranking de Origem */}
      {activeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#012d63]/45 backdrop-blur-[2px]">
          <div className="w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl border border-[#e5e9f0] max-h-[85dvh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-[#e5e9f0]">
              <h3 className="text-base font-bold text-[#012d63]">
                {activeModal === 'delinquent' && `Alunos Inadimplentes (${delinquents.length})`}
                {activeModal === 'scholarship' && `Alunos Bolsistas (${scholarships.length})`}
                {activeModal === 'schools' && `Ranking Completo de Escolas (${schoolRanking.length})`}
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
                        className="rounded-xl border border-[#e5e9f0] p-3 flex items-center justify-between gap-3"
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
                      className="rounded-xl border border-[#e5e9f0] p-3 space-y-0.5"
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
                    className="rounded-xl border border-[#e5e9f0] px-3.5 py-2.5 flex items-center justify-between text-xs"
                  >
                    <span className="font-semibold text-[#0f1f38]">
                      <strong className="text-[#eb5b29] mr-2">{idx + 1}.</strong>
                      {sc.name}
                    </span>
                    <span className="font-bold text-[#012d63]">{sc.count} alunos</span>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}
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
