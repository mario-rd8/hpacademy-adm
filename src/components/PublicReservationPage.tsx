import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Loader2,
  Send,
  ShieldCheck,
} from 'lucide-react';
import type { Modality, ReservationCourseSelection } from '../types/database.types';
import { DAYS_OF_WEEK, formatCpfMask, formatPhoneMask } from '../utils/format';
import { EvaFlowBadge } from './EvaFlowBadge';

interface PublicCatalog {
  subjects: Array<{ id: string; code: string; name: string; color: string; position: number }>;
  courses: Array<{ id: string; subject_id: string; modality: Modality }>;
  classes: Array<{ id: string; course_id: string; code: string; name: string; format: string }>;
  schedules: Array<{ class_id: string; day_of_week: number; start_time: string; end_time: string }>;
}

interface PublicReservationPageProps {
  token?: string | null;
}

export function PublicReservationPage({ token }: PublicReservationPageProps) {
  const [loading, setLoading] = useState(true);
  const [catalog, setCatalog] = useState<PublicCatalog | null>(null);
  const [tokenState, setTokenState] = useState<
    'ok' | 'already_submitted' | 'not_found'
  >('ok');
  const [existingStudentName, setExistingStudentName] = useState('');

  // Campos do formulário (sem Escola de Origem e sem valores financeiros)
  const [studentName, setStudentName] = useState('');
  const [studentWhatsapp, setStudentWhatsapp] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [guardianName, setGuardianName] = useState('');
  const [guardianWhatsapp, setGuardianWhatsapp] = useState('');
  const [guardianCpf, setGuardianCpf] = useState('');
  const [guardianEmail, setGuardianEmail] = useState('');
  const [dueDay, setDueDay] = useState<number>(10);
  const [notes, setNotes] = useState('');

  // Seleção de cursos e turmas
  const [selectedSsaSeries, setSelectedSsaSeries] = useState<Modality>('SSA_1');
  const [selections, setSelections] = useState<ReservationCourseSelection[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [submittedSuccess, setSubmittedSuccess] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function boot() {
      setLoading(true);
      try {
        const catResp = await fetch('/api/public/reservation/catalog');
        if (catResp.ok) {
          const catData = (await catResp.json()) as PublicCatalog;
          if (active) setCatalog(catData);
        }

        if (token) {
          const tokResp = await fetch(
            `/api/public/reservation/token/${encodeURIComponent(token)}`
          );
          if (tokResp.status === 404) {
            if (active) setTokenState('not_found');
          } else if (tokResp.ok) {
            const tokData = await tokResp.json();
            if (!active) return;
            if (tokData.alreadySubmitted) {
              setTokenState('already_submitted');
              setExistingStudentName(tokData.studentName || '');
            } else if (tokData.prefill) {
              // Pré-preenche responsável com os dados vindos do CRM (editável pelo pai)
              if (tokData.prefill.name) setGuardianName(tokData.prefill.name);
              if (tokData.prefill.phone) {
                setGuardianWhatsapp(formatPhoneMask(tokData.prefill.phone));
              }
            }
          }
        }
      } catch {
        if (active) {
          setErrorMsg('Não foi possível carregar o formulário. Tente recarregar a página.');
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    boot();
    return () => {
      active = false;
    };
  }, [token]);

  const subjectMap = useMemo(
    () => new Map((catalog?.subjects ?? []).map((s) => [s.id, s])),
    [catalog]
  );

  function formatClassScheduleSummary(classId: string): string {
    const list = (catalog?.schedules ?? []).filter((s) => s.class_id === classId);
    if (list.length === 0) return '';
    return list
      .map((s) => {
        const day = DAYS_OF_WEEK.find((d) => d.value === s.day_of_week)?.short || '';
        return `${day} ${s.start_time.slice(0, 5)}–${s.end_time.slice(0, 5)}`;
      })
      .join(' · ');
  }

  function getOptionsForModality(modality: Modality) {
    if (!catalog) return [];
    const modCourses = catalog.courses.filter((c) => c.modality === modality);
    const items: Array<{
      key: string;
      course_id: string;
      class_id: string | null;
      modality: Modality;
      shortLabel: string;
      fullLabel: string;
      scheduleText: string;
    }> = [];

    for (const c of modCourses) {
      const sub = subjectMap.get(c.subject_id);
      if (!sub) continue;
      const clsList = catalog.classes.filter((cl) => cl.course_id === c.id);
      const modTag = modality.replace('_', ' ');

      if (modality !== 'PARTICULAR' && clsList.length > 0) {
        for (const cl of clsList) {
          const scheduleText = formatClassScheduleSummary(cl.id);
          items.push({
            key: `${c.id}:${cl.id}`,
            course_id: c.id,
            class_id: cl.id,
            modality,
            shortLabel: cl.code,
            fullLabel: `${modTag} — ${cl.code}`,
            scheduleText,
          });
        }
      } else {
        items.push({
          key: `${c.id}:none`,
          course_id: c.id,
          class_id: null,
          modality,
          shortLabel: sub.code,
          fullLabel: `${modTag} — ${sub.name}`,
          scheduleText: modality === 'PARTICULAR' ? 'Horário sob demanda' : '',
        });
      }
    }
    return items;
  }

  function toggleCourse(opt: {
    course_id: string;
    class_id: string | null;
    modality: Modality;
    fullLabel: string;
  }) {
    setSelections((prev) => {
      const exactIdx = prev.findIndex(
        (s) => s.course_id === opt.course_id && s.class_id === opt.class_id
      );
      if (exactIdx >= 0) {
        return prev.filter((_, i) => i !== exactIdx);
      }
      const withoutSameCourse = prev.filter((s) => s.course_id !== opt.course_id);
      return [
        ...withoutSameCourse,
        {
          course_id: opt.course_id,
          class_id: opt.class_id,
          modality: opt.modality,
          label: opt.fullLabel,
        },
      ];
    });
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMsg(null);

    if (selections.length === 0) {
      setErrorMsg('Selecione pelo menos um curso ou turma de interesse.');
      return;
    }

    setSubmitting(true);
    try {
      const resp = await fetch('/api/public/reservation/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: token || null,
          student_name: studentName.trim(),
          student_whatsapp: studentWhatsapp,
          birth_date: birthDate || null,
          guardian_name: guardianName.trim(),
          guardian_whatsapp: guardianWhatsapp,
          guardian_cpf: guardianCpf,
          guardian_email: guardianEmail.trim() || null,
          due_day: dueDay,
          notes: notes.trim() || null,
          selected_courses: selections,
        }),
      });

      const data = await resp.json().catch(() => ({}));
      if (resp.status === 409 && data.alreadySubmitted) {
        setTokenState('already_submitted');
        return;
      }
      if (!resp.ok) {
        throw new Error(data.error || 'Não foi possível enviar sua reserva. Tente novamente.');
      }

      setSubmittedSuccess(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao enviar reserva.');
    } finally {
      setSubmitting(false);
    }
  }

  const inputClass =
    'w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-3.5 py-2.5 text-sm font-medium text-[#0f1f38] placeholder:text-[#8a94a6] focus:border-[#012d63] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#012d63]/15 transition-all';

  return (
    <div className="min-h-dvh bg-[#f6f7f9] flex flex-col">
      {/* Cabeçalho Institucional HP Academy */}
      <header className="bg-[#012d63] text-white relative overflow-hidden">
        <div
          className="pointer-events-none absolute -top-24 -right-24 h-64 w-64 rounded-full opacity-25 blur-3xl"
          style={{ background: 'radial-gradient(circle, #eb5b29 0%, transparent 70%)' }}
        />
        <div className="relative z-10 max-w-3xl mx-auto px-5 py-7 flex flex-col items-center text-center">
          <img
            src="/assets/HPAcademy_horizontal-negativa.svg"
            alt="HP Academy"
            className="h-9 sm:h-10 w-auto mb-3"
          />
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 border border-white/15 px-3 py-0.5 text-[11px] font-semibold tracking-[0.12em] uppercase text-white/95">
            <span className="h-1.5 w-1.5 rounded-full bg-[#eb5b29]" />
            Reserva de Vaga · {new Date().getFullYear()}
          </span>
          <p className="text-xs sm:text-sm text-white/75 mt-2 max-w-lg">
            Preencha os dados cadastrais e escolha os cursos de interesse. Nossa equipe conferirá o
            plano ideal e enviará os dados de pagamento pelo WhatsApp.
          </p>
        </div>
      </header>

      <main className="flex-1 w-full max-w-3xl mx-auto px-4 py-6 sm:py-8">
        {loading ? (
          <div className="rounded-3xl bg-white border border-[#e5e9f0] p-12 flex flex-col items-center justify-center gap-3 text-sm text-[#5a6577] shadow-xs">
            <Loader2 className="h-6 w-6 animate-spin text-[#eb5b29]" />
            Carregando formulário de reserva...
          </div>
        ) : tokenState === 'not_found' ? (
          <div className="rounded-3xl bg-white border border-[#e5e9f0] p-8 sm:p-10 text-center shadow-sm space-y-4">
            <div className="h-14 w-14 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto">
              <AlertCircle className="h-7 w-7" />
            </div>
            <h1 className="text-xl font-bold text-[#012d63]">Link de reserva não encontrado</h1>
            <p className="text-sm text-[#5a6577] max-w-md mx-auto">
              Este link pode estar incompleto ou expirado. Você pode preencher o formulário geral de
              reserva pelo botão abaixo.
            </p>
            <a
              href="/reserva"
              className="inline-flex items-center justify-center rounded-xl bg-[#eb5b29] hover:bg-[#d44d1f] text-white px-6 py-3 text-sm font-bold shadow-md transition-colors"
            >
              Ir para o formulário de reserva
            </a>
          </div>
        ) : tokenState === 'already_submitted' || submittedSuccess ? (
          <div className="rounded-3xl bg-white border border-[#e5e9f0] p-8 sm:p-10 text-center shadow-sm space-y-4 animate-fade-up-soft">
            <div className="h-16 w-16 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center mx-auto">
              <CheckCircle2 className="h-9 w-9" />
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-[#012d63]">
              {submittedSuccess
                ? 'Reserva recebida com sucesso!'
                : 'Sua reserva já foi recebida!'}
            </h1>
            <p className="text-sm text-[#5a6577] max-w-md mx-auto leading-relaxed">
              {existingStudentName && !submittedSuccess ? (
                <>
                  Já registramos os dados de <strong>{existingStudentName}</strong> por este link.{' '}
                </>
              ) : null}
              Nossa equipe administrativa já recebeu as informações e entrará em contato pelo{' '}
              <strong className="text-[#012d63]">WhatsApp</strong> com o plano detalhado e os dados
              de pagamento para concluir a matrícula.
            </p>
            <div className="pt-2 inline-flex items-center gap-2 rounded-full bg-[#f6f7f9] border border-[#e5e9f0] px-4 py-2 text-xs font-semibold text-[#5a6577]">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              Nenhuma cobrança foi gerada automaticamente
            </div>
          </div>
        ) : (
          <form
            onSubmit={handleSubmit}
            className="rounded-3xl bg-white border border-[#e5e9f0] p-5 sm:p-8 shadow-sm space-y-6 animate-fade-up-soft"
          >
            {/* 1. Dados do Aluno */}
            <section className="space-y-3.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#012d63] border-b border-[#e5e9f0] pb-2">
                1. Dados do Aluno
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
                    Nome completo do aluno *
                  </label>
                  <input
                    type="text"
                    required
                    value={studentName}
                    onChange={(e) => setStudentName(e.target.value)}
                    placeholder="Digite o nome completo"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
                    WhatsApp do aluno
                  </label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    value={studentWhatsapp}
                    onChange={(e) => setStudentWhatsapp(formatPhoneMask(e.target.value))}
                    placeholder="(81) 99999-9999"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
                    Data de nascimento
                  </label>
                  <input
                    type="date"
                    value={birthDate}
                    onChange={(e) => setBirthDate(e.target.value)}
                    className={inputClass}
                  />
                </div>
              </div>
            </section>

            {/* 2. Responsável Financeiro */}
            <section className="space-y-3.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#012d63] border-b border-[#e5e9f0] pb-2">
                2. Responsável Financeiro
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
                    Nome do responsável financeiro *
                  </label>
                  <input
                    type="text"
                    required
                    value={guardianName}
                    onChange={(e) => setGuardianName(e.target.value)}
                    placeholder="Nome completo do responsável"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
                    WhatsApp do responsável *
                  </label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    required
                    value={guardianWhatsapp}
                    onChange={(e) => setGuardianWhatsapp(formatPhoneMask(e.target.value))}
                    placeholder="(81) 99999-9999"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
                    CPF do responsável *
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    required
                    value={guardianCpf}
                    onChange={(e) => setGuardianCpf(formatCpfMask(e.target.value))}
                    placeholder="000.000.000-00"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
                    E-mail do responsável
                  </label>
                  <input
                    type="email"
                    value={guardianEmail}
                    onChange={(e) => setGuardianEmail(e.target.value)}
                    placeholder="email@exemplo.com"
                    className={inputClass}
                  />
                </div>
              </div>
            </section>

            {/* 3. Seleção de Cursos e Turmas */}
            <section className="space-y-3.5">
              <div className="border-b border-[#e5e9f0] pb-2">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#012d63]">
                  3. Cursos e Turmas de Interesse *
                </h2>
                <p className="text-[11px] text-[#5a6577] mt-0.5">
                  Toque nos botões para selecionar uma ou mais matérias (suporta combinação ENEM +
                  SSA + Particular).
                </p>
              </div>

              {/* ENEM */}
              <div className="rounded-2xl border border-[#012d63]/15 bg-[#012d63]/[0.03] p-3.5 space-y-2.5">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center rounded-lg bg-[#012d63] px-2.5 py-1 text-xs font-bold uppercase tracking-wider text-white">
                    ENEM
                  </span>
                  <span className="text-[11px] font-medium text-[#5a6577]">
                    Preparatório por matéria
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {getOptionsForModality('ENEM').map((opt) => {
                    const selected = selections.some(
                      (s) => s.course_id === opt.course_id && s.class_id === opt.class_id
                    );
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => toggleCourse(opt)}
                        className={`rounded-xl px-3 py-2 text-left border transition-all cursor-pointer ${
                          selected
                            ? 'bg-[#012d63] text-white border-[#012d63] shadow-sm'
                            : 'bg-[#f6f7f9] text-[#0f1f38] border-[#e5e9f0] hover:border-[#012d63]/40'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 text-xs font-bold">
                          {selected && <Check className="h-3.5 w-3.5 shrink-0" />}
                          {opt.shortLabel}
                        </div>
                        {opt.scheduleText && (
                          <div
                            className={`text-[10px] mt-0.5 flex items-center gap-1 ${
                              selected ? 'text-white/80' : 'text-[#5a6577]'
                            }`}
                          >
                            <Clock className="h-2.5 w-2.5 shrink-0" />
                            {opt.scheduleText}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* SSA (com seletor SSA 1 / SSA 2 / SSA 3) */}
              <div className="rounded-2xl border border-[#eb5b29]/20 bg-[#eb5b29]/[0.03] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center rounded-lg bg-[#eb5b29] px-2.5 py-1 text-xs font-bold uppercase tracking-wider text-white">
                    SSA (UPE)
                  </span>
                  <div className="inline-flex rounded-lg bg-white p-0.5 border border-[#e5e9f0]">
                    {(['SSA_1', 'SSA_2', 'SSA_3'] as Modality[]).map((mod) => (
                      <button
                        key={mod}
                        type="button"
                        onClick={() => setSelectedSsaSeries(mod)}
                        className={`rounded-md px-2.5 py-0.5 text-[11px] font-bold transition-all cursor-pointer ${
                          selectedSsaSeries === mod
                            ? 'bg-[#eb5b29] text-white'
                            : 'text-[#5a6577] hover:text-[#012d63]'
                        }`}
                      >
                        {mod.replace('_', ' ')}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {getOptionsForModality(selectedSsaSeries).map((opt) => {
                    const selected = selections.some(
                      (s) => s.course_id === opt.course_id && s.class_id === opt.class_id
                    );
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => toggleCourse(opt)}
                        className={`rounded-xl px-3 py-2 text-left border transition-all cursor-pointer ${
                          selected
                            ? 'bg-[#eb5b29] text-white border-[#eb5b29] shadow-sm'
                            : 'bg-[#f6f7f9] text-[#0f1f38] border-[#e5e9f0] hover:border-[#eb5b29]/40'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 text-xs font-bold">
                          {selected && <Check className="h-3.5 w-3.5 shrink-0" />}
                          {opt.shortLabel}
                        </div>
                        {opt.scheduleText && (
                          <div
                            className={`text-[10px] mt-0.5 flex items-center gap-1 ${
                              selected ? 'text-white/85' : 'text-[#5a6577]'
                            }`}
                          >
                            <Clock className="h-2.5 w-2.5 shrink-0" />
                            {opt.scheduleText}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Particular */}
              <div className="rounded-2xl border border-[#0f1f38]/15 bg-[#f6f7f9]/80 p-3.5 space-y-2.5">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center rounded-lg bg-[#0f1f38] px-2.5 py-1 text-xs font-bold uppercase tracking-wider text-white">
                    Particular
                  </span>
                  <span className="text-[11px] font-medium text-[#5a6577]">
                    Aulas individuais sob demanda
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {getOptionsForModality('PARTICULAR').map((opt) => {
                    const selected = selections.some((s) => s.course_id === opt.course_id);
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => toggleCourse(opt)}
                        className={`rounded-xl px-3 py-2 text-xs font-bold border transition-all cursor-pointer inline-flex items-center gap-1.5 ${
                          selected
                            ? 'bg-[#0f1f38] text-white border-[#0f1f38] shadow-sm'
                            : 'bg-[#f6f7f9] text-[#0f1f38] border-[#e5e9f0] hover:border-[#0f1f38]/40'
                        }`}
                      >
                        {selected && <Check className="h-3.5 w-3.5 shrink-0" />}
                        {opt.shortLabel}
                      </button>
                    );
                  })}
                </div>
              </div>

              {selections.length > 0 && (
                <div className="rounded-xl bg-[#012d63]/5 border border-[#012d63]/15 px-3.5 py-2.5 text-xs text-[#012d63]">
                  <strong>Selecionados ({selections.length}):</strong>{' '}
                  {selections.map((s) => s.label).join(' · ')}
                </div>
              )}
            </section>

            {/* 4. Preferências & Observação */}
            <section className="space-y-3.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#012d63] border-b border-[#e5e9f0] pb-2">
                4. Vencimento e Observações
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
                    Melhor dia para vencimento
                  </label>
                  <select
                    value={dueDay}
                    onChange={(e) => setDueDay(Number(e.target.value))}
                    className={inputClass}
                  >
                    {[5, 10, 15, 20, 25].map((d) => (
                      <option key={d} value={d}>
                        Dia {d}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-[#5a6577] mb-1">
                    Observações (opcional)
                  </label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Alguma dúvida, preferência de turno ou observação importante?"
                    className={inputClass}
                  />
                </div>
              </div>
            </section>

            {errorMsg && (
              <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs font-semibold text-red-700 flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full flex items-center justify-center gap-2 rounded-2xl bg-[#eb5b29] hover:bg-[#d44d1f] active:scale-[0.99] text-white font-bold py-4 text-sm sm:text-base shadow-lg shadow-[#eb5b29]/25 disabled:opacity-60 transition-all cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" />
                  Enviando reserva...
                </>
              ) : (
                <>
                  <Send className="h-4 w-4" />
                  Enviar Reserva de Vaga
                </>
              )}
            </button>
          </form>
        )}
      </main>

      <footer className="py-5 text-center">
        <EvaFlowBadge inline />
      </footer>
    </div>
  );
}
