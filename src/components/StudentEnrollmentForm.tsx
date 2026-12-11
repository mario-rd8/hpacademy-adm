import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  ExternalLink,
  FileDown,
  FileText,
  Loader2,
  Mail,
  MessageCircle,
  Plus,
  Receipt,
  Save,
  Send,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { admDb, supabase } from '../services/supabaseClient';
import type {
  ChurnReason,
  ClassFormat,
  ClassItem,
  ComboRule,
  Course,
  CourseTeacher,
  CrmPendingLead,
  Enrollment,
  EvaluationCode,
  Installment,
  Modality,
  PedagogicalEvaluation,
  PrivateLessonCharge,
  ProgramCourse,
  Reservation,
  School,
  Student,
  StudentContract,
  Subject,
  Teacher,
} from '../types/database.types';
import {
  calculateSelectionPricing,
  modalityToBillingScope,
  syncStudentInstallments,
  type SelectedCourseInput,
} from '../utils/financialEngine';
import {
  formatCpfMask,
  formatCurrencyBr,
  formatPhoneMask,
  MONTHS_SHORT,
  normalizePhoneToDb,
} from '../utils/format';
import { AppModal } from './AppModal';
import { UnsavedChangesModal } from './UnsavedChangesModal';
import {
  DEFAULT_SSA_CONTRACT_TEMPLATE,
  DEFAULT_TEACHER_CONTRACT_TEMPLATE,
} from '../utils/contractTemplates';

interface StudentEnrollmentFormProps {
  studentId: string | 'new';
  prefillLead?: CrmPendingLead | null;
  prefillReservation?: Reservation | null;
  onBack: () => void;
  onSaved: (studentId: string) => void;
  onEmitBilling: (studentId: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
  registerSaveHandler?: (fn: (() => Promise<boolean>) | null) => void;
}

const EVAL_CODES: EvaluationCode[] = ['AV1', 'AV2', 'AV3'];
const SSA_MODALITIES: Modality[] = ['SSA_1', 'SSA_2', 'SSA_3'];

export function StudentEnrollmentForm({
  studentId,
  prefillLead,
  prefillReservation,
  onBack,
  onSaved,
  onEmitBilling,
  onDirtyChange,
  registerSaveHandler,
}: StudentEnrollmentFormProps) {
  const { user, session } = useAuth();
  const currentYear = new Date().getFullYear();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [defaultAcademicYear, setDefaultAcademicYear] = useState<number>(currentYear);
  const [academicYear, setAcademicYear] = useState<number>(currentYear);
  const [isEditing, setIsEditing] = useState<boolean>(studentId === 'new');
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
    linkUrl?: string;
  } | null>(null);

