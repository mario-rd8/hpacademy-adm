import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  ArrowUp,
  Check,
  CheckCircle2,
  Copy,
  FileText,
  FileUp,
  History,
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

export interface ConversationSummary {
  id: string;
  title: string;
  last_message_at: string;
}

interface ConversationalHomeProps {
  messages: ChatMessage[];
  busy: boolean;
  conversationKey: number;
  conversations?: ConversationSummary[];
  activeConversationId?: string | null;
  onSelectConversation?: (conversationId: string) => void;
  onRefreshConversations?: () => void;
  onSendMessage: (text: string, attachment?: { name: string; dataUrl: string }) => void;
  onResolveActionCard: (messageId: string, card: AiActionCard, approved: boolean) => Promise<void>;
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const regex = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\*[^*\n]+\*)/g;
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={keyIdx++} className="font-bold text-[#012d63]">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code
          key={keyIdx++}
          className="rounded bg-[#f0f4f9] px-1.5 py-0.5 text-[12px] font-mono text-[#012d63]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      parts.push(
        <em key={keyIdx++} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

function renderAssistantMarkdown(content: string): ReactNode {
  const lines = String(content || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let listItems: { ordered: boolean; items: ReactNode[] } | null = null;
  let blockKey = 0;

  const flushList = () => {
    if (!listItems) return;
    if (listItems.ordered) {
      blocks.push(
        <ol key={blockKey++} className="list-decimal pl-5 space-y-1">
          {listItems.items.map((item, idx) => (
            <li key={idx}>{item}</li>
          ))}
        </ol>
      );
    } else {
      blocks.push(
        <ul key={blockKey++} className="list-disc pl-5 space-y-1">
          {listItems.items.map((item, idx) => (
            <li key={idx}>{item}</li>
          ))}
        </ul>
      );
    }
    listItems = null;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushList();
      continue;
    }

    const bulletMatch = /^[-*•]\s+(.*)$/.exec(trimmed);
    if (bulletMatch) {
      if (listItems && listItems.ordered) flushList();
      if (!listItems) listItems = { ordered: false, items: [] };
      listItems.items.push(renderInlineMarkdown(bulletMatch[1]));
      continue;
    }

    const orderedMatch = /^\d+[.)]\s+(.*)$/.exec(trimmed);
    if (orderedMatch) {
      if (listItems && !listItems.ordered) flushList();
      if (!listItems) listItems = { ordered: true, items: [] };
      listItems.items.push(renderInlineMarkdown(orderedMatch[1]));
      continue;
    }

    flushList();

    const headingMatch = /^#{1,3}\s+(.*)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push(
        <p key={blockKey++} className="font-bold text-[#012d63]">
          {renderInlineMarkdown(headingMatch[1])}
        </p>
      );
      continue;
    }

    blocks.push(<p key={blockKey++}>{renderInlineMarkdown(trimmed)}</p>);
  }

  flushList();
  return <div className="space-y-1.5">{blocks}</div>;
}

