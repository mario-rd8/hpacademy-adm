import { useEffect, useMemo, useState } from 'react';
import { Check, Loader2, Printer } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { admDb } from '../services/supabaseClient';
import type {
  ClassItem,
  ClassSchedule,
  Course,
  Student,
  Subject,
  Teacher,
} from '../types/database.types';
import { MODALITY_LABELS } from '../utils/format';

export function AttendanceView() {
  const { user } = useAuth();
  const currentYear = new Date().getFullYear();

  const [loading, setLoading] = useState(true);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [schedules, setSchedules] = useState<ClassSchedule[]>([]);

  const [selectedClassId, setSelectedClassId] = useState<string>('');
  const [sessionDate, setSessionDate] = useState<string>(new Date().toISOString().slice(0, 10));

  const [activeStudents, setActiveStudents] = useState<Student[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [presenceMap, setPresenceMap] = useState<Record<string, boolean>>({});
  const [loadingRoster, setLoadingRoster] = useState(false);
  const [savingStudentId, setSavingStudentId] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    async function loadBase() {
      setLoading(true);
      const [clsRes, crsRes, subRes, teaRes, schRes] = await Promise.all([
        admDb().from('classes').select('*').eq('active', true).order('code'),
        admDb().from('courses').select('*'),
        admDb().from('subjects').select('*'),
        admDb().from('teachers').select('*'),
        admDb().from('class_schedules').select('*'),
      ]);
      if (!mounted) return;
      const clsList = (clsRes.data ?? []) as ClassItem[];
      setClasses(clsList);
      setCourses((crsRes.data ?? []) as Course[]);
      setSubjects((subRes.data ?? []) as Subject[]);
      setTeachers((teaRes.data ?? []) as Teacher[]);
      setSchedules((schRes.data ?? []) as ClassSchedule[]);
      if (clsList.length > 0) setSelectedClassId(clsList[0].id);
      setLoading(false);
    }
    loadBase();
    return () => {
      mounted = false;
    };
  }, []);

  const courseMap = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);
  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const teacherMap = useMemo(() => new Map(teachers.map((t) => [t.id, t])), [teachers]);

  const selectedClass = useMemo(
    () => classes.find((c) => c.id === selectedClassId) ?? null,
    [classes, selectedClassId]
  );

  // Carrega APENAS alunos ATIVOS matriculados na turma + sessão/presenças da data
  useEffect(() => {
    if (!selectedClassId || !sessionDate) return;
    let mounted = true;

    async function loadRosterAndSession() {
      setLoadingRoster(true);
      const [enrRes, sessRes] = await Promise.all([
        admDb()
          .from('enrollments')
          .select('student_id')
          .eq('class_id', selectedClassId)
          .eq('academic_year', currentYear)
          .eq('status', 'active'),
        admDb()
          .from('attendance_sessions')
          .select('id')
          .eq('class_id', selectedClassId)
          .eq('session_date', sessionDate)
          .maybeSingle(),
      ]);

      if (!mounted) return;
      const studentIds = Array.from(new Set((enrRes.data ?? []).map((r) => r.student_id)));

      if (studentIds.length > 0) {
        // REGRA ESTRITA: alunos inativos NÃO aparecem na Ata!
        const { data: stuData } = await admDb()
          .from('students')
          .select('*')
          .in('id', studentIds)
          .eq('active', true)
          .order('full_name');
        if (mounted) setActiveStudents((stuData ?? []) as Student[]);
      } else {
        setActiveStudents([]);
      }

      if (sessRes.data?.id) {
        setSessionId(sessRes.data.id);
        const { data: recData } = await admDb()
          .from('attendance_records')
          .select('student_id, present')
          .eq('session_id', sessRes.data.id);
        if (mounted) {
          const map: Record<string, boolean> = {};
          for (const r of recData ?? []) map[r.student_id] = r.present;
          setPresenceMap(map);
        }
      } else {
        setSessionId(null);
        setPresenceMap({});
      }

      setLoadingRoster(false);
    }

    loadRosterAndSession();
    return () => {
      mounted = false;
    };
  }, [selectedClassId, sessionDate, currentYear]);

  async function handleTogglePresence(studentId: string) {
    if (!selectedClass) return;
    setSavingStudentId(studentId);
    try {
      let targetSessionId = sessionId;
      if (!targetSessionId) {
        const { data: created, error } = await admDb()
          .from('attendance_sessions')
          .upsert(
            {
              class_id: selectedClass.id,
              session_date: sessionDate,
              teacher_id: selectedClass.teacher_id,
              created_by: user?.id ?? null,
            },
            { onConflict: 'class_id,session_date' }
          )
          .select('id')
          .single();
        if (error) throw error;
        targetSessionId = created.id;
        setSessionId(created.id);
      }

      const nextPresent = !presenceMap[studentId];
      // UPSERT atômico (Regra 5 BD-Perfect)
      const { error } = await admDb()
        .from('attendance_records')
        .upsert(
          {
            session_id: targetSessionId,
            student_id: studentId,
            present: nextPresent,
            marked_by: user?.id ?? null,
          },
          { onConflict: 'session_id,student_id' }
        );
      if (error) throw error;

      setPresenceMap((prev) => ({ ...prev, [studentId]: nextPresent }));
    } finally {
      setSavingStudentId(null);
    }
  }

  const classTimeLabel = useMemo(() => {
    if (!selectedClass) return '—';
    const dow = new Date(`${sessionDate}T12:00:00`).getDay();
    const match =
      schedules.find((s) => s.class_id === selectedClass.id && s.day_of_week === dow) ||
      schedules.find((s) => s.class_id === selectedClass.id);
    return match ? `${match.start_time.slice(0, 5)} às ${match.end_time.slice(0, 5)}` : '—';
  }, [selectedClass, schedules, sessionDate]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-sm text-[#5a6577] gap-2">
        <Loader2 className="h-5 w-5 animate-spin text-[#012d63]" />
        Carregando turmas...
      </div>
    );
  }

  const teacherName = selectedClass?.teacher_id
    ? teacherMap.get(selectedClass.teacher_id)?.full_name || '—'
    : '—';
  const presentCount = activeStudents.filter((s) => presenceMap[s.id]).length;

  return (
    <div className="space-y-4">
      {/* Controles (ocultos na impressão) */}
      <div className="print:hidden grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-[10px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
            Turma
          </label>
          <select
            value={selectedClassId}
            onChange={(e) => setSelectedClassId(e.target.value)}
            className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-3 py-2.5 text-sm font-bold text-[#012d63]"
          >
            {classes.map((cls) => {
              const crs = courseMap.get(cls.course_id);
              const sub = crs ? subjectMap.get(crs.subject_id) : null;
              return (
                <option key={cls.id} value={cls.id}>
                  {cls.code} — {sub?.name} ({crs ? MODALITY_LABELS[crs.modality] : ''})
                </option>
              );
            })}
          </select>
        </div>

        <div>
          <label className="block text-[10px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
            Data da Aula
          </label>
          <input
            type="date"
            value={sessionDate}
            onChange={(e) => setSessionDate(e.target.value)}
            className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-3 py-2.5 text-sm font-bold text-[#012d63]"
          />
        </div>
      </div>

      {/* Área Imprimível (A4 1 página — minimalista conforme wireframe) */}
      <div className="ata-print-sheet rounded-2xl border border-[#e5e9f0] bg-white p-5 space-y-4">
        <div className="flex items-center justify-between gap-4 border-b border-[#e5e9f0] pb-3">
          <div>
            <h3 className="text-lg font-bold text-[#012d63] tracking-tight">ATA DE AULA</h3>
            <p className="text-xs font-semibold text-[#5a6577]">
              Turma: <strong className="text-[#0f1f38]">{selectedClass?.code || '—'}</strong>
            </p>
          </div>
          <img
            src="/assets/HPAcademy_horizontal.svg"
            alt="HP Academy"
            className="h-7 w-auto"
          />
        </div>

        {/* Bloco de metadados (Professor, Qtde de alunos, Data, Hora) */}
        <div className="rounded-xl border border-[#e5e9f0] bg-[#f6f7f9]/50 px-4 py-3 grid grid-cols-2 gap-y-1.5 gap-x-4 text-xs">
          <div>
            <span className="text-[#5a6577]">Professor: </span>
            <strong className="text-[#0f1f38]">{teacherName}</strong>
          </div>
          <div>
            <span className="text-[#5a6577]">Qtde de alunos ativos: </span>
            <strong className="text-[#012d63]">{activeStudents.length}</strong>
            <span className="print:hidden text-[#8a94a6] ml-1">({presentCount} presentes)</span>
          </div>
          <div>
            <span className="text-[#5a6577]">Data: </span>
            <strong className="text-[#0f1f38]">
              {new Date(`${sessionDate}T12:00:00`).toLocaleDateString('pt-BR')}
            </strong>
          </div>
          <div>
            <span className="text-[#5a6577]">Hora: </span>
            <strong className="text-[#0f1f38]">{classTimeLabel}</strong>
          </div>
        </div>

        {/* Lista de alunos ativos + coluna Presença à direita */}
        {loadingRoster ? (
          <div className="flex items-center justify-center py-8 text-xs text-[#5a6577] gap-2">
            <Loader2 className="h-4 w-4 animate-spin text-[#012d63]" />
            Carregando lista de alunos...
          </div>
        ) : activeStudents.length === 0 ? (
          <p className="py-6 text-center text-xs text-[#8a94a6]">
            Nenhum aluno ativo matriculado nesta turma para {currentYear}.
          </p>
        ) : (
          <div className="divide-y divide-[#e5e9f0]">
            <div className="flex items-center justify-between pb-1.5 text-[11px] font-bold uppercase tracking-wider text-[#5a6577]">
              <span>Nome do Aluno</span>
              <span className="w-16 text-center">Presença</span>
            </div>

            {activeStudents.map((stu, idx) => {
              const present = Boolean(presenceMap[stu.id]);
              const busy = savingStudentId === stu.id;
              return (
                <div
                  key={stu.id}
                  className="flex items-center justify-between py-2 text-sm text-[#0f1f38]"
                >
                  <span className="font-medium truncate pr-3">
                    <span className="text-xs text-[#8a94a6] mr-2">{idx + 1}.</span>
                    {stu.full_name}
                  </span>
                  <div className="w-16 flex justify-center">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleTogglePresence(stu.id)}
                      aria-label={`Marcar presença de ${stu.full_name}`}
                      className={`h-6 w-6 rounded-full border-2 flex items-center justify-center transition-all cursor-pointer ${
                        present
                          ? 'bg-emerald-500 border-emerald-600 text-white'
                          : 'bg-white border-[#0f1f38]/40 hover:border-[#012d63]'
                      }`}
                    >
                      {busy ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : present ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : null}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Botão IMPRIMIR */}
      <button
        type="button"
        onClick={() => window.print()}
        className="print:hidden w-full flex items-center justify-center gap-2 rounded-xl bg-[#012d63] hover:bg-[#001f47] text-white py-3 text-xs font-bold uppercase tracking-wide shadow-md transition-all cursor-pointer"
      >
        <Printer className="h-4 w-4" />
        Imprimir Ata (A4 · 1 Página)
      </button>
    </div>
  );
}