  // Catálogos
  const [schools, setSchools] = useState<School[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [programCourses, setProgramCourses] = useState<ProgramCourse[]>([]);
  const [courseTeachers, setCourseTeachers] = useState<CourseTeacher[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [comboRules, setComboRules] = useState<ComboRule[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [ssaContract, setSsaContract] = useState<{
    path: string | null;
    name: string | null;
    template: string;
  }>({
    path: null,
    name: null,
    template: '',
  });
  const [studentContracts, setStudentContracts] = useState<StudentContract[]>([]);
  const [sendViaWhatsApp, setSendViaWhatsApp] = useState(true);
  const [sendViaEmail, setSendViaEmail] = useState(true);
  const [copiedContractToken, setCopiedContractToken] = useState<string | null>(null);

  // WhatsApp photo + Envio de Contratos
  const [fetchingWaPhoto, setFetchingWaPhoto] = useState(false);
  const [contractModalOpen, setContractModalOpen] = useState(false);
  const [sendingContracts, setSendingContracts] = useState(false);

  // Dados do aluno
  const [savedStudent, setSavedStudent] = useState<Student | null>(null);
  const [fullName, setFullName] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [schoolId, setSchoolId] = useState('');
  const [newSchoolName, setNewSchoolName] = useState('');
  const [creatingSchool, setCreatingSchool] = useState(false);

  const [guardianName, setGuardianName] = useState('');
  const [guardianWhatsapp, setGuardianWhatsapp] = useState('');
  const [guardianCpf, setGuardianCpf] = useState('');
  const [guardianEmail, setGuardianEmail] = useState('');

  const [format, setFormat] = useState<ClassFormat>('presencial');
  const [dueDay, setDueDay] = useState<number>(10);
  const [lateFeeAmount, setLateFeeAmount] = useState<number>(100);
  const [enrolledAt, setEnrolledAt] = useState<string>(new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [active, setActive] = useState(true);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  // Barra pedagógica / operacional
  const [receivedHandout, setReceivedHandout] = useState(false);
  const [pedagogicalLevel, setPedagogicalLevel] = useState<number | ''>('');
  const [evaluations, setEvaluations] = useState<Record<EvaluationCode, boolean>>({
    AV1: false,
    AV2: false,
    AV3: false,
  });
  const [attendanceSummary, setAttendanceSummary] = useState({ present: 0, absent: 0 });

  // Seleção de cursos/turmas (híbrido: ENEM + SSA 1/2/3 + Particular)
  const [selections, setSelections] = useState<SelectedCourseInput[]>([]);

  // Financeiro (cards MAT + JAN..DEZ + Aulas Particulares individuais)
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [installments, setInstallments] = useState<Installment[]>([]);
  const [privateCharges, setPrivateCharges] = useState<PrivateLessonCharge[]>([]);
  const [togglingCardId, setTogglingCardId] = useState<string | null>(null);
  const [togglingPrivateId, setTogglingPrivateId] = useState<string | null>(null);

  // Mini-modal para edição manual de valor / baixa nos cards do Acompanhamento Financeiro
  const [cardModal, setCardModal] = useState<{
    kind: 'installment' | 'private';
    id: string;
    title: string;
    currentStatus: string;
    amountStr: string;
    notes: string;
  } | null>(null);
  const [savingCardModal, setSavingCardModal] = useState(false);

  // Churn (Cancelamento / Reativação)
  const [churnReasons, setChurnReasons] = useState<ChurnReason[]>([]);
  const [churnModalOpen, setChurnModalOpen] = useState(false);
  const [churnReasonId, setChurnReasonId] = useState('');
  const [churnNotes, setChurnNotes] = useState('');
  const [churnDate, setChurnDate] = useState(new Date().toISOString().slice(0, 10));
  const [savingChurn, setSavingChurn] = useState(false);

  // Dirty State
  const [formDirty, setFormDirty] = useState(false);
  const [confirmBackOpen, setConfirmBackOpen] = useState(false);

  useEffect(() => {
    onDirtyChange?.(formDirty);
  }, [formDirty, onDirtyChange]);

  // Carrega catálogos uma única vez
  useEffect(() => {
    let mounted = true;
    async function loadCatalogs() {
      const [schRes, subRes, crsRes, ctRes, clsRes, cmbRes, teaRes, cfgRes, churnRes, pcRes] =
        await Promise.all([
          admDb().from('schools').select('*').order('name'),
          admDb().from('subjects').select('*').eq('active', true).order('position'),
          admDb().from('courses').select('*').eq('active', true),
          admDb().from('course_teachers').select('course_id, teacher_id'),
          admDb().from('classes').select('*').eq('active', true).order('code'),
          admDb().from('combo_rules').select('*'),
          admDb().from('teachers').select('*'),
          admDb()
            .from('settings')
            .select(
              'ssa_contract_path, ssa_contract_name, ssa_contract_template, default_late_fee, default_academic_year'
            )
            .eq('id', true)
            .maybeSingle(),
          admDb().from('churn_reasons').select('*').eq('active', true).order('position'),
          admDb().from('program_courses').select('*').eq('active', true).order('position'),
        ]);
      if (!mounted) return;
      setSchools((schRes.data ?? []) as School[]);
      setSubjects((subRes.data ?? []) as Subject[]);
      setCourses((crsRes.data ?? []) as Course[]);
      setCourseTeachers((ctRes.data ?? []) as CourseTeacher[]);
      setClasses((clsRes.data ?? []) as ClassItem[]);
      setComboRules((cmbRes.data ?? []) as ComboRule[]);
      setTeachers((teaRes.data ?? []) as Teacher[]);
      setChurnReasons((churnRes.data ?? []) as ChurnReason[]);
      setProgramCourses((pcRes.data ?? []) as ProgramCourse[]);
      if (cfgRes.data) {
        setSsaContract({
          path: cfgRes.data.ssa_contract_path || null,
          name: cfgRes.data.ssa_contract_name || null,
          template: cfgRes.data.ssa_contract_template || '',
        });
        if (cfgRes.data.default_academic_year != null) {
          const defYr = Number(cfgRes.data.default_academic_year) || currentYear;
          setDefaultAcademicYear(defYr);
          setAcademicYear(defYr);
        }
        if (studentId === 'new' && cfgRes.data.default_late_fee != null) {
          setLateFeeAmount(Number(cfgRes.data.default_late_fee) || 0);
        }
      }
    }
    loadCatalogs();
    return () => {
      mounted = false;
    };
  }, []);

  // Carrega dados do aluno (ou pré-preenche lead do CRM)
  async function loadStudentData(targetId: string, year: number) {
    setLoading(true);
    const [stuRes, enrRes, evalRes, instRes, attRes, privRes, ctrRes] = await Promise.all([
      admDb().from('students').select('*').eq('id', targetId).single(),
      admDb()
        .from('enrollments')
        .select('*')
        .eq('student_id', targetId)
        .eq('academic_year', year)
        .eq('status', 'active'),
      admDb()
        .from('pedagogical_evaluations')
        .select('*')
        .eq('student_id', targetId)
        .eq('academic_year', year),
      admDb()
        .from('installments')
        .select('*')
        .eq('student_id', targetId)
        .eq('academic_year', year)
        .neq('status', 'cancelled')
        .order('reference_month'),
      admDb().from('attendance_records').select('present').eq('student_id', targetId),
      admDb()
        .from('private_lesson_charges')
        .select('*')
        .eq('student_id', targetId)
        .neq('status', 'cancelled')
        .order('lesson_date', { ascending: true })
        .order('lesson_index', { ascending: true }),
      admDb()
        .from('student_contracts')
        .select('*')
        .eq('student_id', targetId)
        .eq('academic_year', year)
        .neq('status', 'cancelled')
        .order('created_at', { ascending: false }),
    ]);

    if (stuRes.data) {
      const s = stuRes.data as Student;
      setSavedStudent(s);
      setFullName(s.full_name);
      setWhatsapp(formatPhoneMask(s.whatsapp || ''));
      setBirthDate(s.birth_date || '');
      setSchoolId(s.school_id || '');
      setGuardianName(s.guardian_name || '');
      setGuardianWhatsapp(formatPhoneMask(s.guardian_whatsapp || ''));
      setGuardianCpf(formatCpfMask(s.guardian_cpf || ''));
      setGuardianEmail(s.guardian_email || '');
      setFormat(s.format);
      setDueDay(s.due_day);
      setLateFeeAmount(s.late_fee_amount != null ? Number(s.late_fee_amount) : 100);
      setEnrolledAt(s.enrolled_at);
      setNotes(s.notes || '');
      setActive(s.active);
      setAvatarUrl(s.avatar_url || null);
      setReceivedHandout(s.received_handout);
      setPedagogicalLevel(s.pedagogical_level ?? '');
    }

    const enrList = (enrRes.data ?? []) as Enrollment[];
    setEnrollments(enrList);

    setSelections(
      enrList.map((e) => ({
        courseId: e.course_id,
        classId: e.class_id,
        teacherId: e.teacher_id,
        modality: e.modality,
        discountPct: Number(e.discount_pct) || 0,
        customEnrollmentFee: Number(e.enrollment_fee),
        customNetMonthlyFee: Number(e.net_monthly_fee),
      }))
    );

    const evalMap: Record<EvaluationCode, boolean> = { AV1: false, AV2: false, AV3: false };
    for (const ev of (evalRes.data ?? []) as PedagogicalEvaluation[]) {
      evalMap[ev.code] = ev.completed;
    }
    setEvaluations(evalMap);

    setInstallments((instRes.data ?? []) as Installment[]);
    setPrivateCharges((privRes.data ?? []) as PrivateLessonCharge[]);
    setStudentContracts((ctrRes.data ?? []) as StudentContract[]);

    const attList = attRes.data ?? [];
    setAttendanceSummary({
      present: attList.filter((a) => a.present).length,
      absent: attList.filter((a) => !a.present).length,
    });

    setFormDirty(false);
    setLoading(false);
  }

  useEffect(() => {
    if (studentId === 'new') {
      setSavedStudent(null);
      setIsEditing(true);
      if (prefillReservation) {
        setFullName(prefillReservation.student_name || '');
        setWhatsapp(formatPhoneMask(prefillReservation.student_whatsapp || ''));
        setBirthDate(prefillReservation.birth_date || '');
        setGuardianName(prefillReservation.guardian_name || '');
        setGuardianWhatsapp(formatPhoneMask(prefillReservation.guardian_whatsapp || ''));
        setGuardianCpf(formatCpfMask(prefillReservation.guardian_cpf || ''));
        setGuardianEmail(prefillReservation.guardian_email || '');
        setDueDay(prefillReservation.due_day || 10);
        setNotes(prefillReservation.notes || '');
        setAvatarUrl(null);

        const rCourses = Array.isArray(prefillReservation.selected_courses)
          ? prefillReservation.selected_courses
          : [];

        setSelections(
          rCourses.map((rc) => {
            const cls = rc.class_id ? classes.find((cl) => cl.id === rc.class_id) : null;
            const crs = courses.find((c) => c.id === rc.course_id);
            const fallbackTeacher =
              cls?.teacher_id ||
              crs?.payout_recipient_teacher_id ||
              courseTeachers.find((ct) => ct.course_id === rc.course_id)?.teacher_id ||
              null;
            return {
              courseId: rc.course_id,
              classId: rc.class_id,
              teacherId: fallbackTeacher,
              modality: rc.modality,
              discountPct: 0,
            };
          })
        );
      } else {
        setFullName(prefillLead?.name || '');
        setWhatsapp(formatPhoneMask(prefillLead?.phone || ''));
        setAvatarUrl(prefillLead?.avatar_url || null);
        setSelections([]);
      }
      setEnrollments([]);
      setInstallments([]);
      setEvaluations({ AV1: false, AV2: false, AV3: false });
      setAttendanceSummary({ present: 0, absent: 0 });
      setLoading(false);
      return;
    }
    setIsEditing(false);
    loadStudentData(studentId, academicYear);
  }, [studentId, academicYear, prefillLead, prefillReservation, classes, courses, courseTeachers]);

  // Preview de avatar (URL externa do WhatsApp ou bucket privado adm-media)
  useEffect(() => {
    let activeFlag = true;
    async function resolveAvatar() {
      if (!avatarUrl) {
        setAvatarPreview(null);
        return;
      }
      if (avatarUrl.startsWith('http')) {
        setAvatarPreview(avatarUrl);
        return;
      }
      const { data } = await supabase.storage.from('adm-media').createSignedUrl(avatarUrl, 3600);
      if (activeFlag && data?.signedUrl) setAvatarPreview(data.signedUrl);
    }
    resolveAvatar();
    return () => {
      activeFlag = false;
    };
  }, [avatarUrl]);

  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const courseMap = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);
  const classMap = useMemo(() => new Map(classes.map((c) => [c.id, c])), [classes]);

  // Precificação ao vivo (combos separados por modalidade + descontos individuais)
  const pricedLines = useMemo(
    () => calculateSelectionPricing(selections, courses, comboRules),
    [selections, courses, comboRules]
  );

  // Opções clicáveis por linha de modalidade
  function getOptionsForModality(modality: Modality) {
    const modCourses = courses.filter((c) => c.modality === modality);
    const buttons: Array<{
      key: string;
      label: string;
      courseId: string;
      classId: string | null;
      teacherId: string | null;
      modality: Modality;
    }> = [];

    for (const c of modCourses) {
      const sub = subjectMap.get(c.subject_id);
      if (!sub) continue;
      const defaultTeacher =
        c.payout_recipient_teacher_id ||
        courseTeachers.find((ct) => ct.course_id === c.id)?.teacher_id ||
        null;

      const courseClasses = classes.filter((cl) => cl.course_id === c.id);
      if (courseClasses.length > 0) {
        for (const cl of courseClasses) {
          buttons.push({
            key: `${c.id}:${cl.id}`,
            label: cl.code,
            courseId: c.id,
            classId: cl.id,
            teacherId: cl.teacher_id || defaultTeacher,
            modality,
          });
        }
      } else if (selections.some((s) => s.courseId === c.id && s.classId === null)) {
        // Mantém visível apenas se o aluno já possuía matrícula legada sem turma
        buttons.push({
          key: `${c.id}:none`,
          label: sub.code,
          courseId: c.id,
          classId: null,
          teacherId: defaultTeacher,
          modality,
        });
      }
    }
    return buttons;
  }

  function toggleSelection(opt: {
    courseId: string;
    classId: string | null;
    teacherId: string | null;
    modality: Modality;
  }) {
    if (!isEditing) return;
    setSelections((prev) => {
      const exactIdx = prev.findIndex(
        (s) => s.courseId === opt.courseId && s.classId === opt.classId
      );
      if (exactIdx >= 0) {
        return prev.filter((_, i) => i !== exactIdx);
      }
      // Se já havia outra turma do mesmo curso (ex: QUI1 -> QUI2), substitui
      const withoutSameCourse = prev.filter((s) => s.courseId !== opt.courseId);
      return [
        ...withoutSameCourse,
        {
          courseId: opt.courseId,
          classId: opt.classId,
          teacherId: opt.teacherId,
          modality: opt.modality,
          discountPct: 0,
        },
      ];
    });
    setFormDirty(true);
  }

  function updateDiscount(courseId: string, pct: number) {
    if (!isEditing) return;
    setSelections((prev) =>
      prev.map((s) =>
        s.courseId === courseId ? { ...s, discountPct: pct, customNetMonthlyFee: null } : s
      )
    );
    setFormDirty(true);
  }

  function updateCustomEnrollmentFee(courseId: string, amount: number) {
    if (!isEditing) return;
    setSelections((prev) =>
      prev.map((s) =>
        s.courseId === courseId
          ? { ...s, customEnrollmentFee: Number.isFinite(amount) ? Math.max(0, amount) : 0 }
          : s
      )
    );
    setFormDirty(true);
  }

  function updateCustomNetMonthlyFee(courseId: string, amount: number) {
    if (!isEditing) return;
    setSelections((prev) =>
      prev.map((s) =>
        s.courseId === courseId
          ? { ...s, customNetMonthlyFee: Number.isFinite(amount) ? Math.max(0, amount) : 0 }
          : s
      )
    );
    setFormDirty(true);
  }

  async function handleCreateSchool() {
    const trimmed = newSchoolName.trim();
    if (!trimmed) return;
    setCreatingSchool(true);
    try {
      const { data, error } = await admDb()
        .from('schools')
        .insert({ name: trimmed })
        .select('*')
        .single();
      if (error) throw error;
      setSchools((prev) => [...prev, data as School].sort((a, b) => a.name.localeCompare(b.name)));
      setSchoolId(data.id);
      setNewSchoolName('');
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao criar escola.',
      });
    } finally {
      setCreatingSchool(false);
    }
  }

  async function handleFetchWhatsAppPhoto() {
    if (!whatsapp.trim()) {
      setFeedback({ type: 'err', text: 'Digite o WhatsApp do aluno antes de puxar a foto.' });
      return;
    }
    setFetchingWaPhoto(true);
    setFeedback(null);
    try {
      const resp = await fetch('/api/whatsapp/profile-pic', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`,
        },
        body: JSON.stringify({ phone: whatsapp }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.profilePictureUrl) {
        throw new Error(data.error || 'Não foi possível obter a foto do WhatsApp.');
      }
      setAvatarUrl(data.profilePictureUrl);
      setFeedback({ type: 'ok', text: 'Foto puxada do WhatsApp! Salve para manter.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao puxar foto do WhatsApp.',
      });
    } finally {
      setFetchingWaPhoto(false);
    }
  }

  // Lista de contratos digitais aplicáveis a este aluno (SSA único + 1 por professor ENEM/parceiro)
  const applicableContracts = useMemo(() => {
    const list: Array<{
      key: string;
      scope: string;
      teacherId: string | null;
      teacherName: string;
      teacherCpf: string;
      title: string;
      template: string;
      coursesSummary: string;
      monthlyTotalLabel: string;
    }> = [];

    const ssaEnrs = enrollments.filter((e) => SSA_MODALITIES.includes(e.modality));
    if (ssaEnrs.length > 0) {
      const ssaSummary = ssaEnrs
        .map((e) => {
          const crs = courseMap.get(e.course_id);
          const sub = crs ? subjectMap.get(crs.subject_id) : null;
          const cls = e.class_id ? classMap.get(e.class_id) : null;
          return `• ${e.modality.replace('_', ' ')} — ${sub?.name || 'Matéria'}${cls ? ` (${cls.code})` : ''}`;
        })
        .join('\n');
      const ssaTotal = ssaEnrs.reduce((acc, e) => acc + Number(e.net_monthly_fee || 0), 0);

      list.push({
        key: 'SSA',
        scope: 'SSA',
        teacherId: null,
        teacherName: 'ESPAÇO QUÍMICA PROFESSOR PAULO WENDEL EIRELI – EPP',
        teacherCpf: '18.813.065/0001-11',
        title: 'Contrato SSA (HP Academy)',
        template: ssaContract.template?.trim() || DEFAULT_SSA_CONTRACT_TEMPLATE,
        coursesSummary: ssaSummary,
        monthlyTotalLabel: formatCurrencyBr(ssaTotal),
      });
    }

    const teacherMapLocal = new Map(teachers.map((t) => [t.id, t]));
    const partnerByTeacher = new Map<string, Enrollment[]>();
    for (const enr of enrollments) {
      if (SSA_MODALITIES.includes(enr.modality)) continue;
      const tId =
        enr.teacher_id ||
        courseTeachers.find((ct) => ct.course_id === enr.course_id)?.teacher_id ||
        null;
      if (!tId) continue;
      const arr = partnerByTeacher.get(tId) || [];
      arr.push(enr);
      partnerByTeacher.set(tId, arr);
    }

    for (const [tId, enrList] of partnerByTeacher.entries()) {
      const t = teacherMapLocal.get(tId);
      if (!t) continue;
      const summary = enrList
        .map((e) => {
          const crs = courseMap.get(e.course_id);
          const sub = crs ? subjectMap.get(crs.subject_id) : null;
          const cls = e.class_id ? classMap.get(e.class_id) : null;
          return `• ${e.modality.replace('_', ' ')} — ${sub?.name || 'Matéria'}${cls ? ` (${cls.code})` : ''}`;
        })
        .join('\n');
      const total = enrList.reduce((acc, e) => acc + Number(e.net_monthly_fee || 0), 0);

      list.push({
        key: `teacher-${t.id}`,
        scope: enrList[0]?.modality || 'ENEM',
        teacherId: t.id,
        teacherName: t.full_name,
        teacherCpf: t.cpf ? formatCpfMask(t.cpf) : 'Não informado',
        title: `Contrato ENEM — Prof. ${t.full_name}`,
        template: t.contract_template?.trim() || DEFAULT_TEACHER_CONTRACT_TEMPLATE,
        coursesSummary: summary,
        monthlyTotalLabel: formatCurrencyBr(total),
      });
    }

    return list;
  }, [enrollments, ssaContract, teachers, courseTeachers, courseMap, subjectMap, classMap]);

  async function handleSendContracts() {
    if (!savedStudent || applicableContracts.length === 0) return;
    if (!sendViaEmail && !sendViaWhatsApp) {
      setFeedback({ type: 'err', text: 'Selecione ao menos um canal (WhatsApp ou E-mail).' });
      return;
    }

    setSendingContracts(true);
    setFeedback(null);
    try {
      const resp = await fetch('/api/contracts/create-and-send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`,
        },
        body: JSON.stringify({
          studentId: savedStudent.id,
          academicYear,
          sendEmail: sendViaEmail,
          sendWhatsApp: sendViaWhatsApp,
          items: applicableContracts.map((c) => ({
            scope: c.scope,
            teacherId: c.teacherId,
            teacherName: c.teacherName,
            teacherCpf: c.teacherCpf,
            title: c.title,
            template: c.template,
            coursesSummary: c.coursesSummary,
            monthlyTotalLabel: c.monthlyTotalLabel,
          })),
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || 'Erro ao gerar e enviar contrato(s).');
      if (!Array.isArray(data.contracts) || data.contracts.length === 0) {
        throw new Error(
          'Nenhum contrato foi salvo no banco de dados. Verifique a migration de contratos e tente novamente.'
        );
      }

      // Recarrega os contratos ativos do banco (refletindo o cancelamento automático dos links antigos não assinados)
      const { data: freshContracts } = await admDb()
        .from('student_contracts')
        .select('*')
        .eq('student_id', savedStudent.id)
        .eq('academic_year', academicYear)
        .neq('status', 'cancelled')
        .order('created_at', { ascending: false });
      setStudentContracts((freshContracts ?? data.contracts) as StudentContract[]);

      setContractModalOpen(false);
      const timeNow = new Date().toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
      });
      const sentList: string[] = [];
      if (data.channels?.email) sentList.push('E-mail ✅');
      if (data.channels?.whatsapp) sentList.push('WhatsApp ✅');
      const sentSuffix = sentList.length > 0 ? ` [${sentList.join(' · ')}]` : '';
      const warnSuffix =
        Array.isArray(data.warnings) && data.warnings.length > 0
          ? ` (Avisos: ${data.warnings.join('; ')})`
          : '';
      setFeedback({
        type: 'ok',
        text: `${data.contracts.length} contrato(s) salvo(s) às ${timeNow}${sentSuffix}.${warnSuffix}`,
        linkUrl: typeof data.envelopeSignUrl === 'string' ? data.envelopeSignUrl : undefined,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao enviar contratos.',
      });
    } finally {
      setSendingContracts(false);
    }
  }

