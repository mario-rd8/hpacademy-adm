import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  QrCode,
  Receipt,
  Search,
  Send,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { admDb } from '../services/supabaseClient';
import type {
  Course,
  Enrollment,
  Installment,
  Student,
  Subject,
  Teacher,
} from '../types/database.types';
import { formatCurrencyBr, formatPhoneMask, MONTHS_SHORT } from '../utils/format';
import {
  applyChargeTemplate,
  generatePixBrCode,
  generatePixQrDataUrl,
} from '../utils/pixBrCode';

interface BillingViewProps {
  initialStudentId?: string | null;
}

const MONTH_OPTIONS = [
  { value: 0, label: 'MAT (Taxa de Matrícula)' },
  ...MONTHS_SHORT.map((m, i) => ({ value: i + 1, label: m })),
];

export function BillingView({ initialStudentId }: BillingViewProps) {
  const { user, session } = useAuth();
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const [loading, setLoading] = useState(true);
  const [students, setStudents] = useState<Student[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [defaultTemplate, setDefaultTemplate] = useState(
    'Olá {{nome_resp_financeiro}}! Segue o Pix da mensalidade referente a {{referencia}} no valor de {{valor}}. Você pode escanear o QR Code ou usar o código Pix Copia e Cola abaixo.'
  );

  // Seletor único de aluno no topo
  const [studentSearch, setStudentSearch] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState<string>(initialStudentId || '');
  const [academicYear, setAcademicYear] = useState<number>(currentYear);

  // Dados financeiros do aluno selecionado
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [installments, setInstallments] = useState<Installment[]>([]);

  // Bloco SSA (Asaas)
  const [ssaMonth, setSsaMonth] = useState<number>(currentMonth);
  const [ssaMethod, setSsaMethod] = useState<'PIX' | 'BOLETO'>('PIX');
  const [ssaAmount, setSsaAmount] = useState<string>('');
  const [ssaBusy, setSsaBusy] = useState(false);
  const [ssaResult, setSsaResult] = useState<{
    invoiceUrl: string | null;
    pixPayload: string | null;
    qrDataUrl: string | null;
  } | null>(null);

  // Bloco ENEM / Particular (Pix BR Code)
  const [partnerEnrollmentId, setPartnerEnrollmentId] = useState<string>('');
  const [partnerTeacherId, setPartnerTeacherId] = useState<string>('');
  const [partnerMonth, setPartnerMonth] = useState<number>(currentMonth);
  const [partnerAmount, setPartnerAmount] = useState<string>('');
  const [partnerMessage, setPartnerMessage] = useState<string>('');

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
      const [stuRes, teaRes, subRes, crsRes, cfgRes] = await Promise.all([
        admDb().from('students').select('*').eq('active', true).order('full_name'),
        admDb().from('teachers').select('*').eq('active', true).order('full_name'),
        admDb().from('subjects').select('*').eq('active', true),
        admDb().from('courses').select('*'),
        admDb().from('settings').select('pix_charge_template').eq('id', true).maybeSingle(),
      ]);
      if (!active) return;
      setStudents((stuRes.data ?? []) as Student[]);
      setTeachers((teaRes.data ?? []) as Teacher[]);
      setSubjects((subRes.data ?? []) as Subject[]);
      setCourses((crsRes.data ?? []) as Course[]);
      if (cfgRes.data?.pix_charge_template) {
        setDefaultTemplate(cfgRes.data.pix_charge_template);
        setPartnerMessage(cfgRes.data.pix_charge_template);
      } else {
        setPartnerMessage(defaultTemplate);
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

  // Carrega matrículas e parcelas do aluno escolhido
  useEffect(() => {
    if (!selectedStudentId) {
      setEnrollments([]);
      setInstallments([]);
      return;
    }
    let active = true;
    async function loadStudentBilling() {
      setFeedback(null);
      setSsaResult(null);
      const [enrRes, instRes] = await Promise.all([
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
      ]);
      if (!active) return;
      const enrList = (enrRes.data ?? []) as Enrollment[];
      setEnrollments(enrList);
      setInstallments((instRes.data ?? []) as Installment[]);

      // Pré-seleciona primeira matrícula ENEM/Particular se houver
      const firstPartner = enrList.find(
        (e) => e.modality === 'ENEM' || e.modality === 'PARTICULAR'
      );
      if (firstPartner) {
        setPartnerEnrollmentId(firstPartner.id);
        if (firstPartner.teacher_id) setPartnerTeacherId(firstPartner.teacher_id);
      } else {
        setPartnerEnrollmentId('');
      }
    }
    loadStudentBilling();
    return () => {
      active = false;
    };
  }, [selectedStudentId, academicYear]);

  const selectedStudent = useMemo(
    () => students.find((s) => s.id === selectedStudentId) ?? null,
    [students, selectedStudentId]
  );

  const courseMap = useMemo(() => new Map(courses.map((c) => [c.id, c])), [courses]);
  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);

  // Auto-preenche valor do SSA quando muda mês ou parcelas
  const ssaInstallment = useMemo(
    () =>
      installments.find(
        (i) => i.billing_scope === 'SSA' && i.reference_month === ssaMonth
      ) ?? null,
    [installments, ssaMonth]
  );

  useEffect(() => {
    if (ssaInstallment) {
      setSsaAmount(Number(ssaInstallment.net_amount).toFixed(2));
    } else {
      setSsaAmount('');
    }
  }, [ssaInstallment]);

  // Matrículas ENEM / Particular do aluno
  const partnerEnrollments = useMemo(
    () => enrollments.filter((e) => e.modality === 'ENEM' || e.modality === 'PARTICULAR'),
    [enrollments]
  );

  const partnerInstallment = useMemo(
    () =>
      installments.find(
        (i) => i.enrollment_id === partnerEnrollmentId && i.reference_month === partnerMonth
      ) ?? null,
    [installments, partnerEnrollmentId, partnerMonth]
  );

  useEffect(() => {
    if (partnerInstallment) {
      setPartnerAmount(Number(partnerInstallment.net_amount).toFixed(2));
    }
  }, [partnerInstallment]);

  const filteredStudents = useMemo(() => {
    const q = studentSearch.toLowerCase().trim();
    if (!q) return students;
    return students.filter(
      (s) =>
        s.full_name.toLowerCase().includes(q) ||
        s.registration_number.toLowerCase().includes(q)
    );
  }, [students, studentSearch]);

  // Emissão SSA via Asaas
  async function handleEmitSsa(sendWhatsApp: boolean) {
    if (!selectedStudent) return;
    const numericVal = Number.parseFloat(ssaAmount.replace(',', '.'));
    if (!Number.isFinite(numericVal) || numericVal <= 0) {
      setFeedback({ type: 'err', text: 'Informe um valor válido para a cobrança SSA.' });
      return;
    }

    setSsaBusy(true);
    setFeedback(null);
    setSsaResult(null);

    try {
      const monthLabel = MONTH_OPTIONS.find((m) => m.value === ssaMonth)?.label || '';
      const resp = await fetch('/api/asaas/charge', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`,
        },
        body: JSON.stringify({
          studentId: selectedStudent.id,
          installmentId: ssaInstallment?.id ?? null,
          billingType: ssaMethod,
          amount: numericVal,
          dueDate: ssaInstallment?.due_date || new Date().toISOString().slice(0, 10),
          description: `HP Academy SSA — ${selectedStudent.full_name} (${monthLabel}/${academicYear})`,
        }),
      });

      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Erro ao emitir cobrança no Asaas.');

      setSsaResult({
        invoiceUrl: data.invoiceUrl,
        pixPayload: data.pixPayload,
        qrDataUrl: data.qrDataUrl,
      });

      const recipientPhone = selectedStudent.guardian_whatsapp || selectedStudent.whatsapp || '';
      const recipientName = selectedStudent.guardian_name || selectedStudent.full_name;
      const msg = applyChargeTemplate(defaultTemplate, {
        nomeRespFinanceiro: recipientName,
        valor: formatCurrencyBr(numericVal),
        referencia: `SSA ${monthLabel}/${academicYear}`,
        aluno: selectedStudent.full_name,
      });

      if (sendWhatsApp) {
        if (!recipientPhone) {
          throw new Error('Aluno/responsável não possui WhatsApp cadastrado.');
        }
        const waResp = await fetch('/api/billing/send-whatsapp', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session?.access_token || ''}`,
          },
          body: JSON.stringify({
            recipientPhone,
            message: msg,
            qrDataUrl: data.qrDataUrl,
            pixCode: data.pixPayload,
            invoiceUrl: data.invoiceUrl,
          }),
        });
        const waJson = await waResp.json();
        if (!waResp.ok) throw new Error(waJson.error || 'Erro ao disparar no WhatsApp.');
      } else if (data.invoiceUrl) {
        window.open(data.invoiceUrl, '_blank');
      }

      // Log em adm.charge_logs
      await admDb().from('charge_logs').insert({
        installment_id: ssaInstallment?.id ?? null,
        student_id: selectedStudent.id,
        billing_scope: 'SSA',
        channel: sendWhatsApp ? 'whatsapp' : 'download_pdf',
        recipient_phone: recipientPhone || null,
        amount: numericVal,
        pix_payload: data.pixPayload,
        asaas_payment_id: data.paymentId,
        message_body: msg,
        status: 'sent',
        sent_by: user?.id ?? null,
      });

      setFeedback({
        type: 'ok',
        text: sendWhatsApp
          ? 'Cobrança SSA emitida no Asaas e enviada no WhatsApp do responsável!'
          : 'Cobrança SSA emitida no Asaas! Link/QR disponível abaixo.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao processar cobrança SSA.',
      });
    } finally {
      setSsaBusy(false);
    }
  }

  // Abre modal de confirmação Pix BR Code (ENEM / Particular)
  async function handleOpenPixConfirmation() {
    if (!selectedStudent) return;
    setFeedback(null);

    const teacher = teachers.find((t) => t.id === partnerTeacherId);
    if (!teacher) {
      setFeedback({ type: 'err', text: 'Selecione o professor recebedor do Pix.' });
      return;
    }
    if (!teacher.pix_key) {
      setFeedback({
        type: 'err',
        text: `O professor ${teacher.full_name} ainda não possui chave Pix cadastrada em Cadastros > Professores.`,
      });
      return;
    }

    const numericVal = Number.parseFloat(partnerAmount.replace(',', '.'));
    if (!Number.isFinite(numericVal) || numericVal <= 0) {
      setFeedback({ type: 'err', text: 'Informe um valor válido para gerar o Pix.' });
      return;
    }

    try {
      const monthLabel = MONTH_OPTIONS.find((m) => m.value === partnerMonth)?.label || '';
      const enr = partnerEnrollments.find((e) => e.id === partnerEnrollmentId);
      const course = enr ? courseMap.get(enr.course_id) : null;
      const sub = course ? subjectMap.get(course.subject_id) : null;
      const refLabel = `${sub?.name || 'Aula'} (${monthLabel}/${academicYear})`;

      const brCode = generatePixBrCode({
        pixKey: teacher.pix_key,
        receiverName: teacher.pix_receiver_name || teacher.full_name,
        city: teacher.pix_city || 'RECIFE',
        amount: numericVal,
        txid: `HP${selectedStudent.registration_number}M${partnerMonth}`,
        description: refLabel,
      });

      const qrDataUrl = await generatePixQrDataUrl(brCode);
      const recipientName = selectedStudent.guardian_name || selectedStudent.full_name;
      const recipientPhone = selectedStudent.guardian_whatsapp || selectedStudent.whatsapp || '';

      const messagePreview = applyChargeTemplate(partnerMessage || defaultTemplate, {
        nomeRespFinanceiro: recipientName,
        valor: formatCurrencyBr(numericVal),
        referencia: refLabel,
        aluno: selectedStudent.full_name,
      });

      setConfirmModal({
        open: true,
        brCode,
        qrDataUrl,
        amount: numericVal,
        messagePreview,
        recipientName,
        recipientPhone,
        teacherName: teacher.full_name,
        installmentId: partnerInstallment?.id ?? null,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao gerar QR Code Pix.',
      });
    }
  }

  async function handleConfirmSendPix() {
    if (!confirmModal || !selectedStudent) return;
    if (!confirmModal.recipientPhone) {
      setFeedback({ type: 'err', text: 'Responsável financeiro não possui WhatsApp cadastrado.' });
      return;
    }

    setSendingPix(true);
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
      if (!resp.ok) {
        throw new Error(data.error || 'Erro ao enviar Pix via Evolution API.');
      }

      const enr = partnerEnrollments.find((e) => e.id === partnerEnrollmentId);
      await admDb().from('charge_logs').insert({
        installment_id: confirmModal.installmentId,
        student_id: selectedStudent.id,
        billing_scope: enr?.modality === 'PARTICULAR' ? 'PARTICULAR' : 'ENEM',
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
        text: `Pacote Pix (QR Code + Copia e Cola) enviado no WhatsApp de ${confirmModal.recipientName}!`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao disparar cobrança Pix.',
      });
    } finally {
      setSendingPix(false);
    }
  }

  function handleCopyBrCode(code: string) {
    navigator.clipboard.writeText(code);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
  }

  function handleDownloadQr(qrDataUrl: string, fileName: string) {
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = fileName;
    a.click();
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-sm text-[#5a6577] gap-2">
        <Loader2 className="h-5 w-5 animate-spin text-[#012d63]" />
        Carregando central de cobrança...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Seletor Único de Aluno no Topo */}
      <section className="rounded-2xl border border-[#e5e9f0] bg-[#f6f7f9]/60 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-[#012d63]">
            Selecionar Aluno
          </span>
          <select
            value={academicYear}
            onChange={(e) => setAcademicYear(Number(e.target.value))}
            className="rounded-lg border border-[#e5e9f0] bg-white px-2.5 py-1 text-xs font-bold text-[#012d63]"
          >
            {[currentYear - 1, currentYear, currentYear + 1].map((y) => (
              <option key={y} value={y}>
                Ano {y}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div className="relative">
            <Search className="h-4 w-4 text-[#8a94a6] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={studentSearch}
              onChange={(e) => setStudentSearch(e.target.value)}
              placeholder="Filtrar aluno por nome..."
              className="w-full rounded-xl border border-[#e5e9f0] bg-white pl-9 pr-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
            />
          </div>
          <select
            value={selectedStudentId}
            onChange={(e) => setSelectedStudentId(e.target.value)}
            className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-sm font-bold text-[#012d63] focus:border-[#012d63] focus:outline-none"
          >
            <option value="">Escolha um aluno...</option>
            {filteredStudents.map((s) => (
              <option key={s.id} value={s.id}>
                {s.full_name} (#{s.registration_number})
              </option>
            ))}
          </select>
        </div>

        {selectedStudent && (
          <div className="rounded-xl bg-white border border-[#e5e9f0] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              <span className="text-[#8a94a6]">Responsável Financeiro: </span>
              <strong className="text-[#0f1f38]">
                {selectedStudent.guardian_name || selectedStudent.full_name}
              </strong>
            </div>
            <div>
              <span className="text-[#8a94a6]">WhatsApp: </span>
              <strong className="text-[#012d63]">
                {formatPhoneMask(
                  selectedStudent.guardian_whatsapp || selectedStudent.whatsapp || ''
                ) || 'Não cadastrado'}
              </strong>
            </div>
          </div>
        )}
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

      {selectedStudent && (
        <>
          {/* BLOCO 1: SSA — Caixa Real HP (Integração Asaas) */}
          <section className="rounded-2xl border border-[#e5e9f0] bg-white p-4 space-y-3.5 shadow-2xs">
            <div className="flex items-center justify-between border-b border-[#e5e9f0] pb-2.5">
              <div className="flex items-center gap-2">
                <Receipt className="h-4 w-4 text-[#eb5b29]" />
                <h3 className="text-sm font-bold text-[#012d63]">Cobrança SSA (Caixa HP · Asaas)</h3>
              </div>
              <span className="rounded-full bg-[#012d63]/8 px-2.5 py-0.5 text-[10px] font-bold uppercase text-[#012d63]">
                SSA
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
                  Mês de Referência
                </label>
                <select
                  value={ssaMonth}
                  onChange={(e) => setSsaMonth(Number(e.target.value))}
                  className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-3 py-2 text-xs font-bold text-[#0f1f38]"
                >
                  {MONTH_OPTIONS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
                  Modo de Pagamento
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(['PIX', 'BOLETO'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setSsaMethod(mode)}
                      className={`rounded-xl py-2 text-xs font-bold border transition-all cursor-pointer ${
                        ssaMethod === mode
                          ? 'bg-[#012d63] text-white border-[#012d63]'
                          : 'bg-[#f6f7f9] text-[#5a6577] border-[#e5e9f0]'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
                  Valor (R$) <span className="font-normal text-[#8a94a6]">editável</span>
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={ssaAmount}
                  onChange={(e) => setSsaAmount(e.target.value)}
                  placeholder="0,00"
                  className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-3 py-2 text-sm font-bold text-[#012d63]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                disabled={ssaBusy}
                onClick={() => handleEmitSsa(false)}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#012d63] text-[#012d63] hover:bg-[#012d63] hover:text-white px-4 py-2.5 text-xs font-bold uppercase transition-colors disabled:opacity-50 cursor-pointer"
              >
                {ssaBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                Emitir e Baixar PDF/QR
              </button>

              <button
                type="button"
                disabled={ssaBusy}
                onClick={() => handleEmitSsa(true)}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#012d63] hover:bg-[#001f47] text-white px-4 py-2.5 text-xs font-bold uppercase shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
              >
                {ssaBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                Emitir e Enviar no WhatsApp
              </button>
            </div>

            {ssaResult && (
              <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-emerald-800">Fatura Asaas pronta!</span>
                <div className="flex items-center gap-2">
                  {ssaResult.invoiceUrl && (
                    <a
                      href={ssaResult.invoiceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg bg-white border border-emerald-300 px-2.5 py-1 font-bold text-emerald-800 hover:bg-emerald-100"
                    >
                      Abrir Fatura <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  {ssaResult.pixPayload && (
                    <button
                      type="button"
                      onClick={() => handleCopyBrCode(ssaResult.pixPayload!)}
                      className="inline-flex items-center gap-1 rounded-lg bg-white border border-emerald-300 px-2.5 py-1 font-bold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                    >
                      <Copy className="h-3 w-3" /> Copiar Pix
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* BLOCO 2: ENEM / PARTICULAR — Pix BR Code direto para o Professor */}
          <section className="rounded-2xl border border-[#e5e9f0] bg-white p-4 space-y-3.5 shadow-2xs">
            <div className="flex items-center justify-between border-b border-[#e5e9f0] pb-2.5">
              <div className="flex items-center gap-2">
                <QrCode className="h-4 w-4 text-[#eb5b29]" />
                <h3 className="text-sm font-bold text-[#012d63]">Enviar PIX (ENEM / Particular)</h3>
              </div>
              <span className="rounded-full bg-[#eb5b29]/12 px-2.5 py-0.5 text-[10px] font-bold uppercase text-[#eb5b29]">
                Direto ao Professor
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {partnerEnrollments.length > 0 && (
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
                    Matéria do Aluno
                  </label>
                  <select
                    value={partnerEnrollmentId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setPartnerEnrollmentId(nextId);
                      const enr = partnerEnrollments.find((x) => x.id === nextId);
                      if (enr?.teacher_id) setPartnerTeacherId(enr.teacher_id);
                    }}
                    className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-3 py-2 text-xs font-bold text-[#0f1f38]"
                  >
                    {partnerEnrollments.map((enr) => {
                      const c = courseMap.get(enr.course_id);
                      const s = c ? subjectMap.get(c.subject_id) : null;
                      return (
                        <option key={enr.id} value={enr.id}>
                          {enr.modality} — {s?.name || 'Matéria'}
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
                  Professor (Chave Pix)
                </label>
                <select
                  value={partnerTeacherId}
                  onChange={(e) => setPartnerTeacherId(e.target.value)}
                  className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-3 py-2 text-xs font-bold text-[#0f1f38]"
                >
                  <option value="">Selecione o professor...</option>
                  {teachers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.full_name} {t.pix_key ? '✓ Pix' : '(sem Pix)'}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
                  Mês de Referência
                </label>
                <select
                  value={partnerMonth}
                  onChange={(e) => setPartnerMonth(Number(e.target.value))}
                  className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-3 py-2 text-xs font-bold text-[#0f1f38]"
                >
                  {MONTH_OPTIONS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
                  Valor (R$) <span className="font-normal text-[#8a94a6]">embutido no BR Code</span>
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={partnerAmount}
                  onChange={(e) => setPartnerAmount(e.target.value)}
                  placeholder="0,00"
                  className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-3 py-2 text-sm font-bold text-[#012d63]"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[10px] font-bold uppercase tracking-wider text-[#5a6577]">
                  Mensagem WhatsApp (editável)
                </label>
                <span className="text-[10px] text-[#8a94a6]">
                  Variáveis: {'{{nome_resp_financeiro}}'}, {'{{valor}}'}, {'{{referencia}}'}
                </span>
              </div>
              <textarea
                rows={3}
                value={partnerMessage}
                onChange={(e) => setPartnerMessage(e.target.value)}
                className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] p-3 text-xs text-[#0f1f38] focus:border-[#012d63] focus:bg-white focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={handleOpenPixConfirmation}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#eb5b29] hover:bg-[#d44d1f] text-white py-3 text-xs font-bold uppercase tracking-wide shadow-md shadow-[#eb5b29]/20 transition-all cursor-pointer"
            >
              <QrCode className="h-4 w-4" />
              Gerar QR Code e Revisar Envio
            </button>
          </section>
        </>
      )}

      {/* Modal Obrigatório de Confirmação do Pix BR Code */}
      {confirmModal?.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#012d63]/50 backdrop-blur-[2px]">
          <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl border border-[#e5e9f0] max-h-[92dvh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-[#012d63]">Confirmar Envio de PIX</h3>
                <p className="text-xs text-[#5a6577]">
                  Recebedor: <strong>{confirmModal.teacherName}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmModal(null)}
                className="p-1.5 rounded-lg text-[#8a94a6] hover:bg-[#f6f7f9] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Destinatário e Valor */}
            <div className="rounded-2xl bg-[#f6f7f9] border border-[#e5e9f0] p-3 text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-[#5a6577]">Destinatário:</span>
                <strong className="text-[#0f1f38]">{confirmModal.recipientName}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-[#5a6577]">WhatsApp:</span>
                <strong className="text-[#012d63]">
                  {formatPhoneMask(confirmModal.recipientPhone) || 'Não cadastrado'}
                </strong>
              </div>
              <div className="flex justify-between pt-1 border-t border-[#e5e9f0]">
                <span className="text-[#5a6577]">Valor embutido no Pix:</span>
                <strong className="text-sm text-[#eb5b29]">
                  {formatCurrencyBr(confirmModal.amount)}
                </strong>
              </div>
            </div>

            {/* QR Code */}
            <div className="flex flex-col items-center gap-2">
              <div className="rounded-2xl border border-[#e5e9f0] bg-white p-2 shadow-xs">
                <img
                  src={confirmModal.qrDataUrl}
                  alt="QR Code Pix"
                  className="h-48 w-48 object-contain"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopyBrCode(confirmModal.brCode)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#e5e9f0] bg-[#f6f7f9] hover:bg-white px-3 py-1.5 text-[11px] font-bold text-[#012d63] cursor-pointer"
                >
                  {copiedCode ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedCode ? 'Copiado!' : 'Copiar Copia e Cola'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleDownloadQr(confirmModal.qrDataUrl, `pix-${confirmModal.recipientName}.png`)
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-[#e5e9f0] bg-[#f6f7f9] hover:bg-white px-3 py-1.5 text-[11px] font-bold text-[#5a6577] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Baixar QR
                </button>
              </div>
            </div>

            {/* Prévia da mensagem */}
            <div className="rounded-xl bg-[#f6f7f9] border border-[#e5e9f0] p-3 text-xs text-[#0f1f38] whitespace-pre-wrap">
              {confirmModal.messagePreview}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmModal(null)}
                className="rounded-xl px-4 py-2.5 text-xs font-semibold text-[#5a6577] hover:bg-[#f6f7f9] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={sendingPix}
                onClick={handleConfirmSendPix}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-5 py-2.5 text-xs font-bold uppercase shadow-sm disabled:opacity-60 cursor-pointer"
              >
                {sendingPix ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                Confirmar e Enviar no WhatsApp
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
