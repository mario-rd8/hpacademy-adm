import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Ban,
  Calendar as CalendarIcon,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Filter,
  Loader2,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Search,
  Send,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { admDb } from '../services/supabaseClient';
import type {
  CalendarEventType,
  ClassCancellation,
  ClassItem,
  ClassSchedule,
  Course,
  ProgramCourse,
  Student,
  Subject,
  Teacher,
} from '../types/database.types';
import { formatCurrencyBr, formatPhoneMask, MODALITY_LABELS } from '../utils/format';
import { AppModal } from './AppModal';
import { AttendanceView } from './AttendanceView';
import { PrintSheet } from './PrintSheet';
import { SchedulingSettingsModal } from './SchedulingSettingsModal';

interface CalendarEventRow {
  id: string;
  event_type: CalendarEventType;
  title: string;
  student_id: string | null;
  teacher_id: string | null;
  subject_id: string | null;
  class_id?: string | null;
  package_group_id?: string | null;
  package_index?: number | null;
  package_total?: number | null;
  unit_price?: number | null;
  replaces_cancellation_id?: string | null;
  event_date: string;
  start_time: string;
  end_time: string;
  status: 'scheduled' | 'completed' | 'cancelled';
  notes: string | null;
  lead_id?: string | null;
  lead_name?: string | null;
  lead_whatsapp?: string | null;
  lead_interest?: string | null;
}

export interface CalendarViewProps {
  onOpenAttendance?: (prefill: {
    classId: string;
    sessionDate: string;
    mode: 'past' | 'upcoming';
  }) => void;
}

interface TimelineItem {
  id: string;
  kind: 'class' | 'event';
  title: string;
  subtitle: string;
  courseLabel: string;
  courseCode: string | null;
  subjectName: string;
  teacherName: string;
  teacherId: string | null;
  classId: string | null;
  eventType: CalendarEventType | null;
  startMinutes: number;
  endMinutes: number;
  startTime: string;
  endTime: string;
  color: string;
  isCancelled?: boolean;
  rawEvent?: CalendarEventRow;
  colIndex?: number;
  colTotal?: number;
}

const HOUR_START = 7; // 07:00
const HOUR_END = 21; // 21:00
const HOUR_HEIGHT = 52; // px por hora

const WEEKDAYS_HEADER = [
  { dow: 1, label: 'SEG', full: 'Segunda-feira' },
  { dow: 2, label: 'TER', full: 'Terça-feira' },
  { dow: 3, label: 'QUA', full: 'Quarta-feira' },
  { dow: 4, label: 'QUI', full: 'Quinta-feira' },
  { dow: 5, label: 'SEX', full: 'Sexta-feira' },
  { dow: 6, label: 'SÁB', full: 'Sábado' },
  { dow: 0, label: 'DOM', full: 'Domingo' },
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

const EVENT_TYPE_META: Record<
  Exclude<CalendarEventType, 'block'>,
  { label: string; color: string; badgeBg: string }
> = {
  particular: { label: 'Aula Particular', color: '#eb5b29', badgeBg: '#fff3ee' },
  reposicao: { label: 'Aula de Reposição', color: '#0d9488', badgeBg: '#f0fdfa' },
  reuniao: { label: 'Reunião', color: '#6366f1', badgeBg: '#eef2ff' },
  atendimento: { label: 'Atendimento de Vendas', color: '#d97706', badgeBg: '#fffbeb' },
  extra: { label: 'Aula Extra', color: '#7c3aed', badgeBg: '#f5f3ff' },
};

const ALL_EVENT_TYPES: Array<Exclude<CalendarEventType, 'block'>> = [
  'particular',
  'reposicao',
  'reuniao',
  'atendimento',
  'extra',
];

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getStartOfWeekMonday(date: Date): Date {
  const d = new Date(date);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  d.setHours(0, 0, 0, 0);
  return d;
}

function timeToMinutes(t: string): number {
  const [hh, mm] = (t || '08:00').split(':').map((n) => Number.parseInt(n, 10) || 0);
  return hh * 60 + mm;
}

function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + days);
  return toIsoDate(d);
}

/**
 * Calcula colunas lado a lado para eventos sobrepostos no mesmo dia.
 */
function layoutOverlappingItems(items: TimelineItem[]): TimelineItem[] {
  const sorted = [...items].sort((a, b) => a.startMinutes - b.startMinutes || b.endMinutes - a.endMinutes);
  const clusters: TimelineItem[][] = [];

  for (const item of sorted) {
    let placed = false;
    for (const cluster of clusters) {
      const overlapsCluster = cluster.some(
        (c) => item.startMinutes < c.endMinutes && item.endMinutes > c.startMinutes
      );
      if (overlapsCluster) {
        cluster.push(item);
        placed = true;
        break;
      }
    }
    if (!placed) clusters.push([item]);
  }

  const result: TimelineItem[] = [];
  for (const cluster of clusters) {
    const colEnds: number[] = [];
    for (const item of cluster) {
      let colIdx = colEnds.findIndex((endMin) => endMin <= item.startMinutes);
      if (colIdx === -1) {
        colIdx = colEnds.length;
        colEnds.push(item.endMinutes);
      } else {
        colEnds[colIdx] = item.endMinutes;
      }
      item.colIndex = colIdx;
    }
    const totalCols = Math.max(1, colEnds.length);
    for (const item of cluster) {
      item.colTotal = totalCols;
      result.push(item);
    }
  }
  return result;
}