  async function handlePhotoUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingPhoto(true);
    try {
      const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg';
      const storagePath = `students/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
      const { error } = await supabase.storage.from('adm-media').upload(storagePath, file);
      if (error) throw error;
      setAvatarUrl(storagePath);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao enviar foto.',
      });
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!fullName.trim()) return;
    setSaving(true);
    setFeedback(null);

    try {
      const studentPayload = {
        lead_id: savedStudent?.lead_id ?? prefillReservation?.lead_id ?? prefillLead?.id ?? null,
        full_name: fullName.trim(),
        whatsapp: whatsapp ? normalizePhoneToDb(whatsapp) : null,
        birth_date: birthDate || null,
        school_id: schoolId || null,
        guardian_name: guardianName.trim() || null,
        guardian_whatsapp: guardianWhatsapp ? normalizePhoneToDb(guardianWhatsapp) : null,
        guardian_cpf: guardianCpf.replace(/\D/g, '') || null,
        guardian_email: guardianEmail.trim() || null,
        format,
        due_day: Math.min(28, Math.max(1, Number(dueDay) || 10)),
        late_fee_amount: Math.max(0, Number(lateFeeAmount) || 0),
        enrolled_at: enrolledAt,
        notes: notes.trim() || null,
        avatar_url: avatarUrl,
        received_handout: receivedHandout,
        pedagogical_level: pedagogicalLevel === '' ? null : Number(pedagogicalLevel),
        active,
      };

      let targetStudentId = savedStudent?.id;
      if (!targetStudentId) {
        const { data: created, error } = await admDb()
          .from('students')
          .insert(studentPayload)
          .select('*')
          .single();
        if (error) throw error;
        targetStudentId = created.id;
        setSavedStudent(created as Student);
      } else {
        const { error } = await admDb()
          .from('students')
          .update(studentPayload)
          .eq('id', targetStudentId);
        if (error) throw error;
      }

      // 2. Sincronizar matrículas (adm.enrollments) do ano letivo
      const selectedCourseIds = new Set(pricedLines.map((l) => l.courseId));

      // Marca como cancelled as matrículas desmarcadas
      const removedIds = enrollments
        .filter((e) => !selectedCourseIds.has(e.course_id))
        .map((e) => e.id);
      if (removedIds.length > 0) {
        await admDb()
          .from('enrollments')
          .update({ status: 'cancelled', ended_at: new Date().toISOString().slice(0, 10) })
          .in('id', removedIds);
      }

      // Upsert das matrículas ativas selecionadas
      if (pricedLines.length > 0) {
        const enrUpsertRows = pricedLines.map((line) => ({
          student_id: targetStudentId!,
          academic_year: academicYear,
          course_id: line.courseId,
          class_id: line.classId,
          teacher_id: line.teacherId,
          modality: line.modality,
          base_monthly_fee: line.baseMonthlyFee,
          combo_monthly_fee: line.comboMonthlyFee,
          discount_pct: line.discountPct,
          discount_amount: line.discountAmount,
          net_monthly_fee: line.netMonthlyFee,
          enrollment_fee: line.enrollmentFee,
          enrolled_at: enrolledAt,
          ended_at: null,
          status: 'active' as const,
        }));

        const { error: enrErr } = await admDb()
          .from('enrollments')
          .upsert(enrUpsertRows, { onConflict: 'student_id,academic_year,course_id' });
        if (enrErr) throw enrErr;
      }

      // 3. Salvar Avaliações Pedagógicas (AV1, AV2, AV3) via UPSERT atômico
      const evalRows = EVAL_CODES.map((code) => ({
        student_id: targetStudentId!,
        academic_year: academicYear,
        code,
        completed: evaluations[code],
        completed_at: evaluations[code] ? new Date().toISOString() : null,
      }));
      await admDb()
        .from('pedagogical_evaluations')
        .upsert(evalRows, { onConflict: 'student_id,academic_year,code' });

      // 4. Recarregar matrículas ativas e sincronizar cards financeiros (MAT + JAN..DEZ)
      const { data: freshEnrs } = await admDb()
        .from('enrollments')
        .select('*')
        .eq('student_id', targetStudentId!)
        .eq('academic_year', academicYear)
        .eq('status', 'active');

      await syncStudentInstallments({
        studentId: targetStudentId!,
        academicYear,
        enrolledAt,
        dueDay,
        activeEnrollments: (freshEnrs ?? []) as Enrollment[],
        courses,
      });

      // Se veio de uma Reserva Remota, marca a reserva como convertida
      if (prefillReservation) {
        await admDb()
          .from('reservations')
          .update({
            status: 'convertida',
            converted_student_id: targetStudentId!,
            converted_at: new Date().toISOString(),
          })
          .eq('id', prefillReservation.id);
      }

      await loadStudentData(targetStudentId!, academicYear);
      setIsEditing(false); // Após salvo, entra em modo leitura!
      setFormDirty(false);
      setFeedback({ type: 'ok', text: 'Matrícula e cards financeiros salvos com sucesso!' });
      onSaved(targetStudentId!);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao salvar matrícula.',
      });
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    registerSaveHandler?.(
      isEditing
        ? async () => {
          const form = document.getElementById('student-enrollment-form') as HTMLFormElement | null;
          if (form) {
            form.requestSubmit();
            return true;
          }
          return false;
        }
        : null
    );
    return () => registerSaveHandler?.(null);
  }, [isEditing, registerSaveHandler]);

  async function handleToggleActiveCheckbox(nextActive: boolean) {
    if (!isEditing) return;
    if (!nextActive && savedStudent && savedStudent.active) {
      // Ao inativar um aluno já cadastrado, exige motivo de Churn
      setChurnReasonId(churnReasons[0]?.id || '');
      setChurnNotes('');
      setChurnDate(new Date().toISOString().slice(0, 10));
      setChurnModalOpen(true);
      return;
    }
    if (nextActive && savedStudent && !savedStudent.active) {
      // Reativação registrada no histórico de churn
      await admDb().from('churn_events').insert({
        student_id: savedStudent.id,
        event_type: 'reactivated',
        effective_date: new Date().toISOString().slice(0, 10),
        recorded_by: user?.id ?? null,
      });
      await admDb()
        .from('students')
        .update({ active: true, deactivated_at: null })
        .eq('id', savedStudent.id);
    }
    setActive(nextActive);
    setFormDirty(true);
  }

  async function handleConfirmChurn() {
    if (!savedStudent || !churnReasonId) return;
    setSavingChurn(true);
    try {
      await admDb().from('churn_events').insert({
        student_id: savedStudent.id,
        event_type: 'cancelled',
        reason_id: churnReasonId,
        reason_notes: churnNotes.trim() || null,
        effective_date: churnDate || new Date().toISOString().slice(0, 10),
        recorded_by: user?.id ?? null,
      });
      await admDb()
        .from('students')
        .update({
          active: false,
          deactivated_at: churnDate || new Date().toISOString().slice(0, 10),
          last_churn_reason_id: churnReasonId,
        })
        .eq('id', savedStudent.id);
      setActive(false);
      setSavedStudent((prev) => (prev ? { ...prev, active: false } : prev));
      setChurnModalOpen(false);
      setFeedback({ type: 'ok', text: 'Inativação e motivo de cancelamento registrados no histórico.' });
    } finally {
      setSavingChurn(false);
    }
  }

  function handleDownloadStudentPdf() {
    if (!savedStudent) return;
    const prevTitle = document.title;
    const safeName = (fullName || savedStudent.full_name || 'Aluno')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    document.title = `${academicYear}_${savedStudent.registration_number}_${safeName}`;

    const restore = () => {
      document.title = prevTitle;
      window.removeEventListener('afterprint', restore);
    };
    window.addEventListener('afterprint', restore);
    window.print();
    setTimeout(restore, 1500);
  }

  function openPrivateChargeModal(charge: PrivateLessonCharge) {
    const tea = teachers.find((t) => t.id === charge.teacher_id);
    const dt = charge.lesson_date
      ? new Date(`${charge.lesson_date}T12:00:00`).toLocaleDateString('pt-BR')
      : '';
    setCardModal({
      kind: 'private',
      id: charge.id,
      title: `Aula Particular ${charge.lesson_index}/${charge.lesson_total} (${dt}) — ${tea?.full_name || 'Professor'}`,
      currentStatus: charge.status,
      amountStr: Number(charge.paid_amount ?? charge.amount).toFixed(2),
      notes: charge.notes || '',
    });
  }

  function openInstallmentModal(inst: Installment, rowLabel: string) {
    if (inst.status === 'not_applicable') return;
    const monthLbl =
      inst.reference_month === 0 ? 'MAT (Matrícula)' : `${MONTHS_SHORT[inst.reference_month - 1]}/${academicYear}`;
    setCardModal({
      kind: 'installment',
      id: inst.id,
      title: `${rowLabel} — ${monthLbl}`,
      currentStatus: inst.status,
      amountStr: Number(inst.paid_amount ?? inst.net_amount).toFixed(2),
      notes: inst.notes || '',
    });
  }

  async function handleCardModalAction(action: 'pay' | 'update_amount' | 'unpay') {
    if (!cardModal) return;
    const numericVal = Math.max(0, Number.parseFloat(cardModal.amountStr.replace(',', '.')) || 0);
    setSavingCardModal(true);
    try {
      if (cardModal.kind === 'installment') {
        setTogglingCardId(cardModal.id);
        const patch =
          action === 'pay'
            ? {
                status: 'paid',
                paid_at: new Date().toISOString(),
                paid_amount: numericVal,
                paid_by_user_id: user?.id ?? null,
                paid_via: 'manual',
                notes: cardModal.notes.trim() || null,
              }
            : action === 'unpay'
              ? {
                  status: 'pending',
                  paid_at: null,
                  paid_amount: null,
                  paid_by_user_id: null,
                  paid_via: null,
                  notes: cardModal.notes.trim() || null,
                }
              : {
                  net_amount: numericVal,
                  notes: cardModal.notes.trim() || null,
                };
        const { data, error } = await admDb()
          .from('installments')
          .update(patch)
          .eq('id', cardModal.id)
          .select('*')
          .single();
        if (error) throw error;
        setInstallments((prev) =>
          prev.map((r) => (r.id === cardModal.id ? (data as Installment) : r))
        );
      } else {
        setTogglingPrivateId(cardModal.id);
        const patch =
          action === 'pay'
            ? {
                status: 'paid',
                paid_at: new Date().toISOString(),
                paid_amount: numericVal,
                paid_by_user_id: user?.id ?? null,
                notes: cardModal.notes.trim() || null,
              }
            : action === 'unpay'
              ? {
                  status: 'pending',
                  paid_at: null,
                  paid_amount: null,
                  paid_by_user_id: null,
                  notes: cardModal.notes.trim() || null,
                }
              : {
                  amount: numericVal,
                  notes: cardModal.notes.trim() || null,
                };
        const { data, error } = await admDb()
          .from('private_lesson_charges')
          .update(patch)
          .eq('id', cardModal.id)
          .select('*')
          .single();
        if (error) throw error;
        setPrivateCharges((prev) =>
          prev.map((c) => (c.id === cardModal.id ? (data as PrivateLessonCharge) : c))
        );
      }
      setCardModal(null);
    } finally {
      setSavingCardModal(false);
      setTogglingCardId(null);
      setTogglingPrivateId(null);
    }
  }

  // Nível Pedagógico e Apostila agora obedecem estritamente ao modo EDITAR
  function handleLevelChange(val: string) {
    if (!isEditing) return;
    setPedagogicalLevel(val === '' ? '' : Number(val));
    setFormDirty(true);
  }

  function handleToggleHandout() {
    if (!isEditing) return;
    setReceivedHandout((prev) => !prev);
    setFormDirty(true);
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-sm text-[#5a6577] gap-2">
        <Loader2 className="h-5 w-5 animate-spin text-[#012d63]" />
        Carregando ficha do aluno...
      </div>
    );
  }

  // Agrupamento dos blocos financeiros: 1 bloco SSA + 1 bloco por matéria ENEM/Particular
  const ssaCards = installments.filter((i) => i.billing_scope === 'SSA');
  const partnerBlocks = enrollments
    .filter((e) => modalityToBillingScope(e.modality) !== 'SSA')
    .map((enr) => {
      const course = courseMap.get(enr.course_id);
      const sub = course ? subjectMap.get(course.subject_id) : null;
      const cls = enr.class_id ? classMap.get(enr.class_id) : null;
      const label = `${enr.modality === 'PARTICULAR' ? 'PART' : 'ENEM'} — ${cls?.code || sub?.code || 'MAT'}`;
      const cards = installments.filter((i) => i.enrollment_id === enr.id);
      return { id: enr.id, label, cards };
    });

  const evalCount = EVAL_CODES.filter((c) => evaluations[c]).length;
  const contractOverallStatus: 'signed' | 'pending' | 'none' =
    studentContracts.length === 0
      ? 'none'
      : studentContracts.every((c) => c.status === 'signed')
        ? 'signed'
        : 'pending';
  const inputClass =
    'w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] disabled:bg-[#f6f7f9]/70 disabled:text-[#0f1f38] px-3 py-2 text-xs sm:text-sm font-medium text-[#0f1f38] focus:border-[#012d63] focus:bg-white focus:outline-none transition-colors';

  return (
    <div className="space-y-4 pb-16">
      {/* Topo: Voltar + Matrícula ID + Ano Letivo + Ativo */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#e5e9f0]">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              if (formDirty) {
                setConfirmBackOpen(true);
              } else {
                onBack();
              }
            }}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#5a6577] hover:text-[#012d63] cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
            Voltar
          </button>
          {savedStudent && (
            <>
              <span className="rounded-lg bg-[#012d63]/8 px-2.5 py-0.5 text-[11px] font-bold text-[#012d63]">
                Matrícula #{savedStudent.registration_number}
              </span>
              <span
                className={`rounded-lg px-2.5 py-0.5 text-[11px] font-bold border ${
                  contractOverallStatus === 'signed'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : contractOverallStatus === 'pending'
                      ? 'bg-amber-50 border-amber-200 text-amber-800'
                      : 'bg-slate-100 border-slate-200 text-slate-600'
                }`}
              >
                {contractOverallStatus === 'signed'
                  ? 'Contrato Assinado ✅'
                  : contractOverallStatus === 'pending'
                    ? 'Contrato Aguardando'
                    : 'Sem Contrato'}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-3">
          <label className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#5a6577]">
            Ano Letivo:
            <select
              value={academicYear}
              onChange={(e) => setAcademicYear(Number(e.target.value))}
              className="rounded-lg border border-[#012d63]/30 bg-white px-2.5 py-1 text-xs font-extrabold text-[#012d63]"
            >
              {Array.from(
                new Set([
                  currentYear - 1,
                  currentYear,
                  currentYear + 1,
                  defaultAcademicYear - 1,
                  defaultAcademicYear,
                  defaultAcademicYear + 1,
                ])
              )
                .sort((a, b) => a - b)
                .map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
            </select>
          </label>

          <label className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0f1f38] cursor-pointer">
            <input
              type="checkbox"
              disabled={!isEditing}
              checked={active}
              onChange={(e) => handleToggleActiveCheckbox(e.target.checked)}
              className="h-4 w-4 accent-[#eb5b29] rounded"
            />
            ATIVO
          </label>
        </div>
      </div>

      <form
        id="student-enrollment-form"
        onSubmit={handleSave}
        onInput={() => {
          if (isEditing) setFormDirty(true);
        }}
        onChange={() => {
          if (isEditing) setFormDirty(true);
        }}
        className="space-y-4"
      >
        {/* Foto + Dados Pessoais */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start">
          <div className="sm:col-span-3 flex flex-col items-center gap-1.5">
            <div className="relative h-20 w-20 rounded-2xl bg-[#012d63]/8 border border-[#e5e9f0] overflow-hidden flex items-center justify-center">
              {avatarPreview ? (
                <img src={avatarPreview} alt={fullName} className="h-full w-full object-cover" />
              ) : (
                <User className="h-8 w-8 text-[#012d63]/50" />
              )}
              {(uploadingPhoto || fetchingWaPhoto) && (
                <div className="absolute inset-0 bg-white/80 flex items-center justify-center">
                  <Loader2 className="h-5 w-5 animate-spin text-[#012d63]" />
                </div>
              )}
            </div>
            {isEditing && (
              <div className="flex flex-wrap items-center justify-center gap-1">
                <label className="inline-flex items-center gap-1 rounded-lg border border-[#e5e9f0] bg-white px-2 py-1 text-[10.5px] font-semibold text-[#012d63] hover:bg-[#f6f7f9] cursor-pointer">
                  <Camera className="h-3 w-3" />
                  Foto
                  <input type="file" accept="image/*" className="hidden" onChange={handlePhotoUpload} />
                </label>
                <button
                  type="button"
                  disabled={fetchingWaPhoto || !whatsapp.trim()}
                  onClick={handleFetchWhatsAppPhoto}
                  title="Puxar foto de perfil do WhatsApp do aluno"
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-40 px-2 py-1 text-[10.5px] font-semibold text-emerald-700 cursor-pointer"
                >
                  <MessageCircle className="h-3 w-3" />
                  WhatsApp
                </button>
              </div>
            )}
          </div>

          <div className="sm:col-span-9 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="sm:col-span-2">
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
                Nome do aluno *
              </label>
              <input
                type="text"
                required
                disabled={!isEditing}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
                WhatsApp do aluno
              </label>
              <input
                type="tel"
                disabled={!isEditing}
                value={whatsapp}
                onChange={(e) => setWhatsapp(formatPhoneMask(e.target.value))}
                placeholder="(81) 99999-9999"
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
                Nascimento
              </label>
              <input
                type="date"
                disabled={!isEditing}
                value={birthDate}
                onChange={(e) => setBirthDate(e.target.value)}
                className={inputClass}
              />
            </div>
          </div>
        </div>

        {/* Escola de origem (com criação rápida) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
              Escola de origem
            </label>
            <select
              disabled={!isEditing}
              value={schoolId}
              onChange={(e) => setSchoolId(e.target.value)}
              className={inputClass}
            >
              <option value="">Selecione a escola</option>
              {schools.map((sc) => (
                <option key={sc.id} value={sc.id}>
                  {sc.name}
                </option>
              ))}
            </select>
          </div>
          {isEditing && (
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
                Ou cadastrar nova escola
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={newSchoolName}
                  onChange={(e) => setNewSchoolName(e.target.value)}
                  placeholder="Nome da escola..."
                  className={inputClass}
                />
                <button
                  type="button"
                  disabled={creatingSchool || !newSchoolName.trim()}
                  onClick={handleCreateSchool}
                  className="shrink-0 rounded-xl bg-[#012d63] hover:bg-[#001f47] disabled:opacity-40 text-white px-3 text-xs font-bold cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Responsável Financeiro */}
        <div className="rounded-2xl border border-[#e5e9f0] bg-[#f6f7f9]/40 p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
              Responsável financeiro
            </label>
            <input
              type="text"
              disabled={!isEditing}
              value={guardianName}
              onChange={(e) => setGuardianName(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
              WhatsApp resp. fin.
            </label>
            <input
              type="tel"
              disabled={!isEditing}
              value={guardianWhatsapp}
              onChange={(e) => setGuardianWhatsapp(formatPhoneMask(e.target.value))}
              placeholder="(81) 99999-9999"
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
              CPF resp. fin.
            </label>
            <input
              type="text"
              disabled={!isEditing}
              value={guardianCpf}
              onChange={(e) => setGuardianCpf(formatCpfMask(e.target.value))}
              placeholder="000.000.000-00"
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
              E-mail resp. fin.
            </label>
            <input
              type="email"
              disabled={!isEditing}
              value={guardianEmail}
              onChange={(e) => setGuardianEmail(e.target.value)}
              className={inputClass}
            />
          </div>
        </div>

        {/* Seleção de Turmas Híbrida (Cursos Dinâmicos — sem Particular) */}
        <div className="hp-card p-4 space-y-3">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#012d63]">
            Seleção de Cursos e Turmas (Suporta Híbrido)
          </p>

          {(programCourses.length > 0
            ? programCourses
            : [
              { code: 'ENEM', short_name: 'ENEM', color: '#012d63' },
              { code: 'SSA_1', short_name: 'SSA 1', color: '#eb5b29' },
              { code: 'SSA_2', short_name: 'SSA 2', color: '#eb5b29' },
              { code: 'SSA_3', short_name: 'SSA 3', color: '#eb5b29' },
            ]
          ).map((pc) => {
            const opts = getOptionsForModality(pc.code);
            if (opts.length === 0) return null;
            const isSsa = pc.code.startsWith('SSA');
            return (
              <div key={pc.code} className="flex items-start gap-2">
                <span
                  className={`w-20 pt-1 text-[11px] font-bold shrink-0 truncate ${isSsa ? 'text-[#eb5b29]' : 'text-[#012d63]'
                    }`}
                  title={pc.short_name}
                >
                  {pc.short_name}
                </span>
                <div className="flex-1 flex flex-wrap items-center gap-1.5">
                  {opts.map((opt) => {
                    const selected = selections.some(
                      (s) => s.courseId === opt.courseId && s.classId === opt.classId
                    );
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        disabled={!isEditing}
                        onClick={() => toggleSelection(opt)}
                        className={`rounded-lg px-2.5 py-1 text-xs font-bold border transition-colors ${selected
                          ? isSsa
                            ? 'bg-[#eb5b29] text-white border-[#eb5b29]'
                            : 'bg-[#012d63] text-white border-[#012d63]'
                          : 'bg-[#f6f7f9] text-[#5a6577] border-[#d0d9e6] hover:border-[#012d63]/40'
                          } ${isEditing ? 'cursor-pointer' : 'cursor-default'}`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {/* Lista de valores com regra de combos + Matrícula e Mensalidade editáveis por matéria */}
          {pricedLines.length > 0 && (
            <div className="pt-2.5 border-t border-[#e5e9f0] space-y-2">
              {pricedLines.map((line) => {
                const sub = subjectMap.get(line.subjectId);
                const cls = line.classId ? classMap.get(line.classId) : null;
                const modLabel = line.modality.replace('_', ' ');
                return (
                  <div
                    key={line.courseId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#f6f7f9] border border-[#e5e9f0] px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-[130px]">
                      <span className="font-bold text-[#012d63]">
                        {cls?.code || sub?.code} ({modLabel})
                      </span>
                      <span
                        title="Valor mensal de referência na tabela/combo"
                        className="text-[11px] text-[#8a94a6]"
                      >
                        Combo: {formatCurrencyBr(line.comboMonthlyFee)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <label className="inline-flex items-center gap-1 text-[#5a6577]">
                        <span className="text-[11px] font-semibold">Matrícula R$</span>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          disabled={!isEditing}
                          value={line.enrollmentFee}
                          onChange={(e) =>
                            updateCustomEnrollmentFee(
                              line.courseId,
                              Number.parseFloat(e.target.value) || 0
                            )
                          }
                          className="w-20 rounded-lg border border-[#d0d9e6] bg-white disabled:bg-[#f6f7f9] px-2 py-0.5 text-right font-bold text-[#012d63]"
                        />
                      </label>

                      <label className="inline-flex items-center gap-1 text-[#5a6577]">
                        <span className="text-[11px] font-semibold">Mensal R$</span>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          disabled={!isEditing}
                          value={line.netMonthlyFee}
                          onChange={(e) =>
                            updateCustomNetMonthlyFee(
                              line.courseId,
                              Number.parseFloat(e.target.value) || 0
                            )
                          }
                          className="w-20 rounded-lg border border-[#d0d9e6] bg-white disabled:bg-[#f6f7f9] px-2 py-0.5 text-right font-bold text-[#012d63]"
                        />
                      </label>

                      <label className="inline-flex items-center gap-1 text-[#5a6577]">
                        <span className="text-[11px]">Bolsa:</span>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="5"
                          disabled={!isEditing}
                          value={Math.round(line.discountPct * 10) / 10}
                          onChange={(e) => updateDiscount(line.courseId, Number(e.target.value))}
                          className="w-14 rounded-lg border border-[#e5e9f0] bg-white disabled:bg-[#f6f7f9] px-1.5 py-0.5 text-center font-bold text-[#0f1f38]"
                        />
                        %
                      </label>

                      {line.exceedsMaxDiscount && (
                        <span
                          title={`Acima da margem máxima cadastrada (${line.maxDiscountPct}%)`}
                          className="inline-flex items-center gap-1 rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-[10px] font-bold"
                        >
                          <AlertTriangle className="h-3 w-3" />
                          Máx {line.maxDiscountPct}%
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* Resumo rápido de Matrícula total e Mensalidade total */}
              <div className="flex flex-wrap items-center justify-end gap-4 px-2 pt-1 text-xs text-[#5a6577]">
                <span>
                  Total Matrícula:{' '}
                  <strong className="text-[#012d63]">
                    {formatCurrencyBr(
                      pricedLines.reduce((acc, l) => acc + Number(l.enrollmentFee || 0), 0)
                    )}
                  </strong>
                </span>
                <span>
                  Total Mensal (FEV–DEZ):{' '}
                  <strong className="text-[#012d63]">
                    {formatCurrencyBr(
                      pricedLines.reduce((acc, l) => acc + Number(l.netMonthlyFee || 0), 0)
                    )}
                  </strong>
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Formato, Vencimento, Acréscimo Pós-Vencimento, Data da Matrícula */}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
              Formato
            </label>
            <select
              disabled={!isEditing}
              value={format}
              onChange={(e) => setFormat(e.target.value as ClassFormat)}
              className={inputClass}
            >
              <option value="presencial">Presencial</option>
              <option value="online">Online</option>
              <option value="hibrido">Híbrido</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
              Dia Vencimento
            </label>
            <input
              type="number"
              min="1"
              max="28"
              disabled={!isEditing}
              value={dueDay}
              onChange={(e) => setDueDay(Number(e.target.value))}
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
              Após Venc. (+R$)
            </label>
            <input
              type="number"
              min="0"
              step="10"
              disabled={!isEditing}
              value={lateFeeAmount}
              onChange={(e) => setLateFeeAmount(Number(e.target.value))}
              title="Valor acrescido automaticamente na cobrança quando a parcela estiver vencida"
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
              Data da Matrícula
            </label>
            <input
              type="date"
              disabled={!isEditing}
              value={enrolledAt}
              onChange={(e) => setEnrolledAt(e.target.value)}
              className={inputClass}
            />
          </div>
        </div>

        <div>
          <label className="block text-[10px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
            Observações
          </label>
          <textarea
            rows={2}
            disabled={!isEditing}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className={inputClass}
          />
        </div>

        {/* Avaliação Pedagógica (AV1, AV2, AV3) */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-[#012d63]">Avaliação pedagógica:</span>
          {EVAL_CODES.map((code) => {
            const checked = evaluations[code];
            return (
              <button
                key={code}
                type="button"
                disabled={!isEditing}
                onClick={() => setEvaluations((prev) => ({ ...prev, [code]: !prev[code] }))}
                className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold border transition-all ${checked
                  ? 'bg-emerald-500 text-white border-emerald-600'
                  : 'bg-white text-[#5a6577] border-[#e5e9f0]'
                  } ${isEditing ? 'cursor-pointer' : 'cursor-default'}`}
              >
                {checked && <Check className="h-3 w-3" />}
                {code}
              </button>
            );
          })}
        </div>

        {/* Barra Pedagógica & Operacional (sujeita ao modo EDITAR) */}
        <div className="pt-3 border-t border-[#e5e9f0] flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
          {savedStudent && (
            <>
              <span className="rounded-full bg-[#f6f7f9] border border-[#e5e9f0] px-2.5 py-1 text-[#0f1f38]">
                Presença{' '}
                <strong className="text-emerald-600 ml-1">{attendanceSummary.present}</strong>
              </span>
              <span className="rounded-full bg-[#f6f7f9] border border-[#e5e9f0] px-2.5 py-1 text-[#0f1f38]">
                Ausências <strong className="text-red-600 ml-1">{attendanceSummary.absent}</strong>
              </span>
            </>
          )}
          <label className="inline-flex items-center gap-1 rounded-full bg-[#f6f7f9] border border-[#e5e9f0] px-2.5 py-1 text-[#0f1f38]">
            Nível Pedagógico
            <select
              disabled={!isEditing}
              value={pedagogicalLevel}
              onChange={(e) => handleLevelChange(e.target.value)}
              className="bg-transparent font-bold text-[#012d63] focus:outline-none disabled:cursor-default cursor-pointer"
            >
              <option value="">—</option>
              <option value="1">1</option>
              <option value="2">2</option>
              <option value="3">3</option>
            </select>
          </label>
          <button
            type="button"
            disabled={!isEditing}
            onClick={handleToggleHandout}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 transition-colors ${receivedHandout
              ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
              : 'bg-[#f6f7f9] border-[#e5e9f0] text-[#5a6577]'
              } ${isEditing ? 'cursor-pointer' : 'cursor-default opacity-90'}`}
          >
            Recebeu apostila
            <span
              className={`h-3 w-3 rounded-full border ${receivedHandout ? 'bg-emerald-500 border-emerald-600' : 'bg-white border-slate-300'
                }`}
            />
          </button>
          <span className="rounded-full bg-[#f6f7f9] border border-[#e5e9f0] px-2.5 py-1 text-[#0f1f38]">
            Avaliações <strong className="text-[#012d63] ml-1">{evalCount}</strong>
          </span>
        </div>

        {feedback && (
          <div
            className={`rounded-xl px-3.5 py-2.5 text-xs font-medium flex items-center justify-between gap-2 ${feedback.type === 'ok'
              ? 'bg-emerald-50 border border-emerald-200 text-emerald-700'
              : 'bg-red-50 border border-red-200 text-red-700'
              }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {feedback.type === 'ok' && <CheckCircle2 className="h-4 w-4 shrink-0" />}
              <span className="break-words">{feedback.text}</span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {feedback.linkUrl && (
                <a
                  href={feedback.linkUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg bg-[#012d63] hover:bg-[#001f47] text-white px-2.5 py-1 text-[11px] font-bold"
                >
                  <ExternalLink className="h-3 w-3" />
                  Abrir link
                </a>
              )}
              <button
                type="button"
                onClick={() => setFeedback(null)}
                title="Fechar aviso"
                className="p-1 rounded-md opacity-70 hover:opacity-100 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </form>

      {/* Acompanhamento Financeiro — 1 linha de 13 colunas (MAT + JAN..DEZ) + Aulas Particulares */}
      {savedStudent &&
        (ssaCards.length > 0 || partnerBlocks.length > 0 || privateCharges.length > 0) && (
          <section className="hp-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#012d63]">
                Acompanhamento Financeiro ({academicYear})
              </h3>
              <span className="text-[10px] text-[#8a94a6]">
                Clique no card para editar valor ou confirmar pagamento
              </span>
            </div>

            {ssaCards.length > 0 && (
              <InstallmentRow
                label="SSA"
                cards={ssaCards}
                togglingCardId={togglingCardId}
                onToggle={(inst) => openInstallmentModal(inst, 'SSA')}
              />
            )}

            {partnerBlocks.map((block) => (
              <InstallmentRow
                key={block.id}
                label={block.label}
                cards={block.cards}
                togglingCardId={togglingCardId}
                onToggle={(inst) => openInstallmentModal(inst, block.label)}
              />
            ))}

            {/* X Cards Individuais de Aulas Particulares (vinculados ao PIX do professor Y) */}
            {privateCharges.length > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-[#e5e9f0]">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#eb5b29]">
                  Aulas Particulares ({privateCharges.length} aula{privateCharges.length > 1 ? 's' : ''})
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {privateCharges.map((ch) => {
                    const tea = teachers.find((t) => t.id === ch.teacher_id);
                    const isPaid = ch.status === 'paid';
                    const busy = togglingPrivateId === ch.id;
                    const dateLabel = ch.lesson_date
                      ? new Date(`${ch.lesson_date}T12:00:00`).toLocaleDateString('pt-BR', {
                        day: '2-digit',
                        month: '2-digit',
                      })
                      : '--/--';
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        disabled={busy}
                        onClick={() => openPrivateChargeModal(ch)}
                        title={`Aula ${ch.lesson_index}/${ch.lesson_total} — ${tea?.full_name || 'Professor'} (${dateLabel}) • ${formatCurrencyBr(Number(ch.paid_amount ?? ch.amount))} • ${isPaid ? 'Pago' : 'Pendente'}`}
                        className={`rounded-lg px-2 py-1.5 text-left border transition-colors cursor-pointer min-w-[82px] ${isPaid
                          ? 'bg-emerald-500 border-emerald-600 text-white'
                          : 'bg-[#f6f7f9] border-[#d0d9e6] text-[#0f1f38] hover:border-[#eb5b29]'
                          }`}
                      >
                        <div className="text-[9px] font-bold leading-tight truncate max-w-[100px]">
                          {dateLabel} • {ch.lesson_index}/{ch.lesson_total}
                        </div>
                        <div
                          className={`text-[9px] truncate max-w-[100px] ${isPaid ? 'text-white/90' : 'text-[#5a6577]'
                            }`}
                        >
                          {tea ? tea.full_name.split(' ')[0] : 'Prof.'}
                        </div>
                        <div className="text-[10px] font-extrabold mt-0.5">
                          {busy ? '...' : `R$ ${Math.round(Number(ch.paid_amount ?? ch.amount))}`}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        )}

      {/* Status dos Contratos Digitais (Assinatura Eletrônica) — sempre visível na ficha do aluno salvo */}
      {savedStudent && (
        <section className="hp-card p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#012d63]">
              Contratos Digitais ({studentContracts.length})
            </h3>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                contractOverallStatus === 'signed'
                  ? 'bg-emerald-100 text-emerald-700'
                  : contractOverallStatus === 'pending'
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-slate-100 text-slate-600'
              }`}
            >
              {contractOverallStatus === 'signed'
                ? 'Assinado ✅'
                : contractOverallStatus === 'pending'
                  ? 'Aguardando assinatura'
                  : 'Não enviado'}
            </span>
          </div>
          {studentContracts.length === 0 ? (
            <p className="text-xs text-[#5a6577]">
              Nenhum contrato digital enviado para este aluno em {academicYear}. Clique em{' '}
              <strong className="text-[#012d63]">Enviar Contrato</strong> abaixo para gerar e enviar o link de assinatura eletrônica.
            </p>
          ) : (
          <div className="space-y-2">
            {studentContracts.map((ct) => {
              const envelopeLink = `${window.location.origin}/contrato/${ct.envelope_token || ct.token}`;
              const individualLink = `${window.location.origin}/contrato/${ct.token}`;
              const isSigned = ct.status === 'signed';
              const isViewed = ct.status === 'viewed';
              return (
                <div
                  key={ct.id}
                  className="rounded-xl border border-[#d8e0ec] bg-[#f6f7f9] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-[#012d63] truncate">{ct.title}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          isSigned
                            ? 'bg-emerald-100 text-emerald-700'
                            : isViewed
                              ? 'bg-blue-100 text-blue-700'
                              : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {isSigned ? 'Assinado ✅' : isViewed ? 'Visualizado' : 'Aguardando'}
                      </span>
                    </div>
                    <p className="text-[10px] text-[#5a6577] mt-0.5">
                      {isSigned && ct.signed_at
                        ? `Assinado em ${new Date(ct.signed_at).toLocaleString('pt-BR')} por ${ct.signer_name || 'Responsável'}`
                        : `Enviado em ${new Date(ct.sent_at).toLocaleString('pt-BR')}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(envelopeLink);
                        setCopiedContractToken(ct.token);
                        setTimeout(() => setCopiedContractToken(null), 1800);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#d0d9e6] bg-white hover:border-[#012d63] px-2.5 py-1 text-[11px] font-bold text-[#012d63] cursor-pointer"
                    >
                      {copiedContractToken === ct.token ? (
                        <Check className="h-3 w-3 text-emerald-600" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      {copiedContractToken === ct.token ? 'Copiado' : 'Link'}
                    </button>
                    <a
                      href={individualLink}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg bg-[#012d63] hover:bg-[#001f47] text-white px-2.5 py-1 text-[11px] font-bold"
                    >
                      <ExternalLink className="h-3 w-3" />
                      {isSigned ? 'PDF Assinado' : 'Abrir'}
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
          )}
        </section>
      )}

      {/* Última Seção da Página: Linha 1 (Enviar Contrato + Emitir Cobrança à esquerda) | Linha 2 (Editar/Salvar centralizado) */}
      <div className="pt-4 border-t border-[#d8e0ec] space-y-4">
        {savedStudent && (
          <div className="flex flex-wrap items-center justify-start gap-2.5">
            <button
              type="button"
              onClick={handleDownloadStudentPdf}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#d0d9e6] bg-white hover:border-[#012d63] text-[#012d63] px-4 py-2.5 text-xs font-bold uppercase tracking-wide transition-colors cursor-pointer"
            >
              <FileDown className="h-3.5 w-3.5 text-[#eb5b29]" />
              Baixar PDF
            </button>
            <button
              type="button"
              onClick={() => setContractModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#012d63] bg-white hover:bg-[#012d63] text-[#012d63] hover:text-white px-4 py-2.5 text-xs font-bold uppercase tracking-wide transition-colors cursor-pointer"
            >
              <FileText className="h-3.5 w-3.5" />
              Enviar Contrato
            </button>
            <button
              type="button"
              onClick={() => onEmitBilling(savedStudent.id)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#eb5b29] hover:bg-[#d44d1f] text-white px-5 py-2.5 text-xs font-bold uppercase tracking-wide transition-colors cursor-pointer"
            >
              <Receipt className="h-3.5 w-3.5" />
              Emitir Cobrança
            </button>
          </div>
        )}

        <div className="pt-4 border-t border-[#e5e9f0] flex items-center justify-center">
          {savedStudent && !isEditing && (
            <button
              type="button"
              onClick={() => setIsEditing(true)}
              className="inline-flex items-center gap-2 rounded-xl border border-[#012d63] bg-white text-[#012d63] hover:bg-[#012d63] hover:text-white px-8 py-2.5 text-xs font-bold uppercase tracking-wide transition-colors cursor-pointer"
            >
              <Edit3 className="h-3.5 w-3.5" />
              Editar
            </button>
          )}
          {isEditing && (
            <button
              type="submit"
              form="student-enrollment-form"
              disabled={saving}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#012d63] hover:bg-[#001f47] text-white px-8 py-2.5 text-xs font-bold uppercase tracking-wide disabled:opacity-60 transition-colors cursor-pointer"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Salvar Alterações
            </button>
          )}
        </div>
      </div>

      {/* Mini-modal para editar valor manualmente / confirmar pagamento do card */}
      <AppModal
        open={Boolean(cardModal)}
        onClose={() => setCardModal(null)}
        maxWidthClass="max-w-sm"
      >
        {cardModal && (
          <div className="p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[#e5e9f0] pb-2.5">
              <div>
                <h3 className="text-sm font-bold text-[#012d63]">Lançar / Editar Valor</h3>
                <p className="text-[11px] text-[#5a6577]">{cardModal.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setCardModal(null)}
                className="p-1 text-[#8a94a6] hover:text-[#012d63] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-bold uppercase text-[#5a6577] mb-1">
                  Valor (R$) — editável para descontos ou acréscimos
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={cardModal.amountStr}
                  onChange={(e) =>
                    setCardModal((prev) => (prev ? { ...prev, amountStr: e.target.value } : null))
                  }
                  className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-base font-extrabold text-[#012d63] focus:border-[#012d63] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-[#5a6577] mb-1">
                  Observação (opcional)
                </label>
                <input
                  type="text"
                  value={cardModal.notes}
                  onChange={(e) =>
                    setCardModal((prev) => (prev ? { ...prev, notes: e.target.value } : null))
                  }
                  placeholder="Ex: Desconto pontual autorizado, acréscimo atraso..."
                  className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs text-[#0f1f38]"
                />
              </div>
            </div>

            <div className="flex flex-col gap-2 pt-2 border-t border-[#e5e9f0]">
              <button
                type="button"
                disabled={savingCardModal}
                onClick={() => handleCardModalAction('pay')}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white py-2.5 text-xs font-bold cursor-pointer"
              >
                {savingCardModal ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
                Confirmar Pagamento (Pago)
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={savingCardModal}
                  onClick={() => handleCardModalAction('update_amount')}
                  className="rounded-xl border border-[#012d63] bg-white hover:bg-[#f6f7f9] text-[#012d63] py-2 text-xs font-bold cursor-pointer"
                >
                  Apenas Salvar Valor
                </button>
                {cardModal.currentStatus === 'paid' ? (
                  <button
                    type="button"
                    disabled={savingCardModal}
                    onClick={() => handleCardModalAction('unpay')}
                    className="rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 py-2 text-xs font-bold cursor-pointer"
                  >
                    Voltar p/ Pendente
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setCardModal(null)}
                    className="rounded-xl border border-[#d0d9e6] bg-white hover:bg-[#f6f7f9] text-[#5a6577] py-2 text-xs font-bold cursor-pointer"
                  >
                    Cancelar
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </AppModal>

      {/* Modal de Alterações Não Salvas ao clicar em Voltar */}
      <UnsavedChangesModal
        open={confirmBackOpen}
        screenLabel="Cadastro do Aluno"
        saving={saving}
        canSave={isEditing}
        onSaveAndLeave={async () => {
          setConfirmBackOpen(false);
          const form = document.getElementById('student-enrollment-form') as HTMLFormElement | null;
          if (form) form.requestSubmit();
        }}
        onDiscard={() => {
          setConfirmBackOpen(false);
          setFormDirty(false);
          onBack();
        }}
        onContinueEditing={() => setConfirmBackOpen(false)}
      />

      {/* Modal de Motivo de Cancelamento (Churn) */}
      <AppModal
        open={Boolean(churnModalOpen && savedStudent)}
        onClose={() => setChurnModalOpen(false)}
        maxWidthClass="max-w-md"
      >
        {savedStudent && (
          <div className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-amber-600" />
                <h3 className="text-sm font-bold text-[#012d63]">Registrar Cancelamento (Churn)</h3>
              </div>
              <button
                type="button"
                onClick={() => setChurnModalOpen(false)}
                className="p-1 text-[#8a94a6] hover:text-[#012d63] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-[#5a6577]">
              Informe o motivo da inativação de{' '}
              <strong className="text-[#0f1f38]">{savedStudent.full_name}</strong> para nossos
              indicadores de retenção.
            </p>
            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold uppercase text-[#5a6577] mb-1">
                  Motivo principal *
                </label>
                <select
                  value={churnReasonId}
                  onChange={(e) => setChurnReasonId(e.target.value)}
                  className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs font-semibold text-[#0f1f38]"
                >
                  <option value="">Selecione um motivo...</option>
                  {churnReasons.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase text-[#5a6577] mb-1">
                  Data efetiva
                </label>
                <input
                  type="date"
                  value={churnDate}
                  onChange={(e) => setChurnDate(e.target.value)}
                  className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase text-[#5a6577] mb-1">
                  Observação (opcional)
                </label>
                <textarea
                  rows={2}
                  value={churnNotes}
                  onChange={(e) => setChurnNotes(e.target.value)}
                  placeholder="Detalhes adicionais sobre a saída..."
                  className="w-full rounded-xl border border-[#d0d9e6] bg-white p-2.5 text-xs"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#e5e9f0]">
              <button
                type="button"
                onClick={() => setChurnModalOpen(false)}
                className="rounded-xl border border-[#d0d9e6] px-4 py-2 text-xs font-bold text-[#5a6577] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={savingChurn || !churnReasonId}
                onClick={handleConfirmChurn}
                className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-40 text-white px-4 py-2 text-xs font-bold cursor-pointer"
              >
                {savingChurn && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Confirmar Inativação
              </button>
            </div>
          </div>
        )}
      </AppModal>

      {/* Modal de Confirmação: Enviar Contrato(s) Digital(is) — WhatsApp + E-mail (1 clique) */}
      <AppModal
        open={Boolean(contractModalOpen && savedStudent)}
        onClose={() => setContractModalOpen(false)}
        maxWidthClass="max-w-md"
      >
        {savedStudent && (
          <div className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="h-9 w-9 rounded-xl bg-[#012d63]/10 text-[#012d63] flex items-center justify-center">
                  <FileText className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="text-base font-bold text-[#012d63]">Enviar Contrato Digital</h3>
                  <p className="text-xs text-[#5a6577]">
                    Para: <strong>{savedStudent.guardian_name || savedStudent.full_name}</strong>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setContractModalOpen(false)}
                className="p-1.5 rounded-lg text-[#8a94a6] hover:bg-[#f6f7f9] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Seleção dos canais de envio */}
            <div className="rounded-xl border border-[#d8e0ec] bg-[#f6f7f9] p-3 space-y-2">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#5a6577]">
                Canais de Envio (1 clique)
              </p>
              <label className="flex items-center justify-between gap-2 text-xs cursor-pointer">
                <span className="inline-flex items-center gap-2 font-semibold text-[#0f1f38]">
                  <input
                    type="checkbox"
                    checked={sendViaWhatsApp}
                    onChange={(e) => setSendViaWhatsApp(e.target.checked)}
                    className="accent-emerald-600 rounded"
                  />
                  <MessageCircle className="h-3.5 w-3.5 text-emerald-600" />
                  WhatsApp
                </span>
                <span className="text-[11px] text-[#5a6577]">
                  {formatPhoneMask(savedStudent.guardian_whatsapp || savedStudent.whatsapp || '') ||
                    'Sem WhatsApp'}
                </span>
              </label>
              <label className="flex items-center justify-between gap-2 text-xs cursor-pointer">
                <span className="inline-flex items-center gap-2 font-semibold text-[#0f1f38]">
                  <input
                    type="checkbox"
                    checked={sendViaEmail}
                    onChange={(e) => setSendViaEmail(e.target.checked)}
                    className="accent-[#012d63] rounded"
                  />
                  <Mail className="h-3.5 w-3.5 text-[#012d63]" />
                  E-mail
                </span>
                <span className="text-[11px] text-[#5a6577] truncate max-w-[180px]">
                  {savedStudent.guardian_email || 'Sem e-mail'}
                </span>
              </label>
            </div>

            {applicableContracts.length === 0 ? (
              <p className="text-xs text-[#5a6577] bg-[#f6f7f9] rounded-xl p-3">
                Este aluno ainda não possui matérias ativas vinculadas para envio de contrato.
              </p>
            ) : (
              <div className="space-y-2">
                {applicableContracts.map((c) => (
                  <div
                    key={c.key}
                    className="rounded-xl border border-[#d8e0ec] bg-white px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-[#0f1f38] truncate">{c.title}</p>
                      <p className="text-[11px] text-[#5a6577] truncate">
                        Mensalidade: <strong>{c.monthlyTotalLabel}</strong>
                      </p>
                    </div>
                    <span className="rounded-full bg-emerald-100 text-emerald-700 px-2 py-0.5 text-[10px] font-bold shrink-0">
                      Digital Pronto
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setContractModalOpen(false)}
                className="rounded-xl px-4 py-2 text-xs font-semibold text-[#5a6577] hover:bg-[#f6f7f9] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={
                  sendingContracts ||
                  applicableContracts.length === 0 ||
                  (!sendViaEmail && !sendViaWhatsApp)
                }
                onClick={handleSendContracts}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#eb5b29] hover:bg-[#d44d1f] disabled:opacity-40 text-white px-4 py-2 text-xs font-bold cursor-pointer"
              >
                {sendingContracts ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                Gerar e Enviar Contrato
              </button>
            </div>
          </div>
        )}
      </AppModal>

      {/* =================================================================== */}
      {/* FICHA DO ALUNO EM PDF (A4) — ARQUIVO: ano_matricula_nome            */}
      {/* =================================================================== */}
      {savedStudent && (
        <div className="hidden print:block student-print-sheet text-[#0f1f38] space-y-4">
          {/* Cabeçalho Oficial HP Academy */}
          <div className="flex items-center justify-between border-b-2 border-[#012d63] pb-3">
            <div className="flex items-center gap-3">
              <img src="/assets/HPAcademy_horizontal.svg" alt="HP Academy" className="h-8 w-auto" />
              <div>
                <h1 className="text-base font-extrabold text-[#012d63] uppercase">
                  Ficha de Matrícula do Aluno
                </h1>
                <p className="text-[11px] text-[#5a6577]">
                  Matrícula <strong>#{savedStudent.registration_number}</strong> • Ano Letivo{' '}
                  <strong>{academicYear}</strong> • Status:{' '}
                  <strong>{active ? 'ATIVO' : 'INATIVO'}</strong>
                </p>
              </div>
            </div>
            <div className="text-right text-[10px] text-[#5a6577]">
              <p className="font-bold text-[#012d63]">hpacademy.com.br</p>
              <p>Emitido em {new Date().toLocaleDateString('pt-BR')}</p>
            </div>
          </div>

          {/* 1. Dados Pessoais do Aluno */}
          <div className="rounded-xl border border-[#d0d9e6] p-3.5 space-y-2">
            <h2 className="text-[11px] font-extrabold uppercase tracking-wider text-[#012d63] border-b border-[#e5e9f0] pb-1">
              Dados do Aluno
            </h2>
            <div className="flex items-start gap-4">
              {avatarPreview && (
                <img
                  src={avatarPreview}
                  alt={fullName}
                  className="h-16 w-16 rounded-xl object-cover border border-[#d0d9e6] shrink-0"
                />
              )}
              <div className="flex-1 grid grid-cols-3 gap-2 text-xs">
                <div className="col-span-2">
                  <span className="block text-[9px] font-bold uppercase text-[#8a94a6]">Nome completo</span>
                  <strong className="text-[#0f1f38]">{fullName || '—'}</strong>
                </div>
                <div>
                  <span className="block text-[9px] font-bold uppercase text-[#8a94a6]">Nascimento</span>
                  <span>
                    {birthDate ? new Date(`${birthDate}T12:00:00`).toLocaleDateString('pt-BR') : '—'}
                  </span>
                </div>
                <div>
                  <span className="block text-[9px] font-bold uppercase text-[#8a94a6]">WhatsApp</span>
                  <span>{whatsapp || '—'}</span>
                </div>
                <div>
                  <span className="block text-[9px] font-bold uppercase text-[#8a94a6]">Escola de origem</span>
                  <span>{schools.find((s) => s.id === schoolId)?.name || '—'}</span>
                </div>
                <div>
                  <span className="block text-[9px] font-bold uppercase text-[#8a94a6]">Formato / Vencimento</span>
                  <span className="capitalize">
                    {format} • Dia {dueDay}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* 2. Responsável Financeiro */}
          <div className="rounded-xl border border-[#d0d9e6] p-3.5 space-y-2">
            <h2 className="text-[11px] font-extrabold uppercase tracking-wider text-[#012d63] border-b border-[#e5e9f0] pb-1">
              Responsável Financeiro
            </h2>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <span className="block text-[9px] font-bold uppercase text-[#8a94a6]">Nome</span>
                <strong>{guardianName || '—'}</strong>
              </div>
              <div>
                <span className="block text-[9px] font-bold uppercase text-[#8a94a6]">WhatsApp</span>
                <span>{guardianWhatsapp || '—'}</span>
              </div>
              <div>
                <span className="block text-[9px] font-bold uppercase text-[#8a94a6]">CPF</span>
                <span>{guardianCpf || '—'}</span>
              </div>
              <div>
                <span className="block text-[9px] font-bold uppercase text-[#8a94a6]">E-mail</span>
                <span>{guardianEmail || '—'}</span>
              </div>
            </div>
          </div>

          {/* 3. Cursos e Turmas Contratadas */}
          <div className="rounded-xl border border-[#d0d9e6] p-3.5 space-y-2">
            <h2 className="text-[11px] font-extrabold uppercase tracking-wider text-[#012d63] border-b border-[#e5e9f0] pb-1">
              Cursos, Matérias e Turmas ({academicYear})
            </h2>
            {pricedLines.length === 0 ? (
              <p className="text-xs text-[#8a94a6]">Nenhuma matrícula ativa vinculada.</p>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#e5e9f0] text-[10px] uppercase text-[#5a6577]">
                    <th className="py-1.5">Curso</th>
                    <th className="py-1.5">Matéria / Turma</th>
                    <th className="py-1.5 text-right">Matrícula</th>
                    <th className="py-1.5 text-right">Valor Combo</th>
                    <th className="py-1.5 text-right">Bolsa</th>
                    <th className="py-1.5 text-right">Mensalidade Líquida</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef1f5]">
                  {pricedLines.map((line) => {
                    const sub = subjectMap.get(line.subjectId);
                    const cls = line.classId ? classMap.get(line.classId) : null;
                    return (
                      <tr key={`${line.courseId}:${line.classId || 'none'}`}>
                        <td className="py-1.5 font-bold text-[#012d63]">
                          {line.modality.replace('_', ' ')}
                        </td>
                        <td className="py-1.5">
                          {sub?.name || 'Matéria'} {cls ? `(${cls.code})` : ''}
                        </td>
                        <td className="py-1.5 text-right font-semibold text-[#012d63]">
                          {formatCurrencyBr(line.enrollmentFee)}
                        </td>
                        <td className="py-1.5 text-right">
                          {formatCurrencyBr(line.comboMonthlyFee)}
                        </td>
                        <td className="py-1.5 text-right">{Math.round(line.discountPct * 10) / 10}%</td>
                        <td className="py-1.5 text-right font-bold text-[#012d63]">
                          {formatCurrencyBr(line.netMonthlyFee)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {/* 4. Acompanhamento Pedagógico & Observações */}
          <div className="rounded-xl border border-[#d0d9e6] p-3.5 space-y-2 text-xs">
            <h2 className="text-[11px] font-extrabold uppercase tracking-wider text-[#012d63] border-b border-[#e5e9f0] pb-1">
              Informações Pedagógicas e Observações
            </h2>
            <div className="grid grid-cols-4 gap-2">
              <div>
                <span className="block text-[9px] font-bold uppercase text-[#8a94a6]">Data matrícula</span>
                <span>
                  {enrolledAt ? new Date(`${enrolledAt}T12:00:00`).toLocaleDateString('pt-BR') : '—'}
                </span>
              </div>
              <div>
                <span className="block text-[9px] font-bold uppercase text-[#8a94a6]">Nível pedagógico</span>
                <span>{pedagogicalLevel || '—'}</span>
              </div>
              <div>
                <span className="block text-[9px] font-bold uppercase text-[#8a94a6]">Apostila</span>
                <span>{receivedHandout ? 'Entregue' : 'Pendente'}</span>
              </div>
              <div>
                <span className="block text-[9px] font-bold uppercase text-[#8a94a6]">Frequência</span>
                <span>
                  {attendanceSummary.present}P / {attendanceSummary.absent}F
                </span>
              </div>
            </div>
            {notes && (
              <div className="pt-1.5 border-t border-[#eef1f5]">
                <span className="block text-[9px] font-bold uppercase text-[#8a94a6]">Observações</span>
                <p className="whitespace-pre-wrap text-[#0f1f38] mt-0.5">{notes}</p>
              </div>
            )}
          </div>

          {/* 5. Assinatura */}
          <div className="pt-8 grid grid-cols-2 gap-10 text-center text-[10px] text-[#5a6577]">
            <div>
              <div className="border-t border-[#8a94a6] pt-1.5">
                Assinatura do Responsável Financeiro
              </div>
            </div>
            <div>
              <div className="border-t border-[#8a94a6] pt-1.5">Coordenação HP Academy</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function InstallmentRow({
  label,
  cards,
  togglingCardId,
  onToggle,
}: {
  label: string;
  cards: Installment[];
  togglingCardId: string | null;
  onToggle: (inst: Installment) => void;
}) {
  const byMonth = new Map(cards.map((c) => [c.reference_month, c]));
  // 12 parcelas no ano letivo: MAT (substitui Janeiro) + FEV a DEZ
  const slots = [
    { month: 0, short: 'MAT' },
    ...MONTHS_SHORT.slice(1).map((m, idx) => ({ month: idx + 2, short: m })),
  ];

  return (
    <div className="space-y-1">
      <p className="text-[10px] font-bold uppercase tracking-wider text-[#5a6577]">{label}</p>
      <div className="grid grid-cols-4 sm:grid-cols-12 gap-1">
        {slots.map((slot) => {
          const card = byMonth.get(slot.month);
          if (!card) {
            return (
              <div
                key={slot.short}
                className="rounded-lg bg-[#f6f7f9] border border-[#e5e9f0] py-1 px-0.5 text-center opacity-40"
              >
                <div className="text-[9px] font-bold text-[#8a94a6]">{slot.short}</div>
                <div className="text-[9px] text-[#8a94a6]">—</div>
              </div>
            );
          }

          const isNA = card.status === 'not_applicable';
          const isPaid = card.status === 'paid';
          const busy = togglingCardId === card.id;

          return (
            <button
              key={slot.short}
              type="button"
              disabled={isNA || busy}
              onClick={() => onToggle(card)}
              title={
                isNA
                  ? 'Anterior à data de matrícula'
                  : `${slot.short}: ${formatCurrencyBr(Number(card.net_amount))} (${isPaid ? 'Pago' : 'Pendente'})`
              }
              className={`rounded-lg py-1 px-0.5 text-center border transition-all ${isNA
                ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                : isPaid
                  ? 'bg-emerald-500 border-emerald-600 text-white shadow-2xs cursor-pointer'
                  : 'bg-[#f6f7f9] border-[#e5e9f0] text-[#5a6577] hover:border-[#012d63]/50 cursor-pointer'
                }`}
            >
              <div className="text-[9px] font-bold leading-tight">{slot.short}</div>
              <div className="text-[9px] font-bold leading-tight mt-0.5">
                {busy ? '...' : isNA ? 'N/A' : Math.round(Number(card.paid_amount ?? card.net_amount))}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
