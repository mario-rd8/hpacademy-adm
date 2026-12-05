import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Clock,
  Loader2,
  Lock,
  Plus,
  Save,
  Search,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { admDb } from '../services/supabaseClient';
import type {
  ClassFormat,
  ClassItem,
  ClassSchedule,
  Course,
  Modality,
  ProgramCourse,
  ReceiverType,
  Subject,
  Teacher,
} from '../types/database.types';
import { DAYS_OF_WEEK, MODALITY_LABELS } from '../utils/format';
import { AppModal } from './AppModal';

export interface CoursesViewProps {
  onDirtyChange?: (dirty: boolean) => void;
  registerSaveHandler?: (fn: (() => Promise<boolean>) | null) => void;
}

const FALLBACK_COURSES: ProgramCourse[] = [
  {
    code: 'ENEM',
    name: 'ENEM',
    short_name: 'ENEM',
    billing_group: 'ENEM',
    receiver_type: 'teacher',
    consolidate_billing: false,
    has_combo_rules: true,
    color: '#eb5b29',
    position: 1,
    active: true,
  },
  {
    code: 'SSA_1',
    name: 'SSA 1',
    short_name: 'SSA 1',
    billing_group: 'SSA',
    receiver_type: 'hp',
    consolidate_billing: true,
    has_combo_rules: true,
    color: '#012d63',
    position: 2,
    active: true,
  },
  {
    code: 'SSA_2',
    name: 'SSA 2',
    short_name: 'SSA 2',
    billing_group: 'SSA',
    receiver_type: 'hp',
    consolidate_billing: true,
    has_combo_rules: true,
    color: '#0a4388',
    position: 3,
    active: true,
  },
  {
    code: 'SSA_3',
    name: 'SSA 3',
    short_name: 'SSA 3',
    billing_group: 'SSA',
    receiver_type: 'hp',
    consolidate_billing: true,
    has_combo_rules: true,
    color: '#1459ad',
    position: 4,
    active: true,
  },
];

interface SubjectSummary {
  classCount: number;
  activeModalities: string[];
  classCodes: string[];
}

