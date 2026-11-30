import { useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Clock,
  Loader2,
  Lock,
  Plus,
  Save,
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
  ReceiverType,
  Subject,
  Teacher,
} from '../types/database.types';
import { DAYS_OF_WEEK, MODALITY_LABELS } from '../utils/format';

const MODALITIES: Modality[] = ['ENEM', 'SSA_1', 'SSA_2', 'SSA_3', 'PARTICULAR'];

export function CoursesView() {
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('');
  const [activeModality, setActiveModality] = useState<Modality>('ENEM');

  const [course, setCourse] = useState<Course | null>(null);
  const [linkedTeacherIds, setLinkedTeacherIds] = useState<string[]>([]);
  const [classes, setClasses] = useState<Array<ClassItem & { schedules: ClassSchedule[] }>>([]);

  const [loading, setLoading] = useState(true);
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
    let active = true;
    async function loadBase() {
      setLoading(true);
      const [subRes, teachRes] = await Promise.all([
        admDb().from('subjects').select('*').eq('active', true).order('position'),
        admDb().from('teachers').select('*').eq('active', true).order('full_name'),
      ]);
      if (!active) return;
      const subs = (subRes.data ?? []) as Subject[];
      setSubjects(subs);
      setTeachers((teachRes.data ?? []) as Teacher[]);
      if (subs.length > 0 && !selectedSubjectId) {
        setSelectedSubjectId(subs[0].id);
      }
      setLoading(false);
    }
    loadBase();
    return () => {
      active = false;
    };
  }, []);

  async function loadCourseDetails(subjectId: string, modality: Modality) {
    if (!subjectId) return;
    setFeedback(null);

    // Garante existência do curso (subject x modality)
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
          receiver_type: modality.startsWith('SSA') ? 'hp' : 'teacher',
        })
        .select('*')
        .single();
      cData = created;
    }

    if (!cData) return;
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
  }

  useEffect(() => {
    if (selectedSubjectId) {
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

      // Cria cursos padrão e combos para a nova matéria
      await admDb().from('courses').insert(
        MODALITIES.map((mod) => ({
          subject_id: sub.id,
          modality: mod,
          enrollment_fee: 500,
          monthly_fee: 350,
          max_discount_pct: 20,
          receiver_type: mod.startsWith('SSA') ? 'hp' : 'teacher',
        }))
      );

      setSubjects((prev) => [...prev, sub as Subject]);
      setSelectedSubjectId(sub.id);
      setNewSubCode('');
      setNewSubName('');
      setNewSubjectOpen(false);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao criar matéria.',
      });
    }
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
    await loadCourseDetails(selectedSubjectId, activeModality);
  }

  async function handleDeleteClass(classId: string) {
    await admDb().from('classes').delete().eq('id', classId);
    await loadCourseDetails(selectedSubjectId, activeModality);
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
    await loadCourseDetails(selectedSubjectId, activeModality);
  }

  async function handleDeleteSchedule(scheduleId: string) {
    await admDb().from('class_schedules').delete().eq('id', scheduleId);
    await loadCourseDetails(selectedSubjectId, activeModality);
  }

  async function handleSaveCourse(e: FormEvent) {
    e.preventDefault();
    if (!course) return;
    setSaving(true);
    setFeedback(null);

    try {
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
      if (error) throw error;
      setFeedback({ type: 'ok', text: `Modalidade ${MODALITY_LABELS[activeModality]} salva!` });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao salvar modalidade.',
      });
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-sm text-[#5a6577] gap-2">
        <Loader2 className="h-5 w-5 animate-spin text-[#012d63]" />
        Carregando cursos e matérias...
      </div>
    );
  }

  const isSsa = activeModality.startsWith('SSA');
  const linkedTeachers = teachers.filter((t) => linkedTeacherIds.includes(t.id));
  const availableTeachers = teachers.filter((t) => !linkedTeacherIds.includes(t.id));

  return (
    <div className="space-y-5">
      {/* Seletor de Matéria + Nova Matéria */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
        <select
          value={selectedSubjectId}
          onChange={(e) => setSelectedSubjectId(e.target.value)}
          className="flex-1 rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-3.5 py-2.5 text-sm font-bold text-[#012d63] focus:border-[#012d63] focus:bg-white focus:outline-none"
        >
          {subjects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({s.code})
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={() => setNewSubjectOpen(true)}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#012d63] text-[#012d63] hover:bg-[#012d63] hover:text-white px-3.5 py-2.5 text-xs font-bold uppercase transition-colors cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          Nova Matéria
        </button>
      </div>

      {/* Abas de Modalidade */}
      <div className="flex flex-wrap gap-1.5 p-1 rounded-2xl bg-[#f6f7f9] border border-[#e5e9f0]">
        {MODALITIES.map((mod) => (
          <button
            key={mod}
            type="button"
            onClick={() => setActiveModality(mod)}
            className={`flex-1 min-w-[76px] rounded-xl px-3 py-2 text-xs font-bold transition-all cursor-pointer ${
              activeModality === mod
                ? 'bg-[#012d63] text-white shadow-xs'
                : 'text-[#5a6577] hover:text-[#012d63]'
            }`}
          >
            {MODALITY_LABELS[mod]}
          </button>
        ))}
      </div>

      {course && (
        <form onSubmit={handleSaveCourse} className="space-y-5">
          {/* Professores vinculados */}
          <section className="rounded-2xl border border-[#e5e9f0] bg-[#f6f7f9]/50 p-4 space-y-3">
            <p className="text-xs font-bold uppercase tracking-wider text-[#012d63]">
              Professores Vinculados
            </p>

            <div className="flex flex-wrap gap-2">
              {linkedTeachers.map((t) => (
                <span
                  key={t.id}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white border border-[#e5e9f0] pl-3 pr-2 py-1 text-xs font-semibold text-[#0f1f38]"
                >
                  {t.full_name}
                  <button
                    type="button"
                    onClick={() => handleRemoveTeacher(t.id)}
                    className="text-[#8a94a6] hover:text-red-600 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ))}

              {availableTeachers.length > 0 && (
                <div className="inline-flex items-center gap-1">
                  <UserPlus className="h-3.5 w-3.5 text-[#eb5b29]" />
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) {
                        handleAddTeacher(e.target.value);
                        e.target.value = '';
                      }
                    }}
                    className="rounded-full border border-dashed border-[#012d63]/40 bg-white px-3 py-1 text-xs font-semibold text-[#012d63] cursor-pointer"
                  >
                    <option value="">+ Adicionar professor</option>
                    {availableTeachers.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.full_name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Quando SSA tem 2+ professores: define quem recebe o repasse integral */}
            {isSsa && linkedTeachers.length > 1 && (
              <div className="pt-2 border-t border-[#e5e9f0]">
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                  Professor recebedor do repasse SSA (ele distribui aos demais)
                </label>
                <select
                  value={course.payout_recipient_teacher_id || ''}
                  onChange={(e) =>
                    setCourse({ ...course, payout_recipient_teacher_id: e.target.value || null })
                  }
                  className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-xs font-semibold text-[#0f1f38]"
                >
                  <option value="">Selecione o recebedor principal</option>
                  {linkedTeachers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.full_name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </section>

          {/* Turmas e Horários Estruturados */}
          <section className="rounded-2xl border border-[#e5e9f0] bg-[#f6f7f9]/50 p-4 space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#012d63]">
              <Clock className="h-4 w-4 text-[#eb5b29]" />
              Turmas e Horários ({MODALITY_LABELS[activeModality]})
            </div>

            {activeModality === 'PARTICULAR' ? (
              <p className="text-xs italic text-[#5a6577] bg-white rounded-xl border border-[#e5e9f0] px-3.5 py-3">
                Horários de aulas particulares são agendados sob demanda diretamente no Calendário
                ou pelo Assistente Conversacional.
              </p>
            ) : (
              <>
                <div className="space-y-2.5">
                  {classes.map((cls) => {
                    const draft = scheduleDraft[cls.id] || {
                      day: 1,
                      start: '14:00',
                      end: '16:00',
                    };
                    return (
                      <div
                        key={cls.id}
                        className="rounded-xl bg-white border border-[#e5e9f0] p-3 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <span className="inline-block rounded-md bg-[#012d63] text-white px-2 py-0.5 text-[11px] font-bold mr-2">
                              {cls.code}
                            </span>
                            <span className="text-xs font-semibold text-[#0f1f38]">{cls.name}</span>
                            <span className="ml-2 text-[10px] uppercase font-semibold text-[#8a94a6]">
                              ({cls.format})
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleDeleteClass(cls.id)}
                            className="p-1 text-[#8a94a6] hover:text-red-600 cursor-pointer"
                            title="Remover turma"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>

                        {/* Horários da turma */}
                        <div className="flex flex-wrap gap-1.5">
                          {cls.schedules.map((sch) => {
                            const dayLabel =
                              DAYS_OF_WEEK.find((d) => d.value === sch.day_of_week)?.short ?? '';
                            return (
                              <span
                                key={sch.id}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#f6f7f9] border border-[#e5e9f0] px-2 py-1 text-[11px] font-semibold text-[#0f1f38]"
                              >
                                {dayLabel} {sch.start_time.slice(0, 5)}–{sch.end_time.slice(0, 5)}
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
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <select
                            value={draft.day}
                            onChange={(e) =>
                              setScheduleDraft((p) => ({
                                ...p,
                                [cls.id]: { ...draft, day: Number(e.target.value) },
                              }))
                            }
                            className="rounded-lg border border-[#e5e9f0] bg-[#f6f7f9] px-2 py-1 text-xs font-medium"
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
                              setScheduleDraft((p) => ({
                                ...p,
                                [cls.id]: { ...draft, start: e.target.value },
                              }))
                            }
                            className="rounded-lg border border-[#e5e9f0] bg-[#f6f7f9] px-2 py-1 text-xs"
                          />
                          <span className="text-xs text-[#8a94a6]">às</span>
                          <input
                            type="time"
                            value={draft.end}
                            onChange={(e) =>
                              setScheduleDraft((p) => ({
                                ...p,
                                [cls.id]: { ...draft, end: e.target.value },
                              }))
                            }
                            className="rounded-lg border border-[#e5e9f0] bg-[#f6f7f9] px-2 py-1 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => handleAddSchedule(cls.id)}
                            className="rounded-lg bg-[#012d63]/10 hover:bg-[#012d63] hover:text-white text-[#012d63] px-2.5 py-1 text-[11px] font-bold transition-colors cursor-pointer"
                          >
                            + Horário
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Criar nova turma */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-[#e5e9f0]">
                  <input
                    type="text"
                    placeholder="Código (ex: QUI1)"
                    value={newClassCode}
                    onChange={(e) => setNewClassCode(e.target.value)}
                    className="rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-xs font-semibold uppercase"
                  />
                  <input
                    type="text"
                    placeholder="Descrição (opcional)"
                    value={newClassName}
                    onChange={(e) => setNewClassName(e.target.value)}
                    className="rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-xs"
                  />
                  <select
                    value={newClassFormat}
                    onChange={(e) => setNewClassFormat(e.target.value as ClassFormat)}
                    className="rounded-xl border border-[#e5e9f0] bg-white px-2.5 py-2 text-xs"
                  >
                    <option value="presencial">Presencial</option>
                    <option value="online">Online</option>
                    <option value="hibrido">Híbrido</option>
                  </select>
                  <button
                    type="button"
                    onClick={handleAddClass}
                    disabled={!newClassCode.trim()}
                    className="rounded-xl bg-[#012d63] hover:bg-[#001f47] disabled:opacity-40 text-white px-3 py-2 text-xs font-bold cursor-pointer"
                  >
                    + Adicionar Turma
                  </button>
                </div>
                {linkedTeachers.length > 0 && (
                  <select
                    value={newClassTeacherId}
                    onChange={(e) => setNewClassTeacherId(e.target.value)}
                    className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-1.5 text-xs text-[#5a6577]"
                  >
                    <option value="">Professor titular da nova turma (opcional)</option>
                    {linkedTeachers.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.full_name}
                      </option>
                    ))}
                  </select>
                )}
              </>
            )}
          </section>

          {/* Financeiro da Modalidade */}
          <section className="rounded-2xl border border-[#e5e9f0] bg-[#f6f7f9]/50 p-4 space-y-3">
            <p className="text-xs font-bold uppercase tracking-wider text-[#012d63]">
              Financeiro da Modalidade
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                  Taxa Matrícula (R$)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={course.enrollment_fee}
                  onChange={(e) =>
                    setCourse({ ...course, enrollment_fee: Number(e.target.value) })
                  }
                  className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-sm font-semibold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                  Mensalidade 1 Matéria (R$)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={course.monthly_fee}
                  onChange={(e) => setCourse({ ...course, monthly_fee: Number(e.target.value) })}
                  className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-sm font-semibold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                  Desconto Máx. (%)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="100"
                  value={course.max_discount_pct}
                  onChange={(e) =>
                    setCourse({ ...course, max_discount_pct: Number(e.target.value) })
                  }
                  className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-sm font-semibold"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-1">
              <span className="text-xs font-semibold text-[#5a6577]">Recebedor:</span>
              {(['teacher', 'hp'] as ReceiverType[]).map((rec) => (
                <label
                  key={rec}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0f1f38] cursor-pointer"
                >
                  <input
                    type="radio"
                    name="receiver_type"
                    checked={course.receiver_type === rec}
                    onChange={() => setCourse({ ...course, receiver_type: rec })}
                    className="accent-[#eb5b29]"
                  />
                  {rec === 'hp' ? 'HP Academy (Caixa Real)' : 'Professor (Parceiro)'}
                </label>
              ))}
            </div>
          </section>

          {/* Placeholder Fase 2: Materiais PDF */}
          <div className="rounded-xl border border-dashed border-[#cbd5e1] bg-[#f6f7f9] px-4 py-3 flex items-center gap-2.5 text-xs text-[#8a94a6]">
            <Lock className="h-4 w-4 shrink-0" />
            <span>
              <strong>Materiais (PDF):</strong> Em breve — Biblioteca de apostilas da modalidade
              (Fase 2)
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

          <button
            type="submit"
            disabled={saving}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#eb5b29] hover:bg-[#d44d1f] text-white font-semibold py-3 text-sm shadow-md shadow-[#eb5b29]/20 disabled:opacity-60 transition-all cursor-pointer"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Salvar Modalidade
          </button>
        </form>
      )}

      {/* Modal: Nova Matéria */}
      {newSubjectOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#012d63]/45 backdrop-blur-[2px]">
          <div className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl border border-[#e5e9f0]">
            <h3 className="text-base font-bold text-[#012d63] mb-4">Nova Matéria</h3>
            <form onSubmit={handleCreateSubject} className="space-y-3.5">
              <div>
                <label className="block text-[11px] font-semibold uppercase text-[#5a6577] mb-1">
                  Sigla (ex: ING, HUM)
                </label>
                <input
                  type="text"
                  required
                  maxLength={6}
                  value={newSubCode}
                  onChange={(e) => setNewSubCode(e.target.value.toUpperCase())}
                  className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-3 py-2 text-sm font-bold uppercase"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase text-[#5a6577] mb-1">
                  Nome da Matéria
                </label>
                <input
                  type="text"
                  required
                  value={newSubName}
                  onChange={(e) => setNewSubName(e.target.value)}
                  placeholder="Ex: Inglês, Ciências Humanas"
                  className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase text-[#5a6577] mb-1">
                  Cor de identificação
                </label>
                <input
                  type="color"
                  value={newSubColor}
                  onChange={(e) => setNewSubColor(e.target.value)}
                  className="h-9 w-20 rounded-lg border border-[#e5e9f0] cursor-pointer"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setNewSubjectOpen(false)}
                  className="rounded-xl px-4 py-2 text-xs font-semibold text-[#5a6577] hover:bg-[#f6f7f9] cursor-pointer"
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
          </div>
        </div>
      )}
    </div>
  );
}
