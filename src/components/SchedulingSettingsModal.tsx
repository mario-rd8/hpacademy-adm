import { useEffect, useState } from 'react';
import {
  Ban,
  CalendarClock,
  CheckCircle2,
  Clock,
  Loader2,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { admDb } from '../services/supabaseClient';
import type {
  SchedulingBlock,
  SchedulingDayRule,
  SchedulingPeriod,
  SchedulingSettings,
  Teacher,
} from '../types/database.types';
import { formatPhoneMask, normalizePhoneToDb } from '../utils/format';
import { AppModal } from './AppModal';

interface SchedulingSettingsModalProps {
  open: boolean;
  onClose: () => void;
  teachers: Teacher[];
}

const DEFAULT_WEEKLY: Record<string, SchedulingDayRule> = {
  '1': { enabled: true, periods: [{ start: '14:00', end: '18:00' }] },
  '2': { enabled: true, periods: [{ start: '14:00', end: '18:00' }] },
  '3': { enabled: true, periods: [{ start: '14:00', end: '18:00' }] },
  '4': { enabled: true, periods: [{ start: '14:00', end: '18:00' }] },
  '5': { enabled: true, periods: [{ start: '14:00', end: '18:00' }] },
  '6': { enabled: true, periods: [{ start: '09:00', end: '12:00' }] },
  '0': { enabled: false, periods: [{ start: '09:00', end: '12:00' }] },
};

function normalizeDayRule(rule?: SchedulingDayRule): { enabled: boolean; periods: SchedulingPeriod[] } {
  if (!rule) return { enabled: false, periods: [{ start: '14:00', end: '18:00' }] };
  if (Array.isArray(rule.periods) && rule.periods.length > 0) {
    return {
      enabled: Boolean(rule.enabled),
      periods: rule.periods.map((p) => ({ start: p.start || '14:00', end: p.end || '18:00' })),
    };
  }
  return {
    enabled: Boolean(rule.enabled),
    periods: [{ start: rule.start || '14:00', end: rule.end || '18:00' }],
  };
}

const DAYS_ORDER = [
  { key: '1', label: 'Segunda-feira' },
  { key: '2', label: 'Terça-feira' },
  { key: '3', label: 'Quarta-feira' },
  { key: '4', label: 'Quinta-feira' },
  { key: '5', label: 'Sexta-feira' },
  { key: '6', label: 'Sábado' },
  { key: '0', label: 'Domingo' },
];

export function SchedulingSettingsModal({
  open,
  onClose,
  teachers,
}: SchedulingSettingsModalProps) {
  const { user } = useAuth();
  const [tab, setTab] = useState<'weekly' | 'blocks'>('weekly');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Configurações semanais
  const [active, setActive] = useState(true);
  const [teacherId, setTeacherId] = useState<string>('');
  const [durationMinutes, setDurationMinutes] = useState(45);
  const [bufferMinutes, setBufferMinutes] = useState(15);
  const [minNoticeHours, setMinNoticeHours] = useState(2);
  const [maxDaysAhead, setMaxDaysAhead] = useState(10);
  const [blockDuringClasses, setBlockDuringClasses] = useState(false);
  const [notifyWhatsapp, setNotifyWhatsapp] = useState('');
  const [locationAddress, setLocationAddress] = useState('HP Academy — Recife/PE');
  const [mapsUrl, setMapsUrl] = useState('');
  const [weekly, setWeekly] = useState<Record<string, SchedulingDayRule>>(DEFAULT_WEEKLY);

  // Bloqueios pontuais
  const [blocks, setBlocks] = useState<SchedulingBlock[]>([]);
  const [blockDate, setBlockDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [blockAllDay, setBlockAllDay] = useState(true);
  const [blockStart, setBlockStart] = useState('14:00');
  const [blockEnd, setBlockEnd] = useState('18:00');
  const [blockReason, setBlockReason] = useState('');
  const [savingBlock, setSavingBlock] = useState(false);

  useEffect(() => {
    if (!open) return;
    let mounted = true;
    async function load() {
      setLoading(true);
      setFeedback(null);
      const todayIso = new Date().toISOString().slice(0, 10);
      const [cfgRes, blkRes] = await Promise.all([
        admDb().from('scheduling_settings').select('*').eq('id', true).maybeSingle(),
        admDb()
          .from('scheduling_blocks')
          .select('*')
          .gte('block_date', todayIso)
          .order('block_date', { ascending: true }),
      ]);
      if (!mounted) return;

      const cfg = cfgRes.data as SchedulingSettings | null;
      if (cfg) {
        setActive(cfg.active ?? true);
        setTeacherId(cfg.teacher_id || '');
        setDurationMinutes(Number(cfg.duration_minutes) || 45);
        setBufferMinutes(Number(cfg.buffer_minutes) || 15);
        setMinNoticeHours(Number(cfg.min_notice_hours) || 2);
        setMaxDaysAhead(Number(cfg.max_days_ahead) || 10);
        setBlockDuringClasses(Boolean(cfg.block_during_classes));
        setNotifyWhatsapp(formatPhoneMask(cfg.notify_whatsapp || ''));
        setLocationAddress(cfg.location_address || 'HP Academy — Recife/PE');
        setMapsUrl(cfg.maps_url || '');
        const mergedWeekly: Record<string, SchedulingDayRule> = {};
        for (const { key } of DAYS_ORDER) {
          mergedWeekly[key] = normalizeDayRule(cfg.weekly_schedule?.[key] ?? DEFAULT_WEEKLY[key]);
        }
        setWeekly(mergedWeekly);
      } else {
        // Sugere automaticamente Paulo Wendel se existir na lista de professores
        const wendel = teachers.find((t) => t.full_name.toLowerCase().includes('wendel'));
        if (wendel) setTeacherId(wendel.id);
      }

      setBlocks((blkRes.data ?? []) as SchedulingBlock[]);
      setLoading(false);
    }
    load();
    return () => {
      mounted = false;
    };
  }, [open, teachers]);

  function toggleDayEnabled(dayKey: string, enabled: boolean) {
    setWeekly((prev) => {
      const cur = normalizeDayRule(prev[dayKey]);
      return { ...prev, [dayKey]: { ...cur, enabled } };
    });
  }

  function updateDayPeriod(dayKey: string, idx: number, field: 'start' | 'end', value: string) {
    setWeekly((prev) => {
      const cur = normalizeDayRule(prev[dayKey]);
      const nextPeriods = cur.periods.map((p, i) => (i === idx ? { ...p, [field]: value } : p));
      return { ...prev, [dayKey]: { ...cur, periods: nextPeriods } };
    });
  }

  function addDayPeriod(dayKey: string) {
    setWeekly((prev) => {
      const cur = normalizeDayRule(prev[dayKey]);
      const last = cur.periods[cur.periods.length - 1];
      const nextStart = last && last.end < '13:00' ? '14:00' : '18:00';
      const nextEnd = last && last.end < '13:00' ? '17:00' : '20:00';
      return {
        ...prev,
        [dayKey]: { ...cur, enabled: true, periods: [...cur.periods, { start: nextStart, end: nextEnd }] },
      };
    });
  }

  function removeDayPeriod(dayKey: string, idx: number) {
    setWeekly((prev) => {
      const cur = normalizeDayRule(prev[dayKey]);
      if (cur.periods.length <= 1) return prev;
      return {
        ...prev,
        [dayKey]: { ...cur, periods: cur.periods.filter((_, i) => i !== idx) },
      };
    });
  }

  async function handleSaveSettings() {
    setSaving(true);
    setFeedback(null);
    try {
      const { error } = await admDb()
        .from('scheduling_settings')
        .upsert(
          {
            id: true,
            active,
            teacher_id: teacherId || null,
            duration_minutes: durationMinutes,
            buffer_minutes: bufferMinutes,
            min_notice_hours: minNoticeHours,
            max_days_ahead: maxDaysAhead,
            block_during_classes: blockDuringClasses,
            notify_whatsapp: notifyWhatsapp ? normalizePhoneToDb(notifyWhatsapp) : '',
            location_address: locationAddress.trim() || 'HP Academy — Recife/PE',
            maps_url: mapsUrl.trim(),
            weekly_schedule: weekly,
          },
          { onConflict: 'id' }
        );
      if (error) throw error;
      setFeedback({ type: 'ok', text: 'Horários de atendimento salvos com sucesso!' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao salvar configurações da agenda.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleAddBlock() {
    if (!blockDate) return;
    setSavingBlock(true);
    setFeedback(null);
    try {
      const { data, error } = await admDb()
        .from('scheduling_blocks')
        .insert({
          block_date: blockDate,
          all_day: blockAllDay,
          start_time: blockAllDay ? null : `${blockStart}:00`,
          end_time: blockAllDay ? null : `${blockEnd}:00`,
          reason: blockReason.trim() || null,
          created_by: user?.id ?? null,
        })
        .select('*')
        .single();
      if (error) throw error;
      setBlocks((prev) =>
        [...prev, data as SchedulingBlock].sort((a, b) => a.block_date.localeCompare(b.block_date))
      );
      setBlockReason('');
      setFeedback({ type: 'ok', text: 'Bloqueio adicionado! Horário já indisponível na LP.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao criar bloqueio.',
      });
    } finally {
      setSavingBlock(false);
    }
  }

  async function handleRemoveBlock(id: string) {
    const { error } = await admDb().from('scheduling_blocks').delete().eq('id', id);
    if (!error) {
      setBlocks((prev) => prev.filter((b) => b.id !== id));
    }
  }

  return (
    <AppModal open={open} onClose={onClose} maxWidthClass="max-w-2xl" zIndexClass="z-[75]">
      <div className="flex flex-col max-h-[88vh]">
        {/* Cabeçalho */}
        <div className="flex items-center justify-between gap-2 px-5 py-4 border-b border-[#e5e9f0]">
          <div className="flex items-center gap-2.5">
            <span className="h-9 w-9 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center">
              <CalendarClock className="h-5 w-5" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-[#012d63]">
                Horários de Atendimento (Visitas Presenciais)
              </h3>
              <p className="text-[11px] text-[#5a6577]">
                Define os dias e horários disponíveis na LP pública (/agendar)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#8a94a6] hover:bg-[#f6f7f9] hover:text-[#012d63] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Abas simples */}
        <div className="px-5 pt-3 flex items-center gap-2 border-b border-[#e5e9f0] bg-[#f6f7f9]/50">
          <button
            type="button"
            onClick={() => setTab('weekly')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold border-b-2 transition-colors cursor-pointer ${
              tab === 'weekly'
                ? 'border-[#012d63] text-[#012d63]'
                : 'border-transparent text-[#5a6577] hover:text-[#012d63]'
            }`}
          >
            <Clock className="h-3.5 w-3.5" />
            Grade Semanal
          </button>
          <button
            type="button"
            onClick={() => setTab('blocks')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold border-b-2 transition-colors cursor-pointer ${
              tab === 'blocks'
                ? 'border-[#eb5b29] text-[#eb5b29]'
                : 'border-transparent text-[#5a6577] hover:text-[#012d63]'
            }`}
          >
            <Ban className="h-3.5 w-3.5" />
            Bloquear Dia / Horário ({blocks.length})
          </button>
        </div>

        {/* Conteúdo */}
        <div className="p-5 overflow-y-auto space-y-4">
          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-[#5a6577]">
              <Loader2 className="h-4 w-4 animate-spin text-[#012d63]" />
              Carregando agenda de atendimentos...
            </div>
          ) : tab === 'weekly' ? (
            <>
              {/* Ativo + Professor */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-[#d8e0ec] bg-[#f6f7f9] p-3.5">
                <label className="flex items-center gap-2 text-xs font-bold text-[#012d63] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={active}
                    onChange={(e) => setActive(e.target.checked)}
                    className="h-4 w-4 accent-emerald-600 rounded"
                  />
                  Agendamento público ativo (/agendar)
                </label>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#5a6577] mb-1">
                    Responsável pelo atendimento
                  </label>
                  <select
                    value={teacherId}
                    onChange={(e) => setTeacherId(e.target.value)}
                    className="w-full rounded-lg border border-[#d0d9e6] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#012d63]"
                  >
                    <option value="">Qualquer / Geral</option>
                    {teachers.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.full_name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Grade de segunda a domingo */}
              <div className="space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#012d63]">
                  Dias e horários de atendimento presencial
                </p>
                <div className="divide-y divide-[#e5e9f0] rounded-xl border border-[#d8e0ec] bg-white">
                  {DAYS_ORDER.map(({ key, label }) => {
                    const rule = normalizeDayRule(weekly[key]);
                    return (
                      <div
                        key={key}
                        className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-start justify-between gap-2"
                      >
                        <label className="inline-flex items-center gap-2.5 text-xs font-bold text-[#0f1f38] cursor-pointer min-w-[140px] sm:pt-1">
                          <input
                            type="checkbox"
                            checked={rule.enabled}
                            onChange={(e) => toggleDayEnabled(key, e.target.checked)}
                            className="h-4 w-4 accent-[#012d63] rounded"
                          />
                          <span className={rule.enabled ? 'text-[#012d63]' : 'text-[#8a94a6]'}>
                            {label}
                          </span>
                        </label>

                        {rule.enabled ? (
                          <div className="flex flex-col items-end gap-1.5">
                            {rule.periods.map((period, idx) => (
                              <div key={idx} className="flex items-center gap-1.5 text-xs">
                                <span className="text-[#5a6577] font-medium">De</span>
                                <input
                                  type="time"
                                  value={period.start}
                                  onChange={(e) => updateDayPeriod(key, idx, 'start', e.target.value)}
                                  className="rounded-lg border border-[#d0d9e6] bg-[#f6f7f9] px-2 py-1 text-xs font-bold text-[#012d63]"
                                />
                                <span className="text-[#5a6577] font-medium">até</span>
                                <input
                                  type="time"
                                  value={period.end}
                                  onChange={(e) => updateDayPeriod(key, idx, 'end', e.target.value)}
                                  className="rounded-lg border border-[#d0d9e6] bg-[#f6f7f9] px-2 py-1 text-xs font-bold text-[#012d63]"
                                />
                                {rule.periods.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => removeDayPeriod(key, idx)}
                                    title="Remover turno"
                                    className="p-1 rounded-md text-[#8a94a6] hover:text-red-600 hover:bg-red-50 cursor-pointer"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                {idx === rule.periods.length - 1 && rule.periods.length < 4 && (
                                  <button
                                    type="button"
                                    onClick={() => addDayPeriod(key)}
                                    title="Adicionar outro turno neste dia (ex.: Manhã + Tarde)"
                                    className="inline-flex items-center gap-0.5 rounded-lg border border-[#012d63]/30 bg-white hover:bg-[#012d63] text-[#012d63] hover:text-white px-2 py-1 text-[10.5px] font-bold transition-colors cursor-pointer"
                                  >
                                    <Plus className="h-3 w-3" />
                                    turno
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <span className="text-[11px] font-semibold text-[#8a94a6] sm:pt-1">
                            Sem atendimento
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Duração, intervalo, antecedência e janela */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#5a6577] mb-1">
                    Duração (min)
                  </label>
                  <select
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(Number(e.target.value))}
                    className="w-full rounded-xl border border-[#d0d9e6] bg-white px-2.5 py-2 text-xs font-bold text-[#012d63]"
                  >
                    <option value={30}>30 min</option>
                    <option value={45}>45 min</option>
                    <option value={60}>60 min</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#5a6577] mb-1">
                    Intervalo (min)
                  </label>
                  <select
                    value={bufferMinutes}
                    onChange={(e) => setBufferMinutes(Number(e.target.value))}
                    className="w-full rounded-xl border border-[#d0d9e6] bg-white px-2.5 py-2 text-xs font-bold text-[#012d63]"
                  >
                    <option value={0}>Sem intervalo</option>
                    <option value={10}>10 min</option>
                    <option value={15}>15 min</option>
                    <option value={30}>30 min</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#5a6577] mb-1">
                    Antecedência mín.
                  </label>
                  <select
                    value={minNoticeHours}
                    onChange={(e) => setMinNoticeHours(Number(e.target.value))}
                    className="w-full rounded-xl border border-[#d0d9e6] bg-white px-2.5 py-2 text-xs font-bold text-[#012d63]"
                  >
                    <option value={0}>Imediato</option>
                    <option value={2}>2 horas</option>
                    <option value={4}>4 horas</option>
                    <option value={24}>24 horas</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#5a6577] mb-1">
                    Exibir próximos
                  </label>
                  <select
                    value={maxDaysAhead}
                    onChange={(e) => setMaxDaysAhead(Number(e.target.value))}
                    className="w-full rounded-xl border border-[#d0d9e6] bg-white px-2.5 py-2 text-xs font-bold text-[#012d63]"
                  >
                    <option value={7}>7 dias</option>
                    <option value={10}>10 dias</option>
                    <option value={15}>15 dias</option>
                    <option value={30}>30 dias</option>
                  </select>
                </div>
              </div>

              {/* Opção de cruzar aulas (desligada por padrão durante férias/matrículas) */}
              <label className="flex items-start gap-2.5 rounded-xl border border-[#d8e0ec] bg-[#f6f7f9] p-3 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={blockDuringClasses}
                  onChange={(e) => setBlockDuringClasses(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#012d63] rounded"
                />
                <span>
                  <strong className="text-[#012d63] block">
                    Bloquear automaticamente horários em que o professor tiver aula na grade
                  </strong>
                  <span className="text-[11px] text-[#5a6577]">
                    Deixe desmarcado enquanto as turmas ainda não iniciaram (dezembro/janeiro).
                  </span>
                </span>
              </label>

              {/* Notificação WhatsApp + Endereço Presencial */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#5a6577] mb-1">
                    WhatsApp para aviso de nova visita (Wendel/Equipe)
                  </label>
                  <input
                    type="tel"
                    value={notifyWhatsapp}
                    onChange={(e) => setNotifyWhatsapp(formatPhoneMask(e.target.value))}
                    placeholder="(81) 99999-9999"
                    className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs text-[#0f1f38]"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#5a6577] mb-1">
                    Link Google Maps (opcional)
                  </label>
                  <input
                    type="url"
                    value={mapsUrl}
                    onChange={(e) => setMapsUrl(e.target.value)}
                    placeholder="https://maps.app.goo.gl/..."
                    className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs text-[#0f1f38]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-bold uppercase text-[#5a6577] mb-1">
                    Endereço presencial (enviado no WhatsApp de confirmação)
                  </label>
                  <input
                    type="text"
                    value={locationAddress}
                    onChange={(e) => setLocationAddress(e.target.value)}
                    placeholder="Rua ..., Bairro, Recife/PE"
                    className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs text-[#0f1f38]"
                  />
                </div>
              </div>
            </>
          ) : (
            <>
              {/* Formulário de bloqueio rápido */}
              <div className="rounded-xl border border-[#d8e0ec] bg-[#f6f7f9] p-4 space-y-3">
                <p className="text-xs font-bold text-[#012d63]">
                  Bloquear um dia ou horário específico
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-[#5a6577] mb-1">
                      Data
                    </label>
                    <input
                      type="date"
                      value={blockDate}
                      onChange={(e) => setBlockDate(e.target.value)}
                      className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs font-semibold text-[#012d63]"
                    />
                  </div>
                  <div className="flex items-end pb-1.5">
                    <label className="inline-flex items-center gap-2 text-xs font-bold text-[#0f1f38] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={blockAllDay}
                        onChange={(e) => setBlockAllDay(e.target.checked)}
                        className="h-4 w-4 accent-[#eb5b29] rounded"
                      />
                      Bloquear o dia inteiro
                    </label>
                  </div>
                </div>

                {!blockAllDay && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-[#5a6577] mb-1">
                        Das
                      </label>
                      <input
                        type="time"
                        value={blockStart}
                        onChange={(e) => setBlockStart(e.target.value)}
                        className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs font-bold text-[#012d63]"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-[#5a6577] mb-1">
                        Até
                      </label>
                      <input
                        type="time"
                        value={blockEnd}
                        onChange={(e) => setBlockEnd(e.target.value)}
                        className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs font-bold text-[#012d63]"
                      />
                    </div>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={blockReason}
                    onChange={(e) => setBlockReason(e.target.value)}
                    placeholder="Motivo opcional (ex.: Viagem, Médico — só visível para a equipe)"
                    className="flex-1 rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs text-[#0f1f38]"
                  />
                  <button
                    type="button"
                    disabled={savingBlock || !blockDate}
                    onClick={handleAddBlock}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#eb5b29] hover:bg-[#d44d1f] disabled:opacity-50 text-white px-4 py-2 text-xs font-bold cursor-pointer shrink-0"
                  >
                    {savingBlock ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" />
                    )}
                    Bloquear
                  </button>
                </div>
              </div>

              {/* Lista de bloqueios ativos */}
              <div className="space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#5a6577]">
                  Bloqueios futuros ativos
                </p>
                {blocks.length === 0 ? (
                  <p className="text-xs text-[#8a94a6] rounded-xl border border-dashed border-[#cbd5e1] p-4 text-center">
                    Nenhum bloqueio pontual cadastrado.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {blocks.map((b) => {
                      const dtBr = b.block_date.split('-').reverse().join('/');
                      return (
                        <div
                          key={b.id}
                          className="rounded-xl border border-[#d8e0ec] bg-white px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                        >
                          <div>
                            <span className="font-bold text-[#012d63]">{dtBr}</span>
                            <span className="mx-1.5 text-[#8a94a6]">•</span>
                            <span className="font-semibold text-[#eb5b29]">
                              {b.all_day
                                ? 'Dia inteiro'
                                : `${(b.start_time || '').slice(0, 5)} às ${(b.end_time || '').slice(0, 5)}`}
                            </span>
                            {b.reason && (
                              <span className="text-[#5a6577] ml-2">({b.reason})</span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveBlock(b.id)}
                            title="Remover bloqueio"
                            className="p-1.5 rounded-lg text-[#8a94a6] hover:text-red-600 hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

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
        </div>

        {/* Rodapé */}
        {tab === 'weekly' && !loading && (
          <div className="px-5 py-3.5 border-t border-[#e5e9f0] flex justify-end gap-2 bg-white">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[#d0d9e6] px-4 py-2 text-xs font-bold text-[#5a6577] hover:text-[#012d63] cursor-pointer"
            >
              Fechar
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveSettings}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#012d63] hover:bg-[#001f47] disabled:opacity-50 text-white px-5 py-2 text-xs font-bold cursor-pointer"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              Salvar Horários
            </button>
          </div>
        )}
      </div>
    </AppModal>
  );
}
