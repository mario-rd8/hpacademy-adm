import { useEffect, useState } from 'react';
import { admDb } from '../services/supabaseClient';
import type { MiniDashStats } from '../types/database.types';

export function MiniDashboard({
  visible,
  refreshKey = 0,
}: {
  visible: boolean;
  refreshKey?: number;
}) {
  const [stats, setStats] = useState<(MiniDashStats & { academicYear: number }) | null>(null);

  useEffect(() => {
    let active = true;

    async function loadStats() {
      const cfgRes = await admDb()
        .from('settings')
        .select('default_academic_year')
        .eq('id', true)
        .maybeSingle();
      const academicYear = Number(cfgRes.data?.default_academic_year) || new Date().getFullYear();

      const [studentsRes, enrollmentsRes, subjectsRes, coursesRes] = await Promise.all([
        admDb().from('students').select('id').eq('active', true),
        admDb()
          .from('enrollments')
          .select('student_id, modality, course_id')
          .eq('academic_year', academicYear)
          .eq('status', 'active'),
        admDb().from('subjects').select('id, code, position').eq('active', true).order('position'),
        admDb().from('courses').select('id, subject_id'),
      ]);

      if (!active) return;

      const activeStudentIds = new Set((studentsRes.data ?? []).map((s) => s.id));
      const totalStudents = activeStudentIds.size;
      // Considera estritamente matrículas ativas pertencentes a alunos ativos no Ano Letivo vigente
      const enrollments = (enrollmentsRes.data ?? []).filter((e) =>
        activeStudentIds.has(e.student_id)
      );
      const subjects = subjectsRes.data ?? [];
      const courseToSubject = new Map<string, string>(
        (coursesRes.data ?? []).map((c) => [c.id, c.subject_id])
      );

      const enemStudentIds = new Set<string>();
      const ssaStudentIds = new Set<string>();
      const subjectCounts = new Map<string, number>();

      for (const e of enrollments) {
        if (e.modality === 'ENEM') enemStudentIds.add(e.student_id);
        if (e.modality === 'SSA_1' || e.modality === 'SSA_2' || e.modality === 'SSA_3') {
          ssaStudentIds.add(e.student_id);
        }
        const subId = courseToSubject.get(e.course_id);
        if (subId) {
          subjectCounts.set(subId, (subjectCounts.get(subId) ?? 0) + 1);
        }
      }

      setStats({
        academicYear,
        totalStudents,
        enemStudents: enemStudentIds.size,
        ssaStudents: ssaStudentIds.size,
        totalEnrollments: enrollments.length,
        bySubject: subjects.map((s) => ({
          code: s.code,
          count: subjectCounts.get(s.id) ?? 0,
        })),
      });
    }

    loadStats();
    return () => {
      active = false;
    };
  }, [refreshKey]);

  if (!visible) return null;

  return (
    <div className="w-full px-4 pt-3 pb-2 transition-all">
      <div className="mx-auto max-w-3xl rounded-2xl bg-white/90 backdrop-blur-sm border border-[#e5e9f0] px-4 py-2.5 shadow-xs">
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] sm:text-xs font-semibold text-[#5a6577]">
          {stats?.academicYear && (
            <>
              <span className="rounded-md bg-[#012d63]/8 px-1.5 py-0.5 text-[10px] font-extrabold text-[#012d63]">
                {stats.academicYear}
              </span>
              <span className="text-[#cbd5e1]">|</span>
            </>
          )}
          <span>
            ALUNOS ATIVOS{' '}
            <strong className="text-[#012d63] font-bold">{stats?.totalStudents ?? '—'}</strong>
          </span>
          <span className="text-[#cbd5e1]">|</span>
          <span>
            ENEM <strong className="text-[#012d63] font-bold">{stats?.enemStudents ?? '—'}</strong>
          </span>
          <span className="text-[#cbd5e1]">|</span>
          <span>
            SSA <strong className="text-[#012d63] font-bold">{stats?.ssaStudents ?? '—'}</strong>
          </span>
          <span className="text-[#cbd5e1]">|</span>
          <span title="Soma de disciplinas/cursos contratados por alunos ativos neste ano letivo">
            MATRÍCULAS{' '}
            <strong className="text-[#eb5b29] font-bold">{stats?.totalEnrollments ?? '—'}</strong>
          </span>
        </div>

        {stats && stats.bySubject.length > 0 && (
          <div className="mt-1.5 pt-1.5 border-t border-[#e5e9f0]/70 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] font-medium text-[#5a6577]">
            {stats.bySubject.map((sub, idx) => (
              <span key={sub.code} className="inline-flex items-center gap-2">
                {idx > 0 && <span className="text-[#cbd5e1]">|</span>}
                <span>
                  {sub.code} <strong className="text-[#0f1f38]">{sub.count}</strong>
                </span>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