export function ConversationalHome({
  messages,
  busy,
  conversationKey,
  conversations = [],
  activeConversationId = null,
  onSelectConversation,
  onRefreshConversations,
  onSendMessage,
  onResolveActionCard,
}: ConversationalHomeProps) {
  const { displayName, session } = useAuth();
  const [input, setInput] = useState('');
  const [attachment, setAttachment] = useState<{
    name: string;
    dataUrl: string;
    isImage: boolean;
  } | null>(null);
  const [confirmingMsgId, setConfirmingMsgId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const historyRef = useRef<HTMLDivElement | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);

  function handleCopyReply(msgId: string, content: string) {
    const cleanText = String(content || '')
      .replace(/\*\*([^*\n]+)\*\*/g, '$1')
      .replace(/`([^`\n]+)`/g, '$1');
    navigator.clipboard.writeText(cleanText);
    setCopiedMsgId(msgId);
    setTimeout(() => {
      setCopiedMsgId((prev) => (prev === msgId ? null : prev));
    }, 1800);
  }

  const [ideaModalOpen, setIdeaModalOpen] = useState(false);
  const [ideaText, setIdeaText] = useState('');
  const [sendingIdea, setSendingIdea] = useState(false);
  const [ideaStatus, setIdeaStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const hasStarted = messages.length > 0;
  const firstName = getFirstName(displayName);

  useEffect(() => {
    if (hasStarted) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, busy, hasStarted]);

  useEffect(() => {
    if (!historyOpen) return;
    function onDocClick(e: MouseEvent) {
      if (historyRef.current && !historyRef.current.contains(e.target as Node)) {
        setHistoryOpen(false);
      }
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [historyOpen]);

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
    <div className="relative flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Histórico minimalista no canto superior direito (sem moldura/card, direto sobre o fundo cinza) */}
      <div
        ref={historyRef}
        className="absolute top-3 right-4 z-20 flex flex-col items-end"
      >
        <button
          type="button"
          onClick={() => {
            const next = !historyOpen;
            setHistoryOpen(next);
            if (next) onRefreshConversations?.();
          }}
          title="Histórico de conversas"
          aria-label="Histórico de conversas"
          className={`h-9 w-9 rounded-xl border flex items-center justify-center transition-colors cursor-pointer ${
            historyOpen
              ? 'border-[#012d63] text-[#012d63]'
              : 'border-[#cbd5e1] text-[#64748b] hover:border-[#012d63] hover:text-[#012d63]'
          }`}
        >
          <History className="h-4 w-4" />
        </button>

        {historyOpen && (
          <div className="mt-3 flex flex-col items-end gap-2 max-h-72 overflow-y-auto no-scrollbar py-0.5">
            {conversations.length === 0 ? (
              <span className="text-xs text-[#5a6577]">Nenhuma conversa anterior</span>
            ) : (
              conversations.map((conv) => {
                const isCurrent = conv.id === activeConversationId;
                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => {
                      onSelectConversation?.(conv.id);
                      setHistoryOpen(false);
                    }}
                    className={`shrink-0 leading-snug text-right text-sm underline underline-offset-4 max-w-[260px] truncate transition-colors cursor-pointer ${
                      isCurrent
                        ? 'text-[#012d63] font-bold'
                        : 'text-[#334155] font-medium hover:text-[#012d63]'
                    }`}
                  >
                    {conv.title || 'Conversa ADM'}
                  </button>
                );
              })
            )}
          </div>
        )}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,application/pdf"
        className="hidden"
        onChange={handleFileChange}
      />

      {/* Espaçador superior flexível: encolhe suavemente quando a conversa inicia, fazendo a caixa descer para o rodapé */}
      <div
        className={`transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          hasStarted ? 'flex-none h-0' : 'flex-1'
        }`}
      />

      {/* Área de mensagens: expande suavemente quando hasStarted = true */}
      <div
        className={`transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] overflow-y-auto px-4 ${
          hasStarted ? 'flex-1 py-6 opacity-100' : 'flex-none max-h-0 py-0 opacity-0 pointer-events-none'
        }`}
      >
        <div className="mx-auto max-w-2xl space-y-4">
          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex flex-col animate-fade-up-soft ${
                m.role === 'user' ? 'items-end' : 'items-start'
              }`}
            >
              <div
                className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                  m.role === 'user'
                    ? 'bg-[#012d63] text-white rounded-br-sm whitespace-pre-wrap'
                    : 'bg-white border border-[#e5e9f0] text-[#0f1f38] rounded-bl-sm shadow-2xs'
                }`}
              >
                {m.attachmentName && (
                  <div className="mb-2 inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-2.5 py-1 text-xs font-semibold">
                    <FileText className="h-3.5 w-3.5" />
                    {m.attachmentName}
                  </div>
                )}
                {m.role === 'assistant' ? (
                  renderAssistantMarkdown(m.content)
                ) : (
                  <div>{m.content}</div>
                )}
              </div>

              {m.role === 'assistant' && (
                <div className="mt-1 pl-1 flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleCopyReply(m.id, m.content)}
                    title="Copiar resposta"
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-[#8a94a6] hover:text-[#012d63] hover:bg-white/80 transition-colors cursor-pointer"
                  >
                    {copiedMsgId === m.id ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        <span className="text-emerald-700 font-semibold">Copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copiar</span>
                      </>
                    )}
                  </button>
                </div>
              )}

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

                  <p className="text-xs text-[#5a6577] leading-relaxed">{m.actionCard.summary}</p>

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
            <div className="flex justify-start animate-fade-up-soft">
              <div className="rounded-2xl rounded-bl-sm bg-white border border-[#e5e9f0] px-4 py-3 text-xs font-semibold text-[#5a6577] inline-flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin text-[#eb5b29]" />
                Consultando dados do HP Academy...
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>
      </div>

      {/* Bloco central / rodapé com transição suave única */}
      <div
        key={conversationKey}
        className={`shrink-0 px-4 transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          hasStarted
            ? 'border-t border-[#e5e9f0] bg-[#f6f7f9]/95 backdrop-blur-sm py-3 safe-pb'
            : 'pb-8'
        }`}
      >
        <div className="mx-auto max-w-2xl">
          {/* Saudação com fade-up delicado ao abrir / clicar em Nova Conversa */}
          {!hasStarted && (
            <div className="text-center mb-6 animate-fade-up-soft">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-[#012d63]/6 px-3 py-1 text-[11px] font-semibold text-[#012d63] mb-3">
                <Sparkles className="h-3.5 w-3.5 text-[#eb5b29]" />
                Assistente ADM · HP Academy
              </div>

              <h1 className="text-2xl sm:text-3xl font-bold text-[#012d63] tracking-tight">
                Olá, {firstName}! Como posso te ajudar?
              </h1>
            </div>
          )}

          {/* Caixa de entrada contínua (desliza suavemente do centro até o rodapé) */}
          <form
            onSubmit={handleSubmit}
            style={!hasStarted ? { animationDelay: '70ms' } : undefined}
            className={`bg-white border border-[#e5e9f0] transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] focus-within:border-[#012d63]/40 ${
              hasStarted
                ? 'rounded-2xl px-3 py-2 shadow-sm'
                : 'rounded-3xl p-3 shadow-lg shadow-[#012d63]/5 focus-within:ring-4 focus-within:ring-[#012d63]/8 animate-fade-up-soft'
            }`}
          >
            {attachment && (
              <div className="mb-2 flex items-center justify-between gap-2 rounded-xl bg-[#f6f7f9] border border-[#e5e9f0] px-3 py-1.5 text-xs">
                <span className="inline-flex items-center gap-2 font-semibold text-[#012d63] truncate">
                  <FileText className="h-3.5 w-3.5 text-[#eb5b29] shrink-0" />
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

            <div className={hasStarted ? 'flex items-end gap-2' : 'block'}>
              {hasStarted && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title="Anexar comprovante"
                  className="h-9 w-9 shrink-0 rounded-xl border border-[#e5e9f0] text-[#5a6577] hover:text-[#012d63] flex items-center justify-center cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                </button>
              )}

              <textarea
                rows={hasStarted ? 1 : 2}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSubmit(e);
                  }
                }}
                placeholder={
                  hasStarted
                    ? 'Digite sua mensagem ou anexe um comprovante...'
                    : 'Pergunte sobre alunos, inadimplentes, horários ou envie um comprovante...'
                }
                className={`resize-none bg-transparent text-[#0f1f38] placeholder:text-[#8a94a6] focus:outline-none ${
                  hasStarted ? 'flex-1 py-1.5 text-sm' : 'w-full px-2 pt-1 text-sm sm:text-base'
                }`}
              />

              {hasStarted ? (
                <button
                  type="submit"
                  disabled={busy || (!input.trim() && !attachment)}
                  className="h-9 w-9 shrink-0 rounded-xl bg-[#eb5b29] hover:bg-[#d44d1f] disabled:opacity-40 text-white flex items-center justify-center transition-all cursor-pointer"
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-4 w-4" />}
                </button>
              ) : (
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
                    {busy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ArrowUp className="h-4 w-4" />
                    )}
                  </button>
                </div>
              )}
            </div>
          </form>

          {/* Sugestões rápidas + Manda uma ideia (somente antes da 1ª mensagem) */}
          {!hasStarted && (
            <div style={{ animationDelay: '130ms' }} className="animate-fade-up-soft text-center">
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
          )}
        </div>
      </div>

      {/* Espaçador inferior flexível (centraliza a caixa quando ainda não iniciou conversa) */}
      <div
        className={`transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          hasStarted ? 'flex-none h-0' : 'flex-1'
        }`}
      />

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
