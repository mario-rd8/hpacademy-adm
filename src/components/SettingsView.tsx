import { useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  KeyRound,
  Loader2,
  MessageCircle,
  Save,
  ShieldCheck,
  Sparkles,
  Table2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { admDb, crmDb } from '../services/supabaseClient';
import type {
  AdmSettings,
  ComboRule,
  CrmWhatsAppSettings,
  ModalityGroup,
  Subject,
} from '../types/database.types';
import { formatPhoneMask, normalizePhoneToDb } from '../utils/format';

const DEFAULT_SETTINGS: AdmSettings = {
  id: true,
  whatsapp_client_mode: 'crm_shared',
  whatsapp_client_instance: '',
  whatsapp_team_instance: '',
  whatsapp_team_phone: '',
  whatsapp_team_status: 'disconnected',
  openrouter_model: 'google/gemini-2.5-flash',
  asaas_environment: 'sandbox',
  feedback_whatsapp: '',
  pix_charge_template:
    'Olá {{nome_resp_financeiro}}! Segue o Pix da mensalidade referente a {{referencia}} no valor de {{valor}}. Você pode escanear o QR Code ou usar o código Pix Copia e Cola abaixo.',
  updated_at: '',
};

export function SettingsView() {
  const { session } = useAuth();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [settings, setSettings] = useState<AdmSettings>(DEFAULT_SETTINGS);
  const [crmWa, setCrmWa] = useState<CrmWhatsAppSettings | null>(null);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [comboMap, setComboMap] = useState<Record<string, string>>({});
  const [activeComboTab, setActiveComboTab] = useState<ModalityGroup>('SSA');

  // Segredos (enviados apenas para /api/settings/secrets — nunca lidos do banco no browser)
  const [openRouterKey, setOpenRouterKey] = useState('');
  const [asaasKey, setAsaasKey] = useState('');
  const [secretsStatus, setSecretsStatus] = useState<{
    openrouter_configured: boolean;
    asaas_configured: boolean;
  }>({ openrouter_configured: false, asaas_configured: false });

  useEffect(() => {
    let active = true;

    async function loadAll() {
      setLoading(true);
      try {
        const [cfgRes, crmWaRes, subRes, comboRes] = await Promise.all([
          admDb().from('settings').select('*').eq('id', true).maybeSingle(),
          crmDb()
            .from('whatsapp_settings')
            .select('instance_name, phone, status')
            .eq('id', true)
            .maybeSingle(),
          admDb().from('subjects').select('*').eq('active', true).order('position'),
          admDb().from('combo_rules').select('*'),
        ]);

        if (!active) return;

        if (cfgRes.data) {
          setSettings({ ...DEFAULT_SETTINGS, ...(cfgRes.data as AdmSettings) });
        } else {
          setSettings(DEFAULT_SETTINGS);
        }
        if (crmWaRes.data) setCrmWa(crmWaRes.data as CrmWhatsAppSettings);
        if (subRes.data) setSubjects(subRes.data as Subject[]);

        const nextMap: Record<string, string> = {};
        for (const r of (comboRes.data ?? []) as ComboRule[]) {
          nextMap[`${r.modality_group}:${r.subject_id}:${r.min_subjects}`] = String(
            Number(r.unit_monthly_price).toFixed(2)
          );
        }
        setComboMap(nextMap);

        try {
          const resp = await fetch('/api/settings/secrets', {
            headers: { Authorization: `Bearer ${session?.access_token || ''}` },
          });
          if (resp.ok) {
            const st = await resp.json();
            if (active) setSecretsStatus(st);
          }
        } catch {
          // ok em modo vite-only
        }
      } catch (err) {
        if (active) {
          setFeedback({
            type: 'err',
            text: err instanceof Error ? err.message : 'Erro ao carregar configurações.',
          });
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    loadAll();
    return () => {
      active = false;
    };
  }, [session?.access_token]);

  function getComboValue(group: ModalityGroup, subjectId: string, tier: 2 | 3 | 4) {
    return comboMap[`${group}:${subjectId}:${tier}`] ?? '0.00';
  }

  function setComboValue(group: ModalityGroup, subjectId: string, tier: 2 | 3 | 4, value: string) {
    setComboMap((prev) => ({
      ...prev,
      [`${group}:${subjectId}:${tier}`]: value,
    }));
  }

  async function handleSaveAll(e: FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    setFeedback(null);

    try {
      // 1. Salvar adm.settings
      const { error: cfgErr } = await admDb()
        .from('settings')
        .upsert(
          {
            id: true,
            whatsapp_client_mode: settings.whatsapp_client_mode,
            whatsapp_client_instance: settings.whatsapp_client_instance || '',
            whatsapp_team_instance: settings.whatsapp_team_instance || '',
            whatsapp_team_phone: normalizePhoneToDb(settings.whatsapp_team_phone || ''),
            openrouter_model: settings.openrouter_model || 'google/gemini-2.5-flash',
            asaas_environment: settings.asaas_environment || 'sandbox',
            feedback_whatsapp: normalizePhoneToDb(settings.feedback_whatsapp || ''),
            pix_charge_template: settings.pix_charge_template,
          },
          { onConflict: 'id' }
        );
      if (cfgErr) throw cfgErr;

      // 2. Salvar tabela de combos (UPSERT atômico para SSA e ENEM)
      const comboRows: Array<{
        modality_group: ModalityGroup;
        subject_id: string;
        min_subjects: 2 | 3 | 4;
        unit_monthly_price: number;
      }> = [];

      for (const group of ['SSA', 'ENEM'] as ModalityGroup[]) {
        for (const sub of subjects) {
          for (const tier of [2, 3, 4] as const) {
            const raw = getComboValue(group, sub.id, tier).replace(',', '.');
            const parsed = Number.parseFloat(raw);
            comboRows.push({
              modality_group: group,
              subject_id: sub.id,
              min_subjects: tier,
              unit_monthly_price: Number.isFinite(parsed) && parsed >= 0 ? parsed : 0,
            });
          }
        }
      }

      if (comboRows.length > 0) {
        const { error: comboErr } = await admDb()
          .from('combo_rules')
          .upsert(comboRows, { onConflict: 'modality_group,subject_id,min_subjects' });
        if (comboErr) throw comboErr;
      }

      // 3. Salvar segredos no backend (se preenchidos)
      if (openRouterKey.trim() || asaasKey.trim()) {
        const resp = await fetch('/api/settings/secrets', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session?.access_token || ''}`,
          },
          body: JSON.stringify({
            openrouter_api_key: openRouterKey.trim() || undefined,
            asaas_api_key: asaasKey.trim() || undefined,
          }),
        });
        if (resp.ok) {
          const st = await resp.json();
          setSecretsStatus({
            openrouter_configured: Boolean(st.openrouter_configured),
            asaas_configured: Boolean(st.asaas_configured),
          });
          setOpenRouterKey('');
          setAsaasKey('');
        }
      }

      setFeedback({ type: 'ok', text: 'Configurações e regras de combos salvas com sucesso!' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao salvar configurações.',
      });
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-[#5a6577] gap-2 text-sm">
        <Loader2 className="h-5 w-5 animate-spin text-[#012d63]" />
        Carregando configurações...
      </div>
    );
  }

  return (
    <form onSubmit={handleSaveAll} className="space-y-6">
      {/* 1. OpenRouter (IA) */}
      <section className="rounded-2xl border border-[#e5e9f0] bg-[#f6f7f9]/50 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#012d63]">
            <Sparkles className="h-4 w-4 text-[#eb5b29]" />
            API OpenRouter (Assistente IA)
          </div>
          {secretsStatus.openrouter_configured && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700">
              <ShieldCheck className="h-3 w-3" />
              Chave configurada
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
              Chave de API (OpenRouter)
            </label>
            <input
              type="password"
              value={openRouterKey}
              onChange={(e) => setOpenRouterKey(e.target.value)}
              placeholder={secretsStatus.openrouter_configured ? '•••••••••••• (mantida)' : 'sk-or-v1-...'}
              className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
              Modelo Padrão
            </label>
            <input
              type="text"
              value={settings.openrouter_model}
              onChange={(e) => setSettings({ ...settings, openrouter_model: e.target.value })}
              className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
            />
          </div>
        </div>
      </section>

      {/* 2. Evolution API — Duas instâncias */}
      <section className="rounded-2xl border border-[#e5e9f0] bg-[#f6f7f9]/50 p-4 space-y-4">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#012d63]">
          <MessageCircle className="h-4 w-4 text-[#eb5b29]" />
          Conexão WhatsApp (Evolution API)
        </div>

        {/* Instância Principal: Clientes / Cobranças */}
        <div className="space-y-2">
          <p className="text-xs font-semibold text-[#0f1f38]">
            1. Instância Principal <span className="text-[#5a6577] font-normal">(comunicação e cobranças com clientes)</span>
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setSettings({ ...settings, whatsapp_client_mode: 'crm_shared' })}
              className={`rounded-xl px-3 py-2 text-xs font-semibold border transition-all cursor-pointer ${
                settings.whatsapp_client_mode === 'crm_shared'
                  ? 'bg-[#012d63] text-white border-[#012d63]'
                  : 'bg-white text-[#5a6577] border-[#e5e9f0] hover:border-[#012d63]/30'
              }`}
            >
              Mesma Instância do CRM
            </button>
            <button
              type="button"
              onClick={() => setSettings({ ...settings, whatsapp_client_mode: 'custom' })}
              className={`rounded-xl px-3 py-2 text-xs font-semibold border transition-all cursor-pointer ${
                settings.whatsapp_client_mode === 'custom'
                  ? 'bg-[#012d63] text-white border-[#012d63]'
                  : 'bg-white text-[#5a6577] border-[#e5e9f0] hover:border-[#012d63]/30'
              }`}
            >
              Instância Própria
            </button>
          </div>

          {settings.whatsapp_client_mode === 'crm_shared' ? (
            <div className="rounded-xl bg-white border border-[#e5e9f0] px-3 py-2.5 text-xs text-[#5a6577] flex items-center justify-between">
              <span>
                Instância ativa no CRM:{' '}
                <strong className="text-[#012d63]">{crmWa?.instance_name || 'Não configurada'}</strong>
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                  crmWa?.status === 'connected'
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-amber-50 text-amber-700'
                }`}
              >
                {crmWa?.status || 'desconhecido'}
              </span>
            </div>
          ) : (
            <input
              type="text"
              value={settings.whatsapp_client_instance}
              onChange={(e) => setSettings({ ...settings, whatsapp_client_instance: e.target.value })}
              placeholder="Nome da instância Evolution para clientes"
              className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
            />
          )}
        </div>

        {/* Segunda Instância: Equipe -> Sistema */}
        <div className="pt-3 border-t border-[#e5e9f0] space-y-2">
          <p className="text-xs font-semibold text-[#0f1f38]">
            2. Instância Própria da Equipe{' '}
            <span className="text-[#5a6577] font-normal">(consultas internas ao sistema via WhatsApp)</span>
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              value={settings.whatsapp_team_instance}
              onChange={(e) => setSettings({ ...settings, whatsapp_team_instance: e.target.value })}
              placeholder="Nome da instância (ex: hp-adm-equipe)"
              className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
            />
            <input
              type="tel"
              value={formatPhoneMask(settings.whatsapp_team_phone || '')}
              onChange={(e) => setSettings({ ...settings, whatsapp_team_phone: e.target.value })}
              placeholder="Número conectado (81) 99999-9999"
              className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
            />
          </div>
        </div>
      </section>

      {/* 3. Asaas & Feedback Mário */}
      <section className="rounded-2xl border border-[#e5e9f0] bg-[#f6f7f9]/50 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#012d63]">
            <KeyRound className="h-4 w-4 text-[#eb5b29]" />
            Asaas (SSA) & Suporte
          </div>
          {secretsStatus.asaas_configured && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700">
              <ShieldCheck className="h-3 w-3" />
              Asaas ativo
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
              Ambiente Asaas
            </label>
            <select
              value={settings.asaas_environment}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  asaas_environment: e.target.value as 'sandbox' | 'production',
                })
              }
              className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
            >
              <option value="sandbox">Sandbox (Testes)</option>
              <option value="production">Produção</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
              Chave API Asaas
            </label>
            <input
              type="password"
              value={asaasKey}
              onChange={(e) => setAsaasKey(e.target.value)}
              placeholder={secretsStatus.asaas_configured ? '••••••••••••' : '$aact_...'}
              className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
              WhatsApp do Mário (Ideias)
            </label>
            <input
              type="tel"
              value={formatPhoneMask(settings.feedback_whatsapp || '')}
              onChange={(e) => setSettings({ ...settings, feedback_whatsapp: e.target.value })}
              placeholder="(81) 99999-9999"
              className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
            />
          </div>
        </div>
      </section>

      {/* 4. Regras de Combos (SSA | ENEM) */}
      <section className="rounded-2xl border border-[#e5e9f0] bg-white overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 bg-[#f6f7f9] border-b border-[#e5e9f0]">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#012d63]">
            <Table2 className="h-4 w-4 text-[#eb5b29]" />
            Regras de Combos (Valor Unitário Mensal)
          </div>

          <div className="inline-flex rounded-xl bg-white p-0.5 border border-[#e5e9f0]">
            {(['SSA', 'ENEM'] as ModalityGroup[]).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveComboTab(tab)}
                className={`rounded-lg px-3.5 py-1 text-xs font-bold transition-all cursor-pointer ${
                  activeComboTab === tab
                    ? 'bg-[#012d63] text-white shadow-2xs'
                    : 'text-[#5a6577] hover:text-[#012d63]'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#e5e9f0] text-[11px] font-bold uppercase tracking-wider text-[#5a6577] bg-[#f6f7f9]/40">
                <th className="px-4 py-2.5">Disciplina ({activeComboTab})</th>
                <th className="px-3 py-2.5">2 Matérias</th>
                <th className="px-3 py-2.5">3 Matérias</th>
                <th className="px-3 py-2.5">4+ Matérias</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e5e9f0]">
              {subjects.map((sub) => (
                <tr key={sub.id} className="hover:bg-[#f6f7f9]/40">
                  <td className="px-4 py-2.5 text-sm font-semibold text-[#0f1f38]">
                    <span className="inline-flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: sub.color }}
                      />
                      {sub.name}
                    </span>
                  </td>
                  {([2, 3, 4] as const).map((tier) => (
                    <td key={tier} className="px-3 py-2">
                      <div className="relative">
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-[#8a94a6]">
                          R$
                        </span>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={getComboValue(activeComboTab, sub.id, tier)}
                          onChange={(e) => setComboValue(activeComboTab, sub.id, tier, e.target.value)}
                          className="w-28 rounded-lg border border-[#e5e9f0] bg-[#f6f7f9] pl-8 pr-2 py-1.5 text-xs font-semibold text-[#0f1f38] focus:border-[#012d63] focus:bg-white focus:outline-none"
                        />
                      </div>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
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

      <button
        type="submit"
        disabled={saving}
        className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#eb5b29] hover:bg-[#d44d1f] text-white font-semibold py-3 text-sm shadow-md shadow-[#eb5b29]/20 disabled:opacity-60 transition-all cursor-pointer"
      >
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
        Salvar Configurações
      </button>
    </form>
  );
}
