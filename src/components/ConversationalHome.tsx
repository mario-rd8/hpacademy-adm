import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowUp,
  Check,
  CheckCircle2,
  FileText,
  FileUp,
  Lightbulb,
  Loader2,
  Plus,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { admDb, crmDb } from '../services/supabaseClient';
import { getFirstName } from '../utils/format';

export interface AiActionCard {
  type: 'pay_installment' | 'schedule_particular' | 'open_billing' | 'prefill_student';
  title: string;
  summary: string;
  payload: Record<string, unknown>;
  status: 'pending' | 'confirmed' | 'rejected';
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  attachmentName?: string;
  attachmentPreview?: string;
  actionCard?: AiActionCard | null;
  createdAt: string;
}

interface ConversationalHomeProps {
  messages: ChatMessage[];
  busy: boolean;
  onSendMessage: (text: string, attachment?: { name: string; dataUrl: string }) => void;
  onResolveActionCard: (messageId: string, card: AiActionCard, approved: boolean) => Promise<void>;
}

export function ConversationalHome({
  messages,
  busy,
  onSendMessage,
  onResolveActionCard,
}: ConversationalHomeProps) {
  const { displayName, session } = useAuth();
  const [input, setInput] = useState('');
  const [attachment, setAttachment] = useState<{ name: string; dataUrl: string; isImage: boolean } | null>(
    null
  );
  const [confirmingMsgId, setConfirmingMsgId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [ideaModalOpen, setIdeaModalOpen] = useState(false);
  const [ideaText, setIdeaText] = useState('');
  const [sendingIdea, setSendingIdea] = useState(false);
  const [ideaStatus, setIdeaStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const hasStarted = messages.length > 0;
  const firstName = getFirstName(displayName);

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAttachment({
          name: file.name,
          dataUrl: reader.result,
          isImage: file.type.startsWith('image/'),
        });
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed && !attachment) return;
    onSendMessage(
      trimmed || 'Analise este comprovante de pagamento e sugira a baixa correspondente.',
      attachment ? { name: attachment.name, dataUrl: attachment.dataUrl } : undefined
    );
    setInput('');
    setAttachment(null);
  }

  async function handleCardDecision(msgId: string, card: AiActionCard, approved: boolean) {
    setConfirmingMsgId(msgId);
    try {
      await onResolveActionCard(msgId, card, approved);
    } finally {
      setConfirmingMsgId(null);
    }
  }

  async function handleSendIdea(e: FormEvent) {
    e.preventDefault();
    if (!ideaText.trim()) return;
    setSendingIdea(true);
    setIdeaStatus(null);

    try {
      const [{ data: admCfg }, { data: crmWa }] = await Promise.all([
        admDb()
          .from('settings')
          .select('feedback_whatsapp, whatsapp_client_mode, whatsapp_client_instance')
          .eq('id', true)
          .maybeSingle(),
        crmDb().from('whatsapp_settings').select('instance_name').eq('id', true).maybeSingle(),
      ]);

      const targetPhone = admCfg?.feedback_whatsapp?.trim();
      if (!targetPhone) {
        throw new Error(
          'Configure o WhatsApp do Mário na tela de Configurações antes de enviar sugestões.'
        );
      }

      const instanceName =
        admCfg?.whatsapp_client_mode === 'custom'
          ? admCfg.whatsapp_client_instance
          : crmWa?.instance_name;

      const resp = await fetch('/api/feedback/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`,
        },
        body: JSON.stringify({
          message: ideaText.trim(),
          authorName: displayName,
          targetPhone,
          instanceName,
        }),
      });

      if (!resp.ok) {
        const encoded = encodeURIComponent(
          `💡 Ideia para o ADM — HP Academy (${displayName}):\n\n${ideaText.trim()}`
        );
        window.open(`https://wa.me/${targetPhone.replace(/\D/g, '')}?text=${encoded}`, '_blank');
        setIdeaStatus({ type: 'ok', text: 'Abrimos o WhatsApp com sua ideia pronta para envio!' });
      } else {
        setIdeaStatus({ type: 'ok', text: 'Ideia enviada para o WhatsApp do Mário!' });
      }

      setIdeaText('');
      setTimeout(() => {
        setIdeaModalOpen(false);
        setIdeaStatus(null);
      }, 1600);
    } catch (err) {
      setIdeaStatus({
        type: 'err',
        text: err instanceof Error ? err.message : 'Não foi possível enviar a ideia.',
      });
    } finally {
      setSendingIdea(false);
    }
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Input oculto para anexar comprovantes (imagem ou PDF) */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,application/pdf"
        className="hidden"
        onChange={handleFileChange}
      />

      {!hasStarted ? (
        <div className="flex-1 flex flex-col items-center justify-center px-4 pb-8">
          <div className="w-full max-w-2xl text-center">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-[#012d63]/6 px-3 py-1 text-[11px] font-semibold text-[#012d63] mb-4">
              <Sparkles className="h-3.5 w-3.5 text-[#eb5b29]" />
              Assistente ADM · HP Academy
            </div>

            <h1 className="text-2xl sm:text-3xl font-bold text-[#012d63] tracking-tight mb-6">
              Olá, {firstName}! Como posso te ajudar?
            </h1>

            <form
              onSubmit={handleSubmit}
              className="rounded-3xl bg-white border border-[#e5e9f0] shadow-lg shadow-[#012d63]/5 p-3 focus-within:border-[#012d63]/40 focus-within:ring-4 focus-within:ring-[#012d63]/8 transition-all"
            >
              {attachment && (
                <div className="mb-2 flex items-center justify-between gap-2 rounded-xl bg-[#f6f7f9] border border-[#e5e9f0] px-3 py-2 text-xs">
                  <span className="inline-flex items-center gap-2 font-semibold text-[#012d63] truncate">
                    <FileText className="h-4 w-4 text-[#eb5b29] shrink-0" />
                    {attachment.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => setAttachment(null)}
                    className="text-[#8a94a6] hover:text-red-600 cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}

              <textarea
                rows={2}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSubmit(e);
                  }
                }}
                placeholder="Pergunte sobre alunos, inadimplentes, horários ou envie um comprovante..."
                className="w-full resize-none bg-transparent px-2 pt-1 text-sm sm:text-base text-[#0f1f38] placeholder:text-[#8a94a6] focus:outline-none"
              />
              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  title="Anexar comprovante (Imagem ou PDF)"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-9 w-9 rounded-full border border-[#e5e9f0] text-[#5a6577] hover:text-[#012d63] hover:bg-[#f6f7f9] flex items-center justify-center transition-colors cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                </button>

                <button
                  type="submit"
                  disabled={busy || (!input.trim() && !attachment)}
                  aria-label="Enviar mensagem"
                  className="h-9 w-9 rounded-full bg-[#eb5b29] hover:bg-[#d44d1f] disabled:opacity-40 text-white flex items-center justify-center shadow-sm transition-all cursor-pointer"
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-4 w-4" />}
                </button>
              </div>
            </form>

            {/* Sugestões rápidas */}
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-[#e5e9f0] hover:border-[#eb5b29]/40 hover:text-[#eb5b29] px-3.5 py-2 text-xs font-semibold text-[#0f1f38] shadow-2xs transition-all cursor-pointer"
              >
                <FileUp className="h-3.5 w-3.5 text-[#eb5b29]" />
                Enviar comprovante de pagamento
              </button>
              <button
                type="button"
                onClick={() => onSendMessage('Quais alunos estão inadimplentes este mês?')}
                className="rounded-xl bg-white border border-[#e5e9f0] hover:border-[#012d63]/30 hover:text-[#012d63] px-3.5 py-2 text-xs font-semibold text-[#5a6577] shadow-2xs transition-all cursor-pointer"
              >
                Listar inadimplentes do mês
              </button>
              <button
                type="button"
                onClick={() => onSendMessage('Quantos alunos ativos temos por professor?')}
                className="rounded-xl bg-white border border-[#e5e9f0] hover:border-[#012d63]/30 hover:text-[#012d63] px-3.5 py-2 text-xs font-semibold text-[#5a6577] shadow-2xs transition-all cursor-pointer"
              >
                Contagem por professor
              </button>
            </div>

            <div className="mt-5">
              <button
                type="button"
                onClick={() => setIdeaModalOpen(true)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5a6577] hover:text-[#eb5b29] underline underline-offset-4 transition-colors cursor-pointer"
              >
                <Lightbulb className="h-3.5 w-3.5 text-[#eb5b29]" />
                Manda uma ideia para Mário
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* Fluxo de conversa estilo Gemini */
        <>
          <div className="flex-1 overflow-y-auto px-4 py-6">
            <div className="mx-auto max-w-2xl space-y-4">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                      m.role === 'user'
                        ? 'bg-[#012d63] text-white rounded-br-sm'
                        : 'bg-white border border-[#e5e9f0] text-[#0f1f38] rounded-bl-sm shadow-2xs'
                    }`}
                  >
                    {m.attachmentName && (
                      <div className="mb-2 inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-2.5 py-1 text-xs font-semibold">
                        <FileText className="h-3.5 w-3.5" />
                        {m.attachmentName}
                      </div>
                    )}
                    <div>{m.content}</div>
                  </div>

                  {/* Card de Confirmação Obrigatório (Execução Assistida) */}
                  {m.actionCard && (
                    <div className="mt-2 w-full max-w-md rounded-2xl border border-[#012d63]/20 bg-white p-4 shadow-md space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#012d63]">
                          <ShieldCheck className="h-4 w-4 text-[#eb5b29]" />
                          {m.actionCard.title}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                            m.actionCard.status === 'confirmed'
                              ? 'bg-emerald-50 text-emerald-700'
                              : m.actionCard.status === 'rejected'
                                ? 'bg-slate-100 text-slate-500'
                                : 'bg-amber-50 text-amber-700'
                          }`}
                        >
                          {m.actionCard.status === 'confirmed'
                            ? 'Confirmado'
                            : m.actionCard.status === 'rejected'
                              ? 'Cancelado'
                              : 'Aguardando confirmação'}
                        </span>
                      </div>

                      <p className="text-xs text-[#5a6577] leading-relaxed">
                        {m.actionCard.summary}
                      </p>

                      {m.actionCard.status === 'pending' && (
                        <div className="flex items-center justify-end gap-2 pt-1">
                          <button
                            type="button"
                            disabled={confirmingMsgId === m.id}
                            onClick={() => handleCardDecision(m.id, m.actionCard!, false)}
                            className="rounded-xl px-3.5 py-1.5 text-xs font-semibold text-[#5a6577] hover:bg-[#f6f7f9] cursor-pointer"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            disabled={confirmingMsgId === m.id}
                            onClick={() => handleCardDecision(m.id, m.actionCard!, true)}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-1.5 text-xs font-bold shadow-xs disabled:opacity-60 cursor-pointer"
                          >
                            {confirmingMsgId === m.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Check className="h-3.5 w-3.5" />
                            )}
                            Confirmar e Executar
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}

              {busy && (
                <div className="flex justify-start">
                  <div className="rounded-2xl rounded-bl-sm bg-white border border-[#e5e9f0] px-4 py-3 text-xs font-semibold text-[#5a6577] inline-flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin text-[#eb5b29]" />
                    Consultando dados do HP Academy...
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="shrink-0 border-t border-[#e5e9f0] bg-[#f6f7f9]/90 backdrop-blur-sm px-4 py-3 safe-pb">
            <div className="mx-auto max-w-2xl space-y-2">
              {attachment && (
                <div className="flex items-center justify-between rounded-xl bg-white border border-[#e5e9f0] px-3 py-1.5 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#012d63] truncate">
                    <FileText className="h-3.5 w-3.5 text-[#eb5b29]" />
                    {attachment.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => setAttachment(null)}
                    className="text-[#8a94a6] hover:text-red-600 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              <form
                onSubmit={handleSubmit}
                className="flex items-end gap-2 rounded-2xl bg-white border border-[#e5e9f0] px-3 py-2 shadow-sm focus-within:border-[#012d63]/40"
              >
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title="Anexar comprovante"
                  className="h-9 w-9 shrink-0 rounded-xl border border-[#e5e9f0] text-[#5a6577] hover:text-[#012d63] flex items-center justify-center cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                </button>
                <textarea
                  rows={1}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSubmit(e);
                    }
                  }}
                  placeholder="Digite sua mensagem ou anexe um comprovante..."
                  className="flex-1 resize-none bg-transparent py-1.5 text-sm text-[#0f1f38] placeholder:text-[#8a94a6] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busy || (!input.trim() && !attachment)}
                  className="h-9 w-9 shrink-0 rounded-xl bg-[#eb5b29] hover:bg-[#d44d1f] disabled:opacity-40 text-white flex items-center justify-center transition-all cursor-pointer"
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-4 w-4" />}
                </button>
              </form>
            </div>
          </div>
        </>
      )}

      {/* Modal: Manda uma ideia para Mário */}
      {ideaModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#012d63]/45 backdrop-blur-[2px]">
          <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl border border-[#e5e9f0]">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <span className="h-9 w-9 rounded-xl bg-[#eb5b29]/12 text-[#eb5b29] flex items-center justify-center">
                  <Lightbulb className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="text-base font-bold text-[#012d63]">Manda uma ideia para Mário</h3>
                  <p className="text-xs text-[#5a6577]">Sugestão direta no WhatsApp</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIdeaModalOpen(false)}
                className="p-1.5 rounded-lg text-[#8a94a6] hover:bg-[#f6f7f9] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSendIdea} className="space-y-4">
              <textarea
                rows={4}
                required
                value={ideaText}
                onChange={(e) => setIdeaText(e.target.value)}
                placeholder="Conte sua ideia de melhoria, automação ou ajuste para o sistema ADM..."
                className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] p-3 text-sm text-[#0f1f38] placeholder:text-[#8a94a6] focus:border-[#012d63] focus:bg-white focus:outline-none"
              />

              {ideaStatus && (
                <div
                  className={`rounded-xl px-3 py-2 text-xs font-medium flex items-center gap-2 ${
                    ideaStatus.type === 'ok'
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-red-50 text-red-700 border border-red-200'
                  }`}
                >
                  {ideaStatus.type === 'ok' && <CheckCircle2 className="h-4 w-4 shrink-0" />}
                  <span>{ideaStatus.text}</span>
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIdeaModalOpen(false)}
                  className="rounded-xl px-4 py-2 text-xs font-semibold text-[#5a6577] hover:bg-[#f6f7f9] cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={sendingIdea || !ideaText.trim()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#eb5b29] hover:bg-[#d44d1f] text-white px-4 py-2 text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {sendingIdea && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Enviar no WhatsApp
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
