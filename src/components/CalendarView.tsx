import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  Lock,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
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

interface CalendarEventRow {
  id: string;
  event_type: 'particular' | 'extra' | 'block';
  title: string;
  student_id: string | null;
  teacher_id: string | null;
  subject_id: string | null;
  event_date: string;
  start_time: string;
  end_time: string;
  status: 'scheduled' | 'completed' | 'cancelled';
  notes: string | null;
}

const WEEKDAYS_HEADER = [
  { dow: 1, label: 'SEGUNDA' },
  { dow: 2, label: 'TERÇA' },
  { dow: 3, label: 'QUARTA' },
  { dow: 4, label: 'QUINTA' },
  { dow: 5, label: 'SEXTA' },
  { dow: 6, label: 'SÁBADO' },
  { dow: 0, label: 'DOMINGO' },
];

const MONTHS_PT = [
  'JANEIRO',
  'FEVEREIRO',
  'MARÇO',
  'ABRIL',
  'MAIO',
  'JUNHO',
  'JULHO',
  'AGOSTO',
  'SETEMBRO',
  'OUTUBRO',
  'NOVEMBRO',
  'DEZEMBRO',
];

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getStartOfWeekMonday(date: Date): Date {
  const d = new Date(date);
  const day = d.getDay(); // 0=Dom..6=Sab
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  d.setHours(0, 0, 0, 0);
  return d;
}

