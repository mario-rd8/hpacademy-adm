import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  QrCode,
  Receipt,
  Search,
  Send,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { admDb } from '../services/supabaseClient';
import type {
  ClassItem,
  Course,
  Enrollment,
  Installment,
  PaymentGatewayProvider,
  PrivateLessonCharge,
  Student,
  Subject,
  Teacher,
} from '../types/database.types';
import { formatCurrencyBr, formatPhoneMask, MODALITY_LABELS, MONTHS_SHORT } from '../utils/format';
import { generatePixBrCode, generatePixQrDataUrl } from '../utils/pixBrCode';
import { AppModal } from './AppModal';

function normalizeSearchText(str: string): string {
  return (str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function getLocalTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDueDateBr(iso: string | null | undefined): string {
  if (!iso) return '';
  const parts = iso.slice(0, 10).split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}`;
}

interface BillingViewProps {
  initialStudentId?: string | null;
}

// 12 parcelas por ano letivo: MAT (substitui Janeiro) + FEV a DEZ
const MONTH_OPTIONS = [
  { value: 0, label: 'MAT (Taxa de Matrícula)' },
  ...MONTHS_SHORT.slice(1).map((m, i) => ({ value: i + 2, label: m })),
];

function buildImprovedEnemMessage(params: {
  guardianName: string;
  studentName: string;
  subjectLabel: string;
  monthLabel: string;
  amount: number;
  teacherName: string;
}): string {
  return [
    `Olá *${params.guardianName}*! Tudo bem?`,
    '',
    `Segue a cobrança referente à mensalidade de *${params.subjectLabel}* (${params.monthLabel}) do(a) aluno(a) *${params.studentName}*:`,
    '',
    `• *Valor:* ${formatCurrencyBr(params.amount)}`,
    `• *Professor(a):* ${params.teacherName}`,
    '',
    'Você pode efetuar o pagamento escaneando o QR Code acima ou copiando o código *Pix Copia e Cola* que enviaremos logo abaixo.',
    '',
    'Qualquer dúvida, estamos à disposição! — *Equipe HP Academy*',
  ].join('\n');
}

export function BillingView({ initialStudentId }: BillingViewProps) {
  const { user, session } = useAuth();
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;
  const initialBillingMonth = currentMonth === 1 ? 0 : currentMonth;

  const [loading, setLoading] = useState(true);
  const [students, setStudents] = useState<Student[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [activeGateway, setActiveGateway] = useState<PaymentGatewayProvider>('asaas');

  // Seletor único de aluno no topo (exibição progressiva)
  const [studentSearch, setStudentSearch] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState<string>(initialStudentId || '');
  const [academicYear, setAcademicYear] = useState<number>(currentYear);

  // Dados financeiros do aluno selecionado
  const [loadingStudent, setLoadingStudent] = useState(false);
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [installments, setInstallments] = useState<Installment[]>([]);
  const [privateCharges, setPrivateCharges] = useState<PrivateLessonCharge[]>([]);

  // Bloco Cobrança SSA (Caixa HP — apenas Link de Pagamento)
  const [ssaMonth, setSsaMonth] = useState<number>(initialBillingMonth);
  const [ssaAmount, setSsaAmount] = useState<string>('');
  const [ssaBusy, setSsaBusy] = useState(false);
  const [ssaLinkResult, setSsaLinkResult] = useState<{
    provider: PaymentGatewayProvider;
    invoiceUrl: string;
  } | null>(null);
  const [copiedSsaLink, setCopiedSsaLink] = useState(false);

  // Bloco Cobrança ENEM (e demais cursos com Pix do Professor)
  const [partnerEnrollmentId, setPartnerEnrollmentId] = useState<string>('');
  const [partnerMonth, setPartnerMonth] = useState<number>(initialBillingMonth);
  const [partnerAmount, setPartnerAmount] = useState<string>('');
  const [partnerMessage, setPartnerMessage] = useState<string>('');

  // Bloco Cobrança Aulas Particulares (pacotes do Calendário)
  const [selectedPrivateIds, setSelectedPrivateIds] = useState<string[]>([]);

  // Modal de Confirmação Pix (obrigatório antes de disparar no WhatsApp)
  const [confirmModal, setConfirmModal] = useState<{
    open: boolean;
    brCode: string;
    qrDataUrl: string;
    amount: number;
    messagePreview: string;
    recipientName: string;
    recipientPhone: string;
    teacherName: string;
    billingScope: string;
    installmentId: string | null;
  } | null>(null);
  const [sendingPix, setSendingPix] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Carrega catálogos
  useEffect(() => {
    let active = true;
    async function loadBase() {
      setLoading(true);
      const [stuRes, teaRes, subRes, crsRes, clsRes, cfgRes] = await Promise.all([
        admDb().from('students').select('*').eq('active', true).order('full_name'),
        admDb().from('teachers').select('*').eq('active', true).order('full_name'),
        admDb().from('subjects').select('*').eq('active', true),
        admDb().from('courses').select('*'),
        admDb().from('classes').select('*'),
        admDb()
          .from('settings')
          .select('payment_gateway_default, default_academic_year')
          .eq('id', true)
          .maybeSingle(),
      ]);
      if (!active) return;
      setStudents((stuRes.data ?? []) as Student[]);
      setTeachers((teaRes.data ?? []) as Teacher[]);
      setSubjects((subRes.data ?? []) as Subject[]);
      setCourses((crsRes.data ?? []) as Course[]);
      setClasses((clsRes.data ?? []) as ClassItem[]);
      if (cfgRes.data?.payment_gateway_default) {
        setActiveGateway(cfgRes.data.payment_gateway_default as PaymentGatewayProvider);
      }
      if (cfgRes.data?.default_academic_year != null) {
        setAcademicYear(Number(cfgRes.data.default_academic_year) || currentYear);
      }
      setLoading(false);
    }
    loadBase();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (initialStudentId) {
      setSelectedStudentId(initialStudentId);
    }
  }, [initialStudentId]);

  const courseMap = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);
  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const teacherMap = useMemo(() => new Map(teachers.map((t) => [t.id, t])), [teachers]);
  const classMap = useMemo(() => new Map(classes.map((c) => [c.id, c])), [classes]);

  // Carrega matrículas, parcelas e aulas particulares pendentes do aluno escolhido
  useEffect(() => {
    if (!selectedStudentId) {
      setEnrollments([]);
      setInstallments([]);
      setPrivateCharges([]);
      setSelectedPrivateIds([]);
      return;
    }
    let active = true;
    async function loadStudentBilling() {
      setLoadingStudent(true);
      setFeedback(null);
      setSsaLinkResult(null);
      const [enrRes, instRes, privRes] = await Promise.all([
        admDb()
          .from('enrollments')
          .select('*')
          .eq('student_id', selectedStudentId)
          .eq('academic_year', academicYear)
          .eq('status', 'active'),
        admDb()
          .from('installments')
          .select('*')
          .eq('student_id', selectedStudentId)
          .eq('academic_year', academicYear)
          .neq('status', 'cancelled'),
        admDb()
          .from('private_lesson_charges')
          .select('*')
          .eq('student_id', selectedStudentId)
          .eq('status', 'pending')
          .order('lesson_date', { ascending: true }),
      ]);
      if (!active) return;
      const enrList = (enrRes.data ?? []) as Enrollment[];
      const privList = (privRes.data ?? []) as PrivateLessonCharge[];
      setEnrollments(enrList);
      setInstallments((instRes.data ?? []) as Installment[]);
      setPrivateCharges(privList);
      setSelectedPrivateIds(privList.length > 0 ? [privList[0].id] : []);

      // Pré-seleciona primeira matrícula com recebimento via professor (ENEM / outros)
      const firstPartner = enrList.find((e) => {
        const crs = courseMap.get(e.course_id);
        return crs ? crs.receiver_type === 'teacher' : !e.modality.startsWith('SSA');
      });
      setPartnerEnrollmentId(firstPartner?.id || '');
      setLoadingStudent(false);
    }
    loadStudentBilling();
    return () => {
      active = false;
    };
  }, [selectedStudentId, academicYear, courseMap]);

  const selectedStudent = useMemo(
    () => students.find((s) => s.id === selectedStudentId) ?? null,
    [students, selectedStudentId]
  );

  const todayIso = getLocalTodayIso();

  const studentLateFee = useMemo(() => {
    if (!selectedStudent) return 0;
    const v = selectedStudent.late_fee_amount;
    return v != null && Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 100;
  }, [selectedStudent]);

  // Separação progressiva: o aluno tem SSA (Caixa HP)? Tem ENEM/Professor? Tem Particular?
  const hasSsaBlock = useMemo(() => {
    const hasSsaEnrollment = enrollments.some((e) => {
      const crs = courseMap.get(e.course_id);
      return crs ? crs.receiver_type === 'hp' : e.modality.startsWith('SSA');
    });
    const hasSsaInstallment = installments.some((i) => i.billing_scope === 'SSA');
    return hasSsaEnrollment || hasSsaInstallment;
  }, [enrollments, installments, courseMap]);

  const partnerEnrollments = useMemo(
    () =>
      enrollments.filter((e) => {
        const crs = courseMap.get(e.course_id);
        return crs ? crs.receiver_type === 'teacher' : !e.modality.startsWith('SSA');
      }),
    [enrollments, courseMap]
  );

  // Auto-preenche valor do SSA quando muda mês ou parcelas (com checagem automática de atraso)
  const ssaInstallment = useMemo(
    () =>
      installments.find((i) => i.billing_scope === 'SSA' && i.reference_month === ssaMonth) ?? null,
    [installments, ssaMonth]
  );

  const ssaIsOverdue = useMemo(() => {
    if (!ssaInstallment || ssaMonth === 0) return false;
    if (ssaInstallment.status === 'paid') return false;
    if (!ssaInstallment.due_date || studentLateFee <= 0) return false;
    return ssaInstallment.due_date.slice(0, 10) < todayIso;
  }, [ssaInstallment, ssaMonth, studentLateFee, todayIso]);

  useEffect(() => {
    if (ssaInstallment) {
      const base = Number(ssaInstallment.net_amount);
      const total = ssaIsOverdue ? base + studentLateFee : base;
      setSsaAmount(total.toFixed(2));
    } else {
      setSsaAmount('');
    }
  }, [ssaInstallment, ssaIsOverdue, studentLateFee]);

  // Matrícula ENEM selecionada + Professor auto-carregado (sem seletor manual!)
  const selectedPartnerEnrollment = useMemo(
    () => partnerEnrollments.find((e) => e.id === partnerEnrollmentId) ?? null,
    [partnerEnrollments, partnerEnrollmentId]
  );

  const autoPartnerTeacher = useMemo(() => {
    if (!selectedPartnerEnrollment) return null;
    const cls = selectedPartnerEnrollment.class_id
      ? classMap.get(selectedPartnerEnrollment.class_id)
      : null;
    const crs = courseMap.get(selectedPartnerEnrollment.course_id);
    const tid =
      selectedPartnerEnrollment.teacher_id ||
      cls?.teacher_id ||
      crs?.payout_recipient_teacher_id ||
      null;
    return tid ? teacherMap.get(tid) ?? null : null;
  }, [selectedPartnerEnrollment, classMap, courseMap, teacherMap]);

  const partnerInstallment = useMemo(
    () =>
      installments.find(
        (i) => i.enrollment_id === partnerEnrollmentId && i.reference_month === partnerMonth
      ) ?? null,
    [installments, partnerEnrollmentId, partnerMonth]
  );

  const partnerIsOverdue = useMemo(() => {
    if (!partnerInstallment || partnerMonth === 0) return false;
    if (partnerInstallment.status === 'paid') return false;
    if (!partnerInstallment.due_date || studentLateFee <= 0) return false;
    return partnerInstallment.due_date.slice(0, 10) < todayIso;
  }, [partnerInstallment, partnerMonth, studentLateFee, todayIso]);

  // 1. Auto-preenche valor líquido (já com desconto aplicado + acréscimo pós-vencimento se em atraso)
  useEffect(() => {
    if (!selectedStudent || !selectedPartnerEnrollment) return;

    const baseAmount = partnerInstallment
      ? Number(partnerInstallment.net_amount)
      : partnerMonth === 0
        ? Number(selectedPartnerEnrollment.enrollment_fee)
        : Number(selectedPartnerEnrollment.net_monthly_fee);

    if (Number.isFinite(baseAmount) && baseAmount > 0) {
      const finalAmount = partnerIsOverdue ? baseAmount + studentLateFee : baseAmount;
      setPartnerAmount(finalAmount.toFixed(2));
    } else {
      setPartnerAmount('');
    }
  }, [
    selectedStudent,
    selectedPartnerEnrollment,
    partnerInstallment,
    partnerMonth,
    partnerIsOverdue,
    studentLateFee,
  ]);

  // 2. Regenera automaticamente a mensagem WhatsApp ENEM sempre que o valor (ou matéria/mês) mudar
  useEffect(() => {
    if (!selectedStudent || !selectedPartnerEnrollment) return;

    const parsedAmount = Number.parseFloat(partnerAmount.replace(',', '.'));
    const safeAmount = Number.isFinite(parsedAmount) && parsedAmount >= 0 ? parsedAmount : 0;

    const crs = courseMap.get(selectedPartnerEnrollment.course_id);
    const sub = crs ? subjectMap.get(crs.subject_id) : null;
    const modLabel =
      MODALITY_LABELS[selectedPartnerEnrollment.modality] || selectedPartnerEnrollment.modality;
    const monthLabel =
      partnerMonth === 0
        ? `Taxa de Matrícula ${academicYear}`
        : `${MONTHS_SHORT[partnerMonth - 1]}/${academicYear}`;

    setPartnerMessage(
      buildImprovedEnemMessage({
        guardianName: selectedStudent.guardian_name || selectedStudent.full_name,
        studentName: selectedStudent.full_name,
        subjectLabel: `${modLabel} — ${sub?.name || 'Matéria'}`,
        monthLabel,
        amount: safeAmount,
        teacherName: autoPartnerTeacher?.full_name || 'Professor(a)',
      })
    );
  }, [
    selectedStudent,
    selectedPartnerEnrollment,
    partnerAmount,
    partnerMonth,
    academicYear,
    courseMap,
    subjectMap,
    autoPartnerTeacher,
  ]);

  const filteredStudents = useMemo(() => {
    const q = normalizeSearchText(studentSearch);
    if (!q) return students;
    return students.filter(
      (s) =>
        normalizeSearchText(s.full_name).includes(q) ||
        normalizeSearchText(s.registration_number).includes(q) ||
        normalizeSearchText(s.guardian_name || '').includes(q) ||
        (s.whatsapp || '').includes(q) ||
        (s.guardian_whatsapp || '').includes(q)
    );
  }, [students, studentSearch]);

  // Emissão Cobrança SSA (Caixa HP) — somente Link de Pagamento via Gateway Padrão + WhatsApp
  async function handleEmitSsaLink() {
    if (!selectedStudent) return;
    const numericVal = Number.parseFloat(ssaAmount.replace(',', '.'));
    if (!Number.isFinite(numericVal) || numericVal <= 0) {
      setFeedback({ type: 'err', text: 'Informe um valor válido para a cobrança SSA.' });
      return;
    }

    const recipientPhone = selectedStudent.guardian_whatsapp || selectedStudent.whatsapp || '';
    if (!recipientPhone) {
      setFeedback({
        type: 'err',
        text: 'Aluno sem WhatsApp do responsável financeiro cadastrado.',
      });
      return;
    }

    setSsaBusy(true);
    setFeedback(null);
    setSsaLinkResult(null);

    try {
      const refLabel =
        ssaMonth === 0
          ? `Taxa de Matrícula ${academicYear}`
          : `${MONTHS_SHORT[ssaMonth - 1]}/${academicYear}`;
      const dueDate =
        ssaInstallment?.due_date ||
        `${academicYear}-${String(Math.max(1, ssaMonth)).padStart(2, '0')}-${String(
          selectedStudent.due_day || 10
        ).padStart(2, '0')}`;

      const resp = await fetch('/api/gateway/charge', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`,
        },
        body: JSON.stringify({
          studentId: selectedStudent.id,
          installmentId: ssaInstallment?.id || null,
          amount: numericVal,
          dueDate,
          description: `HP Academy SSA — ${selectedStudent.full_name} (${refLabel})`,
        }),
      });

      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.invoiceUrl) {
        throw new Error(data.error || 'Não foi possível gerar o link de pagamento no gateway.');
      }

      setSsaLinkResult({
        provider: data.provider || activeGateway,
        invoiceUrl: data.invoiceUrl,
      });

      const msg = [
        `Olá *${selectedStudent.guardian_name || selectedStudent.full_name}*! Tudo bem?`,
        '',
        `Segue o link de pagamento da mensalidade *SSA* (${refLabel}) do(a) aluno(a) *${selectedStudent.full_name}* no valor de *${formatCurrencyBr(numericVal)}*.`,
        '',
        'Pelo link abaixo você pode pagar por *PIX, Boleto ou Cartão*:',
      ].join('\n');

      const waResp = await fetch('/api/billing/send-whatsapp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`,
        },
        body: JSON.stringify({
          recipientPhone,
          message: msg,
          invoiceUrl: data.invoiceUrl,
        }),
      });
      const waData = await waResp.json().catch(() => ({}));
      if (!waResp.ok) {
        throw new Error(
          waData.error || 'Link gerado no gateway, mas houve falha no envio pelo WhatsApp.'
        );
      }

      await admDb().from('charge_logs').insert({
        installment_id: ssaInstallment?.id || null,
        student_id: selectedStudent.id,
        billing_scope: 'SSA',
        channel: 'whatsapp',
        recipient_phone: recipientPhone,
        amount: numericVal,
        asaas_payment_id: data.provider === 'asaas' ? data.paymentId : null,
        gateway_provider: data.provider || activeGateway,
        gateway_payment_id: data.paymentId || null,
        gateway_invoice_url: data.invoiceUrl,
        message_body: msg,
        status: 'sent',
        sent_by: user?.id ?? null,
      });

      setFeedback({
        type: 'ok',
        text: `Link de pagamento (${(data.provider || activeGateway).toUpperCase()}) enviado no WhatsApp com sucesso!`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao emitir cobrança SSA.',
      });
    } finally {
      setSsaBusy(false);
    }
  }

  // Abre modal de confirmação PIX para Cobrança ENEM
  async function handlePrepareEnemPix() {
    if (!selectedStudent || !selectedPartnerEnrollment) return;
    setFeedback(null);

    if (!autoPartnerTeacher || !autoPartnerTeacher.pix_key) {
      setFeedback({
        type: 'err',
        text: 'O professor titular desta matéria ainda não possui chave PIX cadastrada em Professores.',
      });
      return;
    }

    const numericVal = Number.parseFloat(partnerAmount.replace(',', '.'));
    if (!Number.isFinite(numericVal) || numericVal <= 0) {
      setFeedback({ type: 'err', text: 'Informe um valor válido para a cobrança ENEM.' });
      return;
    }

    const recipientPhone = selectedStudent.guardian_whatsapp || selectedStudent.whatsapp || '';
    if (!recipientPhone) {
      setFeedback({
        type: 'err',
        text: 'Cadastre o WhatsApp do responsável financeiro na ficha do aluno.',
      });
      return;
    }

    const brCode = generatePixBrCode({
      pixKey: autoPartnerTeacher.pix_key,
      receiverName: autoPartnerTeacher.pix_receiver_name || autoPartnerTeacher.full_name,
      city: autoPartnerTeacher.pix_city || 'RECIFE',
      amount: numericVal,
      txid: `HP${selectedStudent.registration_number.slice(-6)}M${partnerMonth}`,
    });
    const qrDataUrl = await generatePixQrDataUrl(brCode);

    setConfirmModal({
      open: true,
      brCode,
      qrDataUrl,
      amount: numericVal,
      messagePreview: partnerMessage,
      recipientName: selectedStudent.guardian_name || selectedStudent.full_name,
      recipientPhone,
      teacherName: autoPartnerTeacher.full_name,
      billingScope: selectedPartnerEnrollment.modality,
      installmentId: partnerInstallment?.id || null,
    });
  }

  // Abre modal de confirmação PIX para Aulas Particulares selecionadas
  async function handlePreparePrivatePix() {
    if (!selectedStudent || selectedPrivateIds.length === 0) return;
    setFeedback(null);

    const chosen = privateCharges.filter((c) => selectedPrivateIds.includes(c.id));
    if (chosen.length === 0) return;

    const teacherIds = Array.from(new Set(chosen.map((c) => c.teacher_id).filter(Boolean)));
    if (teacherIds.length !== 1) {
      setFeedback({
        type: 'err',
        text: 'Selecione aulas particulares de um mesmo professor por envio (cada professor tem sua chave PIX).',
      });
      return;
    }

    const tea = teacherMap.get(teacherIds[0]!);
    if (!tea || !tea.pix_key) {
      setFeedback({
        type: 'err',
        text: `O(a) professor(a) ${tea?.full_name || ''} não possui chave PIX cadastrada.`,
      });
      return;
    }

    const recipientPhone = selectedStudent.guardian_whatsapp || selectedStudent.whatsapp || '';
    if (!recipientPhone) {
      setFeedback({
        type: 'err',
        text: 'Cadastre o WhatsApp do responsável financeiro na ficha do aluno.',
      });
      return;
    }

    const totalAmount = chosen.reduce((acc, c) => acc + Number(c.amount || 0), 0);
    const datesList = chosen
      .map((c) =>
        new Date(`${c.lesson_date}T12:00:00`).toLocaleDateString('pt-BR', {
          day: '2-digit',
          month: '2-digit',
        })
      )
      .join(', ');

    const messagePreview = [
      `Olá *${selectedStudent.guardian_name || selectedStudent.full_name}*! Tudo bem?`,
      '',
      `Segue o PIX referente a *${chosen.length} aula(s) particular(es)* do(a) aluno(a) *${selectedStudent.full_name}* com o(a) Prof. *${tea.full_name}*:`,
      '',
      `• *Datas:* ${datesList}`,
      `• *Valor total:* ${formatCurrencyBr(totalAmount)}`,
      '',
      'Você pode escanear o QR Code acima ou usar o código *Pix Copia e Cola* enviado logo abaixo.',
      '',
      '— *Equipe HP Academy*',
    ].join('\n');

    const brCode = generatePixBrCode({
      pixKey: tea.pix_key,
      receiverName: tea.pix_receiver_name || tea.full_name,
      city: tea.pix_city || 'RECIFE',
      amount: totalAmount,
      txid: `HPPART${selectedStudent.registration_number.slice(-6)}`,
    });
    const qrDataUrl = await generatePixQrDataUrl(brCode);

    setConfirmModal({
      open: true,
      brCode,
      qrDataUrl,
      amount: totalAmount,
      messagePreview,
      recipientName: selectedStudent.guardian_name || selectedStudent.full_name,
      recipientPhone,
      teacherName: tea.full_name,
      billingScope: 'PARTICULAR',
      installmentId: null,
    });
  }

  async function handleConfirmSendPix() {
    if (!confirmModal || !selectedStudent) return;
    setSendingPix(true);
    setFeedback(null);
    try {
      const resp = await fetch('/api/billing/send-whatsapp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`,
        },
        body: JSON.stringify({
          recipientPhone: confirmModal.recipientPhone,
          message: confirmModal.messagePreview,
          qrDataUrl: confirmModal.qrDataUrl,
          pixCode: confirmModal.brCode,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || 'Erro ao disparar cobrança PIX no WhatsApp.');

      await admDb().from('charge_logs').insert({
        installment_id: confirmModal.installmentId,
        student_id: selectedStudent.id,
        billing_scope: confirmModal.billingScope,
        channel: 'whatsapp',
        recipient_phone: confirmModal.recipientPhone,
        amount: confirmModal.amount,
        pix_payload: confirmModal.brCode,
        message_body: confirmModal.messagePreview,
        status: 'sent',
        sent_by: user?.id ?? null,
      });

      setConfirmModal(null);
      setFeedback({
        type: 'ok',
        text: `Cobrança PIX (${confirmModal.teacherName}) enviada no WhatsApp com sucesso!`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao enviar PIX.',
      });
    } finally {
      setSendingPix(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 gap-2 text-sm text-[#5a6577]">
        <Loader2 className="h-5 w-5 animate-spin text-[#012d63]" />
        Carregando central de cobrança...
      </div>
    );
  }

  return (
    <div className="space-y-5 animate-view-in">
      {/* PASSO 1 (SEMPRE VISÍVEL): SELETOR DE ALUNO */}
      <section className="hp-card overflow-hidden">
        <div className="hp-card-header">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#012d63]">
            <UserCheck className="h-4 w-4 text-[#eb5b29]" />
            Selecionar Aluno para Cobrança
          </div>
          <select
            value={academicYear}
            onChange={(e) => setAcademicYear(Number(e.target.value))}
            className="rounded-lg border border-[#d0d9e6] bg-white px-2.5 py-1 text-xs font-bold text-[#012d63]"
          >
            {[currentYear - 1, currentYear, currentYear + 1].map((y) => (
              <option key={y} value={y}>
                Ano {y}
              </option>
            ))}
          </select>
        </div>

        <div className="p-4 space-y-3">
          <div className="relative">
            <Search className="h-4 w-4 text-[#8a94a6] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={studentSearch}
              onChange={(e) => setStudentSearch(e.target.value)}
              placeholder="Pesquisar aluno por nome, matrícula ou responsável..."
              className="w-full rounded-xl border border-[#d0d9e6] bg-white pl-9 pr-9 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
            />
            {studentSearch && (
              <button
                type="button"
                onClick={() => setStudentSearch('')}
                title="Limpar pesquisa"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-[#8a94a6] hover:text-[#012d63] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Lista interativa de resultados ao digitar */}
          {studentSearch.trim().length > 0 && (
            <div className="rounded-xl border border-[#d0d9e6] bg-white divide-y divide-[#e5e9f0] max-h-48 overflow-y-auto">
              {filteredStudents.length === 0 ? (
                <p className="px-3.5 py-3 text-xs text-[#8a94a6] text-center">
                  Nenhum aluno encontrado para &ldquo;{studentSearch}&rdquo;.
                </p>
              ) : (
                filteredStudents.slice(0, 12).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setSelectedStudentId(s.id);
                      setStudentSearch('');
                    }}
                    className={`w-full px-3.5 py-2.5 text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      s.id === selectedStudentId
                        ? 'bg-[#012d63]/8 text-[#012d63] font-bold'
                        : 'hover:bg-[#f6f7f9] text-[#0f1f38]'
                    }`}
                  >
                    <span className="font-semibold truncate">
                      {s.full_name}{' '}
                      <span className="text-[10px] text-[#8a94a6]">(#{s.registration_number})</span>
                    </span>
                    <span className="text-[11px] text-[#5a6577] shrink-0">
                      {formatPhoneMask(s.guardian_whatsapp || s.whatsapp || '')}
                    </span>
                  </button>
                ))
              )}
            </div>
          )}

          <select
            value={selectedStudentId}
            onChange={(e) => setSelectedStudentId(e.target.value)}
            className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2.5 text-sm font-semibold text-[#012d63] focus:border-[#012d63] focus:outline-none"
          >
            <option value="">— Escolha um aluno para exibir as opções de cobrança —</option>
            {students.map((s) => (
              <option key={s.id} value={s.id}>
                {s.full_name} (#{s.registration_number})
              </option>
            ))}
          </select>

          {selectedStudent && (
            <div className="rounded-xl bg-[#f6f7f9] border border-[#d8e0ec] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span>
                Responsável:{' '}
                <strong className="text-[#012d63]">
                  {selectedStudent.guardian_name || selectedStudent.full_name}
                </strong>
              </span>
              <span className="text-[#5a6577]">
                WhatsApp:{' '}
                <strong className="text-[#0f1f38]">
                  {formatPhoneMask(selectedStudent.guardian_whatsapp || selectedStudent.whatsapp || '') ||
                    'Não cadastrado'}
                </strong>
              </span>
            </div>
          )}
        </div>
      </section>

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

      {/* EXIBIÇÃO PROGRESSIVA: SOMENTE APÓS SELECIONAR O ALUNO */}
      {selectedStudent && loadingStudent && (
        <div className="hp-card p-8 flex items-center justify-center gap-2 text-xs text-[#5a6577]">
          <Loader2 className="h-4 w-4 animate-spin text-[#012d63]" />
          Verificando matrículas e parcelas de {selectedStudent.full_name}...
        </div>
      )}

      {selectedStudent && !loadingStudent && (
        <div className="space-y-5 animate-view-in">
          {!hasSsaBlock && partnerEnrollments.length === 0 && privateCharges.length === 0 && (
            <div className="hp-card p-6 text-center text-xs text-[#8a94a6]">
              Este aluno não possui matrículas ativas nem aulas particulares pendentes para {academicYear}.
            </div>
          )}

          {/* BLOCO 1: COBRANÇA SSA (Caixa HP — Link de Pagamento via Gateway Ativo) */}
          {hasSsaBlock && (
            <section className="hp-card overflow-hidden">
              <div className="hp-card-header">
                <div className="flex items-center gap-2">
                  <Receipt className="h-4 w-4 text-[#012d63]" />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#012d63]">
                    Cobrança SSA
                  </h3>
                  <span className="rounded-full bg-[#012d63] text-white px-2.5 py-0.5 text-[10px] font-bold uppercase">
                    Caixa HP
                  </span>
                </div>
                <span className="rounded-full bg-white border border-[#d0d9e6] px-2.5 py-0.5 text-[10px] font-bold text-[#5a6577] uppercase">
                  Gateway: {activeGateway === 'pagbank' ? 'PagBank' : 'Asaas'}
                </span>
              </div>

              <div className="p-4 space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-[#5a6577] mb-1">
                      Mês de referência
                    </label>
                    <select
                      value={ssaMonth}
                      onChange={(e) => setSsaMonth(Number(e.target.value))}
                      className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs font-semibold text-[#012d63]"
                    >
                      {MONTH_OPTIONS.map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-[#5a6577] mb-1">
                      Valor (R$)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={ssaAmount}
                      onChange={(e) => setSsaAmount(e.target.value)}
                      placeholder="0.00"
                      className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-sm font-bold text-[#0f1f38]"
                    />
                  </div>
                </div>

                {ssaIsOverdue && ssaInstallment && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-800 flex items-center gap-2">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                    <span>
                      Parcela vencida em <strong>{formatDueDateBr(ssaInstallment.due_date)}</strong> — aplicado acréscimo de{' '}
                      <strong>+{formatCurrencyBr(studentLateFee)}</strong> sobre o valor original (
                      {formatCurrencyBr(Number(ssaInstallment.net_amount))}). Valor editável manualmente acima.
                    </span>
                  </div>
                )}

                <button
                  type="button"
                  disabled={ssaBusy || !ssaAmount}
                  onClick={handleEmitSsaLink}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#012d63] hover:bg-[#001f47] disabled:opacity-40 text-white py-2.5 text-xs font-bold transition-colors cursor-pointer"
                >
                  {ssaBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  Gerar Link e Enviar no WhatsApp
                </button>

                {ssaLinkResult && (
                  <div className="rounded-xl bg-[#f6f7f9] border border-[#d8e0ec] p-3 flex items-center justify-between gap-2 text-xs">
                    <a
                      href={ssaLinkResult.invoiceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 font-bold text-[#012d63] hover:underline truncate"
                    >
                      <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                      Abrir link de pagamento ({ssaLinkResult.provider.toUpperCase()})
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(ssaLinkResult.invoiceUrl);
                        setCopiedSsaLink(true);
                        setTimeout(() => setCopiedSsaLink(false), 1800);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#d0d9e6] bg-white px-2.5 py-1 text-[11px] font-bold text-[#012d63] cursor-pointer shrink-0"
                    >
                      {copiedSsaLink ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                      {copiedSsaLink ? 'Copiado' : 'Copiar link'}
                    </button>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* BLOCO 2: COBRANÇA ENEM (e demais cursos com Pix do Professor) */}
          {partnerEnrollments.length > 0 && (
            <section className="hp-card overflow-hidden">
              <div className="hp-card-header flex-wrap gap-2">
                <div className="flex items-center gap-2">
                  <QrCode className="h-4 w-4 text-[#eb5b29]" />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#012d63]">
                    Cobrança ENEM
                  </h3>
                </div>
                <span className="rounded-full bg-[#fff3ee] border border-[#f4c9b8] px-2.5 py-0.5 text-[10px] font-bold text-[#eb5b29]">
                  {autoPartnerTeacher
                    ? `PIX: Prof. ${autoPartnerTeacher.full_name}`
                    : 'Professor sem PIX cadastrado'}
                </span>
              </div>

              <div className="p-4 space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-[#5a6577] mb-1">
                      Matéria / Curso
                    </label>
                    <select
                      value={partnerEnrollmentId}
                      onChange={(e) => setPartnerEnrollmentId(e.target.value)}
                      className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs font-semibold text-[#012d63]"
                    >
                      {partnerEnrollments.map((enr) => {
                        const crs = courseMap.get(enr.course_id);
                        const sub = crs ? subjectMap.get(crs.subject_id) : null;
                        const mod = MODALITY_LABELS[enr.modality] || enr.modality;
                        return (
                          <option key={enr.id} value={enr.id}>
                            {mod} — {sub?.name || 'Matéria'}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-[#5a6577] mb-1">
                      Mês de referência
                    </label>
                    <select
                      value={partnerMonth}
                      onChange={(e) => setPartnerMonth(Number(e.target.value))}
                      className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs font-semibold text-[#012d63]"
                    >
                      {MONTH_OPTIONS.map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-[#5a6577] mb-1">
                      Valor líquido (c/ desconto)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={partnerAmount}
                      onChange={(e) => setPartnerAmount(e.target.value)}
                      className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-sm font-bold text-[#0f1f38]"
                    />
                  </div>
                </div>

                {partnerIsOverdue && partnerInstallment && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-800 flex items-center gap-2">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                    <span>
                      Parcela vencida em <strong>{formatDueDateBr(partnerInstallment.due_date)}</strong> — aplicado acréscimo de{' '}
                      <strong>+{formatCurrencyBr(studentLateFee)}</strong> sobre o valor original (
                      {formatCurrencyBr(Number(partnerInstallment.net_amount))}). Valor editável manualmente acima.
                    </span>
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-bold uppercase text-[#5a6577] mb-1">
                    Mensagem WhatsApp (editável)
                  </label>
                  <textarea
                    rows={5}
                    value={partnerMessage}
                    onChange={(e) => setPartnerMessage(e.target.value)}
                    className="w-full rounded-xl border border-[#d0d9e6] bg-white p-3 text-xs text-[#0f1f38] leading-relaxed focus:border-[#012d63] focus:outline-none"
                  />
                </div>

                <button
                  type="button"
                  disabled={!partnerAmount || !autoPartnerTeacher?.pix_key}
                  onClick={handlePrepareEnemPix}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#eb5b29] hover:bg-[#d44d1f] disabled:opacity-40 text-white py-2.5 text-xs font-bold transition-colors cursor-pointer"
                >
                  <QrCode className="h-4 w-4" />
                  Gerar PIX e Revisar Envio no WhatsApp
                </button>
              </div>
            </section>
          )}

          {/* BLOCO 3: COBRANÇA AULAS PARTICULARES (integrada aos X cards do Calendário) */}
          {privateCharges.length > 0 && (
            <section className="hp-card overflow-hidden">
              <div className="hp-card-header">
                <div className="flex items-center gap-2">
                  <QrCode className="h-4 w-4 text-[#eb5b29]" />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#012d63]">
                    Cobrança Aulas Particulares ({privateCharges.length} pendente
                    {privateCharges.length > 1 ? 's' : ''})
                  </h3>
                </div>
              </div>

              <div className="p-4 space-y-3">
                <div className="space-y-1.5">
                  {privateCharges.map((ch) => {
                    const checked = selectedPrivateIds.includes(ch.id);
                    const tea = ch.teacher_id ? teacherMap.get(ch.teacher_id) : null;
                    const dt = new Date(`${ch.lesson_date}T12:00:00`).toLocaleDateString('pt-BR');
                    return (
                      <label
                        key={ch.id}
                        className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs cursor-pointer transition-colors ${
                          checked
                            ? 'border-[#eb5b29] bg-[#fff7f4]'
                            : 'border-[#d8e0ec] bg-white hover:bg-[#f6f7f9]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedPrivateIds((prev) => [...prev, ch.id]);
                              } else {
                                setSelectedPrivateIds((prev) => prev.filter((id) => id !== ch.id));
                              }
                            }}
                            className="accent-[#eb5b29] rounded"
                          />
                          <div className="min-w-0">
                            <p className="font-bold text-[#012d63] truncate">
                              Aula {ch.lesson_index}/{ch.lesson_total} — {dt}
                            </p>
                            <p className="text-[11px] text-[#5a6577] truncate">
                              Prof. {tea?.full_name || 'Não informado'}
                            </p>
                          </div>
                        </div>
                        <span className="font-extrabold text-[#0f1f38] shrink-0">
                          {formatCurrencyBr(Number(ch.amount))}
                        </span>
                      </label>
                    );
                  })}
                </div>

                <button
                  type="button"
                  disabled={selectedPrivateIds.length === 0}
                  onClick={handlePreparePrivatePix}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#012d63] hover:bg-[#001f47] disabled:opacity-40 text-white py-2.5 text-xs font-bold transition-colors cursor-pointer"
                >
                  <Send className="h-4 w-4" />
                  Cobrar {selectedPrivateIds.length} Aula(s) via PIX do Professor (
                  {formatCurrencyBr(
                    privateCharges
                      .filter((c) => selectedPrivateIds.includes(c.id))
                      .reduce((acc, c) => acc + Number(c.amount || 0), 0)
                  )}
                  )
                </button>
              </div>
            </section>
          )}
        </div>
      )}

      {/* Modal de Confirmação PIX (QR Code + Copia e Cola + Disparo WhatsApp) */}
      <AppModal
        open={Boolean(confirmModal)}
        onClose={() => setConfirmModal(null)}
        maxWidthClass="max-w-md"
      >
        {confirmModal && (
          <div className="p-5 space-y-4 overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[#e5e9f0] pb-3">
              <div>
                <h3 className="text-sm font-bold text-[#012d63]">Confirmar Envio de PIX</h3>
                <p className="text-[11px] text-[#5a6577]">
                  Para: <strong>{confirmModal.recipientName}</strong> (
                  {formatPhoneMask(confirmModal.recipientPhone)})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmModal(null)}
                className="p-1 text-[#8a94a6] hover:text-[#012d63] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-col items-center gap-2 bg-[#f6f7f9] border border-[#d8e0ec] rounded-xl p-4">
              <img
                src={confirmModal.qrDataUrl}
                alt="QR Code PIX"
                className="h-44 w-44 rounded-lg bg-white p-2 border border-[#d0d9e6]"
              />
              <p className="text-sm font-extrabold text-[#012d63]">
                {formatCurrencyBr(confirmModal.amount)}
              </p>
              <p className="text-[11px] text-[#5a6577]">Beneficiário: {confirmModal.teacherName}</p>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(confirmModal.brCode);
                  setCopiedCode(true);
                  setTimeout(() => setCopiedCode(false), 1800);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-[#d0d9e6] bg-white px-3 py-1.5 text-[11px] font-bold text-[#012d63] cursor-pointer"
              >
                {copiedCode ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedCode ? 'PIX Copiado!' : 'Copiar código Pix Copia e Cola'}
              </button>
            </div>

            <div className="rounded-xl border border-[#e5e9f0] bg-[#fafbfd] p-3 text-xs text-[#0f1f38] whitespace-pre-wrap leading-relaxed">
              {confirmModal.messagePreview}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#e5e9f0]">
              <button
                type="button"
                onClick={() => setConfirmModal(null)}
                className="rounded-xl border border-[#d0d9e6] px-4 py-2 text-xs font-bold text-[#5a6577] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={sendingPix}
                onClick={handleConfirmSendPix}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-4 py-2 text-xs font-bold cursor-pointer"
              >
                {sendingPix ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                Confirmar e Enviar no WhatsApp
              </button>
            </div>
          </div>
        )}
      </AppModal>
    </div>
  );
}