export function CalendarView({ onOpenAttendance: _onOpenAttendance }: CalendarViewProps) {
  const { user, session } = useAuth();
  const [mode, setMode] = useState<'week' | 'month'>('week');
  const [cursor, setCursor] = useState<Date>(() => new Date());
  const [navDir, setNavDir] = useState<'left' | 'right' | null>(null);
  const [animKey, setAnimKey] = useState(0);
  const [loading, setLoading] = useState(true);

  const [schedules, setSchedules] = useState<ClassSchedule[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [programCourses, setProgramCourses] = useState<ProgramCourse[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [events, setEvents] = useState<CalendarEventRow[]>([]);
  const [cancellations, setCancellations] = useState<ClassCancellation[]>([]);
  const [defaultPrivatePrice, setDefaultPrivatePrice] = useState<number>(150);

  // Filtro em cascata (dropdown com checkboxes)
  const [filterOpen, setFilterOpen] = useState(false);
  const filterRef = useRef<HTMLDivElement | null>(null);
  const [selectedCourseCodes, setSelectedCourseCodes] = useState<string[]>([]);
  const [selectedEventTypes, setSelectedEventTypes] = useState<
    Array<Exclude<CalendarEventType, 'block'>>
  >(ALL_EVENT_TYPES);
  const [filtersInitialized, setFiltersInitialized] = useState(false);

  // Modal Unificado "+ Adicionar"
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [schedulingModalOpen, setSchedulingModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [eventType, setEventType] = useState<Exclude<CalendarEventType, 'block'>>('particular');
  const [title, setTitle] = useState('');
  const [eventDate, setEventDate] = useState(toIsoDate(new Date()));
  const [startTime, setStartTime] = useState('15:00');
  const [endTime, setEndTime] = useState('16:30');
  const [studentId, setStudentId] = useState('');
  const [teacherId, setTeacherId] = useState('');
  const [classIdForEvent, setClassIdForEvent] = useState('');
  const [repeatCount, setRepeatCount] = useState<number>(1);
  const [unitPrice, setUnitPrice] = useState<string>('150');
  const [replacesCancellationId, setReplacesCancellationId] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Modal do Dia (cabeçalho clicável) + Ata sobreposta (sem sair do calendário)
  const [dayModalIso, setDayModalIso] = useState<string | null>(null);
  const [attendanceOverlay, setAttendanceOverlay] = useState<{
    classId: string;
    sessionDate: string;
    mode: 'past' | 'upcoming';
  } | null>(null);
  const [addModalDirty, setAddModalDirty] = useState(false);

  // Modal Secundário "Aula Cancelada"
  const [cancelTarget, setCancelTarget] = useState<{
    item: TimelineItem;
    dateIso: string;
  } | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelStudents, setCancelStudents] = useState<Student[]>([]);
  const [cancelNotifyMessage, setCancelNotifyMessage] = useState('');
  const [loadingCancelStudents, setLoadingCancelStudents] = useState(false);
  const [submittingCancel, setSubmittingCancel] = useState(false);
  const [lastCancellationId, setLastCancellationId] = useState<string | null>(null);
  const [cancelDoneMsg, setCancelDoneMsg] = useState<string | null>(null);

  // Modal enxuto "Enviar Grade Filtrada no WhatsApp"
  const [waModalOpen, setWaModalOpen] = useState(false);
  const [waStudentSearch, setWaStudentSearch] = useState('');
  const [waTargetPhone, setWaTargetPhone] = useState('');
  const [sendingScheduleWa, setSendingScheduleWa] = useState(false);
  const [scheduleWaFeedback, setScheduleWaFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  // Fecha dropdown de filtro ao clicar fora
  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (filterRef.current && !filterRef.current.contains(e.target as Node)) {
        setFilterOpen(false);
      }
    }
    if (filterOpen) {
      document.addEventListener('mousedown', onDocClick);
      return () => document.removeEventListener('mousedown', onDocClick);
    }
  }, [filterOpen]);

  async function loadAll() {
    setLoading(true);
    const [schRes, clsRes, crsRes, pcRes, subRes, teaRes, stuRes, evRes, cancRes, cfgRes] =
      await Promise.all([
        admDb().from('class_schedules').select('*').order('start_time'),
        admDb().from('classes').select('*').eq('active', true),
        admDb().from('courses').select('*').eq('active', true),
        admDb().from('program_courses').select('*').eq('active', true).order('position'),
        admDb().from('subjects').select('*').eq('active', true),
        admDb().from('teachers').select('*').eq('active', true).order('full_name'),
        admDb().from('students').select('*').eq('active', true).order('full_name'),
        admDb()
          .from('calendar_events')
          .select('*')
          .neq('status', 'cancelled')
          .order('event_date')
          .order('start_time'),
        admDb().from('class_cancellations').select('*'),
        admDb().from('settings').select('default_private_lesson_price').eq('id', true).maybeSingle(),
      ]);

    setSchedules((schRes.data ?? []) as ClassSchedule[]);
    setClasses((clsRes.data ?? []) as ClassItem[]);
    setCourses((crsRes.data ?? []) as Course[]);
    const pcs = (pcRes.data ?? []) as ProgramCourse[];
    setProgramCourses(pcs);
    setSubjects((subRes.data ?? []) as Subject[]);
    setTeachers((teaRes.data ?? []) as Teacher[]);
    setStudents((stuRes.data ?? []) as Student[]);
    setEvents((evRes.data ?? []) as CalendarEventRow[]);
    setCancellations((cancRes.data ?? []) as ClassCancellation[]);
    if (cfgRes.data?.default_private_lesson_price != null) {
      const p = Number(cfgRes.data.default_private_lesson_price) || 150;
      setDefaultPrivatePrice(p);
      setUnitPrice(String(p));
    }

    if (!filtersInitialized) {
      const codes =
        pcs.length > 0 ? pcs.map((p) => p.code) : ['ENEM', 'SSA_1', 'SSA_2', 'SSA_3'];
      setSelectedCourseCodes(codes);
      setFiltersInitialized(true);
    }

    setLoading(false);
  }

  useEffect(() => {
    loadAll();
  }, []);

  const classMap = useMemo(() => new Map(classes.map((c) => [c.id, c])), [classes]);
  const courseMap = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);
  const programCourseMap = useMemo(
    () => new Map(programCourses.map((pc) => [pc.code, pc])),
    [programCourses]
  );
  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const teacherMap = useMemo(() => new Map(teachers.map((t) => [t.id, t])), [teachers]);
  const studentMap = useMemo(() => new Map(students.map((s) => [s.id, s])), [students]);

  const cancellationSet = useMemo(() => {
    const s = new Set<string>();
    for (const c of cancellations) {
      if (c.class_id) s.add(`${c.class_id}|${c.cancelled_date}`);
    }
    return s;
  }, [cancellations]);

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

  function getCourseLabel(code: string): string {
    return programCourseMap.get(code)?.short_name || MODALITY_LABELS[code] || code;
  }

  function buildItemsForDay(
    dow: number,
    iso: string,
    overrideCourseFilter?: string
  ): TimelineItem[] {
    const items: TimelineItem[] = [];

    // 1. Turmas fixas (class_schedules)
    for (const sch of schedules) {
      if (sch.day_of_week !== dow) continue;
      const cls = classMap.get(sch.class_id);
      if (!cls) continue;
      const crs = courseMap.get(cls.course_id);
      if (!crs) continue;
      if (crs.modality === 'PARTICULAR') continue;

      // Filtro de curso
      if (overrideCourseFilter && overrideCourseFilter !== 'ALL') {
        if (overrideCourseFilter === 'SSA_ALL') {
          if (!crs.modality.startsWith('SSA')) continue;
        } else if (crs.modality !== overrideCourseFilter) {
          continue;
        }
      } else if (!overrideCourseFilter) {
        if (!selectedCourseCodes.includes(crs.modality)) {
          continue;
        }
      }

      const sub = subjectMap.get(crs.subject_id);
      const tea = cls.teacher_id ? teacherMap.get(cls.teacher_id) : null;
      const pc = programCourseMap.get(crs.modality);
      const courseShort = getCourseLabel(crs.modality);
      const isCancelled = cancellationSet.has(`${cls.id}|${iso}`);

      // Título principal nos cards ENEM / cursos: ex. "ENEM QUI-1"
      const cardTitle = `${courseShort} ${cls.code}`;

      items.push({
        id: `sch-${sch.id}-${iso}`,
        kind: 'class',
        title: cardTitle,
        subtitle: sub?.name || cls.name,
        courseLabel: pc?.name || courseShort,
        courseCode: crs.modality,
        subjectName: sub?.name || cls.name,
        teacherName: tea?.full_name || 'Sem professor',
        teacherId: cls.teacher_id,
        classId: cls.id,
        eventType: null,
        startMinutes: timeToMinutes(sch.start_time),
        endMinutes: timeToMinutes(sch.end_time),
        startTime: sch.start_time.slice(0, 5),
        endTime: sch.end_time.slice(0, 5),
        color: sub?.color || pc?.color || '#012d63',
        isCancelled,
      });
    }

    // 2. Eventos avulsos (Particular, Reposição, Reunião, Atendimento, Extra)
    if (!overrideCourseFilter) {
      for (const ev of events) {
        if (ev.event_date !== iso) continue;
        const evType = (ev.event_type === 'block' ? 'extra' : ev.event_type) as Exclude<
          CalendarEventType,
          'block'
        >;
        if (!selectedEventTypes.includes(evType)) continue;

        const stu = ev.student_id ? studentMap.get(ev.student_id) : null;
        const tea = ev.teacher_id ? teacherMap.get(ev.teacher_id) : null;
        const meta = EVENT_TYPE_META[evType] || EVENT_TYPE_META.extra;

        const pkgSuffix =
          ev.package_total && ev.package_total > 1 && ev.package_index
            ? ` (${ev.package_index}/${ev.package_total})`
            : '';

        const computedTitle =
          ev.title ||
          (evType === 'particular'
            ? `Particular — ${stu ? stu.full_name.split(' ')[0] : 'Aluno'}${pkgSuffix}`
            : meta.label);

        items.push({
          id: `ev-${ev.id}`,
          kind: 'event',
          title: computedTitle,
          subtitle: stu ? stu.full_name : meta.label,
          courseLabel: meta.label,
          courseCode: null,
          subjectName: meta.label,
          teacherName: tea?.full_name || '—',
          teacherId: ev.teacher_id,
          classId: ev.class_id || null,
          eventType: evType,
          startMinutes: timeToMinutes(ev.start_time),
          endMinutes: timeToMinutes(ev.end_time),
          startTime: ev.start_time.slice(0, 5),
          endTime: ev.end_time.slice(0, 5),
          color: meta.color,
          rawEvent: ev,
        });
      }
    }

    return layoutOverlappingItems(items);
  }

  function shiftCursor(delta: number) {
    setNavDir(delta > 0 ? 'left' : 'right');
    setAnimKey((k) => k + 1);
    const next = new Date(cursor);
    if (mode === 'week') {
      next.setDate(next.getDate() + delta * 7);
    } else {
      next.setMonth(next.getMonth() + delta);
    }
    setCursor(next);
  }

  function openAddModal(
    defaultIso?: string,
    presetType: Exclude<CalendarEventType, 'block'> = 'particular',
    extraPreset?: {
      teacherId?: string | null;
      classId?: string | null;
      title?: string;
      replacesCancellationId?: string | null;
    }
  ) {
    setEditingId(null);
    setEventType(presetType);
    setTitle(extraPreset?.title || '');
    setEventDate(defaultIso || toIsoDate(new Date()));
    setStartTime('15:00');
    setEndTime('16:30');
    setStudentId('');
    setTeacherId(extraPreset?.teacherId || '');
    setClassIdForEvent(extraPreset?.classId || '');
    setRepeatCount(1);
    setUnitPrice(String(defaultPrivatePrice));
    setReplacesCancellationId(extraPreset?.replacesCancellationId || null);
    setNotes('');
    setModalError(null);
    setAddModalDirty(false);
    setAddModalOpen(true);
  }

  function openEditEvent(ev: CalendarEventRow) {
    setEditingId(ev.id);
    setEventType(
      (ev.event_type === 'block' ? 'extra' : ev.event_type) as Exclude<CalendarEventType, 'block'>
    );
    setTitle(ev.title);
    setEventDate(ev.event_date);
    setStartTime(ev.start_time.slice(0, 5));
    setEndTime(ev.end_time.slice(0, 5));
    setStudentId(ev.student_id || '');
    setTeacherId(ev.teacher_id || '');
    setClassIdForEvent(ev.class_id || '');
    setRepeatCount(1);
    setUnitPrice(String(ev.unit_price ?? defaultPrivatePrice));
    setReplacesCancellationId(ev.replaces_cancellation_id || null);
    setNotes(ev.notes || '');
    setModalError(null);
    setAddModalDirty(false);
    setAddModalOpen(true);
  }

  async function handleSaveEvent(e: FormEvent) {
    e.preventDefault();
    setModalError(null);

    if (endTime <= startTime) {
      setModalError('O horário final precisa ser maior que o horário inicial.');
      return;
    }

    if (eventType === 'particular' && (!studentId || !teacherId)) {
      setModalError('Para Aula Particular, selecione o aluno e o professor.');
      return;
    }

    setSaving(true);
    try {
      const stu = studentId ? studentMap.get(studentId) : null;
      const meta = EVENT_TYPE_META[eventType];
      const numericPrice = Math.max(0, Number.parseFloat(unitPrice.replace(',', '.')) || 0);

      if (editingId) {
        const finalTitle =
          title.trim() ||
          (eventType === 'particular'
            ? `Particular — ${stu ? stu.full_name.split(' ')[0] : 'Aluno'}`
            : meta.label);
        const { error } = await admDb()
          .from('calendar_events')
          .update({
            event_type: eventType,
            title: finalTitle,
            student_id: studentId || null,
            teacher_id: teacherId || null,
            class_id: classIdForEvent || null,
            event_date: eventDate,
            start_time: startTime,
            end_time: endTime,
            unit_price: eventType === 'particular' ? numericPrice : 0,
            notes: notes.trim() || null,
          })
          .eq('id', editingId);
        if (error) throw error;
      } else {
        const totalRepeats =
          eventType === 'particular' ? Math.max(1, Math.min(52, Number(repeatCount) || 1)) : 1;
        const packageGroupId = totalRepeats > 1 || eventType === 'particular' ? crypto.randomUUID() : null;

        const rowsToInsert = [];
        for (let i = 0; i < totalRepeats; i++) {
          const dtIso = addDaysIso(eventDate, i * 7);
          const idxLabel = totalRepeats > 1 ? ` (${i + 1}/${totalRepeats})` : '';
          const autoTitle =
            title.trim() ||
            (eventType === 'particular'
              ? `Particular — ${stu ? stu.full_name.split(' ')[0] : 'Aluno'}${idxLabel}`
              : `${meta.label}${stu ? ` — ${stu.full_name.split(' ')[0]}` : ''}`);

          rowsToInsert.push({
            event_type: eventType,
            title: autoTitle,
            student_id: studentId || null,
            teacher_id: teacherId || null,
            subject_id: null,
            class_id: classIdForEvent || null,
            package_group_id: packageGroupId,
            package_index: eventType === 'particular' ? i + 1 : null,
            package_total: eventType === 'particular' ? totalRepeats : null,
            unit_price: eventType === 'particular' ? numericPrice : 0,
            replaces_cancellation_id: replacesCancellationId || null,
            event_date: dtIso,
            start_time: startTime,
            end_time: endTime,
            status: 'scheduled',
            notes: notes.trim() || null,
            created_by: user?.id ?? null,
            created_via: 'manual',
          });
        }

        const { data: createdEvents, error: insErr } = await admDb()
          .from('calendar_events')
          .insert(rowsToInsert)
          .select('*');
        if (insErr) throw insErr;

        // INTEGRAÇÃO FINANCEIRA CRÍTICA: gera X cards individuais no Acompanhamento Financeiro do Aluno
        if (eventType === 'particular' && studentId && createdEvents && createdEvents.length > 0) {
          const chargeRows = createdEvents.map((ce: CalendarEventRow, idx: number) => ({
            student_id: studentId,
            teacher_id: teacherId || null,
            calendar_event_id: ce.id,
            package_group_id: packageGroupId,
            lesson_index: idx + 1,
            lesson_total: createdEvents.length,
            lesson_date: ce.event_date,
            amount: numericPrice,
            status: 'pending',
          }));
          const { error: chErr } = await admDb()
            .from('private_lesson_charges')
            .insert(chargeRows);
          if (chErr) throw chErr;
        }

        // Se foi uma reposição ligada a um cancelamento, vincula no registro de cancelamento
        if (eventType === 'reposicao' && replacesCancellationId && createdEvents?.[0]?.id) {
          await admDb()
            .from('class_cancellations')
            .update({ replacement_event_id: createdEvents[0].id })
            .eq('id', replacesCancellationId);
        }
      }

      setAddModalDirty(false);
      setAddModalOpen(false);
      await loadAll();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Erro ao salvar evento.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteEvent(evId: string) {
    if (!window.confirm('Remover este evento do calendário?')) return;
    await admDb().from('private_lesson_charges').delete().eq('calendar_event_id', evId).eq('status', 'pending');
    await admDb().from('calendar_events').delete().eq('id', evId);
    setAddModalOpen(false);
    await loadAll();
  }

  // Abre modal secundário "Aula Cancelada" a partir do Modal do Dia
  async function openCancelClassModal(item: TimelineItem, dateIso: string) {
    setCancelTarget({ item, dateIso });
    setCancelReason('');
    setLastCancellationId(null);
    setCancelDoneMsg(null);
    setLoadingCancelStudents(true);

    const dateFormatted = new Date(`${dateIso}T12:00:00`).toLocaleDateString('pt-BR');
    setCancelNotifyMessage(
      `Olá {{responsavel}}! Informamos que a aula de *${item.title}* (${item.startTime}–${item.endTime}) do dia *${dateFormatted}* precisou ser cancelada. Em breve avisaremos sobre a reposição. — Equipe HP Academy`
    );

    try {
      if (item.kind === 'class' && item.classId) {
        const { data: enrs } = await admDb()
          .from('enrollments')
          .select('student_id')
          .eq('class_id', item.classId)
          .eq('status', 'active');
        const ids = Array.from(new Set((enrs ?? []).map((e) => e.student_id)));
        const list = ids
          .map((id) => studentMap.get(id))
          .filter((s): s is Student => Boolean(s));
        setCancelStudents(list);
      } else if (item.rawEvent?.student_id) {
        const st = studentMap.get(item.rawEvent.student_id);
        setCancelStudents(st ? [st] : []);
      } else {
        setCancelStudents([]);
      }
    } finally {
      setLoadingCancelStudents(false);
    }
  }

  async function handleConfirmCancelClass(sendWhatsApp: boolean) {
    if (!cancelTarget || !cancelReason.trim()) return;
    setSubmittingCancel(true);
    setCancelDoneMsg(null);
    try {
      const { item, dateIso } = cancelTarget;

      let sentCount = 0;
      if (sendWhatsApp && cancelStudents.length > 0) {
        const resp = await fetch('/api/calendar/notify-cancellation', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session?.access_token || ''}`,
          },
          body: JSON.stringify({
            message: cancelNotifyMessage,
            recipients: cancelStudents.map((s) => ({
              studentName: s.full_name,
              guardianName: s.guardian_name || s.full_name,
              phone: s.guardian_whatsapp || s.whatsapp || '',
            })),
          }),
        });
        const data = await resp.json().catch(() => ({}));
        if (resp.ok) sentCount = data.sentCount || 0;
      }

      const { data: inserted, error } = await admDb()
        .from('class_cancellations')
        .insert({
          class_id: item.classId,
          calendar_event_id: item.rawEvent?.id || null,
          cancelled_date: dateIso,
          start_time: item.startTime,
          end_time: item.endTime,
          teacher_id: item.teacherId,
          reason: cancelReason.trim(),
          notified_students_count: sentCount,
          recorded_by: user?.id ?? null,
        })
        .select('*')
        .single();
      if (error) throw error;

      if (item.rawEvent?.id) {
        await admDb()
          .from('calendar_events')
          .update({ status: 'cancelled' })
          .eq('id', item.rawEvent.id);
      }

      setLastCancellationId(inserted.id);
      setCancelDoneMsg(
        sendWhatsApp
          ? `Cancelamento registrado e aviso enviado para ${sentCount} contato(s)!`
          : 'Cancelamento registrado no histórico de perdas.'
      );
      await loadAll();
    } catch (err) {
      setCancelDoneMsg(err instanceof Error ? err.message : 'Erro ao registrar cancelamento.');
    } finally {
      setSubmittingCancel(false);
    }
  }

  // Resumo legível dos filtros atualmente ativos na tela (WYSIWYG)
  const activeFilterSummary = useMemo(() => {
    const allCourseCount = programCourses.length || 4;
    const allSelected =
      selectedCourseCodes.length >= allCourseCount &&
      selectedEventTypes.length >= ALL_EVENT_TYPES.length;
    if (allSelected) return 'Todos os cursos e eventos';

    const parts: string[] = [];
    if (selectedCourseCodes.length > 0) {
      parts.push(selectedCourseCodes.map((c) => getCourseLabel(c)).join(', '));
    }
    if (selectedEventTypes.length > 0 && selectedEventTypes.length < ALL_EVENT_TYPES.length) {
      parts.push(selectedEventTypes.map((e) => EVENT_TYPE_META[e].label).join(', '));
    }
    return parts.join(' • ') || 'Nenhum filtro ativo';
  }, [selectedCourseCodes, selectedEventTypes, programCourses]);

  // Monta texto formatado da grade atualmente filtrada na tela para envio no WhatsApp
  function buildScheduleWhatsAppText(): string {
    const daysSource =
      mode === 'week'
        ? weekDays
        : monthDays
          .filter((d) => d.inMonth)
          .map((d) => ({
            ...d,
            full:
              WEEKDAYS_HEADER.find((h) => h.dow === d.dow)?.full ||
              d.date.toLocaleDateString('pt-BR'),
          }));

    const periodTitle =
      mode === 'week'
        ? `Semana ${weekDays[0].date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} a ${weekDays[6].date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}`
        : `${MONTHS_PT[cursor.getMonth()]} ${cursor.getFullYear()}`;

    const lines: string[] = [
      `📅 *Horários HP Academy — ${periodTitle}*`,
      `_${activeFilterSummary}_`,
      '',
    ];

    for (const day of daysSource) {
      const items = buildItemsForDay(day.dow, day.iso);
      if (items.length === 0) continue;
      const dateStr = day.date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
      lines.push(`*${day.full.toUpperCase()} (${dateStr})*`);
      for (const it of items) {
        const profSuffix = it.teacherName && it.teacherName !== '—' ? ` — Prof. ${it.teacherName}` : '';
        lines.push(`• ${it.startTime}–${it.endTime} | *${it.title}* (${it.subjectName})${profSuffix}`);
      }
      lines.push('');
    }

    if (lines.length <= 3) {
      lines.push('Nenhuma atividade encontrada para os filtros selecionados.');
    }
    lines.push('_Equipe HP Academy_');
    return lines.join('\n');
  }

  async function handleSendScheduleWhatsApp() {
    if (!waTargetPhone.trim()) return;
    setSendingScheduleWa(true);
    setScheduleWaFeedback(null);
    try {
      const resp = await fetch('/api/calendar/send-schedule-whatsapp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`,
        },
        body: JSON.stringify({
          phone: waTargetPhone,
          message: buildScheduleWhatsAppText(),
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || 'Erro ao enviar horários no WhatsApp.');
      setScheduleWaFeedback({
        type: 'ok',
        text: 'Grade de horários enviada no WhatsApp com sucesso!',
      });
    } catch (err) {
      setScheduleWaFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao enviar no WhatsApp.',
      });
    } finally {
      setSendingScheduleWa(false);
    }
  }

  const todayIso = toIsoDate(new Date());
  const hoursList = Array.from({ length: HOUR_END - HOUR_START + 1 }, (_, i) => HOUR_START + i);
  const totalGridHeight = (HOUR_END - HOUR_START) * HOUR_HEIGHT;

  const activeFiltersCount =
    selectedCourseCodes.length + selectedEventTypes.length;
  const totalPossibleFilters =
    (programCourses.length || 4) + ALL_EVENT_TYPES.length;

  const dayModalInfo = useMemo(() => {
    if (!dayModalIso) return null;
    const d = new Date(`${dayModalIso}T12:00:00`);
    const dow = d.getDay();
    const header = WEEKDAYS_HEADER.find((h) => h.dow === dow);
    const items = buildItemsForDay(dow, dayModalIso);
    return {
      iso: dayModalIso,
      label: `${header?.full || ''} — ${d.toLocaleDateString('pt-BR')}`,
      items,
      isPast: dayModalIso < todayIso,
    };
  }, [dayModalIso, schedules, events, cancellations, selectedCourseCodes, selectedEventTypes]);

  const filteredWaStudents = useMemo(() => {
    const q = waStudentSearch.trim().toLowerCase();
    if (!q) return [];
    return students
      .filter(
        (s) =>
          s.full_name.toLowerCase().includes(q) ||
          (s.whatsapp || '').includes(q) ||
          (s.guardian_whatsapp || '').includes(q)
      )
      .slice(0, 6);
  }, [students, waStudentSearch]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 gap-2 text-sm text-[#5a6577]">
        <Loader2 className="h-5 w-5 animate-spin text-[#012d63]" />
        Carregando calendário...
      </div>
    );
  }

  const weekLabel = `${weekDays[0].date.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: 'short',
  })} – ${weekDays[6].date.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })}`;

  return (
    <div className="space-y-4">
      {/* Topbar: Esquerda (Imprimir direto + WhatsApp + Semana/Mês + Filtros Cascata) | Direita (Navegação) */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* Ação direta 1: Imprimir / PDF do que está filtrado na tela */}
          <button
            type="button"
            onClick={() => window.print()}
            title="Imprimir ou baixar em PDF exatamente o que está filtrado na tela"
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#d0d9e6] bg-white hover:border-[#012d63] text-[#012d63] px-3 py-2 text-xs font-bold transition-colors cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5 text-[#eb5b29]" />
            Imprimir / PDF
          </button>

          {/* Ação direta 2: Enviar no WhatsApp a grade filtrada na tela */}
          <button
            type="button"
            onClick={() => {
              setScheduleWaFeedback(null);
              setWaModalOpen(true);
            }}
            title="Enviar no WhatsApp exatamente a grade filtrada na tela"
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#d0d9e6] bg-white hover:border-emerald-600 text-emerald-700 px-3 py-2 text-xs font-bold transition-colors cursor-pointer"
          >
            <Send className="h-3.5 w-3.5" />
            WhatsApp
          </button>

          {/* Ação direta 3: Configurar horários de atendimento presencial (LP /agendar) */}
          <button
            type="button"
            onClick={() => setSchedulingModalOpen(true)}
            title="Definir horários semanais e bloqueios para visitas presenciais (/agendar)"
            className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 px-3 py-2 text-xs font-bold transition-colors cursor-pointer"
          >
            <CalendarClock className="h-3.5 w-3.5" />
            Horários de Atendimento
          </button>

          {/* Seletor Semana | Mês */}
          <div className="inline-flex rounded-xl bg-white p-0.5 border border-[#d0d9e6]">
            <button
              type="button"
              onClick={() => setMode('week')}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer ${mode === 'week'
                ? 'bg-[#012d63] text-white'
                : 'text-[#5a6577] hover:text-[#012d63]'
                }`}
            >
              Semana
            </button>
            <button
              type="button"
              onClick={() => setMode('month')}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer ${mode === 'month'
                ? 'bg-[#012d63] text-white'
                : 'text-[#5a6577] hover:text-[#012d63]'
                }`}
            >
              Mês
            </button>
          </div>

          {/* Filtro em Cascata (Checkboxes por Curso e Evento) */}
          <div className="relative" ref={filterRef}>
            <button
              type="button"
              onClick={() => setFilterOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition-colors cursor-pointer ${activeFiltersCount < totalPossibleFilters
                ? 'border-[#eb5b29] bg-[#fff3ee] text-[#eb5b29]'
                : 'border-[#d0d9e6] bg-white text-[#012d63] hover:border-[#012d63]'
                }`}
            >
              <Filter className="h-3.5 w-3.5" />
              Filtros
              {activeFiltersCount < totalPossibleFilters && (
                <span className="rounded-full bg-[#eb5b29] text-white px-1.5 py-0.2 text-[10px]">
                  {activeFiltersCount}
                </span>
              )}
            </button>

            {filterOpen && (
              <div className="absolute left-0 mt-2 z-30 w-64 rounded-2xl border border-[#d0d9e6] bg-white p-3.5 space-y-3 animate-modal-enter">
                <div className="border-b border-[#e5e9f0] pb-2 space-y-1.5">
                  <span className="block text-[11px] font-bold uppercase tracking-wider text-[#012d63]">
                    Exibir no Calendário
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCourseCodes(
                          programCourses.length > 0
                            ? programCourses.map((p) => p.code)
                            : ['ENEM', 'SSA_1', 'SSA_2', 'SSA_3']
                        );
                        setSelectedEventTypes(ALL_EVENT_TYPES);
                      }}
                      className="rounded-lg bg-[#fff3ee] border border-[#f4c9b8] px-2.5 py-1 text-[10px] font-bold text-[#eb5b29] hover:bg-[#eb5b29] hover:text-white transition-colors cursor-pointer"
                    >
                      Marcar todos
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCourseCodes([]);
                        setSelectedEventTypes([]);
                      }}
                      className="rounded-lg bg-[#f6f7f9] border border-[#d0d9e6] px-2.5 py-1 text-[10px] font-bold text-[#5a6577] hover:border-[#012d63] hover:text-[#012d63] transition-colors cursor-pointer"
                    >
                      Limpar
                    </button>
                  </div>
                </div>

                {/* Cursos */}
                <div className="space-y-1.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[#8a94a6]">
                    Cursos / Turmas
                  </p>
                  {(programCourses.length > 0
                    ? programCourses
                    : [
                      { code: 'ENEM', name: 'ENEM', color: '#eb5b29' },
                      { code: 'SSA_1', name: 'SSA 1', color: '#012d63' },
                      { code: 'SSA_2', name: 'SSA 2', color: '#0a4388' },
                      { code: 'SSA_3', name: 'SSA 3', color: '#1459ad' },
                    ]
                  ).map((pc) => {
                    const checked = selectedCourseCodes.includes(pc.code);
                    return (
                      <label
                        key={pc.code}
                        className="flex items-center gap-2 text-xs font-semibold text-[#0f1f38] cursor-pointer py-0.5"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedCourseCodes((prev) => [...prev, pc.code]);
                            } else {
                              setSelectedCourseCodes((prev) => prev.filter((c) => c !== pc.code));
                            }
                          }}
                          className="rounded accent-[#012d63]"
                        />
                        <span
                          className="h-2 w-2 rounded-full shrink-0"
                          style={{ backgroundColor: pc.color }}
                        />
                        <span className="truncate">{pc.name}</span>
                      </label>
                    );
                  })}
                </div>

                {/* Tipos de Evento */}
                <div className="space-y-1.5 pt-2 border-t border-[#e5e9f0]">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[#8a94a6]">
                    Eventos & Atendimentos
                  </p>
                  {ALL_EVENT_TYPES.map((et) => {
                    const checked = selectedEventTypes.includes(et);
                    const meta = EVENT_TYPE_META[et];
                    return (
                      <label
                        key={et}
                        className="flex items-center gap-2 text-xs font-semibold text-[#0f1f38] cursor-pointer py-0.5"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedEventTypes((prev) => [...prev, et]);
                            } else {
                              setSelectedEventTypes((prev) => prev.filter((x) => x !== et));
                            }
                          }}
                          className="rounded accent-[#eb5b29]"
                        />
                        <span
                          className="h-2 w-2 rounded-full shrink-0"
                          style={{ backgroundColor: meta.color }}
                        />
                        <span>{meta.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Navegação de Data */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => shiftCursor(-1)}
            className="p-2 rounded-xl border border-[#d0d9e6] bg-white hover:border-[#012d63] text-[#012d63] cursor-pointer"
            aria-label="Anterior"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setNavDir(null);
              setCursor(new Date());
            }}
            className="rounded-xl border border-[#d0d9e6] bg-white hover:border-[#012d63] px-3 py-1.5 text-xs font-bold text-[#012d63] cursor-pointer"
          >
            Hoje
          </button>
          <button
            type="button"
            onClick={() => shiftCursor(1)}
            className="p-2 rounded-xl border border-[#d0d9e6] bg-white hover:border-[#012d63] text-[#012d63] cursor-pointer"
            aria-label="Próximo"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <span className="text-xs sm:text-sm font-bold text-[#012d63] ml-1 uppercase">
            {mode === 'week'
              ? weekLabel
              : `${MONTHS_PT[cursor.getMonth()]} ${cursor.getFullYear()}`}
          </span>
        </div>
      </div>

      {/* =================================================================== */}
      {/* VISÃO SEMANAL: TIMELINE PROPORCIONAL COM RÉGUA DE HORÁRIOS          */}
      {/* =================================================================== */}
      {mode === 'week' && (
        <div
          key={animKey}
          className={`hp-card overflow-x-auto ${navDir === 'left'
            ? 'animate-slide-week-left'
            : navDir === 'right'
              ? 'animate-slide-week-right'
              : 'animate-view-in'
            }`}
        >
          <div className="min-w-[820px]">
            {/* Cabeçalhos dos dias (clicáveis -> Modal do Dia) */}
            <div className="grid grid-cols-[56px_repeat(7,1fr)] border-b border-[#d8e0ec] bg-[#f4f6fa]">
              <div className="p-2 text-[10px] font-bold text-[#8a94a6] text-center flex items-center justify-center border-r border-[#e5e9f0]">
                HORA
              </div>
              {weekDays.map((day) => {
                const isToday = day.iso === todayIso;
                return (
                  <button
                    key={day.iso}
                    type="button"
                    onClick={() => setDayModalIso(day.iso)}
                    title="Clique para abrir a Agenda do Dia (Cancelamentos e Atas)"
                    className={`p-2.5 text-center border-r last:border-r-0 border-[#e5e9f0] transition-colors cursor-pointer group ${isToday ? 'bg-[#012d63] text-white' : 'hover:bg-[#e9eef6] text-[#012d63]'
                      }`}
                  >
                    <div
                      className={`text-[10px] font-bold tracking-wider ${isToday ? 'text-white/80' : 'text-[#5a6577]'
                        }`}
                    >
                      {day.label}
                    </div>
                    <div className="text-sm font-extrabold leading-tight mt-0.5">{day.dayNum}</div>
                  </button>
                );
              })}
            </div>

            {/* Corpo da Timeline */}
            <div className="grid grid-cols-[56px_repeat(7,1fr)] relative">
              {/* Régua de horários na esquerda */}
              <div
                className="relative border-r border-[#e5e9f0] bg-[#fafbfd]"
                style={{ height: totalGridHeight }}
              >
                {hoursList.slice(0, -1).map((h, idx) => (
                  <div
                    key={h}
                    className="absolute inset-x-0 text-right pr-2 text-[10px] font-semibold text-[#8a94a6] -mt-1.5"
                    style={{ top: idx * HOUR_HEIGHT }}
                  >
                    {String(h).padStart(2, '0')}:00
                  </div>
                ))}
              </div>

              {/* 7 colunas de dias */}
              {weekDays.map((day) => {
                const dayItems = buildItemsForDay(day.dow, day.iso);
                return (
                  <div
                    key={day.iso}
                    className="relative border-r last:border-r-0 border-[#e5e9f0] bg-white"
                    style={{ height: totalGridHeight }}
                  >
                    {/* Linhas horizontais das horas */}
                    {hoursList.slice(0, -1).map((h, idx) => (
                      <div
                        key={h}
                        className="absolute inset-x-0 border-t border-[#f0f3f8]"
                        style={{ top: idx * HOUR_HEIGHT }}
                      />
                    ))}

                    {/* Cards posicionados proporcionalmente ao horário real */}
                    {dayItems.map((item) => {
                      const startOffsetMin = Math.max(0, item.startMinutes - HOUR_START * 60);
                      const durationMin = Math.max(30, item.endMinutes - item.startMinutes);
                      const topPx = (startOffsetMin / 60) * HOUR_HEIGHT;
                      const heightPx = Math.max(28, (durationMin / 60) * HOUR_HEIGHT - 2);
                      const colTotal = item.colTotal || 1;
                      const colIndex = item.colIndex || 0;
                      const widthPct = 100 / colTotal;
                      const leftPct = colIndex * widthPct;

                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            if (item.kind === 'event' && item.rawEvent) {
                              openEditEvent(item.rawEvent);
                            } else {
                              setDayModalIso(day.iso);
                            }
                          }}
                          style={{
                            top: `${topPx}px`,
                            height: `${heightPx}px`,
                            left: `calc(${leftPct}% + 2px)`,
                            width: `calc(${widthPct}% - 4px)`,
                            borderLeftColor: item.color,
                          }}
                          className={`absolute rounded-lg border border-l-[3px] px-1.5 py-1 text-left overflow-hidden transition-colors cursor-pointer ${item.isCancelled
                            ? 'bg-red-50/90 border-red-200 opacity-70 line-through'
                            : item.kind === 'event'
                              ? 'bg-[#fff7f4] border-[#f4c9b8] hover:border-[#eb5b29]'
                              : 'bg-[#f4f7fc] border-[#d0d9e6] hover:border-[#012d63]'
                            }`}
                        >
                          <div className="text-[10px] font-extrabold text-[#012d63] truncate leading-tight">
                            {item.title}
                          </div>
                          <div className="text-[9px] font-semibold text-[#5a6577] truncate leading-tight">
                            {item.startTime}–{item.endTime}
                          </div>
                          {heightPx >= 46 && (
                            <div className="text-[9px] text-[#5a6577] truncate leading-tight mt-0.5">
                              {item.teacherName !== '—' ? item.teacherName.split(' ')[0] : item.subtitle}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>

            {/* Rodapé das colunas: botão "+ Adicionar" em cada dia */}
            <div className="grid grid-cols-[56px_repeat(7,1fr)] border-t border-[#d8e0ec] bg-[#f4f6fa]">
              <div className="border-r border-[#e5e9f0]" />
              {weekDays.map((day) => (
                <div
                  key={`add-${day.iso}`}
                  className="p-1.5 border-r last:border-r-0 border-[#e5e9f0]"
                >
                  <button
                    type="button"
                    onClick={() => openAddModal(day.iso)}
                    className="w-full rounded-lg border border-dashed border-[#c4d0e0] hover:border-[#eb5b29] hover:text-[#eb5b29] hover:bg-white py-1.5 text-[11px] font-bold text-[#5a6577] inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                    Adicionar
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* VISÃO MENSAL: CLICAR EM UM DIA VAI PARA A SEMANA DAQUELE DIA        */}
      {/* =================================================================== */}
      {mode === 'month' && (
        <div
          key={animKey}
          className="hp-card overflow-hidden animate-view-in"
        >
          <div className="grid grid-cols-7 border-b border-[#d8e0ec] bg-[#f4f6fa]">
            {WEEKDAYS_HEADER.map((h) => (
              <div
                key={h.dow}
                className="py-2 text-center text-[10px] font-bold uppercase text-[#5a6577] border-r last:border-r-0 border-[#e5e9f0]"
              >
                {h.label}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {monthDays.map((d) => {
              const items = buildItemsForDay(d.dow, d.iso);
              const isToday = d.iso === todayIso;
              return (
                <button
                  key={d.iso}
                  type="button"
                  onClick={() => {
                    setCursor(d.date);
                    setMode('week');
                  }}
                  title="Clique para abrir a visão semanal desta semana"
                  className={`min-h-[92px] p-1.5 border-b border-r border-[#e5e9f0] text-left align-top transition-colors cursor-pointer ${d.inMonth ? 'bg-white hover:bg-[#f4f7fc]' : 'bg-[#f6f7f9] opacity-50'
                    }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span
                      className={`text-xs font-bold inline-flex items-center justify-center h-6 w-6 rounded-full ${isToday ? 'bg-[#eb5b29] text-white' : 'text-[#012d63]'
                        }`}
                    >
                      {d.date.getDate()}
                    </span>
                    {items.length > 0 && (
                      <span className="text-[10px] font-bold text-[#8a94a6]">{items.length}</span>
                    )}
                  </div>
                  <div className="space-y-0.5">
                    {items.slice(0, 3).map((it) => (
                      <div
                        key={it.id}
                        style={{ borderLeftColor: it.color }}
                        className="truncate rounded bg-[#f4f7fc] border-l-2 px-1 py-0.5 text-[9px] font-bold text-[#012d63]"
                      >
                        {it.startTime} {it.title}
                      </div>
                    ))}
                    {items.length > 3 && (
                      <div className="text-[9px] font-bold text-[#eb5b29] pl-1">
                        +{items.length - 3} mais
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL DO DIA (Cabeçalho clicável: Detalhes + Aula Cancelada + Ata)  */}
      {/* =================================================================== */}
      <AppModal
        open={Boolean(dayModalInfo)}
        onClose={() => setDayModalIso(null)}
        maxWidthClass="max-w-2xl"
        zIndexClass="z-[60]"
      >
        {dayModalInfo && (
          <>
            <div className="hp-card-header px-5 py-4">
              <div className="flex items-center gap-2">
                <CalendarIcon className="h-4 w-4 text-[#eb5b29]" />
                <div>
                  <h3 className="text-sm font-bold text-[#012d63]">{dayModalInfo.label}</h3>
                  <p className="text-[11px] text-[#5a6577]">
                    {dayModalInfo.items.length} atividade(s) programada(s)
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const iso = dayModalInfo.iso;
                    setDayModalIso(null);
                    openAddModal(iso);
                  }}
                  className="inline-flex items-center gap-1 rounded-xl bg-[#eb5b29] hover:bg-[#d44d1f] text-white px-3 py-1.5 text-xs font-bold cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Adicionar
                </button>
                <button
                  type="button"
                  onClick={() => setDayModalIso(null)}
                  className="p-1.5 rounded-lg text-[#5a6577] hover:bg-white cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5 bg-[#f6f7f9]">
              {dayModalInfo.items.length === 0 ? (
                <div className="hp-card p-8 text-center text-xs text-[#8a94a6]">
                  Nenhuma aula ou evento programado para este dia.
                </div>
              ) : (
                dayModalInfo.items.map((item) => (
                  <div
                    key={item.id}
                    style={{ borderLeftColor: item.color }}
                    className={`hp-card border-l-4 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${item.isCancelled ? 'opacity-65 bg-red-50/40' : ''
                      }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-extrabold text-[#012d63]">{item.title}</span>
                        <span className="rounded-full bg-[#f4f6fa] border border-[#d8e0ec] px-2 py-0.5 text-[10px] font-bold text-[#5a6577]">
                          {item.courseLabel}
                        </span>
                        {item.isCancelled && (
                          <span className="rounded-full bg-red-100 text-red-700 px-2 py-0.5 text-[10px] font-bold">
                            CANCELADA
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-xs text-[#5a6577]">
                        <span className="inline-flex items-center gap-1 font-semibold text-[#0f1f38]">
                          <Clock className="h-3.5 w-3.5 text-[#eb5b29]" />
                          {item.startTime} – {item.endTime}
                        </span>
                        {item.eventType === 'atendimento' && item.rawEvent?.lead_name ? (
                          <>
                            <span>
                              Lead: <strong className="text-[#012d63]">{item.rawEvent.lead_name}</strong>
                            </span>
                            {item.rawEvent.lead_whatsapp && (
                              <a
                                href={`https://wa.me/${item.rawEvent.lead_whatsapp.replace(/\D/g, '')}`}
                                target="_blank"
                                rel="noreferrer"
                                className="font-bold text-emerald-700 hover:underline"
                              >
                                {formatPhoneMask(item.rawEvent.lead_whatsapp)}
                              </a>
                            )}
                            {item.rawEvent.lead_interest && (
                              <span className="rounded-md bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                                Interesse: {item.rawEvent.lead_interest}
                              </span>
                            )}
                          </>
                        ) : (
                          <>
                            <span>Matéria: {item.subjectName}</span>
                            <span>Prof.: {item.teacherName}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {item.eventType === 'atendimento' && item.rawEvent && !item.isCancelled ? (
                        <button
                          type="button"
                          onClick={async () => {
                            await admDb()
                              .from('calendar_events')
                              .update({ status: 'cancelled' })
                              .eq('id', item.rawEvent!.id);
                            setEvents((prev) => prev.filter((ev) => ev.id !== item.rawEvent!.id));
                          }}
                          className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 hover:bg-red-600 text-red-700 hover:text-white px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer"
                        >
                          <Ban className="h-3.5 w-3.5" />
                          Cancelar Visita
                        </button>
                      ) : !item.isCancelled ? (
                        <button
                          type="button"
                          onClick={() => openCancelClassModal(item, dayModalInfo.iso)}
                          className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 hover:bg-red-600 text-red-700 hover:text-white px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer"
                        >
                          <Ban className="h-3.5 w-3.5" />
                          Aula Cancelada
                        </button>
                      ) : null}
                      {item.kind === 'class' && item.classId && (
                        <button
                          type="button"
                          onClick={() => {
                            setAttendanceOverlay({
                              classId: item.classId!,
                              sessionDate: dayModalInfo.iso,
                              mode: dayModalInfo.isPast ? 'past' : 'upcoming',
                            });
                          }}
                          className="inline-flex items-center gap-1 rounded-xl bg-[#012d63] hover:bg-[#001f47] text-white px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer"
                        >
                          <ClipboardCheck className="h-3.5 w-3.5" />
                          Ata
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </AppModal>

      {/* =================================================================== */}
      {/* MODAL SOBREPOSTO: ATA DE AULA (preserva 100% estado do Calendário)  */}
      {/* =================================================================== */}
      <AppModal
        open={Boolean(attendanceOverlay)}
        onClose={() => setAttendanceOverlay(null)}
        maxWidthClass="max-w-4xl"
        zIndexClass="z-[70]"
      >
        {attendanceOverlay && (
          <>
            <div className="hp-card-header px-5 py-3.5 shrink-0">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#012d63]">
                <ClipboardCheck className="h-4 w-4 text-[#eb5b29]" />
                Ata de Aula — {new Date(`${attendanceOverlay.sessionDate}T12:00:00`).toLocaleDateString('pt-BR')}
              </div>
              <button
                type="button"
                onClick={() => setAttendanceOverlay(null)}
                className="p-1.5 rounded-lg text-[#5a6577] hover:bg-white hover:text-[#012d63] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 bg-[#f6f7f9]">
              <AttendanceView initialPrefill={attendanceOverlay} />
            </div>
          </>
        )}
      </AppModal>

      {/* =================================================================== */}
      {/* MODAL SECUNDÁRIO: AULA CANCELADA (Motivo + Aviso WhatsApp + Reposição) */}
      {/* =================================================================== */}
      <AppModal
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        maxWidthClass="max-w-lg"
        zIndexClass="z-[70]"
      >
        {cancelTarget && (
          <>
            <div className="hp-card-header px-5 py-3.5">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-red-700">
                <Ban className="h-4 w-4" />
                Registrar Aula Cancelada — {cancelTarget.item.title}
              </div>
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="p-1 text-[#8a94a6] hover:text-[#012d63] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <div>
                <label className="block text-[11px] font-bold uppercase text-[#5a6577] mb-1">
                  Motivo do cancelamento * (gravado para relatórios de perdas)
                </label>
                <input
                  type="text"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Ex: Imprevisto de saúde do professor, feriado, chuva forte..."
                  className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase text-[#012d63] flex items-center gap-1.5">
                    <Users className="h-3.5 w-3.5 text-[#eb5b29]" />
                    Alunos da aula ({cancelStudents.length})
                  </span>
                </div>
                {loadingCancelStudents ? (
                  <div className="text-xs text-[#8a94a6] flex items-center gap-1.5">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Carregando alunos...
                  </div>
                ) : cancelStudents.length === 0 ? (
                  <p className="text-xs text-[#8a94a6] bg-[#f6f7f9] rounded-xl p-2.5">
                    Nenhum aluno ativo vinculado a esta aula.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-2 rounded-xl border border-[#e5e9f0] bg-[#f6f7f9]">
                    {cancelStudents.map((st) => (
                      <span
                        key={st.id}
                        className="inline-flex items-center gap-1 rounded-full bg-white border border-[#d0d9e6] px-2.5 py-1 text-[11px] font-semibold text-[#0f1f38]"
                      >
                        {st.full_name}
                        <button
                          type="button"
                          onClick={() =>
                            setCancelStudents((prev) => prev.filter((x) => x.id !== st.id))
                          }
                          className="text-[#8a94a6] hover:text-red-600 cursor-pointer"
                          title="Remover da lista de aviso"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-[#5a6577] mb-1">
                  Mensagem de aviso no WhatsApp (editável)
                </label>
                <textarea
                  rows={3}
                  value={cancelNotifyMessage}
                  onChange={(e) => setCancelNotifyMessage(e.target.value)}
                  className="w-full rounded-xl border border-[#d0d9e6] bg-white p-2.5 text-xs text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
                />
              </div>

              {cancelDoneMsg && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs font-medium text-emerald-700 flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{cancelDoneMsg}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#e5e9f0]">
                {lastCancellationId ? (
                  <button
                    type="button"
                    onClick={() => {
                      const target = cancelTarget;
                      const cancId = lastCancellationId;
                      setCancelTarget(null);
                      setDayModalIso(null);
                      openAddModal(addDaysIso(target.dateIso, 7), 'reposicao', {
                        teacherId: target.item.teacherId,
                        classId: target.item.classId,
                        title: `Reposição — ${target.item.title}`,
                        replacesCancellationId: cancId,
                      });
                    }}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white px-4 py-2.5 text-xs font-bold cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Agendar Aula de Reposição agora
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={submittingCancel || !cancelReason.trim()}
                      onClick={() => handleConfirmCancelClass(false)}
                      className="rounded-xl border border-[#d0d9e6] bg-white hover:bg-[#f6f7f9] disabled:opacity-40 px-3.5 py-2 text-xs font-bold text-[#012d63] cursor-pointer"
                    >
                      Apenas registrar
                    </button>
                    <button
                      type="button"
                      disabled={
                        submittingCancel || !cancelReason.trim() || cancelStudents.length === 0
                      }
                      onClick={() => handleConfirmCancelClass(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#eb5b29] hover:bg-[#d44d1f] disabled:opacity-40 text-white px-4 py-2 text-xs font-bold cursor-pointer"
                    >
                      {submittingCancel ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      Registrar e Avisar Todos ({cancelStudents.length})
                    </button>
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </AppModal>

      {/* =================================================================== */}
      {/* MODAL UNIFICADO "+ ADICIONAR"                                       */}
      {/* =================================================================== */}
      <AppModal
        open={addModalOpen}
        onClose={() => {
          setAddModalDirty(false);
          setAddModalOpen(false);
        }}
        isDirty={addModalDirty}
        maxWidthClass="max-w-lg"
        zIndexClass="z-[70]"
      >
        <form
          onSubmit={handleSaveEvent}
          onChange={() => setAddModalDirty(true)}
          className="overflow-y-auto p-5 space-y-4"
        >
          <div className="flex items-center justify-between border-b border-[#e5e9f0] pb-3">
            <h3 className="text-sm font-bold text-[#012d63]">
              {editingId ? 'Editar Evento' : 'Adicionar ao Calendário'}
            </h3>
            <button
              type="button"
              onClick={() => setAddModalOpen(false)}
              className="p-1 text-[#8a94a6] hover:text-[#012d63] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Seletor do Tipo de Evento */}
          <div className="space-y-1.5">
            <label className="block text-[11px] font-bold uppercase text-[#5a6577]">
              Tipo de evento
            </label>
            <div className="flex flex-wrap gap-1.5">
              {ALL_EVENT_TYPES.map((t) => {
                const selected = eventType === t;
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setEventType(t)}
                    className={`rounded-xl px-3 py-1.5 text-xs font-bold border transition-colors cursor-pointer ${selected
                      ? 'bg-[#012d63] text-white border-[#012d63]'
                      : 'bg-[#f6f7f9] text-[#5a6577] border-[#d0d9e6] hover:border-[#012d63]/40'
                      }`}
                  >
                    {EVENT_TYPE_META[t].label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Campos específicos */}
          {eventType !== 'particular' && (
            <div>
              <label className="block text-[11px] font-bold uppercase text-[#5a6577] mb-1">
                Título
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={`Ex: ${EVENT_TYPE_META[eventType].label}...`}
                className="w-full rounded-xl border border-[#d0d9e6] px-3 py-2 text-xs text-[#0f1f38]"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {(eventType === 'particular' || eventType === 'reposicao' || eventType === 'extra') && (
              <div>
                <label className="block text-[11px] font-bold uppercase text-[#5a6577] mb-1">
                  Aluno {eventType === 'particular' ? '*' : '(opcional)'}
                </label>
                <select
                  required={eventType === 'particular'}
                  value={studentId}
                  onChange={(e) => setStudentId(e.target.value)}
                  className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs font-semibold text-[#0f1f38]"
                >
                  <option value="">Selecione o aluno...</option>
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.full_name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-bold uppercase text-[#5a6577] mb-1">
                Professor / Responsável {eventType === 'particular' ? '*' : '(opcional)'}
              </label>
              <select
                required={eventType === 'particular'}
                value={teacherId}
                onChange={(e) => setTeacherId(e.target.value)}
                className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs font-semibold text-[#0f1f38]"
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

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block text-[11px] font-bold uppercase text-[#5a6577] mb-1">
                Data
              </label>
              <input
                type="date"
                required
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
                className="w-full rounded-xl border border-[#d0d9e6] px-2.5 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-[#5a6577] mb-1">
                Início
              </label>
              <input
                type="time"
                required
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="w-full rounded-xl border border-[#d0d9e6] px-2.5 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-[#5a6577] mb-1">
                Fim
              </label>
              <input
                type="time"
                required
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="w-full rounded-xl border border-[#d0d9e6] px-2.5 py-2 text-xs"
              />
            </div>
          </div>

          {/* Recorrência e Valor Unitário para Aula Particular */}
          {eventType === 'particular' && !editingId && (
            <div className="rounded-xl border border-[#f4c9b8] bg-[#fff7f4] p-3.5 space-y-2.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-[#012d63] mb-1">
                    Quantas vezes se repete?
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={52}
                    value={repeatCount}
                    onChange={(e) =>
                      setRepeatCount(Math.max(1, Math.min(52, Number(e.target.value) || 1)))
                    }
                    className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-sm font-bold text-[#012d63]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-[#012d63] mb-1">
                    Valor unitário da aula (R$)
                  </label>
                  <input
                    type="number"
                    step="5"
                    min="0"
                    value={unitPrice}
                    onChange={(e) => setUnitPrice(e.target.value)}
                    className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-sm font-bold text-[#012d63]"
                  />
                </div>
              </div>
              <p className="text-[11px] text-[#5a6577]">
                Serão agendadas{' '}
                <strong className="text-[#012d63]">{repeatCount} aula(s) semanal(is)</strong> e
                gerados{' '}
                <strong className="text-[#eb5b29]">
                  {repeatCount} card(s) de{' '}
                  {formatCurrencyBr(Number.parseFloat(unitPrice.replace(',', '.')) || 0)}
                </strong>{' '}
                no Acompanhamento Financeiro do aluno (conectados ao PIX do professor).
              </p>
            </div>
          )}

          <div>
            <label className="block text-[11px] font-bold uppercase text-[#5a6577] mb-1">
              Observações
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Detalhes opcionais..."
              className="w-full rounded-xl border border-[#d0d9e6] p-2.5 text-xs"
            />
          </div>

          {modalError && (
            <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs font-medium text-red-700">
              {modalError}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#e5e9f0]">
            {editingId ? (
              <button
                type="button"
                onClick={() => handleDeleteEvent(editingId)}
                className="inline-flex items-center gap-1 rounded-xl px-3 py-2 text-xs font-bold text-red-600 hover:bg-red-50 cursor-pointer"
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
                onClick={() => setAddModalOpen(false)}
                className="rounded-xl border border-[#d0d9e6] px-4 py-2 text-xs font-bold text-[#5a6577] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#eb5b29] hover:bg-[#d44d1f] disabled:opacity-50 text-white px-4 py-2 text-xs font-bold cursor-pointer"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                Salvar
              </button>
            </div>
          </div>
        </form>
      </AppModal>

      {/* =================================================================== */}
      {/* MODAL ENXUTO: ENVIAR GRADE FILTRADA NO WHATSAPP                     */}
      {/* =================================================================== */}
      <AppModal
        open={waModalOpen}
        onClose={() => setWaModalOpen(false)}
        maxWidthClass="max-w-lg"
        zIndexClass="z-[70]"
      >
        <div className="p-5 space-y-4 overflow-y-auto">
          <div className="flex items-center justify-between border-b border-[#e5e9f0] pb-3">
            <div className="flex items-center gap-2 text-sm font-bold text-[#012d63]">
              <Send className="h-4 w-4 text-emerald-600" />
              Enviar Grade no WhatsApp
            </div>
            <button
              type="button"
              onClick={() => setWaModalOpen(false)}
              className="p-1 text-[#8a94a6] hover:text-[#012d63] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Resumo automático do que será enviado (WYSIWYG) */}
          <div className="rounded-xl bg-[#f6f7f9] border border-[#d8e0ec] px-3.5 py-2.5 text-xs space-y-0.5">
            <p className="font-bold text-[#012d63]">
              Visão: {mode === 'week' ? `Semana (${weekLabel})` : `${MONTHS_PT[cursor.getMonth()]} ${cursor.getFullYear()}`}
            </p>
            <p className="text-[#5a6577]">
              Filtros ativos: <strong className="text-[#0f1f38]">{activeFilterSummary}</strong>
            </p>
          </div>

          <div className="space-y-3">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-[#8a94a6] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={waStudentSearch}
                onChange={(e) => setWaStudentSearch(e.target.value)}
                placeholder="Pesquisar aluno cadastrado..."
                className="w-full rounded-xl border border-[#d0d9e6] pl-8 pr-3 py-2 text-xs"
              />
            </div>

            {filteredWaStudents.length > 0 && (
              <div className="rounded-xl border border-[#d8e0ec] divide-y divide-[#e5e9f0] max-h-36 overflow-y-auto">
                {filteredWaStudents.map((st) => {
                  const phone = st.whatsapp || st.guardian_whatsapp || '';
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => {
                        setWaTargetPhone(formatPhoneMask(phone));
                        setWaStudentSearch(st.full_name);
                      }}
                      className="w-full px-3 py-2 text-left text-xs hover:bg-[#f6f7f9] flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="font-bold text-[#012d63] truncate">{st.full_name}</span>
                      <span className="text-[#5a6577] shrink-0">
                        {formatPhoneMask(phone) || 'Sem WhatsApp'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex gap-2">
              <input
                type="tel"
                value={waTargetPhone}
                onChange={(e) => setWaTargetPhone(formatPhoneMask(e.target.value))}
                placeholder="Número WhatsApp (aluno, visitante ou parceiro)"
                className="flex-1 rounded-xl border border-[#d0d9e6] px-3 py-2 text-xs"
              />
              <button
                type="button"
                disabled={sendingScheduleWa || !waTargetPhone.trim()}
                onClick={handleSendScheduleWhatsApp}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white px-4 py-2 text-xs font-bold cursor-pointer shrink-0"
              >
                {sendingScheduleWa ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                Enviar
              </button>
            </div>

            {scheduleWaFeedback && (
              <div
                className={`rounded-xl px-3 py-2 text-xs font-medium ${scheduleWaFeedback.type === 'ok'
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-red-50 text-red-700 border border-red-200'
                  }`}
              >
                {scheduleWaFeedback.text}
              </div>
            )}
          </div>
        </div>
      </AppModal>

      {/* Folha oculta de Impressão A4 limpa — desmontada quando o modal de Ata está aberto para não conflitar */}
      {!attendanceOverlay && (
        <PrintSheet>
        <div className="calendar-print-sheet">
        <div className="flex items-center justify-between border-b-2 border-[#012d63] pb-3 mb-4">
          <div>
            <h1 className="text-lg font-extrabold text-[#012d63]">HP Academy — Grade de Horários</h1>
            <p className="text-xs text-[#5a6577]">
              {mode === 'week'
                ? `Semana ${weekLabel}`
                : `${MONTHS_PT[cursor.getMonth()]} ${cursor.getFullYear()}`}{' '}
              • {activeFilterSummary}
            </p>
          </div>
          <span className="text-xs font-bold text-[#012d63]">hpacademy.com.br</span>
        </div>

        <div className="grid grid-cols-1 gap-3">
          {(mode === 'week'
            ? weekDays
            : monthDays
              .filter((d) => d.inMonth)
              .map((d) => ({
                ...d,
                full:
                  WEEKDAYS_HEADER.find((h) => h.dow === d.dow)?.full ||
                  d.date.toLocaleDateString('pt-BR'),
              }))
          ).map((day) => {
            const items = buildItemsForDay(day.dow, day.iso);
            if (items.length === 0) return null;
            return (
              <div key={`print-${day.iso}`} className="border border-[#d0d9e6] rounded-xl p-3">
                <h2 className="text-xs font-extrabold uppercase text-[#012d63] border-b border-[#e5e9f0] pb-1 mb-2">
                  {day.full} ({day.date.toLocaleDateString('pt-BR')})
                </h2>
                <div className="space-y-1">
                  {items.map((it) => (
                    <div key={`p-${it.id}`} className="flex items-center justify-between text-xs">
                      <span className="font-bold text-[#0f1f38]">
                        {it.startTime} – {it.endTime} • {it.title} ({it.subjectName})
                      </span>
                      <span className="text-[#5a6577]">
                        {it.teacherName && it.teacherName !== '—' ? `Prof. ${it.teacherName}` : it.courseLabel}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
        </PrintSheet>
      )}
      {/* Modal de Configuração de Horários de Atendimento (Visitas Presenciais /agendar) */}
      <SchedulingSettingsModal
        open={schedulingModalOpen}
        onClose={() => setSchedulingModalOpen(false)}
        teachers={teachers}
      />
    </div>
  );
}