export function CalendarView() {
  const { user } = useAuth();
  const [mode, setMode] = useState<'week' | 'month'>('week');
  const [cursor, setCursor] = useState<Date>(() => new Date());
  const [loading, setLoading] = useState(true);

  const [schedules, setSchedules] = useState<ClassSchedule[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [events, setEvents] = useState<CalendarEventRow[]>([]);

  // Modal de Aula Particular / Evento Avulso
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [eventDate, setEventDate] = useState(toIsoDate(new Date()));
  const [startTime, setStartTime] = useState('15:00');
  const [endTime, setEndTime] = useState('16:30');
  const [studentId, setStudentId] = useState('');
  const [teacherId, setTeacherId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  async function loadAll() {
    setLoading(true);
    const [schRes, clsRes, crsRes, subRes, teaRes, stuRes, evRes] = await Promise.all([
      admDb().from('class_schedules').select('*').order('start_time'),
      admDb().from('classes').select('*').eq('active', true),
      admDb().from('courses').select('*').eq('active', true),
      admDb().from('subjects').select('*').eq('active', true),
      admDb().from('teachers').select('*').eq('active', true).order('full_name'),
      admDb().from('students').select('*').eq('active', true).order('full_name'),
      admDb()
        .from('calendar_events')
        .select('*')
        .neq('status', 'cancelled')
        .order('event_date')
        .order('start_time'),
    ]);

    setSchedules((schRes.data ?? []) as ClassSchedule[]);
    setClasses((clsRes.data ?? []) as ClassItem[]);
    setCourses((crsRes.data ?? []) as Course[]);
    setSubjects((subRes.data ?? []) as Subject[]);
    setTeachers((teaRes.data ?? []) as Teacher[]);
    setStudents((stuRes.data ?? []) as Student[]);
    setEvents((evRes.data ?? []) as CalendarEventRow[]);
    setLoading(false);
  }

  useEffect(() => {
    loadAll();
  }, []);

  const classMap = useMemo(() => new Map(classes.map((c) => [c.id, c])), [classes]);
  const courseMap = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);
  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const teacherMap = useMemo(() => new Map(teachers.map((t) => [t.id, t])), [teachers]);
  const studentMap = useMemo(() => new Map(students.map((s) => [s.id, s])), [students]);

  const weekDays = useMemo(() => {
    const monday = getStartOfWeekMonday(cursor);
    return WEEKDAYS_HEADER.map((h, idx) => {
      const d = new Date(monday);
      d.setDate(monday.getDate() + idx);
      return { ...h, date: d, iso: toIsoDate(d), dayNum: d.getDate() };
    });
  }, [cursor]);

  const monthDays = useMemo(() => {
    const year = cursor.getFullYear();
    const month = cursor.getMonth();
    const firstDay = new Date(year, month, 1);
    const start = getStartOfWeekMonday(firstDay);
    const days: Array<{ date: Date; iso: string; inMonth: boolean; dow: number }> = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      days.push({
        date: d,
        iso: toIsoDate(d),
        inMonth: d.getMonth() === month,
        dow: d.getDay(),
      });
    }
    return days;
  }, [cursor]);

  function shiftCursor(delta: number) {
    const next = new Date(cursor);
    if (mode === 'week') {
      next.setDate(next.getDate() + delta * 7);
    } else {
      next.setMonth(next.getMonth() + delta);
    }
    setCursor(next);
  }

  function openNewEvent(defaultIso?: string) {
    setEditingId(null);
    setTitle('');
    setEventDate(defaultIso || toIsoDate(new Date()));
    setStartTime('15:00');
    setEndTime('16:30');
    setStudentId('');
    setTeacherId('');
    setSubjectId('');
    setNotes('');
    setModalOpen(true);
  }

  function openEditEvent(ev: CalendarEventRow) {
    setEditingId(ev.id);
    setTitle(ev.title);
    setEventDate(ev.event_date);
    setStartTime(ev.start_time.slice(0, 5));
    setEndTime(ev.end_time.slice(0, 5));
    setStudentId(ev.student_id || '');
    setTeacherId(ev.teacher_id || '');
    setSubjectId(ev.subject_id || '');
    setNotes(ev.notes || '');
    setModalOpen(true);
  }

  async function handleSaveEvent(e: FormEvent) {
    e.preventDefault();
    if (endTime <= startTime) return;
    setSaving(true);
    try {
      const computedTitle =
        title.trim() ||
        `Particular${subjectId ? ` — ${subjectMap.get(subjectId)?.code || ''}` : ''}${
          studentId ? ` (${studentMap.get(studentId)?.full_name.split(' ')[0] || ''})` : ''
        }`;

      const payload = {
        event_type: 'particular' as const,
        title: computedTitle,
        student_id: studentId || null,
        teacher_id: teacherId || null,
        subject_id: subjectId || null,
        event_date: eventDate,
        start_time: startTime,
        end_time: endTime,
        notes: notes.trim() || null,
        created_by: user?.id ?? null,
        created_via: 'manual' as const,
      };

      if (editingId) {
        await admDb().from('calendar_events').update(payload).eq('id', editingId);
      } else {
        await admDb().from('calendar_events').insert(payload);
      }
      setModalOpen(false);
      await loadAll();
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteEvent() {
    if (!editingId) return;
    setSaving(true);
    try {
      await admDb().from('calendar_events').delete().eq('id', editingId);
      setModalOpen(false);
      await loadAll();
    } finally {
      setSaving(false);
    }
  }

  function getLockedForDow(dow: number) {
    return schedules
      .filter((s) => s.day_of_week === dow)
      .map((sch) => {
        const cls = classMap.get(sch.class_id);
        const crs = cls ? courseMap.get(cls.course_id) : undefined;
        const sub = crs ? subjectMap.get(crs.subject_id) : undefined;
        const isSsa = crs?.modality.startsWith('SSA');
        return {
          id: sch.id,
          label: isSsa ? `${crs?.modality.replace('_', ' ')} · ${cls?.code}` : `${sub?.name || cls?.code}`,
          sublabel: `${sch.start_time.slice(0, 5)} – ${sch.end_time.slice(0, 5)}`,
          isSsa: Boolean(isSsa),
          isMorning: sch.start_time < '13:00:00',
        };
      });
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-sm text-[#5a6577] gap-2">
        <Loader2 className="h-5 w-5 animate-spin text-[#012d63]" />
        Carregando calendário...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Barra superior: Mês/Navegação + Semana/Mês + Nova Aula Particular */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#e5e9f0]">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => shiftCursor(-1)}
            className="p-2 rounded-xl border border-[#e5e9f0] bg-white hover:bg-[#f6f7f9] text-[#012d63] cursor-pointer"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="text-sm sm:text-base font-bold text-[#012d63] min-w-[160px] text-center">
            {MONTHS_PT[cursor.getMonth()]} {cursor.getFullYear()}
          </span>
          <button
            type="button"
            onClick={() => shiftCursor(1)}
            className="p-2 rounded-xl border border-[#e5e9f0] bg-white hover:bg-[#f6f7f9] text-[#012d63] cursor-pointer"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setCursor(new Date())}
            className="rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-3 py-1.5 text-xs font-bold text-[#5a6577] hover:text-[#012d63] cursor-pointer"
          >
            Hoje
          </button>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-full bg-[#f6f7f9] p-1 border border-[#e5e9f0]">
            <button
              type="button"
              onClick={() => setMode('week')}
              className={`rounded-full px-4 py-1 text-xs font-bold transition-all cursor-pointer ${
                mode === 'week' ? 'bg-[#012d63] text-white shadow-2xs' : 'text-[#5a6577]'
              }`}
            >
              SEMANA
            </button>
            <button
              type="button"
              onClick={() => setMode('month')}
              className={`rounded-full px-4 py-1 text-xs font-bold transition-all cursor-pointer ${
                mode === 'month' ? 'bg-[#012d63] text-white shadow-2xs' : 'text-[#5a6577]'
              }`}
            >
              MÊS
            </button>
          </div>

          <button
            type="button"
            onClick={() => openNewEvent()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#eb5b29] hover:bg-[#d44d1f] text-white px-3.5 py-2 text-xs font-bold uppercase shadow-sm cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Aula Particular
          </button>
        </div>
      </div>

      {/* Legenda */}
      <div className="flex flex-wrap items-center gap-4 text-[11px] font-semibold text-[#5a6577]">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#eb5b29]" />
          ENEM (travado do cadastro)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#012d63]" />
          SSA (travado do cadastro)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
          Particular / Avulsa (editável)
        </span>
      </div>

      {/* VISÃO SEMANAL (Seg a Dom) */}
      {mode === 'week' ? (
        <div className="overflow-x-auto pb-2">
          <div className="min-w-[820px] grid grid-cols-7 gap-2">
            {weekDays.map((day) => {
              const locked = getLockedForDow(day.dow);
              const dayEvents = events.filter((e) => e.event_date === day.iso);
              const isToday = day.iso === toIsoDate(new Date());

              return (
                <div key={day.iso} className="flex flex-col gap-2">
                  {/* Cabeçalho do dia */}
                  <div
                    className={`rounded-2xl px-2 py-2 text-center border ${
                      isToday
                        ? 'bg-[#eb5b29] text-white border-[#eb5b29]'
                        : 'bg-[#f6f7f9] text-[#012d63] border-[#e5e9f0]'
                    }`}
                  >
                    <div className="text-base font-bold leading-none">{day.dayNum}</div>
                    <div
                      className={`text-[10px] font-bold tracking-wider mt-1 ${
                        isToday ? 'text-white/90' : 'text-[#5a6577]'
                      }`}
                    >
                      {day.label}
                    </div>
                  </div>

                  {/* Corpo do dia */}
                  <div className="flex-1 min-h-[360px] rounded-2xl bg-[#f6f7f9]/70 border border-[#e5e9f0] p-2 space-y-2 flex flex-col">
                    {/* Turmas regulares travadas */}
                    {locked.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-xl bg-white border border-[#e5e9f0] p-2 shadow-2xs"
                      >
                        <div
                          className={`flex items-center justify-between gap-1 rounded-lg px-2 py-0.5 text-[10px] font-bold text-white uppercase ${
                            item.isSsa ? 'bg-[#012d63]' : 'bg-[#eb5b29]'
                          }`}
                        >
                          <span className="truncate">{item.label}</span>
                          <Lock className="h-2.5 w-2.5 shrink-0 opacity-80" />
                        </div>
                        <p className="text-[11px] font-semibold text-[#0f1f38] text-center mt-1.5">
                          {item.sublabel}
                        </p>
                      </div>
                    ))}

                    {/* Aulas particulares editáveis */}
                    {dayEvents.map((ev) => (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() => openEditEvent(ev)}
                        className="w-full text-left rounded-xl bg-emerald-50 border border-emerald-200 hover:border-emerald-400 p-2 transition-all cursor-pointer"
                      >
                        <div className="rounded-lg bg-emerald-600 text-white px-2 py-0.5 text-[10px] font-bold truncate">
                          {ev.title}
                        </div>
                        <p className="text-[11px] font-semibold text-emerald-900 text-center mt-1">
                          {ev.start_time.slice(0, 5)} – {ev.end_time.slice(0, 5)}
                        </p>
                        {ev.teacher_id && (
                          <p className="text-[10px] text-emerald-700 text-center truncate">
                            {teacherMap.get(ev.teacher_id)?.full_name}
                          </p>
                        )}
                      </button>
                    ))}

                    <button
                      type="button"
                      onClick={() => openNewEvent(day.iso)}
                      className="mt-auto w-full rounded-xl border border-dashed border-[#cbd5e1] hover:border-[#012d63] py-1.5 text-[10px] font-bold text-[#8a94a6] hover:text-[#012d63] transition-colors cursor-pointer"
                    >
                      + Particular
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        /* VISÃO MENSAL */
        <div className="overflow-x-auto">
          <div className="min-w-[700px]">
            <div className="grid grid-cols-7 gap-1 mb-1">
              {WEEKDAYS_HEADER.map((h) => (
                <div
                  key={h.dow}
                  className="text-center text-[10px] font-bold text-[#5a6577] py-1 uppercase"
                >
                  {h.label}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {monthDays.map((d) => {
                const lockedCount = getLockedForDow(d.dow).length;
                const dayEvents = events.filter((e) => e.event_date === d.iso);
                const isToday = d.iso === toIsoDate(new Date());
                return (
                  <div
                    key={d.iso}
                    onClick={() => openNewEvent(d.iso)}
                    className={`min-h-[82px] rounded-xl border p-1.5 cursor-pointer transition-colors ${
                      d.inMonth
                        ? 'bg-white border-[#e5e9f0] hover:border-[#012d63]/40'
                        : 'bg-[#f6f7f9]/50 border-[#e5e9f0]/60 opacity-50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className={`text-xs font-bold px-1.5 py-0.5 rounded-md ${
                          isToday ? 'bg-[#eb5b29] text-white' : 'text-[#012d63]'
                        }`}
                      >
                        {d.date.getDate()}
                      </span>
                      {lockedCount > 0 && (
                        <span className="text-[9px] font-bold text-[#5a6577] bg-[#f6f7f9] px-1.5 rounded">
                          {lockedCount} turmas
                        </span>
                      )}
                    </div>
                    <div className="mt-1 space-y-0.5">
                      {dayEvents.slice(0, 2).map((ev) => (
                        <div
                          key={ev.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditEvent(ev);
                          }}
                          className="rounded bg-emerald-100 text-emerald-800 px-1.5 py-0.5 text-[9px] font-bold truncate"
                        >
                          {ev.start_time.slice(0, 5)} {ev.title}
                        </div>
                      ))}
                      {dayEvents.length > 2 && (
                        <div className="text-[9px] font-bold text-emerald-700 px-1">
                          +{dayEvents.length - 2} mais
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Criar / Editar Aula Particular */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#012d63]/45 backdrop-blur-[2px]">
          <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl border border-[#e5e9f0]">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-[#012d63]">
                {editingId ? 'Editar Aula Particular' : 'Agendar Aula Particular'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-[#8a94a6] hover:bg-[#f6f7f9] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEvent} className="space-y-3">
              <div>
                <label className="block text-[10px] font-bold uppercase text-[#5a6577] mb-1">
                  Título (opcional)
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ex: Reforço Química — João"
                  className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#5a6577] mb-1">
                    Data
                  </label>
                  <input
                    type="date"
                    required
                    value={eventDate}
                    onChange={(e) => setEventDate(e.target.value)}
                    className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-2.5 py-2 text-xs font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#5a6577] mb-1">
                    Início
                  </label>
                  <input
                    type="time"
                    required
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-2.5 py-2 text-xs font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#5a6577] mb-1">
                    Fim
                  </label>
                  <input
                    type="time"
                    required
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-2.5 py-2 text-xs font-semibold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#5a6577] mb-1">
                    Aluno
                  </label>
                  <select
                    value={studentId}
                    onChange={(e) => setStudentId(e.target.value)}
                    className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-3 py-2 text-xs font-semibold"
                  >
                    <option value="">Selecione...</option>
                    {students.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.full_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#5a6577] mb-1">
                    Professor
                  </label>
                  <select
                    value={teacherId}
                    onChange={(e) => setTeacherId(e.target.value)}
                    className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-3 py-2 text-xs font-semibold"
                  >
                    <option value="">Selecione...</option>
                    {teachers.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.full_name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase text-[#5a6577] mb-1">
                  Matéria
                </label>
                <select
                  value={subjectId}
                  onChange={(e) => setSubjectId(e.target.value)}
                  className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-3 py-2 text-xs font-semibold"
                >
                  <option value="">Selecione...</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase text-[#5a6577] mb-1">
                  Observações
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-3 py-2 text-xs"
                />
              </div>

              <div className="flex items-center justify-between pt-2">
                {editingId ? (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleDeleteEvent}
                    className="inline-flex items-center gap-1 rounded-xl text-red-600 hover:bg-red-50 px-3 py-2 text-xs font-bold cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Excluir
                  </button>
                ) : (
                  <div />
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="rounded-xl px-4 py-2 text-xs font-semibold text-[#5a6577] hover:bg-[#f6f7f9] cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#eb5b29] hover:bg-[#d44d1f] text-white px-4 py-2 text-xs font-bold cursor-pointer"
                  >
                    {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                    Salvar
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