export function CoursesView({ onDirtyChange, registerSaveHandler }: CoursesViewProps) {
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [programCourses, setProgramCourses] = useState<ProgramCourse[]>([]);
  const [summaryMap, setSummaryMap] = useState<Record<string, SubjectSummary>>({});

  // Navegação Lista Prévia -> Detalhe
  const [search, setSearch] = useState('');
  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null);
  const [activeModality, setActiveModality] = useState<Modality>('ENEM');

  const [course, setCourse] = useState<Course | null>(null);
  const [dirty, setDirty] = useState(false);
  const [linkedTeacherIds, setLinkedTeacherIds] = useState<string[]>([]);
  const [classes, setClasses] = useState<Array<ClassItem & { schedules: ClassSchedule[] }>>([]);

  const [loading, setLoading] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Modal Nova Matéria
  const [newSubjectOpen, setNewSubjectOpen] = useState(false);
  const [newSubCode, setNewSubCode] = useState('');
  const [newSubName, setNewSubName] = useState('');
  const [newSubColor, setNewSubColor] = useState('#eb5b29');

  // Nova Turma
  const [newClassCode, setNewClassCode] = useState('');
  const [newClassName, setNewClassName] = useState('');
  const [newClassFormat, setNewClassFormat] = useState<ClassFormat>('presencial');
  const [newClassTeacherId, setNewClassTeacherId] = useState('');

  // Novo Horário por turma
  const [scheduleDraft, setScheduleDraft] = useState<
    Record<string, { day: number; start: string; end: string }>
  >({});

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  async function loadBase() {
    setLoading(true);
    const [subRes, teachRes, pcRes, crsRes, clsRes] = await Promise.all([
      admDb().from('subjects').select('*').eq('active', true).order('position'),
      admDb().from('teachers').select('*').eq('active', true).order('full_name'),
      admDb().from('program_courses').select('*').eq('active', true).order('position'),
      admDb().from('courses').select('id, subject_id, modality, active'),
      admDb().from('classes').select('id, course_id, code, active').eq('active', true),
    ]);

    const subs = (subRes.data ?? []) as Subject[];
    setSubjects(subs);
    setTeachers((teachRes.data ?? []) as Teacher[]);

    const pcs =
      pcRes.data && pcRes.data.length > 0 ? (pcRes.data as ProgramCourse[]) : FALLBACK_COURSES;
    setProgramCourses(pcs);
    if (pcs.length > 0 && !pcs.some((p) => p.code === activeModality)) {
      setActiveModality(pcs[0].code);
    }

    // Monta resumo por matéria para a lista prévia
    const coursesList = (crsRes.data ?? []) as Array<{
      id: string;
      subject_id: string;
      modality: string;
      active: boolean;
    }>;
    const classesList = (clsRes.data ?? []) as Array<{
      id: string;
      course_id: string;
      code: string;
      active: boolean;
    }>;

    const courseById = new Map(coursesList.map((c) => [c.id, c]));
    const nextSummary: Record<string, SubjectSummary> = {};
    for (const s of subs) {
      nextSummary[s.id] = { classCount: 0, activeModalities: [], classCodes: [] };
    }

    for (const cls of classesList) {
      const c = courseById.get(cls.course_id);
      if (!c || !nextSummary[c.subject_id]) continue;
      if (c.modality === 'PARTICULAR') continue;
      nextSummary[c.subject_id].classCount += 1;
      if (!nextSummary[c.subject_id].activeModalities.includes(c.modality)) {
        nextSummary[c.subject_id].activeModalities.push(c.modality);
      }
      nextSummary[c.subject_id].classCodes.push(cls.code);
    }

    setSummaryMap(nextSummary);
    setLoading(false);
  }

  useEffect(() => {
    loadBase();
  }, []);

  const programCourseMap = useMemo(
    () => new Map(programCourses.map((pc) => [pc.code, pc])),
    [programCourses]
  );

  async function loadCourseDetails(subjectId: string, modality: Modality) {
    if (!subjectId) return;
    setLoadingDetail(true);
    setFeedback(null);
    setDirty(false);

    const pc = programCourseMap.get(modality);
    const defaultReceiver: ReceiverType =
      pc?.receiver_type ?? (modality.startsWith('SSA') ? 'hp' : 'teacher');

    let { data: cData } = await admDb()
      .from('courses')
      .select('*')
      .eq('subject_id', subjectId)
      .eq('modality', modality)
      .maybeSingle();

    if (!cData) {
      const { data: created } = await admDb()
        .from('courses')
        .insert({
          subject_id: subjectId,
          modality,
          enrollment_fee: 500,
          monthly_fee: 350,
          max_discount_pct: 20,
          receiver_type: defaultReceiver,
        })
        .select('*')
        .single();
      cData = created;
    }

    if (!cData) {
      setLoadingDetail(false);
      return;
    }
    setCourse(cData as Course);

    const [ctRes, clsRes] = await Promise.all([
      admDb().from('course_teachers').select('teacher_id').eq('course_id', cData.id),
      admDb().from('classes').select('*').eq('course_id', cData.id).order('code'),
    ]);

    setLinkedTeacherIds((ctRes.data ?? []).map((r) => r.teacher_id));

    const clsList = (clsRes.data ?? []) as ClassItem[];
    if (clsList.length > 0) {
      const { data: schData } = await admDb()
        .from('class_schedules')
        .select('*')
        .in(
          'class_id',
          clsList.map((c) => c.id)
        )
        .order('day_of_week')
        .order('start_time');

      const schList = (schData ?? []) as ClassSchedule[];
      setClasses(
        clsList.map((c) => ({
          ...c,
          schedules: schList.filter((s) => s.class_id === c.id),
        }))
      );
    } else {
      setClasses([]);
    }
    setLoadingDetail(false);
  }

  useEffect(() => {
    if (selectedSubjectId && activeModality) {
      loadCourseDetails(selectedSubjectId, activeModality);
    }
  }, [selectedSubjectId, activeModality]);

  async function handleCreateSubject(e: FormEvent) {
    e.preventDefault();
    const code = newSubCode.trim().toUpperCase().slice(0, 6);
    const name = newSubName.trim();
    if (!code || !name) return;

    try {
      const { data: sub, error } = await admDb()
        .from('subjects')
        .insert({ code, name, color: newSubColor, position: subjects.length + 1 })
        .select('*')
        .single();
      if (error) throw error;

      // Cria cursos padrão para todos os Cursos Dinâmicos ativos
      if (programCourses.length > 0) {
        await admDb().from('courses').insert(
          programCourses.map((pc) => ({
            subject_id: sub.id,
            modality: pc.code,
            enrollment_fee: 500,
            monthly_fee: 350,
            max_discount_pct: 20,
            receiver_type: pc.receiver_type,
          }))
        );
      }

      setSubjects((prev) => [...prev, sub as Subject]);
      setSummaryMap((prev) => ({
        ...prev,
        [sub.id]: { classCount: 0, activeModalities: [], classCodes: [] },
      }));
      setNewSubCode('');
      setNewSubName('');
      setNewSubjectOpen(false);
      setSelectedSubjectId(sub.id);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao criar matéria.',
      });
    }
  }

  async function handleDeleteSubject(sub: Subject) {
    setFeedback(null);
    // Verifica integridade: matrículas ou itens de parcela vinculados a esta matéria
    const { data: subCourses } = await admDb()
      .from('courses')
      .select('id')
      .eq('subject_id', sub.id);
    const courseIds = (subCourses ?? []).map((c) => c.id);

    let enrollmentCount = 0;
    if (courseIds.length > 0) {
      const { count } = await admDb()
        .from('enrollments')
        .select('id', { count: 'exact', head: true })
        .in('course_id', courseIds);
      enrollmentCount = count ?? 0;
    }

    const { count: itemCount } = await admDb()
      .from('installment_items')
      .select('id', { count: 'exact', head: true })
      .eq('subject_id', sub.id);

    if (enrollmentCount > 0 || (itemCount ?? 0) > 0) {
      const confirmArchive = window.confirm(
        `A matéria "${sub.name}" já possui histórico (${enrollmentCount} matrícula(s)). Para manter a integridade financeira e das atas, ela será ARQUIVADA (oculta para novos cadastros). Deseja arquivar?`
      );
      if (!confirmArchive) return;

      const { error } = await admDb()
        .from('subjects')
        .update({ active: false })
        .eq('id', sub.id);
      if (error) {
        setFeedback({ type: 'err', text: error.message });
        return;
      }
      setSubjects((prev) => prev.filter((s) => s.id !== sub.id));
      if (selectedSubjectId === sub.id) setSelectedSubjectId(null);
      setFeedback({ type: 'ok', text: `Matéria "${sub.name}" arquivada com segurança.` });
      return;
    }

    const confirmDelete = window.confirm(
      `Excluir definitivamente a matéria "${sub.name}" (${sub.code}) e suas turmas sem matrículas?`
    );
    if (!confirmDelete) return;

    // Remove cursos (que cascateiam classes/schedules/course_teachers) e depois a matéria
    if (courseIds.length > 0) {
      const { error: crsDelErr } = await admDb().from('courses').delete().in('id', courseIds);
      if (crsDelErr) {
        setFeedback({ type: 'err', text: crsDelErr.message });
        return;
      }
    }
    const { error: subDelErr } = await admDb().from('subjects').delete().eq('id', sub.id);
    if (subDelErr) {
      setFeedback({ type: 'err', text: subDelErr.message });
      return;
    }

    setSubjects((prev) => prev.filter((s) => s.id !== sub.id));
    if (selectedSubjectId === sub.id) setSelectedSubjectId(null);
    setFeedback({ type: 'ok', text: `Matéria "${sub.name}" excluída definitivamente.` });
  }

  async function handleAddTeacher(teacherId: string) {
    if (!course || !teacherId || linkedTeacherIds.includes(teacherId)) return;
    await admDb().from('course_teachers').insert({ course_id: course.id, teacher_id: teacherId });
    setLinkedTeacherIds((prev) => [...prev, teacherId]);
  }

  async function handleRemoveTeacher(teacherId: string) {
    if (!course) return;
    await admDb()
      .from('course_teachers')
      .delete()
      .eq('course_id', course.id)
      .eq('teacher_id', teacherId);
    setLinkedTeacherIds((prev) => prev.filter((id) => id !== teacherId));
  }

  async function handleAddClass() {
    if (!course || !newClassCode.trim()) return;
    const code = newClassCode.trim().toUpperCase();
    const name = newClassName.trim() || code;

    const { error } = await admDb().from('classes').insert({
      course_id: course.id,
      code,
      name,
      format: newClassFormat,
      teacher_id: newClassTeacherId || linkedTeacherIds[0] || null,
    });
    if (error) {
      setFeedback({ type: 'err', text: error.message });
      return;
    }
    setNewClassCode('');
    setNewClassName('');
    if (selectedSubjectId) {
      await loadCourseDetails(selectedSubjectId, activeModality);
      await loadBase();
    }
  }

  async function handleDeleteClass(classId: string) {
    if (!window.confirm('Remover esta turma e seus horários?')) return;
    await admDb().from('classes').delete().eq('id', classId);
    if (selectedSubjectId) {
      await loadCourseDetails(selectedSubjectId, activeModality);
      await loadBase();
    }
  }

  async function handleAddSchedule(classId: string) {
    const draft = scheduleDraft[classId] || { day: 1, start: '14:00', end: '16:00' };
    if (draft.end <= draft.start) {
      setFeedback({ type: 'err', text: 'Horário final deve ser maior que o inicial.' });
      return;
    }
    const { error } = await admDb().from('class_schedules').insert({
      class_id: classId,
      day_of_week: draft.day,
      start_time: draft.start,
      end_time: draft.end,
    });
    if (error) {
      setFeedback({ type: 'err', text: error.message });
      return;
    }
    if (selectedSubjectId) {
      await loadCourseDetails(selectedSubjectId, activeModality);
    }
  }

  async function handleDeleteSchedule(scheduleId: string) {
    await admDb().from('class_schedules').delete().eq('id', scheduleId);
    if (selectedSubjectId) {
      await loadCourseDetails(selectedSubjectId, activeModality);
    }
  }

  async function saveCourseParams(): Promise<boolean> {
    if (!course) return true;
    setSaving(true);
    setFeedback(null);
    const { error } = await admDb()
      .from('courses')
      .update({
        enrollment_fee: Number(course.enrollment_fee) || 0,
        monthly_fee: Number(course.monthly_fee) || 0,
        max_discount_pct: Number(course.max_discount_pct) || 0,
        receiver_type: course.receiver_type,
        payout_recipient_teacher_id: course.payout_recipient_teacher_id || null,
      })
      .eq('id', course.id);
    setSaving(false);

    if (error) {
      setFeedback({ type: 'err', text: error.message });
      return false;
    }
    setDirty(false);
    setFeedback({ type: 'ok', text: 'Parâmetros do curso salvos com sucesso!' });
    return true;
  }

  useEffect(() => {
    registerSaveHandler?.(selectedSubjectId ? saveCourseParams : null);
    return () => registerSaveHandler?.(null);
  });

  const filteredSubjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return subjects;
    return subjects.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.code.toLowerCase().includes(q) ||
        (summaryMap[s.id]?.classCodes ?? []).some((c) => c.toLowerCase().includes(q))
    );
  }, [subjects, search, summaryMap]);

  const currentSubject = subjects.find((s) => s.id === selectedSubjectId) ?? null;

  const linkedTeachers = useMemo(
    () => teachers.filter((t) => linkedTeacherIds.includes(t.id)),
    [teachers, linkedTeacherIds]
  );

  // Regra inteligente: 1 professor vinculado -> auto-preenche e bloqueia; 2+ -> libera só os vinculados
  useEffect(() => {
    if (linkedTeachers.length === 1) {
      setNewClassTeacherId(linkedTeachers[0].id);
    } else if (linkedTeachers.length === 0) {
      setNewClassTeacherId('');
    } else if (!linkedTeachers.some((t) => t.id === newClassTeacherId)) {
      setNewClassTeacherId('');
    }
  }, [linkedTeachers]);

  function getCourseLabel(code: string) {
    return programCourseMap.get(code)?.short_name || MODALITY_LABELS[code] || code;
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-[#5a6577] gap-2 text-sm">
        <Loader2 className="h-5 w-5 animate-spin text-[#012d63]" />
        Carregando matérias e turmas...
      </div>
    );
  }

  // =========================================================================
  // VISÃO 1: LISTA PRÉVIA DE MATÉRIAS E TURMAS (padrão Cadastro de Alunos)
  // =========================================================================
  if (!selectedSubjectId || !currentSubject) {
    return (
      <div className="space-y-4 animate-view-in">
        {/* Barra de busca + Nova Matéria */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-[#8a94a6] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar matéria, sigla ou código de turma..."
              className="w-full rounded-xl border border-[#d0d9e6] bg-white pl-9 pr-3 py-2.5 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => setNewSubjectOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#eb5b29] hover:bg-[#d44d1f] text-white px-4 py-2.5 text-xs font-bold transition-colors cursor-pointer shrink-0"
          >
            <Plus className="h-4 w-4" />
            Nova Matéria
          </button>
        </div>

        {/* Dica de organização (Cursos em Configurações) */}
        <div className="rounded-xl border border-[#d8e0ec] bg-white px-3.5 py-2.5 text-xs text-[#5a6577] flex items-center justify-between gap-2">
          <span>
            Cursos ativos:{' '}
            <strong className="text-[#012d63]">
              {programCourses.map((pc) => pc.short_name).join(' • ')}
            </strong>
          </span>
          <span className="text-[11px] text-[#8a94a6] hidden sm:inline">
            Gerencie cursos em Configurações
          </span>
        </div>

        {feedback && (
          <div
            className={`rounded-xl px-3.5 py-2.5 text-xs font-medium flex items-center gap-2 ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border border-emerald-200 text-emerald-700'
                : 'bg-red-50 border border-red-200 text-red-700'
            }`}
          >
            {feedback.type === 'ok' && <CheckCircle2 className="h-4 w-4 shrink-0" />}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Lista de Matérias */}
        <div className="space-y-2.5">
          {filteredSubjects.length === 0 ? (
            <div className="hp-card p-8 text-center text-xs text-[#8a94a6]">
              Nenhuma matéria encontrada.
            </div>
          ) : (
            filteredSubjects.map((sub) => {
              const info = summaryMap[sub.id] || {
                classCount: 0,
                activeModalities: [],
                classCodes: [],
              };
              return (
                <div
                  key={sub.id}
                  className="hp-card px-4 py-3.5 flex items-center justify-between gap-3 hover:border-[#012d63]/50 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setFeedback(null);
                      setSelectedSubjectId(sub.id);
                    }}
                    className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer"
                  >
                    <div
                      className="h-10 w-10 rounded-xl flex items-center justify-center text-white text-xs font-extrabold shrink-0"
                      style={{ backgroundColor: sub.color }}
                    >
                      {sub.code}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-bold text-[#012d63] truncate">{sub.name}</p>
                        <span className="rounded-full bg-[#f6f7f9] border border-[#d8e0ec] px-2 py-0.5 text-[10px] font-bold text-[#5a6577]">
                          {info.classCount} {info.classCount === 1 ? 'turma' : 'turmas'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap mt-1">
                        {info.activeModalities.length > 0 ? (
                          info.activeModalities.map((mod) => (
                            <span
                              key={mod}
                              className="rounded-md bg-[#012d63]/8 px-1.5 py-0.5 text-[10px] font-bold text-[#012d63]"
                            >
                              {getCourseLabel(mod)}
                            </span>
                          ))
                        ) : (
                          <span className="text-[11px] text-[#8a94a6]">
                            Sem turmas cadastradas ainda — clique para configurar
                          </span>
                        )}
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setFeedback(null);
                        setSelectedSubjectId(sub.id);
                      }}
                      className="rounded-xl border border-[#d0d9e6] bg-[#f6f7f9] hover:bg-[#012d63] hover:text-white hover:border-[#012d63] px-3 py-1.5 text-xs font-bold text-[#012d63] transition-colors cursor-pointer"
                    >
                      Gerenciar
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSubject(sub)}
                      title="Excluir ou arquivar matéria"
                      className="p-2 rounded-xl text-[#8a94a6] hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Modal Nova Matéria */}
        <AppModal
          open={newSubjectOpen}
          onClose={() => setNewSubjectOpen(false)}
          maxWidthClass="max-w-md"
        >
          <form onSubmit={handleCreateSubject} className="p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#012d63] flex items-center gap-2">
                  <BookOpen className="h-4 w-4 text-[#eb5b29]" />
                  Nova Matéria / Disciplina
                </h3>
                <button
                  type="button"
                  onClick={() => setNewSubjectOpen(false)}
                  className="p-1 text-[#8a94a6] hover:text-[#012d63] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold uppercase text-[#5a6577] mb-1">
                    Sigla
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={6}
                    value={newSubCode}
                    onChange={(e) => setNewSubCode(e.target.value.toUpperCase())}
                    placeholder="EX: ING"
                    className="w-full rounded-xl border border-[#d0d9e6] px-3 py-2 text-sm uppercase font-bold"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-[11px] font-semibold uppercase text-[#5a6577] mb-1">
                    Nome da Matéria
                  </label>
                  <input
                    type="text"
                    required
                    value={newSubName}
                    onChange={(e) => setNewSubName(e.target.value)}
                    placeholder="Ex: Inglês, Redação..."
                    className="w-full rounded-xl border border-[#d0d9e6] px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-[#5a6577]">Cor de identificação</label>
                <input
                  type="color"
                  value={newSubColor}
                  onChange={(e) => setNewSubColor(e.target.value)}
                  className="h-8 w-12 rounded-lg border border-[#d0d9e6] cursor-pointer"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-[#e5e9f0]">
                <button
                  type="button"
                  onClick={() => setNewSubjectOpen(false)}
                  className="rounded-xl border border-[#d0d9e6] px-4 py-2 text-xs font-bold text-[#5a6577] cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-[#eb5b29] hover:bg-[#d44d1f] text-white px-4 py-2 text-xs font-bold cursor-pointer"
                >
                  Criar Matéria
                </button>
              </div>
            </form>
        </AppModal>
      </div>
    );
  }

  // =========================================================================
  // VISÃO 2: DETALHE DA MATÉRIA (Abas Dinâmicas de Cursos + Turmas/Horários)
  // =========================================================================
  return (
    <div className="space-y-4 animate-view-in">
      {/* Cabeçalho com voltar */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => {
            setDirty(false);
            setSelectedSubjectId(null);
          }}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#d0d9e6] bg-white hover:bg-[#f6f7f9] px-3 py-2 text-xs font-bold text-[#012d63] transition-colors cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
          Lista de Matérias
        </button>

        <div className="flex items-center gap-2 min-w-0">
          <span
            className="h-7 px-2.5 rounded-lg text-white text-xs font-extrabold inline-flex items-center"
            style={{ backgroundColor: currentSubject.color }}
          >
            {currentSubject.code}
          </span>
          <h3 className="text-sm font-bold text-[#012d63] truncate">{currentSubject.name}</h3>
        </div>
      </div>

      {/* Abas Dinâmicas dos Cursos (sem Particular) */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
        {programCourses.map((pc) => {
          const active = activeModality === pc.code;
          return (
            <button
              key={pc.code}
              type="button"
              onClick={() => setActiveModality(pc.code)}
              className={`rounded-xl px-3.5 py-2 text-xs font-bold whitespace-nowrap border transition-colors cursor-pointer ${
                active
                  ? 'bg-[#012d63] text-white border-[#012d63]'
                  : 'bg-white text-[#5a6577] border-[#d0d9e6] hover:border-[#012d63]/40'
              }`}
            >
              {pc.name}
            </button>
          );
        })}
      </div>

      {loadingDetail || !course ? (
        <div className="hp-card p-10 flex items-center justify-center gap-2 text-xs text-[#5a6577]">
          <Loader2 className="h-4 w-4 animate-spin text-[#012d63]" />
          Carregando detalhes de {getCourseLabel(activeModality)}...
        </div>
      ) : (
        <>
          {/* Parâmetros Financeiros do Curso */}
          <section className="hp-card overflow-hidden">
            <div className="hp-card-header">
              <span className="text-xs font-bold uppercase tracking-wider text-[#012d63]">
                Valores e Recebimento — {currentSubject.name} ({getCourseLabel(activeModality)})
              </span>
            </div>
            <div className="p-4 space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold uppercase text-[#5a6577] mb-1">
                    Taxa Matrícula
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={course.enrollment_fee}
                    onChange={(e) => {
                      setCourse({ ...course, enrollment_fee: Number(e.target.value) });
                      setDirty(true);
                    }}
                    className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-sm font-semibold text-[#0f1f38]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase text-[#5a6577] mb-1">
                    Mensalidade (1 mat.)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={course.monthly_fee}
                    onChange={(e) => {
                      setCourse({ ...course, monthly_fee: Number(e.target.value) });
                      setDirty(true);
                    }}
                    className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-sm font-semibold text-[#0f1f38]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase text-[#5a6577] mb-1">
                    Desc. Máximo (%)
                  </label>
                  <input
                    type="number"
                    step="5"
                    min="0"
                    max="100"
                    value={course.max_discount_pct}
                    onChange={(e) => {
                      setCourse({ ...course, max_discount_pct: Number(e.target.value) });
                      setDirty(true);
                    }}
                    className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-sm font-semibold text-[#0f1f38]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase text-[#5a6577] mb-1">
                    Recebedor
                  </label>
                  <select
                    value={course.receiver_type}
                    onChange={(e) => {
                      setCourse({ ...course, receiver_type: e.target.value as ReceiverType });
                      setDirty(true);
                    }}
                    className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs font-bold text-[#012d63]"
                  >
                    <option value="hp">Caixa HP (Gateway)</option>
                    <option value="teacher">Pix Professor</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase text-[#5a6577] mb-1">
                  Professor Titular / Recebedor de PIX ou Repasse
                </label>
                <select
                  value={course.payout_recipient_teacher_id || ''}
                  onChange={(e) => {
                    setCourse({
                      ...course,
                      payout_recipient_teacher_id: e.target.value || null,
                    });
                    setDirty(true);
                  }}
                  className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs font-semibold text-[#0f1f38]"
                >
                  <option value="">— Selecionar professor titular —</option>
                  {teachers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.full_name}
                    </option>
                  ))}
                </select>
              </div>

              {feedback && (
                <div
                  className={`rounded-xl px-3 py-2 text-xs font-medium flex items-center gap-2 ${
                    feedback.type === 'ok'
                      ? 'bg-emerald-50 border border-emerald-200 text-emerald-700'
                      : 'bg-red-50 border border-red-200 text-red-700'
                  }`}
                >
                  {feedback.type === 'ok' && <CheckCircle2 className="h-4 w-4 shrink-0" />}
                  <span>{feedback.text}</span>
                </div>
              )}

              <button
                type="button"
                disabled={saving}
                onClick={() => saveCourseParams()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#eb5b29] hover:bg-[#d44d1f] text-white px-4 py-2 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                Salvar Parâmetros
              </button>
            </div>
          </section>

          {/* Professores Vinculados */}
          <section className="hp-card overflow-hidden">
            <div className="hp-card-header">
              <span className="text-xs font-bold uppercase tracking-wider text-[#012d63]">
                Professores Vinculados
              </span>
            </div>
            <div className="p-4 space-y-3">
              <div className="flex flex-wrap gap-2">
                {linkedTeacherIds.length === 0 ? (
                  <span className="text-xs text-[#8a94a6]">Nenhum professor vinculado ainda.</span>
                ) : (
                  linkedTeacherIds.map((tid) => {
                    const t = teachers.find((x) => x.id === tid);
                    return (
                      <span
                        key={tid}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#f6f7f9] border border-[#d0d9e6] px-3 py-1 text-xs font-semibold text-[#012d63]"
                      >
                        {t?.full_name || 'Professor'}
                        <button
                          type="button"
                          onClick={() => handleRemoveTeacher(tid)}
                          className="text-[#8a94a6] hover:text-red-600 cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    );
                  })
                )}
              </div>

              <div className="flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-[#8a94a6] shrink-0" />
                <select
                  defaultValue=""
                  onChange={(e) => {
                    if (e.target.value) {
                      handleAddTeacher(e.target.value);
                      e.target.value = '';
                    }
                  }}
                  className="flex-1 rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs font-semibold text-[#0f1f38]"
                >
                  <option value="">+ Vincular professor a esta matéria/curso...</option>
                  {teachers
                    .filter((t) => !linkedTeacherIds.includes(t.id))
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.full_name}
                      </option>
                    ))}
                </select>
              </div>
            </div>
          </section>

          {/* Turmas & Horários */}
          <section className="hp-card overflow-hidden">
            <div className="hp-card-header">
              <span className="text-xs font-bold uppercase tracking-wider text-[#012d63] flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5 text-[#eb5b29]" />
                Turmas & Horários Fixos (alimentam Calendário e Ata)
              </span>
            </div>
            <div className="p-4 space-y-4">
              {/* Nova Turma — layout responsivo sem corte + regra inteligente de professor */}
              <div className="space-y-2.5 p-3.5 rounded-xl bg-[#f6f7f9] border border-[#d8e0ec]">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={newClassCode}
                    onChange={(e) => setNewClassCode(e.target.value.toUpperCase())}
                    placeholder="Código da turma (ex: QUI-1)"
                    className="min-w-0 rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs font-bold uppercase focus:border-[#012d63] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={newClassName}
                    onChange={(e) => setNewClassName(e.target.value)}
                    placeholder="Descrição (opcional)"
                    className="min-w-0 rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs focus:border-[#012d63] focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-[1fr_130px_auto] gap-2 items-center">
                  <select
                    value={newClassTeacherId}
                    disabled={linkedTeachers.length <= 1}
                    onChange={(e) => setNewClassTeacherId(e.target.value)}
                    title={
                      linkedTeachers.length === 1
                        ? 'Professor único vinculado preenchido automaticamente'
                        : linkedTeachers.length === 0
                          ? 'Vincule ao menos um professor na seção acima'
                          : 'Selecione entre os professores vinculados a esta matéria'
                    }
                    className={`min-w-0 w-full rounded-xl border border-[#d0d9e6] px-2.5 py-2 text-xs font-semibold ${
                      linkedTeachers.length <= 1
                        ? 'bg-[#eef1f5] text-[#5a6577] cursor-not-allowed'
                        : 'bg-white text-[#012d63] focus:border-[#012d63] focus:outline-none'
                    }`}
                  >
                    {linkedTeachers.length === 0 && (
                      <option value="">Vincule um professor acima primeiro</option>
                    )}
                    {linkedTeachers.length > 1 && (
                      <option value="">Selecionar professor vinculado...</option>
                    )}
                    {linkedTeachers.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.full_name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={newClassFormat}
                    onChange={(e) => setNewClassFormat(e.target.value as ClassFormat)}
                    className="min-w-0 w-full rounded-xl border border-[#d0d9e6] bg-white px-2.5 py-2 text-xs font-medium text-[#0f1f38]"
                  >
                    <option value="presencial">Presencial</option>
                    <option value="online">Online</option>
                    <option value="hibrido">Híbrido</option>
                  </select>
                  <button
                    type="button"
                    onClick={handleAddClass}
                    disabled={!newClassCode.trim()}
                    className="rounded-xl bg-[#012d63] hover:bg-[#001f47] disabled:opacity-40 text-white px-4 py-2 text-xs font-bold cursor-pointer whitespace-nowrap transition-colors"
                  >
                    + Turma
                  </button>
                </div>
              </div>

              {/* Lista de Turmas */}
              {classes.length === 0 ? (
                <p className="text-xs text-[#8a94a6] text-center py-4">
                  Nenhuma turma cadastrada para {currentSubject.name} — {getCourseLabel(activeModality)}.
                </p>
              ) : (
                <div className="space-y-3">
                  {classes.map((cls) => {
                    const clsTeacher = teachers.find((t) => t.id === cls.teacher_id);
                    const draft = scheduleDraft[cls.id] || {
                      day: 1,
                      start: '14:00',
                      end: '16:00',
                    };
                    return (
                      <div
                        key={cls.id}
                        className="rounded-xl border border-[#d8e0ec] bg-white p-3.5 space-y-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <p className="text-xs font-extrabold text-[#012d63]">
                              {cls.code}{' '}
                              {cls.name !== cls.code && (
                                <span className="font-semibold text-[#5a6577]">— {cls.name}</span>
                              )}
                            </p>
                            <p className="text-[11px] text-[#5a6577]">
                              {clsTeacher ? `Prof. ${clsTeacher.full_name}` : 'Sem professor'} •{' '}
                              {cls.format}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleDeleteClass(cls.id)}
                            className="p-1.5 rounded-lg text-[#8a94a6] hover:text-red-600 hover:bg-red-50 cursor-pointer"
                            title="Excluir turma"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        {/* Horários cadastrados */}
                        <div className="flex flex-wrap gap-1.5">
                          {cls.schedules.map((sch) => {
                            const dayObj = DAYS_OF_WEEK.find((d) => d.value === sch.day_of_week);
                            return (
                              <span
                                key={sch.id}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-[#f6f7f9] border border-[#d8e0ec] px-2.5 py-1 text-[11px] font-semibold text-[#0f1f38]"
                              >
                                <Clock className="h-3 w-3 text-[#eb5b29]" />
                                {dayObj?.short} {sch.start_time.slice(0, 5)}–{sch.end_time.slice(0, 5)}
                                <button
                                  type="button"
                                  onClick={() => handleDeleteSchedule(sch.id)}
                                  className="text-[#8a94a6] hover:text-red-600 cursor-pointer"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </span>
                            );
                          })}
                        </div>

                        {/* Adicionar horário */}
                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#edf1f6]">
                          <select
                            value={draft.day}
                            onChange={(e) =>
                              setScheduleDraft((prev) => ({
                                ...prev,
                                [cls.id]: { ...draft, day: Number(e.target.value) },
                              }))
                            }
                            className="rounded-lg border border-[#d0d9e6] bg-[#f6f7f9] px-2.5 py-1.5 text-xs font-semibold text-[#012d63]"
                          >
                            {DAYS_OF_WEEK.map((d) => (
                              <option key={d.value} value={d.value}>
                                {d.label}
                              </option>
                            ))}
                          </select>
                          <input
                            type="time"
                            value={draft.start}
                            onChange={(e) =>
                              setScheduleDraft((prev) => ({
                                ...prev,
                                [cls.id]: { ...draft, start: e.target.value },
                              }))
                            }
                            className="rounded-lg border border-[#d0d9e6] bg-[#f6f7f9] px-2 py-1.5 text-xs"
                          />
                          <span className="text-xs text-[#8a94a6]">até</span>
                          <input
                            type="time"
                            value={draft.end}
                            onChange={(e) =>
                              setScheduleDraft((prev) => ({
                                ...prev,
                                [cls.id]: { ...draft, end: e.target.value },
                              }))
                            }
                            className="rounded-lg border border-[#d0d9e6] bg-[#f6f7f9] px-2 py-1.5 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => handleAddSchedule(cls.id)}
                            className="rounded-lg bg-[#012d63] hover:bg-[#001f47] text-white px-3 py-1.5 text-xs font-bold cursor-pointer"
                          >
                            + Horário
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
