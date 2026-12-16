import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ClipboardList,
  ExternalLink,
  History,
  Loader2,
  MessageCircle,
  Printer,
  Save,
  Send,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { admDb } from '../services/supabaseClient';
import { PrintSheet } from './PrintSheet';
import type {
  ClassItem,
  ClassSchedule,
  Course,
  Student,
  Subject,
  Teacher,
} from '../types/database.types';
import { formatPhoneMask, MODALITY_LABELS } from '../utils/format';

interface SavedSessionSummary {
  id: string;
  class_id: string;
  session_date: string;
  teacher_id: string | null;
  presentCount: number;
  absentCount: number;
}

interface BatchPrintSheet {
  sessionId: string;
  classCode: string;
  subjectName: string;
  teacherName: string;
  sessionDate: string;
  timeLabel: string;
  rows: Array<{ studentName: string; present: boolean }>;
}

interface AttendanceViewProps {
  initialPrefill?: {
    classId: string;
    sessionDate: string;
    mode: 'past' | 'upcoming';
  } | null;
}

export function AttendanceView({ initialPrefill }: AttendanceViewProps = {}) {
  const { user, session } = useAuth();
  const [currentYear, setCurrentYear] = useState<number>(() => new Date().getFullYear());

  useEffect(() => {
    admDb()
      .from('settings')
      .select('default_academic_year')
      .eq('id', true)
      .maybeSingle()
      .then(({ data }) => {
        if (data?.default_academic_year) {
          setCurrentYear(Number(data.default_academic_year) || new Date().getFullYear());
        }
      });
  }, []);

  const [viewTab, setViewTab] = useState<'editor' | 'history'>('editor');

  const [loading, setLoading] = useState(true);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [schedules, setSchedules] = useState<ClassSchedule[]>([]);

  const [selectedClassId, setSelectedClassId] = useState<string>(initialPrefill?.classId || '');
  const [sessionDate, setSessionDate] = useState<string>(
    initialPrefill?.sessionDate || new Date().toISOString().slice(0, 10)
  );

  const [activeStudents, setActiveStudents] = useState<Student[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [presenceMap, setPresenceMap] = useState<Record<string, boolean>>({});
  const [loadingRoster, setLoadingRoster] = useState(false);

  const [savingList, setSavingList] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Modal de aviso de ausência aos responsáveis
  const [absenceModalOpen, setAbsenceModalOpen] = useState(false);
  const [absentQueue, setAbsentQueue] = useState<Student[]>([]);
  const [sendingAbsences, setSendingAbsences] = useState(false);

  // Histórico de Atas + Impressão em lote
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyClassFilter, setHistoryClassFilter] = useState<string>('ALL');
  const [savedSessions, setSavedSessions] = useState<SavedSessionSummary[]>([]);
  const [selectedSessionIds, setSelectedSessionIds] = useState<string[]>([]);
  const [batchSheets, setBatchSheets] = useState<BatchPrintSheet[] | null>(null);
  const [preparingBatch, setPreparingBatch] = useState(false);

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
      if (initialPrefill?.classId) {
        setSelectedClassId(initialPrefill.classId);
        setSessionDate(initialPrefill.sessionDate);
        setHistoryClassFilter(initialPrefill.classId);
        setViewTab('editor');
      } else if (clsList.length > 0 && !selectedClassId) {
        setSelectedClassId(clsList[0].id);
      }
      setLoading(false);
    }
    loadBase();
    return () => {
      mounted = false;
    };
  }, [initialPrefill]);

  const classMap = useMemo(() => new Map(classes.map((c) => [c.id, c])), [classes]);
  const courseMap = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);
  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const teacherMap = useMemo(() => new Map(teachers.map((t) => [t.id, t])), [teachers]);

  const selectedClass = useMemo(
    () => classes.find((c) => c.id === selectedClassId) ?? null,
    [classes, selectedClassId]
  );

  const getClassTimeForDate = useCallback(
    (classId: string, dateIso: string) => {
      const dow = new Date(`${dateIso}T12:00:00`).getDay();
      const match =
        schedules.find((s) => s.class_id === classId && s.day_of_week === dow) ||
        schedules.find((s) => s.class_id === classId);
      return match ? `${match.start_time.slice(0, 5)} às ${match.end_time.slice(0, 5)}` : '—';
    },
    [schedules]
  );

  // Carrega Histórico de Atas salvas
  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const { data: sessData } = await admDb()
        .from('attendance_sessions')
        .select('id, class_id, session_date, teacher_id')
        .order('session_date', { ascending: false })
        .limit(150);

      const sessList = sessData ?? [];
      if (sessList.length === 0) {
        setSavedSessions([]);
        return;
      }

      const { data: recData } = await admDb()
        .from('attendance_records')
        .select('session_id, present')
        .in(
          'session_id',
          sessList.map((s) => s.id)
        );

      const counts = new Map<string, { present: number; absent: number }>();
      for (const r of recData ?? []) {
        const cur = counts.get(r.session_id) || { present: 0, absent: 0 };
        if (r.present) cur.present += 1;
        else cur.absent += 1;
        counts.set(r.session_id, cur);
      }

      setSavedSessions(
        sessList.map((s) => ({
          id: s.id,
          class_id: s.class_id,
          session_date: s.session_date,
          teacher_id: s.teacher_id,
          presentCount: counts.get(s.id)?.present ?? 0,
          absentCount: counts.get(s.id)?.absent ?? 0,
        }))
      );
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  // Carrega APENAS alunos ATIVOS matriculados na turma + sessão/presenças da data
  useEffect(() => {
    if (!selectedClassId || !sessionDate) return;
    let mounted = true;

    async function loadRosterAndSession() {
      setLoadingRoster(true);
      setFeedback(null);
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

  function handleToggleLocal(studentId: string) {
    setPresenceMap((prev) => ({ ...prev, [studentId]: !prev[studentId] }));
  }

  async function handleSaveAttendanceList() {
    if (!selectedClass || activeStudents.length === 0) return;
    setSavingList(true);
    setFeedback(null);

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

      const rows = activeStudents.map((stu) => ({
        session_id: targetSessionId!,
        student_id: stu.id,
        present: Boolean(presenceMap[stu.id]),
        marked_by: user?.id ?? null,
      }));

      const { error: recErr } = await admDb()
        .from('attendance_records')
        .upsert(rows, { onConflict: 'session_id,student_id' });
      if (recErr) throw recErr;

      loadHistory();

      const absents = activeStudents.filter((stu) => !presenceMap[stu.id]);
      if (absents.length > 0) {
        setAbsentQueue(absents);
        setAbsenceModalOpen(true);
      } else {
        setFeedback({
          type: 'ok',
          text: 'Lista de presenças salva com sucesso! Todos os alunos estavam presentes.',
        });
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao salvar lista de presenças.',
      });
    } finally {
      setSavingList(false);
    }
  }

  async function handleSendAbsenceNotifications() {
    if (!selectedClass || absentQueue.length === 0) return;
    setSendingAbsences(true);
    setFeedback(null);

    try {
      const crs = courseMap.get(selectedClass.course_id);
      const sub = crs ? subjectMap.get(crs.subject_id) : null;
      const classLabel = `${selectedClass.code}${sub ? ` (${sub.name})` : ''}`;

      const resp = await fetch('/api/attendance/notify-absences', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`,
        },
        body: JSON.stringify({
          className: classLabel,
          sessionDate,
          recipients: absentQueue.map((stu) => ({
            studentName: stu.full_name,
            guardianName: stu.guardian_name || 'responsável',
            phone: stu.guardian_whatsapp || stu.whatsapp || '',
          })),
        }),
      });

      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || 'Erro ao enviar avisos de ausência.');

      setAbsenceModalOpen(false);
      setFeedback({
        type: 'ok',
        text: `Presenças salvas e ${data.sentCount || 0} aviso(s) de ausência enviado(s) aos responsáveis!${
          data.errors?.length ? ` (${data.errors.length} sem WhatsApp ou com falha)` : ''
        }`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao disparar avisos.',
      });
    } finally {
      setSendingAbsences(false);
    }
  }

  // Impressão em lote (1 ou várias atas selecionadas no mesmo PDF multipágina)
  async function handlePrintBatch(ids: string[]) {
    if (ids.length === 0) return;
    setPreparingBatch(true);
    try {
      const chosenSessions = savedSessions.filter((s) => ids.includes(s.id));
      const { data: recData } = await admDb()
        .from('attendance_records')
        .select('session_id, student_id, present')
        .in('session_id', ids);

      const records = recData ?? [];
      const studentIds = Array.from(new Set(records.map((r) => r.student_id)));
      const studentNameMap = new Map<string, string>();
      if (studentIds.length > 0) {
        const { data: stuData } = await admDb()
          .from('students')
          .select('id, full_name')
          .in('id', studentIds);
        for (const s of stuData ?? []) studentNameMap.set(s.id, s.full_name);
      }

      const sheets: BatchPrintSheet[] = chosenSessions.map((sess) => {
        const cls = classMap.get(sess.class_id);
        const crs = cls ? courseMap.get(cls.course_id) : null;
        const sub = crs ? subjectMap.get(crs.subject_id) : null;
        const teaId = sess.teacher_id || cls?.teacher_id || null;
        const rows = records
          .filter((r) => r.session_id === sess.id)
          .map((r) => ({
            studentName: studentNameMap.get(r.student_id) || 'Aluno',
            present: r.present,
          }))
          .sort((a, b) => a.studentName.localeCompare(b.studentName));

        return {
          sessionId: sess.id,
          classCode: cls?.code || 'Turma',
          subjectName: sub?.name || '',
          teacherName: teaId ? teacherMap.get(teaId)?.full_name || '—' : '—',
          sessionDate: sess.session_date,
          timeLabel: getClassTimeForDate(sess.class_id, sess.session_date),
          rows,
        };
      });

      setBatchSheets(sheets);
      setTimeout(() => {
        window.print();
        setTimeout(() => setBatchSheets(null), 600);
      }, 150);
    } finally {
      setPreparingBatch(false);
    }
  }

  function handleOpenSavedSession(sess: SavedSessionSummary) {
    setSelectedClassId(sess.class_id);
    setSessionDate(sess.session_date);
    setViewTab('editor');
  }

  const filteredHistory = useMemo(() => {
    if (historyClassFilter === 'ALL') return savedSessions;
    return savedSessions.filter((s) => s.class_id === historyClassFilter);
  }, [savedSessions, historyClassFilter]);

  function toggleSelectSession(id: string) {
    setSelectedSessionIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  function toggleSelectAllFiltered() {
    const filteredIds = filteredHistory.map((s) => s.id);
    const allSelected =
      filteredIds.length > 0 && filteredIds.every((id) => selectedSessionIds.includes(id));
    if (allSelected) {
      setSelectedSessionIds((prev) => prev.filter((id) => !filteredIds.includes(id)));
    } else {
      setSelectedSessionIds((prev) => Array.from(new Set([...prev, ...filteredIds])));
    }
  }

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
  const classTimeLabel = selectedClass ? getClassTimeForDate(selectedClass.id, sessionDate) : '—';

  return (
    <div className="space-y-4 pb-12">
      {/* Abas: Lançar Ata | Histórico de Atas */}
      <div className="print:hidden flex items-center justify-between gap-2">
        <div className="inline-flex rounded-xl bg-[#f6f7f9] p-1 border border-[#e5e9f0]">
          <button
            type="button"
            onClick={() => setViewTab('editor')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold transition-all cursor-pointer ${
              viewTab === 'editor'
                ? 'bg-[#012d63] text-white shadow-2xs'
                : 'text-[#5a6577] hover:text-[#012d63]'
            }`}
          >
            <ClipboardList className="h-3.5 w-3.5" />
            Lançar Ata
          </button>
          <button
            type="button"
            onClick={() => {
              setViewTab('history');
              loadHistory();
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold transition-all cursor-pointer ${
              viewTab === 'history'
                ? 'bg-[#012d63] text-white shadow-2xs'
                : 'text-[#5a6577] hover:text-[#012d63]'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            Histórico ({savedSessions.length})
          </button>
        </div>
      </div>

      {/* ABA 1: LANÇAR / IMPRIMIR ATA */}
      {viewTab === 'editor' && (
        <>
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

          <div className="rounded-2xl border border-[#e5e9f0] bg-white p-5 space-y-4">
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
                          onClick={() => handleToggleLocal(stu.id)}
                          aria-label={`Marcar presença de ${stu.full_name}`}
                          className={`h-6 w-6 rounded-full border-2 flex items-center justify-center transition-all cursor-pointer ${
                            present
                              ? 'bg-emerald-500 border-emerald-600 text-white'
                              : 'bg-white border-[#0f1f38]/40 hover:border-[#012d63]'
                          }`}
                        >
                          {present && <Check className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {feedback && (
            <div
              className={`print:hidden rounded-xl px-3.5 py-2.5 text-xs font-medium flex items-center gap-2 ${
                feedback.type === 'ok'
                  ? 'bg-emerald-50 border border-emerald-200 text-emerald-700'
                  : 'bg-red-50 border border-red-200 text-red-700'
              }`}
            >
              {feedback.type === 'ok' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          <div className="print:hidden grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={savingList || activeStudents.length === 0}
              onClick={handleSaveAttendanceList}
              className="flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white py-3 text-xs font-bold uppercase tracking-wide shadow-md transition-all cursor-pointer"
            >
              {savingList ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              Salvar Lista de Presenças
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="flex items-center justify-center gap-2 rounded-xl bg-[#012d63] hover:bg-[#001f47] text-white py-3 text-xs font-bold uppercase tracking-wide shadow-md transition-all cursor-pointer"
            >
              <Printer className="h-4 w-4" />
              Imprimir Ata (A4 · 1 Página)
            </button>
          </div>
        </>
      )}

      {/* ABA 2: HISTÓRICO DE ATAS + FILTRO POR TURMA + IMPRESSÃO EM LOTE */}
      {viewTab === 'history' && (
        <div className="print:hidden space-y-3.5">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <select
              value={historyClassFilter}
              onChange={(e) => setHistoryClassFilter(e.target.value)}
              className="flex-1 rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-3 py-2 text-xs font-bold text-[#012d63]"
            >
              <option value="ALL">Todas as turmas ({savedSessions.length} atas)</option>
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

            {filteredHistory.length > 0 && (
              <button
                type="button"
                onClick={toggleSelectAllFiltered}
                className="rounded-xl border border-[#e5e9f0] bg-white hover:bg-[#f6f7f9] px-3 py-2 text-xs font-bold text-[#012d63] cursor-pointer shrink-0"
              >
                {filteredHistory.every((s) => selectedSessionIds.includes(s.id))
                  ? 'Limpar seleção'
                  : 'Selecionar todas'}
              </button>
            )}
          </div>

          {selectedSessionIds.length > 0 && (
            <div className="rounded-2xl bg-[#012d63] text-white px-4 py-3 flex flex-wrap items-center justify-between gap-2 shadow-md">
              <span className="text-xs font-bold">
                {selectedSessionIds.length} ata(s) selecionada(s) para PDF multipágina
              </span>
              <button
                type="button"
                disabled={preparingBatch}
                onClick={() => handlePrintBatch(selectedSessionIds)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#eb5b29] hover:bg-[#d44d1f] text-white px-4 py-2 text-xs font-bold uppercase cursor-pointer"
              >
                {preparingBatch ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Printer className="h-3.5 w-3.5" />
                )}
                Imprimir / Salvar PDF ({selectedSessionIds.length})
              </button>
            </div>
          )}

          {historyLoading ? (
            <div className="flex items-center justify-center py-10 text-xs text-[#5a6577] gap-2">
              <Loader2 className="h-4 w-4 animate-spin text-[#012d63]" />
              Carregando histórico de atas...
            </div>
          ) : filteredHistory.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#cbd5e1] bg-[#f6f7f9]/60 p-8 text-center">
              <History className="h-8 w-8 text-[#8a94a6] mx-auto mb-2" />
              <p className="text-sm font-semibold text-[#0f1f38]">Nenhuma ata salva encontrada</p>
              <p className="text-xs text-[#5a6577] mt-1">
                Salve uma lista de presenças na aba <strong>Lançar Ata</strong> para ela aparecer
                aqui.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {filteredHistory.map((sess) => {
                const cls = classMap.get(sess.class_id);
                const crs = cls ? courseMap.get(cls.course_id) : null;
                const sub = crs ? subjectMap.get(crs.subject_id) : null;
                const checked = selectedSessionIds.includes(sess.id);

                return (
                  <div
                    key={sess.id}
                    className={`rounded-2xl border p-3.5 flex items-center justify-between gap-3 transition-all ${
                      checked
                        ? 'border-[#012d63] bg-[#012d63]/[0.03]'
                        : 'border-[#e5e9f0] bg-white hover:border-[#012d63]/30'
                    }`}
                  >
                    <label className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSelectSession(sess.id)}
                        className="h-4 w-4 accent-[#eb5b29] rounded shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-bold text-[#012d63]">
                            {new Date(`${sess.session_date}T12:00:00`).toLocaleDateString('pt-BR')}
                          </span>
                          <span className="rounded-md bg-[#012d63]/8 px-2 py-0.5 text-[10px] font-bold text-[#012d63]">
                            {cls?.code || 'Turma'}
                          </span>
                          {sub && (
                            <span className="text-xs font-semibold text-[#5a6577] truncate">
                              {sub.name}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[#5a6577] mt-0.5">
                          <strong className="text-emerald-600">{sess.presentCount} presentes</strong>{' '}
                          · <strong className="text-red-600">{sess.absentCount} faltas</strong>
                        </p>
                      </div>
                    </label>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handlePrintBatch([sess.id])}
                        title="Imprimir esta ata"
                        className="p-2 rounded-xl text-[#5a6577] hover:text-[#012d63] hover:bg-[#f6f7f9] cursor-pointer"
                      >
                        <Printer className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenSavedSession(sess)}
                        title="Abrir na edição"
                        className="inline-flex items-center gap-1 rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] hover:border-[#012d63]/40 px-2.5 py-1.5 text-[11px] font-bold text-[#012d63] cursor-pointer"
                      >
                        Abrir
                        <ExternalLink className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Portal de Impressão A4 — Ata Individual (colado no topo, fora de SlideDrawer/AppModal) */}
      {!batchSheets && selectedClass && (
        <PrintSheet>
          <div className="space-y-4 bg-white">
            <div className="flex items-center justify-between gap-4 border-b border-[#e5e9f0] pb-3">
              <div>
                <h3 className="text-lg font-bold text-[#012d63] tracking-tight">ATA DE AULA</h3>
                <p className="text-xs font-semibold text-[#5a6577]">
                  Turma: <strong className="text-[#0f1f38]">{selectedClass.code}</strong>
                </p>
              </div>
              <img
                src="/assets/HPAcademy_horizontal.svg"
                alt="HP Academy"
                className="h-7 w-auto"
              />
            </div>

            <div className="rounded-xl border border-[#e5e9f0] bg-[#f6f7f9]/50 px-4 py-3 grid grid-cols-2 gap-y-1.5 gap-x-4 text-xs">
              <div>
                <span className="text-[#5a6577]">Professor: </span>
                <strong className="text-[#0f1f38]">{teacherName}</strong>
              </div>
              <div>
                <span className="text-[#5a6577]">Qtde de alunos ativos: </span>
                <strong className="text-[#012d63]">{activeStudents.length}</strong>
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

            {activeStudents.length === 0 ? (
              <p className="py-6 text-center text-xs text-[#8a94a6]">
                Nenhum aluno ativo matriculado nesta turma para {currentYear}.
              </p>
            ) : (
              <div className="divide-y divide-[#e5e9f0]">
                <div className="flex items-center justify-between pb-1.5 text-[11px] font-bold uppercase tracking-wider text-[#5a6577]">
                  <span>Nome do Aluno</span>
                  <span className="w-24 text-center shrink-0">Presença</span>
                </div>

                {activeStudents.map((stu, idx) => {
                  const present = Boolean(presenceMap[stu.id]);
                  return (
                    <div
                      key={stu.id}
                      className="flex items-center justify-between py-2 text-sm text-[#0f1f38]"
                    >
                      <span className="font-medium pr-3">
                        <span className="text-xs text-[#8a94a6] mr-2">{idx + 1}.</span>
                        {stu.full_name}
                      </span>
                      <div className="w-24 flex justify-center shrink-0">
                        <span
                          className={`h-6 w-6 rounded-full border-2 inline-flex items-center justify-center ${
                            present
                              ? 'bg-emerald-500 border-emerald-600 text-white'
                              : 'bg-white border-[#0f1f38]/40'
                          }`}
                        >
                          {present && <Check className="h-3.5 w-3.5" />}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </PrintSheet>
      )}

      {/* Container exclusivo de Impressão em Lote (1 ata por página A4) */}
      {batchSheets && (
        <PrintSheet>
        <div className="ata-batch-print">
          {batchSheets.map((sheet) => (
            <div key={sheet.sessionId} className="ata-batch-page space-y-4 bg-white">
              <div className="flex items-center justify-between gap-4 border-b border-[#e5e9f0] pb-3">
                <div>
                  <h3 className="text-lg font-bold text-[#012d63] tracking-tight">ATA DE AULA</h3>
                  <p className="text-xs font-semibold text-[#5a6577]">
                    Turma: <strong className="text-[#0f1f38]">{sheet.classCode}</strong>
                    {sheet.subjectName ? ` — ${sheet.subjectName}` : ''}
                  </p>
                </div>
                <img
                  src="/assets/HPAcademy_horizontal.svg"
                  alt="HP Academy"
                  className="h-7 w-auto"
                />
              </div>

              <div className="rounded-xl border border-[#e5e9f0] px-4 py-3 grid grid-cols-2 gap-y-1.5 gap-x-4 text-xs">
                <div>
                  <span className="text-[#5a6577]">Professor: </span>
                  <strong className="text-[#0f1f38]">{sheet.teacherName}</strong>
                </div>
                <div>
                  <span className="text-[#5a6577]">Total: </span>
                  <strong className="text-[#012d63]">{sheet.rows.length} alunos</strong> (
                  {sheet.rows.filter((r) => r.present).length} presentes)
                </div>
                <div>
                  <span className="text-[#5a6577]">Data: </span>
                  <strong className="text-[#0f1f38]">
                    {new Date(`${sheet.sessionDate}T12:00:00`).toLocaleDateString('pt-BR')}
                  </strong>
                </div>
                <div>
                  <span className="text-[#5a6577]">Hora: </span>
                  <strong className="text-[#0f1f38]">{sheet.timeLabel}</strong>
                </div>
              </div>

              <div className="divide-y divide-[#e5e9f0]">
                <div className="flex items-center justify-between pb-1.5 text-[11px] font-bold uppercase tracking-wider text-[#5a6577]">
                  <span>Nome do Aluno</span>
                  <span className="w-20 text-center">Presença</span>
                </div>
                {sheet.rows.map((r, idx) => (
                  <div
                    key={`${sheet.sessionId}-${idx}`}
                    className="flex items-center justify-between py-2 text-sm text-[#0f1f38]"
                  >
                    <span className="font-medium">
                      <span className="text-xs text-[#8a94a6] mr-2">{idx + 1}.</span>
                      {r.studentName}
                    </span>
                    <span className="w-20 text-center text-xs font-bold">
                      {r.present ? '● Presente' : '○ Falta'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
        </PrintSheet>
      )}

      {/* Modal: Aviso de Ausência aos Responsáveis */}
      {absenceModalOpen && (
        <div className="print:hidden fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#012d63]/45 backdrop-blur-[2px]">
          <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl border border-[#e5e9f0] max-h-[85dvh] flex flex-col space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="h-10 w-10 rounded-xl bg-[#eb5b29]/12 text-[#eb5b29] flex items-center justify-center shrink-0">
                  <MessageCircle className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="text-base font-bold text-[#012d63]">
                    Avisar responsáveis sobre ausências?
                  </h3>
                  <p className="text-xs text-[#5a6577]">
                    Lista salva! {absentQueue.length} aluno(s) ausente(s). Remova com{' '}
                    <strong>X</strong> quem não deve receber aviso.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAbsenceModalOpen(false)}
                className="p-1.5 rounded-lg text-[#8a94a6] hover:bg-[#f6f7f9] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {absentQueue.length === 0 ? (
                <p className="text-xs text-center text-[#8a94a6] py-4">
                  Todos os alunos foram removidos da lista de envio.
                </p>
              ) : (
                absentQueue.map((stu) => (
                  <div
                    key={stu.id}
                    className="rounded-xl border border-[#e5e9f0] bg-[#f6f7f9]/60 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-[#0f1f38] truncate">{stu.full_name}</p>
                      <p className="text-[11px] text-[#5a6577] truncate">
                        Resp.: {stu.guardian_name || 'Não informado'} ·{' '}
                        {formatPhoneMask(stu.guardian_whatsapp || stu.whatsapp || '') ||
                          'Sem WhatsApp'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setAbsentQueue((prev) => prev.filter((item) => item.id !== stu.id))
                      }
                      title="Remover da lista de aviso"
                      className="p-1.5 rounded-lg text-[#8a94a6] hover:text-red-600 hover:bg-red-50 shrink-0 cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#e5e9f0]">
              <button
                type="button"
                onClick={() => {
                  setAbsenceModalOpen(false);
                  setFeedback({
                    type: 'ok',
                    text: 'Lista de presenças salva com sucesso (sem envio de avisos).',
                  });
                }}
                className="rounded-xl px-4 py-2 text-xs font-semibold text-[#5a6577] hover:bg-[#f6f7f9] cursor-pointer"
              >
                Não enviar
              </button>
              <button
                type="button"
                disabled={sendingAbsences || absentQueue.length === 0}
                onClick={handleSendAbsenceNotifications}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white px-4 py-2 text-xs font-bold cursor-pointer"
              >
                {sendingAbsences ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                Enviar ({absentQueue.length})
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
