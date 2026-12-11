import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  BookOpen,
  BookText,
  Calendar,
  CheckCircle2,
  CreditCard,
  Eye,
  EyeOff,
  FileText,
  Loader2,
  Mail,
  MessageCircle,
  Plus,
  Save,
  Send,
  ShieldCheck,
  Sparkles,
  Table2,
  Trash2,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { admDb, crmDb, supabase } from '../services/supabaseClient';
import type {
  AdmSettings,
  ChurnReason,
  ComboRule,
  CrmWhatsAppSettings,
  ModalityGroup,
  PaymentGatewayProvider,
  ProgramCourse,
  ReceiverType,
  Subject,
  UserProfile,
} from '../types/database.types';
import { formatPhoneMask, normalizePhoneToDb } from '../utils/format';
import { DEFAULT_SSA_CONTRACT_TEMPLATE } from '../utils/contractTemplates';

export interface SettingsViewProps {
  onDirtyChange?: (dirty: boolean) => void;
  registerSaveHandler?: (fn: (() => Promise<boolean>) | null) => void;
}

const DEFAULT_SETTINGS: AdmSettings = {
  id: true,
  whatsapp_client_mode: 'crm_shared',
  whatsapp_client_instance: '',
  whatsapp_team_instance: '',
  whatsapp_team_phone: '',
  whatsapp_team_status: 'disconnected',
  openrouter_model: 'google/gemini-2.5-flash',
  agent_rules: '',
  ssa_contract_path: null,
  ssa_contract_name: null,
  ssa_contract_template: DEFAULT_SSA_CONTRACT_TEMPLATE,
  smtp_provider: 'hostinger',
  smtp_host: 'smtp.hostinger.com',
  smtp_port: 465,
  smtp_secure: true,
  smtp_user: '',
  smtp_from_name: 'HP Academy',
  asaas_environment: 'sandbox',
  payment_gateway_default: 'asaas',
  pagbank_environment: 'sandbox',
  default_private_lesson_price: 150,
  default_late_fee: 100,
  default_academic_year: 2027,
  feedback_whatsapp: '',
  pix_charge_template:
    'Olá {{nome_resp_financeiro}}! Segue o Pix da mensalidade referente a {{referencia}} no valor de {{valor}}. Você pode escanear o QR Code ou usar o código Pix Copia e Cola abaixo.',
  updated_at: '',
};

const FALLBACK_PROGRAM_COURSES: ProgramCourse[] = [
  {
    code: 'ENEM',
    name: 'ENEM',
    short_name: 'ENEM',
    billing_group: 'ENEM',
    receiver_type: 'teacher',
    consolidate_billing: false,
    has_combo_rules: true,
    color: '#eb5b29',
    position: 1,
    active: true,
  },
  {
    code: 'SSA_1',
    name: 'SSA 1',
    short_name: 'SSA 1',
    billing_group: 'SSA',
    receiver_type: 'hp',
    consolidate_billing: true,
    has_combo_rules: true,
    color: '#012d63',
    position: 2,
    active: true,
  },
  {
    code: 'SSA_2',
    name: 'SSA 2',
    short_name: 'SSA 2',
    billing_group: 'SSA',
    receiver_type: 'hp',
    consolidate_billing: true,
    has_combo_rules: true,
    color: '#0a4388',
    position: 3,
    active: true,
  },
  {
    code: 'SSA_3',
    name: 'SSA 3',
    short_name: 'SSA 3',
    billing_group: 'SSA',
    receiver_type: 'hp',
    consolidate_billing: true,
    has_combo_rules: true,
    color: '#1459ad',
    position: 4,
    active: true,
  },
];

const SMTP_PRESETS: Record<
  string,
  { label: string; host: string; port: number; secure: boolean; hint: string }
> = {
  hostinger: {
    label: 'Hostinger',
    host: 'smtp.hostinger.com',
    port: 465,
    secure: true,
    hint: 'Use seu e-mail @hpacademy.com.br e a senha normal da conta.',
  },
  google: {
    label: 'Google Workspace / Gmail',
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    hint: 'Use uma "Senha de App" gerada em myaccount.google.com/apppasswords.',
  },
  titan: {
    label: 'Titan Email',
    host: 'smtp.titan.email',
    port: 465,
    secure: true,
    hint: 'Use seu e-mail e a senha da conta Titan.',
  },
  zoho: {
    label: 'Zoho Mail',
    host: 'smtp.zoho.com',
    port: 465,
    secure: true,
    hint: 'Use seu e-mail Zoho e senha de aplicativo.',
  },
  custom: {
    label: 'Outro Servidor SMTP',
    host: '',
    port: 465,
    secure: true,
    hint: 'Informe manualmente o servidor SMTP e porta fornecidos pelo seu provedor.',
  },
};

const CONTRACT_VARS = [
  '{{nome_aluno}}',
  '{{matricula}}',
  '{{nome_responsavel}}',
  '{{cpf_responsavel}}',
  '{{email_responsavel}}',
  '{{cursos_turmas}}',
  '{{valor_mensal}}',
  '{{dia_vencimento}}',
  '{{ano_letivo}}',
  '{{data_hoje}}',
];

function slugifyCourseCode(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);
}

export function SettingsView({ onDirtyChange, registerSaveHandler }: SettingsViewProps) {
  const { session, user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [settings, setSettings] = useState<AdmSettings>(DEFAULT_SETTINGS);
  const [crmWa, setCrmWa] = useState<CrmWhatsAppSettings | null>(null);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [courseRows, setCourseRows] = useState<
    Array<{ id: string; subject_id: string; modality: string }>
  >([]);
  const [activeClassCourseIds, setActiveClassCourseIds] = useState<Set<string>>(new Set());
  const [comboMap, setComboMap] = useState<Record<string, string>>({});
  const [activeComboTab, setActiveComboTab] = useState<ModalityGroup>('SSA');

  // Cursos Dinâmicos (adm.program_courses)
  const [programCourses, setProgramCourses] = useState<ProgramCourse[]>([]);
  const [newCourseName, setNewCourseName] = useState('');
  const [newCourseShort, setNewCourseShort] = useState('');
  const [newCourseReceiver, setNewCourseReceiver] = useState<ReceiverType>('teacher');
  const [newCourseConsolidate, setNewCourseConsolidate] = useState(false);
  const [newCourseHasCombos, setNewCourseHasCombos] = useState(true);
  const [newCourseColor, setNewCourseColor] = useState('#012d63');
  const [addingCourse, setAddingCourse] = useState(false);
  const [courseFeedback, setCourseFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  // Motivos de Churn (adm.churn_reasons)
  const [churnReasons, setChurnReasons] = useState<ChurnReason[]>([]);
  const [newChurnReason, setNewChurnReason] = useState('');
  const [addingChurnReason, setAddingChurnReason] = useState(false);

  // Upload Contrato SSA (PDF único)
  const [uploadingSsaContract, setUploadingSsaContract] = useState(false);

  // Gestão de Usuários da Equipe (Telefone + Senha)
  const [teamUsers, setTeamUsers] = useState<UserProfile[]>([]);
  const [newUserName, setNewUserName] = useState('');
  const [newUserPhone, setNewUserPhone] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserRole, setNewUserRole] = useState('atendente');
  const [showNewUserPw, setShowNewUserPw] = useState(false);
  const [creatingUser, setCreatingUser] = useState(false);
  const [userFeedback, setUserFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  // Segredos (enviados apenas para /api/settings/secrets — nunca lidos do banco no browser)
  const [openRouterKey, setOpenRouterKey] = useState('');
  const [asaasKey, setAsaasKey] = useState('');
  const [pagbankToken, setPagbankToken] = useState('');
  const [smtpPassword, setSmtpPassword] = useState('');
  const [showSmtpPw, setShowSmtpPw] = useState(false);
  const [testingSmtp, setTestingSmtp] = useState(false);
  const [smtpFeedback, setSmtpFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [secretsStatus, setSecretsStatus] = useState<{
    openrouter_configured: boolean;
    asaas_configured: boolean;
    pagbank_configured: boolean;
    smtp_configured: boolean;
  }>({
    openrouter_configured: false,
    asaas_configured: false,
    pagbank_configured: false,
    smtp_configured: false,
  });

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  function markDirty() {
    setDirty(true);
  }

  function patchSettings(partial: Partial<AdmSettings>) {
    setSettings((prev) => ({ ...prev, ...partial }));
    markDirty();
  }

  useEffect(() => {
    let active = true;

    async function loadAll() {
      setLoading(true);
      try {
        const [cfgRes, crmWaRes, subRes, comboRes, pcRes, churnRes, crsRes, clsRes] =
          await Promise.all([
            admDb().from('settings').select('*').eq('id', true).maybeSingle(),
            crmDb()
              .from('whatsapp_settings')
              .select('instance_name, phone, status')
              .eq('id', true)
              .maybeSingle(),
            admDb().from('subjects').select('*').eq('active', true).order('position'),
            admDb().from('combo_rules').select('*'),
            admDb().from('program_courses').select('*').eq('active', true).order('position'),
            admDb().from('churn_reasons').select('*').eq('active', true).order('position'),
            admDb().from('courses').select('id, subject_id, modality').eq('active', true),
            admDb().from('classes').select('course_id').eq('active', true),
          ]);

        if (!active) return;

        if (cfgRes.data) {
          setSettings({ ...DEFAULT_SETTINGS, ...(cfgRes.data as AdmSettings) });
        } else {
          setSettings(DEFAULT_SETTINGS);
        }
        if (crmWaRes.data) setCrmWa(crmWaRes.data as CrmWhatsAppSettings);
        if (subRes.data) setSubjects(subRes.data as Subject[]);
        setCourseRows(
          (crsRes.data ?? []) as Array<{ id: string; subject_id: string; modality: string }>
        );
        setActiveClassCourseIds(
          new Set(((clsRes.data ?? []) as Array<{ course_id: string }>).map((c) => c.course_id))
        );

        const loadedCourses =
          pcRes.data && pcRes.data.length > 0
            ? (pcRes.data as ProgramCourse[])
            : FALLBACK_PROGRAM_COURSES;
        setProgramCourses(loadedCourses);

        if (churnRes.data) {
          setChurnReasons(churnRes.data as ChurnReason[]);
        }

        const nextMap: Record<string, string> = {};
        for (const r of (comboRes.data ?? []) as ComboRule[]) {
          nextMap[`${r.modality_group}:${r.subject_id}:${r.min_subjects}`] = String(
            Number(r.unit_monthly_price).toFixed(2)
          );
        }
        setComboMap(nextMap);

        try {
          const [secResp, usrResp] = await Promise.all([
            fetch('/api/settings/secrets', {
              headers: { Authorization: `Bearer ${session?.access_token || ''}` },
            }),
            fetch('/api/admin/users', {
              headers: { Authorization: `Bearer ${session?.access_token || ''}` },
            }),
          ]);
          if (secResp.ok) {
            const st = await secResp.json();
            if (active) {
              setSecretsStatus({
                openrouter_configured: Boolean(st.openrouter_configured),
                asaas_configured: Boolean(st.asaas_configured),
                pagbank_configured: Boolean(st.pagbank_configured),
                smtp_configured: Boolean(st.smtp_configured),
              });
            }
          }
          if (usrResp.ok) {
            const uData = await usrResp.json();
            if (active) setTeamUsers((uData.users ?? []) as UserProfile[]);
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
        if (active) {
          setLoading(false);
          setDirty(false);
        }
      }
    }

    loadAll();
    return () => {
      active = false;
    };
  }, [session?.access_token]);

  // Grupos de combo dinâmicos baseados nos cursos ativos com has_combo_rules = true
  const comboGroups = useMemo(() => {
    const groups: Array<{ group: string; label: string }> = [];
    const seen = new Set<string>();
    for (const pc of programCourses) {
      if (!pc.has_combo_rules) continue;
      if (seen.has(pc.billing_group)) continue;
      seen.add(pc.billing_group);
      groups.push({
        group: pc.billing_group,
        label: pc.billing_group === 'SSA' ? 'SSA' : pc.short_name || pc.name,
      });
    }
    if (groups.length === 0) {
      return [
        { group: 'SSA', label: 'SSA' },
        { group: 'ENEM', label: 'ENEM' },
      ];
    }
    return groups;
  }, [programCourses]);

  useEffect(() => {
    if (!comboGroups.some((g) => g.group === activeComboTab) && comboGroups.length > 0) {
      setActiveComboTab(comboGroups[0].group);
    }
  }, [comboGroups, activeComboTab]);

  // Filtra automaticamente apenas as matérias que possuem ao menos 1 turma ativa naquele curso/grupo
  const subjectsByComboGroup = useMemo(() => {
    const map: Record<string, Subject[]> = {};
    for (const { group } of comboGroups) {
      const groupCourseCodes = new Set(
        programCourses.filter((pc) => pc.billing_group === group).map((pc) => pc.code)
      );
      const validSubjectIds = new Set<string>();
      for (const cr of courseRows) {
        if (!groupCourseCodes.has(cr.modality)) continue;
        if (activeClassCourseIds.has(cr.id)) {
          validSubjectIds.add(cr.subject_id);
        }
      }
      map[group] = subjects.filter((s) => validSubjectIds.has(s.id));
    }
    return map;
  }, [comboGroups, programCourses, courseRows, activeClassCourseIds, subjects]);

  const activeComboSubjects = subjectsByComboGroup[activeComboTab] ?? [];

  function getComboValue(group: ModalityGroup, subjectId: string, tier: 2 | 3 | 4) {
    return comboMap[`${group}:${subjectId}:${tier}`] ?? '0.00';
  }

  function setComboValue(group: ModalityGroup, subjectId: string, tier: 2 | 3 | 4, value: string) {
    setComboMap((prev) => ({
      ...prev,
      [`${group}:${subjectId}:${tier}`]: value,
    }));
    markDirty();
  }

  async function handleAddProgramCourse() {
    const name = newCourseName.trim();
    if (!name) return;
    const shortName = newCourseShort.trim() || name.slice(0, 12);
    const code = slugifyCourseCode(shortName || name);
    if (!code) return;

    setAddingCourse(true);
    setCourseFeedback(null);
    try {
      const payload = {
        code,
        name,
        short_name: shortName,
        billing_group: code,
        receiver_type: newCourseReceiver,
        consolidate_billing: newCourseConsolidate,
        has_combo_rules: newCourseHasCombos,
        color: newCourseColor,
        position: programCourses.length + 1,
        active: true,
      };
      const { data, error } = await admDb()
        .from('program_courses')
        .upsert(payload, { onConflict: 'code' })
        .select('*')
        .single();
      if (error) throw error;

      setProgramCourses((prev) => {
        const filtered = prev.filter((c) => c.code !== data.code);
        return [...filtered, data as ProgramCourse].sort((a, b) => a.position - b.position);
      });
      setNewCourseName('');
      setNewCourseShort('');
      setNewCourseReceiver('teacher');
      setNewCourseConsolidate(false);
      setNewCourseHasCombos(true);
      setCourseFeedback({
        type: 'ok',
        text: `Curso "${name}" criado! Ele já aparece em Matérias/Turmas, Matrícula e Regras de Combos.`,
      });
    } catch (err) {
      setCourseFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao criar curso.',
      });
    } finally {
      setAddingCourse(false);
    }
  }

  async function handleDeleteProgramCourse(course: ProgramCourse) {
    setCourseFeedback(null);
    // Verifica se há matrículas vinculadas a essa modalidade
    const { count } = await admDb()
      .from('enrollments')
      .select('id', { count: 'exact', head: true })
      .eq('modality', course.code);

    if ((count ?? 0) > 0) {
      if (
        !window.confirm(
          `O curso "${course.name}" possui ${count} matrícula(s) no histórico. Deseja arquivá-lo (ocultar para novas turmas mantendo o histórico)?`
        )
      ) {
        return;
      }
      const { error } = await admDb()
        .from('program_courses')
        .update({ active: false })
        .eq('code', course.code);
      if (error) {
        setCourseFeedback({ type: 'err', text: error.message });
        return;
      }
      setProgramCourses((prev) => prev.filter((c) => c.code !== course.code));
      setCourseFeedback({ type: 'ok', text: `Curso "${course.name}" arquivado com segurança.` });
      return;
    }

    if (!window.confirm(`Remover definitivamente o curso "${course.name}"?`)) return;
    // Remove cruzamentos sem matrículas antes de remover o curso
    await admDb().from('courses').delete().eq('modality', course.code);
    await admDb().from('combo_rules').delete().eq('modality_group', course.billing_group);
    const { error } = await admDb().from('program_courses').delete().eq('code', course.code);
    if (error) {
      setCourseFeedback({ type: 'err', text: error.message });
      return;
    }
    setProgramCourses((prev) => prev.filter((c) => c.code !== course.code));
    setCourseFeedback({ type: 'ok', text: `Curso "${course.name}" removido.` });
  }

  async function handleAddChurnReason() {
    const name = newChurnReason.trim();
    if (!name) return;
    setAddingChurnReason(true);
    try {
      const { data, error } = await admDb()
        .from('churn_reasons')
        .insert({ name, position: churnReasons.length + 1, active: true })
        .select('*')
        .single();
      if (error) throw error;
      setChurnReasons((prev) => [...prev, data as ChurnReason]);
      setNewChurnReason('');
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao adicionar motivo de cancelamento.',
      });
    } finally {
      setAddingChurnReason(false);
    }
  }

  async function handleRemoveChurnReason(reason: ChurnReason) {
    if (!window.confirm(`Desativar o motivo "${reason.name}"?`)) return;
    const { error } = await admDb()
      .from('churn_reasons')
      .update({ active: false })
      .eq('id', reason.id);
    if (!error) {
      setChurnReasons((prev) => prev.filter((r) => r.id !== reason.id));
    }
  }

  async function handleUploadSsaContract(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingSsaContract(true);
    setFeedback(null);
    try {
      const storagePath = `contracts/ssa/contrato-ssa-${Date.now()}.pdf`;
      const { error: upErr } = await supabase.storage
        .from('adm-media')
        .upload(storagePath, file, { upsert: true, contentType: 'application/pdf' });
      if (upErr) throw upErr;

      const { error: dbErr } = await admDb()
        .from('settings')
        .upsert(
          {
            id: true,
            ssa_contract_path: storagePath,
            ssa_contract_name: file.name,
          },
          { onConflict: 'id' }
        );
      if (dbErr) throw dbErr;

      setSettings((prev) => ({
        ...prev,
        ssa_contract_path: storagePath,
        ssa_contract_name: file.name,
      }));
      setFeedback({ type: 'ok', text: `Contrato SSA "${file.name}" anexado com sucesso!` });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao enviar contrato SSA.',
      });
    } finally {
      setUploadingSsaContract(false);
      e.target.value = '';
    }
  }

  async function handleCreateUser() {
    if (!newUserName.trim() || !newUserPhone.trim() || !newUserPassword.trim()) return;
    setCreatingUser(true);
    setUserFeedback(null);
    try {
      const resp = await fetch('/api/admin/users', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`,
        },
        body: JSON.stringify({
          full_name: newUserName.trim(),
          phone: newUserPhone,
          password: newUserPassword,
          role: newUserRole,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || 'Erro ao cadastrar usuário.');

      if (data.user) {
        setTeamUsers((prev) =>
          [...prev, data.user as UserProfile].sort((a, b) => a.full_name.localeCompare(b.full_name))
        );
      }
      setNewUserName('');
      setNewUserPhone('');
      setNewUserPassword('');
      setUserFeedback({
        type: 'ok',
        text: 'Usuário cadastrado! Já pode acessar o ADM e o CRM com telefone e senha.',
      });
    } catch (err) {
      setUserFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao criar usuário.',
      });
    } finally {
      setCreatingUser(false);
    }
  }

  async function handleDeleteUser(targetId: string, targetName: string) {
    if (!window.confirm(`Remover o acesso de "${targetName}"?`)) return;
    setUserFeedback(null);
    const resp = await fetch(`/api/admin/users/${encodeURIComponent(targetId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${session?.access_token || ''}` },
    });
    if (resp.ok) {
      setTeamUsers((prev) => prev.filter((u) => u.id !== targetId));
      setUserFeedback({ type: 'ok', text: `Usuário "${targetName}" removido.` });
    } else {
      const data = await resp.json().catch(() => ({}));
      setUserFeedback({ type: 'err', text: data.error || 'Não foi possível remover o usuário.' });
    }
  }

  async function persistAll(): Promise<boolean> {
    if (!settings) return false;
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
            agent_rules: settings.agent_rules || '',
            asaas_environment: settings.asaas_environment || 'sandbox',
            payment_gateway_default: settings.payment_gateway_default || 'asaas',
            pagbank_environment: settings.pagbank_environment || 'sandbox',
            default_private_lesson_price: Number(settings.default_private_lesson_price ?? 150),
            default_late_fee: Number(settings.default_late_fee ?? 100),
            default_academic_year: Number(settings.default_academic_year ?? 2027),
            feedback_whatsapp: normalizePhoneToDb(settings.feedback_whatsapp || ''),
            pix_charge_template: settings.pix_charge_template,
            ssa_contract_template: settings.ssa_contract_template || '',
            smtp_provider: settings.smtp_provider || 'hostinger',
            smtp_host: settings.smtp_host || '',
            smtp_port: Number(settings.smtp_port || 465),
            smtp_secure: settings.smtp_secure ?? true,
            smtp_user: settings.smtp_user || '',
            smtp_from_name: settings.smtp_from_name || 'HP Academy',
          },
          { onConflict: 'id' }
        );
      if (cfgErr) throw cfgErr;

      // 2. Salvar tabela de combos (UPSERT atômico para todos os grupos dinâmicos)
      const comboRows: Array<{
        modality_group: ModalityGroup;
        subject_id: string;
        min_subjects: 2 | 3 | 4;
        unit_monthly_price: number;
      }> = [];

      for (const { group } of comboGroups) {
        const groupSubjects = subjectsByComboGroup[group] ?? [];
        for (const sub of groupSubjects) {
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
      if (openRouterKey.trim() || asaasKey.trim() || pagbankToken.trim() || smtpPassword.trim()) {
        const resp = await fetch('/api/settings/secrets', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session?.access_token || ''}`,
          },
          body: JSON.stringify({
            openrouter_api_key: openRouterKey.trim() || undefined,
            asaas_api_key: asaasKey.trim() || undefined,
            pagbank_token: pagbankToken.trim() || undefined,
            smtp_password: smtpPassword.trim() || undefined,
          }),
        });
        if (resp.ok) {
          const st = await resp.json();
          setSecretsStatus({
            openrouter_configured: Boolean(st.openrouter_configured),
            asaas_configured: Boolean(st.asaas_configured),
            pagbank_configured: Boolean(st.pagbank_configured),
            smtp_configured: Boolean(st.smtp_configured),
          });
          setOpenRouterKey('');
          setAsaasKey('');
          setPagbankToken('');
          setSmtpPassword('');
        }
      }

      setDirty(false);
      setFeedback({ type: 'ok', text: 'Configurações e regras de combos salvas com sucesso!' });
      return true;
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao salvar configurações.',
      });
      return false;
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    registerSaveHandler?.(persistAll);
    return () => registerSaveHandler?.(null);
  });

  async function handleTestSmtp() {
    setTestingSmtp(true);
    setSmtpFeedback(null);
    try {
      const resp = await fetch('/api/settings/smtp-test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`,
        },
        body: JSON.stringify({
          smtp_host: settings.smtp_host,
          smtp_port: settings.smtp_port,
          smtp_secure: settings.smtp_secure,
          smtp_user: settings.smtp_user,
          smtp_from_name: settings.smtp_from_name,
          smtp_password: smtpPassword.trim() || undefined,
          testTo: settings.smtp_user,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || 'Falha ao conectar ao servidor de e-mail.');
      setSmtpFeedback({ type: 'ok', text: data.message || 'Conexão SMTP validada com sucesso!' });
    } catch (err) {
      setSmtpFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao testar SMTP.',
      });
    } finally {
      setTestingSmtp(false);
    }
  }

  async function handleSaveAll(e: FormEvent) {
    e.preventDefault();
    await persistAll();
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
    <form onSubmit={handleSaveAll} className="space-y-5">
      {/* 1. Cursos Dinâmicos */}
      <section className="hp-card overflow-hidden">
        <div className="hp-card-header">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#012d63]">
            <BookOpen className="h-4 w-4 text-[#eb5b29]" />
            Cursos / Programas Ativos
          </div>
          <span className="text-[11px] font-medium text-[#5a6577]">
            Gerencia abas de turmas, matrícula e combos
          </span>
        </div>

        <div className="p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {programCourses.map((pc) => (
              <div
                key={pc.code}
                className="flex items-center justify-between gap-2 rounded-xl border border-[#d8e0ec] bg-[#f6f7f9] px-3 py-2"
              >
                <div className="min-w-0 flex items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: pc.color }}
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#012d63] truncate">
                      {pc.name}{' '}
                      <span className="text-[10px] font-semibold text-[#5a6577]">
                        ({pc.short_name})
                      </span>
                    </p>
                    <p className="text-[10px] text-[#5a6577]">
                      {pc.receiver_type === 'hp' ? 'Caixa HP' : 'Pix Professor'}
                      {pc.consolidate_billing ? ' • Cobrança consolidada' : ' • Por matéria'}
                      {pc.has_combo_rules ? ' • Com combos' : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteProgramCourse(pc)}
                  title="Remover ou arquivar curso"
                  className="p-1.5 rounded-lg text-[#8a94a6] hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>

          {/* Adicionar novo curso independente (ex: Universidades Paulistas) */}
          <div className="pt-3 border-t border-[#e5e9f0] space-y-2.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#5a6577]">
              Adicionar Novo Curso Independente
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <input
                type="text"
                value={newCourseName}
                onChange={(e) => setNewCourseName(e.target.value)}
                placeholder="Nome (ex: Universidades Paulistas)"
                className="sm:col-span-2 rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
              <input
                type="text"
                value={newCourseShort}
                onChange={(e) => setNewCourseShort(e.target.value)}
                placeholder="Sigla (ex: UP)"
                className="rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
              <select
                value={newCourseReceiver}
                onChange={(e) => setNewCourseReceiver(e.target.value as ReceiverType)}
                className="rounded-xl border border-[#d0d9e6] bg-white px-2.5 py-2 text-xs font-semibold text-[#012d63] focus:border-[#012d63] focus:outline-none"
              >
                <option value="teacher">Pix Professor</option>
                <option value="hp">Caixa HP (Gateway)</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-4 text-xs text-[#5a6577]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newCourseHasCombos}
                    onChange={(e) => setNewCourseHasCombos(e.target.checked)}
                    className="rounded border-[#d0d9e6] text-[#012d63]"
                  />
                  Aba própria de Combos
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newCourseConsolidate}
                    onChange={(e) => setNewCourseConsolidate(e.target.checked)}
                    className="rounded border-[#d0d9e6] text-[#012d63]"
                  />
                  Cobrança consolidada (estilo SSA)
                </label>
                <label className="inline-flex items-center gap-1.5">
                  Cor:
                  <input
                    type="color"
                    value={newCourseColor}
                    onChange={(e) => setNewCourseColor(e.target.value)}
                    className="h-6 w-8 rounded border border-[#d0d9e6] cursor-pointer"
                  />
                </label>
              </div>
              <button
                type="button"
                disabled={addingCourse || !newCourseName.trim()}
                onClick={handleAddProgramCourse}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#012d63] hover:bg-[#001f47] disabled:opacity-40 text-white px-3.5 py-2 text-xs font-bold cursor-pointer transition-colors"
              >
                {addingCourse ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
                Adicionar Curso
              </button>
            </div>

            {courseFeedback && (
              <div
                className={`rounded-xl px-3 py-2 text-xs font-medium ${
                  courseFeedback.type === 'ok'
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-red-50 text-red-700 border border-red-200'
                }`}
              >
                {courseFeedback.text}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 1.5 Ano Letivo Padrão (Campanha de Matrículas & Financeiro) */}
      <section className="hp-card overflow-hidden">
        <div className="hp-card-header flex-wrap gap-2">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#012d63]">
            <Calendar className="h-4 w-4 text-[#eb5b29]" />
            Ano Letivo Padrão (Novas Matrículas e Cobranças)
          </div>
          <span className="rounded-full bg-[#012d63]/8 px-2.5 py-0.5 text-[10px] font-bold text-[#012d63]">
            Padrão atual: {settings.default_academic_year ?? 2027}
          </span>
        </div>
        <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-[#5a6577] leading-relaxed">
            Define o <strong className="text-[#012d63]">Ano Letivo</strong> que vem pré-selecionado
            ao cadastrar novos alunos (separado da data real em que a matrícula é fechada). Ex.: em
            dezembro de 2026, deixe em <strong>2027</strong> para gerar todas as parcelas de 2027
            (MAT + FEV a DEZ).
          </p>
          <div className="flex items-center gap-2 shrink-0">
            <select
              value={settings.default_academic_year ?? 2027}
              onChange={(e) =>
                setSettings((prev) => ({
                  ...prev,
                  default_academic_year: Number(e.target.value),
                }))
              }
              className="rounded-xl border border-[#d0d9e6] bg-white px-3.5 py-2 text-sm font-extrabold text-[#012d63]"
            >
              {[2025, 2026, 2027, 2028, 2029].map((yr) => (
                <option key={yr} value={yr}>
                  Ano Letivo {yr}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveAll}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#012d63] hover:bg-[#001f47] disabled:opacity-50 text-white px-4 py-2 text-xs font-bold cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              Salvar
            </button>
          </div>
        </div>
      </section>

      {/* 2. Regras de Combos (Abas Dinâmicas) */}
      <section className="hp-card overflow-hidden">
        <div className="hp-card-header flex-wrap gap-2">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#012d63]">
            <Table2 className="h-4 w-4 text-[#eb5b29]" />
            Regras de Combos (Valor Unitário Mensal)
          </div>

          <div className="inline-flex flex-wrap rounded-xl bg-[#f6f7f9] p-0.5 border border-[#d0d9e6]">
            {comboGroups.map((tab) => (
              <button
                key={tab.group}
                type="button"
                onClick={() => setActiveComboTab(tab.group)}
                className={`rounded-lg px-3 py-1 text-xs font-bold transition-colors cursor-pointer ${
                  activeComboTab === tab.group
                    ? 'bg-[#012d63] text-white'
                    : 'text-[#5a6577] hover:text-[#012d63]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#e5e9f0] text-[11px] font-bold uppercase tracking-wider text-[#5a6577] bg-[#f6f7f9]/70">
                <th className="px-4 py-2.5">Disciplina ({activeComboTab})</th>
                <th className="px-3 py-2.5">2 Matérias</th>
                <th className="px-3 py-2.5">3 Matérias</th>
                <th className="px-3 py-2.5">4+ Matérias</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e5e9f0]">
              {activeComboSubjects.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-xs text-[#8a94a6]">
                    Nenhuma matéria possui turma ativa cadastrada em{' '}
                    <strong className="text-[#012d63]">{activeComboTab}</strong> ainda. Cadastre as
                    turmas em <em>Matérias e Turmas</em> para liberar os combos deste curso.
                  </td>
                </tr>
              ) : (
                activeComboSubjects.map((sub) => (
                  <tr key={sub.id} className="hover:bg-[#f6f7f9]/50">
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
                            onChange={(e) =>
                              setComboValue(activeComboTab, sub.id, tier, e.target.value)
                            }
                            className="w-28 rounded-lg border border-[#d0d9e6] bg-[#f6f7f9] pl-8 pr-2 py-1.5 text-xs font-semibold text-[#0f1f38] focus:border-[#012d63] focus:bg-white focus:outline-none"
                          />
                        </div>
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-3 bg-[#f6f7f9] border-t border-[#e5e9f0] flex justify-end">
          <button
            type="button"
            disabled={saving}
            onClick={() => persistAll()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#012d63] hover:bg-[#001f47] disabled:opacity-50 text-white px-4 py-2 text-xs font-bold transition-colors cursor-pointer"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Salvar Combos
          </button>
        </div>
      </section>

      {/* 3. Gateways de Pagamento (Asaas + PagBank) & Parâmetros Financeiros */}
      <section className="hp-card overflow-hidden">
        <div className="hp-card-header flex-wrap gap-2">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#012d63]">
            <CreditCard className="h-4 w-4 text-[#eb5b29]" />
            Gateways de Pagamento (Caixa HP) & Suporte
          </div>

          <div className="flex items-center gap-1.5">
            {secretsStatus.asaas_configured && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                <ShieldCheck className="h-3 w-3" />
                Asaas
              </span>
            )}
            {secretsStatus.pagbank_configured && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                <ShieldCheck className="h-3 w-3" />
                PagBank
              </span>
            )}
          </div>
        </div>

        <div className="p-4 space-y-4">
          {/* Seletor de Gateway Padrão */}
          <div className="space-y-1.5">
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577]">
              Gateway Padrão Ativo (Link de Pagamento SSA / Caixa HP)
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(['asaas', 'pagbank'] as PaymentGatewayProvider[]).map((gw) => {
                const selected = (settings.payment_gateway_default || 'asaas') === gw;
                return (
                  <button
                    key={gw}
                    type="button"
                    onClick={() => patchSettings({ payment_gateway_default: gw })}
                    className={`rounded-xl px-3 py-2.5 text-xs font-bold border transition-colors cursor-pointer flex items-center justify-center gap-2 ${
                      selected
                        ? 'bg-[#012d63] text-white border-[#012d63]'
                        : 'bg-[#f6f7f9] text-[#5a6577] border-[#d0d9e6] hover:border-[#012d63]/40'
                    }`}
                  >
                    <span>{gw === 'asaas' ? 'Asaas' : 'PagBank (Link de Checkout)'}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Asaas */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#e5e9f0]">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                Ambiente Asaas
              </label>
              <select
                value={settings.asaas_environment}
                onChange={(e) =>
                  patchSettings({
                    asaas_environment: e.target.value as 'sandbox' | 'production',
                  })
                }
                className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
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
                onChange={(e) => {
                  setAsaasKey(e.target.value);
                  markDirty();
                }}
                placeholder={secretsStatus.asaas_configured ? '•••••••••••• (mantida)' : '$aact_...'}
                className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
            </div>
          </div>

          {/* PagBank */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#e5e9f0]">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                Ambiente PagBank
              </label>
              <select
                value={settings.pagbank_environment || 'sandbox'}
                onChange={(e) =>
                  patchSettings({
                    pagbank_environment: e.target.value as 'sandbox' | 'production',
                  })
                }
                className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              >
                <option value="sandbox">Sandbox (Testes)</option>
                <option value="production">Produção</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                Token PagBank (Bearer)
              </label>
              <input
                type="password"
                value={pagbankToken}
                onChange={(e) => {
                  setPagbankToken(e.target.value);
                  markDirty();
                }}
                placeholder={
                  secretsStatus.pagbank_configured
                    ? '•••••••••••• (mantido)'
                    : 'Cole o token quando criar sua conta PagBank'
                }
                className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
            </div>
          </div>

          {/* Preço padrão Aula Particular, Acréscimo após vencimento & WhatsApp do Mário */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-[#e5e9f0]">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                Valor Aula Particular (R$)
              </label>
              <input
                type="number"
                step="5"
                min="0"
                value={settings.default_private_lesson_price ?? 150}
                onChange={(e) =>
                  patchSettings({
                    default_private_lesson_price: Number.parseFloat(e.target.value) || 0,
                  })
                }
                className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                Acréscimo Pós-Venc. (R$)
              </label>
              <input
                type="number"
                step="10"
                min="0"
                value={settings.default_late_fee ?? 100}
                onChange={(e) =>
                  patchSettings({
                    default_late_fee: Number.parseFloat(e.target.value) || 0,
                  })
                }
                className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                WhatsApp do Mário (Ideias)
              </label>
              <input
                type="tel"
                value={formatPhoneMask(settings.feedback_whatsapp || '')}
                onChange={(e) => patchSettings({ feedback_whatsapp: e.target.value })}
                placeholder="(81) 99999-9999"
                className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
            </div>
          </div>
        </div>
        <div className="px-4 py-3 bg-[#f6f7f9] border-t border-[#e5e9f0] flex justify-end">
          <button
            type="button"
            disabled={saving}
            onClick={() => persistAll()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#012d63] hover:bg-[#001f47] disabled:opacity-50 text-white px-4 py-2 text-xs font-bold transition-colors cursor-pointer"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Salvar Gateways e Parâmetros
          </button>
        </div>
      </section>

      {/* 4. OpenRouter (IA) + Regras do Agente */}
      <section className="hp-card overflow-hidden">
        <div className="hp-card-header">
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

        <div className="p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                Chave de API (OpenRouter)
              </label>
              <input
                type="password"
                value={openRouterKey}
                onChange={(e) => {
                  setOpenRouterKey(e.target.value);
                  markDirty();
                }}
                placeholder={
                  secretsStatus.openrouter_configured ? '•••••••••••• (mantida)' : 'sk-or-v1-...'
                }
                className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                Modelo Padrão
              </label>
              <input
                type="text"
                value={settings.openrouter_model}
                onChange={(e) => patchSettings({ openrouter_model: e.target.value })}
                className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-[#e5e9f0]">
            <label className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#012d63] mb-1">
              <BookText className="h-3.5 w-3.5 text-[#eb5b29]" />
              Regras do Agente (Prompt / Políticas internas)
            </label>
            <textarea
              rows={4}
              value={settings.agent_rules || ''}
              onChange={(e) => patchSettings({ agent_rules: e.target.value })}
              placeholder="Ex: Sempre responda de forma cordial e direta; lembre a equipe de conferir o CPF antes de emitir cobrança..."
              className="w-full rounded-xl border border-[#d0d9e6] bg-white p-3 text-xs sm:text-sm text-[#0f1f38] placeholder:text-[#8a94a6] focus:border-[#012d63] focus:outline-none"
            />
          </div>
        </div>
        <div className="px-4 py-3 bg-[#f6f7f9] border-t border-[#e5e9f0] flex justify-end">
          <button
            type="button"
            disabled={saving}
            onClick={() => persistAll()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#012d63] hover:bg-[#001f47] disabled:opacity-50 text-white px-4 py-2 text-xs font-bold transition-colors cursor-pointer"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Salvar IA e Regras
          </button>
        </div>
      </section>

      {/* 4.5 E-mail de Envio — Login Fácil (SMTP) */}
      <section className="hp-card overflow-hidden">
        <div className="hp-card-header flex-wrap gap-2">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#012d63]">
            <Mail className="h-4 w-4 text-[#eb5b29]" />
            E-mail de Envio — Login Fácil (SMTP)
          </div>
          {secretsStatus.smtp_configured && settings.smtp_user && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700">
              <ShieldCheck className="h-3 w-3" />
              {settings.smtp_user} conectado
            </span>
          )}
        </div>

        <div className="p-4 space-y-3.5">
          {/* Seletor rápido de provedor */}
          <div className="space-y-1.5">
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577]">
              1. Escolha onde está hospedado seu e-mail
            </label>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(SMTP_PRESETS).map(([key, preset]) => {
                const active = (settings.smtp_provider || 'hostinger') === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() =>
                      patchSettings({
                        smtp_provider: key,
                        smtp_host: key === 'custom' ? settings.smtp_host || '' : preset.host,
                        smtp_port: preset.port,
                        smtp_secure: preset.secure,
                      })
                    }
                    className={`rounded-xl px-3 py-1.5 text-xs font-bold border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#012d63] text-white border-[#012d63]'
                        : 'bg-[#f6f7f9] text-[#5a6577] border-[#d0d9e6] hover:border-[#012d63]/40'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-[#5a6577]">
              {SMTP_PRESETS[settings.smtp_provider || 'hostinger']?.hint}
            </p>
          </div>

          {/* Login: E-mail + Senha */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                E-mail (Login)
              </label>
              <input
                type="email"
                value={settings.smtp_user || ''}
                onChange={(e) => patchSettings({ smtp_user: e.target.value })}
                placeholder="secretaria@hpacademy.com.br"
                className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                Senha do E-mail
              </label>
              <div className="relative">
                <input
                  type={showSmtpPw ? 'text' : 'password'}
                  value={smtpPassword}
                  onChange={(e) => {
                    setSmtpPassword(e.target.value);
                    markDirty();
                  }}
                  placeholder={
                    secretsStatus.smtp_configured ? '•••••••••••• (mantida)' : 'Digite a senha...'
                  }
                  className="w-full rounded-xl border border-[#d0d9e6] bg-white pl-3 pr-9 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowSmtpPw((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8a94a6] hover:text-[#012d63] cursor-pointer"
                >
                  {showSmtpPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>

          {/* Nome de exibição + Servidor avançado */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                Nome do Remetente
              </label>
              <input
                type="text"
                value={settings.smtp_from_name || 'HP Academy'}
                onChange={(e) => patchSettings({ smtp_from_name: e.target.value })}
                placeholder="HP Academy"
                className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs text-[#0f1f38]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                Servidor SMTP
              </label>
              <input
                type="text"
                value={settings.smtp_host || ''}
                onChange={(e) => patchSettings({ smtp_host: e.target.value })}
                placeholder="smtp.hostinger.com"
                className="w-full rounded-xl border border-[#d0d9e6] bg-[#f6f7f9] px-3 py-2 text-xs text-[#0f1f38]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                Porta
              </label>
              <input
                type="number"
                value={settings.smtp_port ?? 465}
                onChange={(e) => {
                  const p = Number(e.target.value) || 465;
                  patchSettings({ smtp_port: p, smtp_secure: p === 465 });
                }}
                className="w-full rounded-xl border border-[#d0d9e6] bg-[#f6f7f9] px-3 py-2 text-xs text-[#0f1f38]"
              />
            </div>
          </div>

          {smtpFeedback && (
            <div
              className={`rounded-xl px-3 py-2 text-xs font-medium ${
                smtpFeedback.type === 'ok'
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-red-50 text-red-700 border border-red-200'
              }`}
            >
              {smtpFeedback.text}
            </div>
          )}
        </div>

        <div className="px-4 py-3 bg-[#f6f7f9] border-t border-[#e5e9f0] flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={testingSmtp || !settings.smtp_user}
            onClick={handleTestSmtp}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#012d63] bg-white hover:bg-[#012d63] text-[#012d63] hover:text-white disabled:opacity-40 px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer"
          >
            {testingSmtp ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            Testar Conexão
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => persistAll()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#012d63] hover:bg-[#001f47] disabled:opacity-50 text-white px-4 py-2 text-xs font-bold transition-colors cursor-pointer"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Salvar E-mail
          </button>
        </div>
      </section>

      {/* 5. Contrato Padrão SSA (Digital com Assinatura Eletrônica + PDF opcional) */}
      <section className="hp-card overflow-hidden">
        <div className="hp-card-header flex-wrap gap-2">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#012d63]">
            <FileText className="h-4 w-4 text-[#eb5b29]" />
            Contrato Digital SSA (Assinatura Eletrônica)
          </div>
          <label className="inline-flex items-center gap-1.5 rounded-xl border border-[#d0d9e6] bg-white hover:border-[#012d63] text-[#012d63] px-3 py-1.5 text-xs font-bold cursor-pointer transition-colors">
            {uploadingSsaContract ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Upload className="h-3.5 w-3.5" />
            )}
            {settings.ssa_contract_path ? 'Substituir PDF' : 'Anexar PDF (opcional)'}
            <input
              type="file"
              accept="application/pdf"
              className="hidden"
              onChange={handleUploadSsaContract}
            />
          </label>
        </div>
        <div className="p-4 space-y-3">
          <div className="flex flex-wrap gap-1">
            {CONTRACT_VARS.map((v) => (
              <button
                key={v}
                type="button"
                onClick={() =>
                  patchSettings({
                    ssa_contract_template: `${settings.ssa_contract_template || ''}${
                      settings.ssa_contract_template ? ' ' : ''
                    }${v}`,
                  })
                }
                className="rounded-md bg-[#f6f7f9] border border-[#d0d9e6] hover:border-[#012d63] px-2 py-0.5 text-[10px] font-bold text-[#012d63] cursor-pointer"
              >
                + {v}
              </button>
            ))}
          </div>
          <textarea
            rows={7}
            value={settings.ssa_contract_template || ''}
            onChange={(e) => patchSettings({ ssa_contract_template: e.target.value })}
            placeholder="Cole ou edite o texto do contrato SSA usando as variáveis acima..."
            className="w-full rounded-xl border border-[#d0d9e6] bg-white p-3 text-xs text-[#0f1f38] leading-relaxed focus:border-[#012d63] focus:outline-none"
          />
          {settings.ssa_contract_name && (
            <p className="text-[11px] text-[#5a6577]">
              PDF anexo opcional: <strong className="text-[#012d63]">{settings.ssa_contract_name}</strong>
            </p>
          )}
        </div>
        <div className="px-4 py-3 bg-[#f6f7f9] border-t border-[#e5e9f0] flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => patchSettings({ ssa_contract_template: DEFAULT_SSA_CONTRACT_TEMPLATE })}
            className="text-xs font-bold text-[#5a6577] hover:text-[#012d63] underline cursor-pointer"
          >
            Carregar cláusulas oficiais (14 cláusulas)
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => persistAll()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#012d63] hover:bg-[#001f47] disabled:opacity-50 text-white px-4 py-2 text-xs font-bold transition-colors cursor-pointer"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Salvar Contrato SSA
          </button>
        </div>
      </section>

      {/* 6. Evolution API — Duas instâncias */}
      <section className="hp-card overflow-hidden">
        <div className="hp-card-header">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#012d63]">
            <MessageCircle className="h-4 w-4 text-[#eb5b29]" />
            Conexão WhatsApp (Evolution API)
          </div>
        </div>

        <div className="p-4 space-y-4">
          <div className="space-y-2">
            <p className="text-xs font-semibold text-[#0f1f38]">
              1. Instância Principal{' '}
              <span className="text-[#5a6577] font-normal">(comunicação e cobranças com clientes)</span>
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => patchSettings({ whatsapp_client_mode: 'crm_shared' })}
                className={`rounded-xl px-3 py-2 text-xs font-semibold border transition-colors cursor-pointer ${
                  settings.whatsapp_client_mode === 'crm_shared'
                    ? 'bg-[#012d63] text-white border-[#012d63]'
                    : 'bg-[#f6f7f9] text-[#5a6577] border-[#d0d9e6] hover:border-[#012d63]/30'
                }`}
              >
                Mesma Instância do CRM
              </button>
              <button
                type="button"
                onClick={() => patchSettings({ whatsapp_client_mode: 'custom' })}
                className={`rounded-xl px-3 py-2 text-xs font-semibold border transition-colors cursor-pointer ${
                  settings.whatsapp_client_mode === 'custom'
                    ? 'bg-[#012d63] text-white border-[#012d63]'
                    : 'bg-[#f6f7f9] text-[#5a6577] border-[#d0d9e6] hover:border-[#012d63]/30'
                }`}
              >
                Instância Própria
              </button>
            </div>

            {settings.whatsapp_client_mode === 'crm_shared' ? (
              <div className="rounded-xl bg-[#f6f7f9] border border-[#d8e0ec] px-3 py-2.5 text-xs text-[#5a6577] flex items-center justify-between">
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
                onChange={(e) => patchSettings({ whatsapp_client_instance: e.target.value })}
                placeholder="Nome da instância Evolution para clientes"
                className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
            )}
          </div>

          <div className="pt-3 border-t border-[#e5e9f0] space-y-2">
            <p className="text-xs font-semibold text-[#0f1f38]">
              2. Instância Própria da Equipe{' '}
              <span className="text-[#5a6577] font-normal">
                (consultas internas ao sistema via WhatsApp)
              </span>
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={settings.whatsapp_team_instance}
                onChange={(e) => patchSettings({ whatsapp_team_instance: e.target.value })}
                placeholder="Nome da instância (ex: hp-adm-equipe)"
                className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
              <input
                type="tel"
                value={formatPhoneMask(settings.whatsapp_team_phone || '')}
                onChange={(e) => patchSettings({ whatsapp_team_phone: e.target.value })}
                placeholder="Número conectado (81) 99999-9999"
                className="w-full rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
            </div>
          </div>
        </div>
        <div className="px-4 py-3 bg-[#f6f7f9] border-t border-[#e5e9f0] flex justify-end">
          <button
            type="button"
            disabled={saving}
            onClick={() => persistAll()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#012d63] hover:bg-[#001f47] disabled:opacity-50 text-white px-4 py-2 text-xs font-bold transition-colors cursor-pointer"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Salvar WhatsApp
          </button>
        </div>
      </section>

      {/* 7. Motivos de Churn (Cancelamento) */}
      <section className="hp-card overflow-hidden">
        <div className="hp-card-header">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#012d63]">
            <AlertTriangle className="h-4 w-4 text-[#eb5b29]" />
            Motivos de Cancelamento (Churn)
          </div>
        </div>
        <div className="p-4 space-y-3">
          <div className="flex flex-wrap gap-2">
            {churnReasons.map((r) => (
              <span
                key={r.id}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#d0d9e6] bg-[#f6f7f9] px-3 py-1 text-xs font-semibold text-[#0f1f38]"
              >
                {r.name}
                <button
                  type="button"
                  onClick={() => handleRemoveChurnReason(r)}
                  className="text-[#8a94a6] hover:text-red-600 cursor-pointer"
                  title="Remover motivo"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={newChurnReason}
              onChange={(e) => setNewChurnReason(e.target.value)}
              placeholder="Novo motivo de cancelamento..."
              className="flex-1 rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
            />
            <button
              type="button"
              disabled={addingChurnReason || !newChurnReason.trim()}
              onClick={handleAddChurnReason}
              className="inline-flex items-center gap-1 rounded-xl bg-[#012d63] hover:bg-[#001f47] disabled:opacity-40 text-white px-3.5 py-2 text-xs font-bold cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Adicionar
            </button>
          </div>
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

      {/* 8. Gestão de Usuários da Equipe (Telefone + Senha — compartilhado com o CRM) */}
      <section className="hp-card overflow-hidden">
        <div className="hp-card-header">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#012d63]">
            <Users className="h-4 w-4 text-[#eb5b29]" />
            Usuários da Equipe (Acesso ADM & CRM)
          </div>
        </div>

        <div className="p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input
              type="text"
              value={newUserName}
              onChange={(e) => setNewUserName(e.target.value)}
              placeholder="Nome completo"
              className="rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-sm text-[#0f1f38]"
            />
            <input
              type="tel"
              value={newUserPhone}
              onChange={(e) => setNewUserPhone(formatPhoneMask(e.target.value))}
              placeholder="Telefone / WhatsApp (81) 99999-9999"
              className="rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-sm text-[#0f1f38]"
            />
            <div className="relative">
              <input
                type={showNewUserPw ? 'text' : 'password'}
                value={newUserPassword}
                onChange={(e) => setNewUserPassword(e.target.value)}
                placeholder="Senha inicial (mín. 6 caracteres)"
                className="w-full rounded-xl border border-[#d0d9e6] bg-white pl-3 pr-9 py-2 text-sm text-[#0f1f38]"
              />
              <button
                type="button"
                onClick={() => setShowNewUserPw((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8a94a6] hover:text-[#012d63] cursor-pointer"
              >
                {showNewUserPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <div className="flex gap-2">
              <select
                value={newUserRole}
                onChange={(e) => setNewUserRole(e.target.value)}
                className="flex-1 rounded-xl border border-[#d0d9e6] bg-white px-3 py-2 text-xs font-bold text-[#012d63]"
              >
                <option value="atendente">Atendente</option>
                <option value="admin">Admin</option>
              </select>
              <button
                type="button"
                disabled={
                  creatingUser || !newUserName.trim() || !newUserPhone.trim() || !newUserPassword.trim()
                }
                onClick={handleCreateUser}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#012d63] hover:bg-[#001f47] disabled:opacity-40 text-white px-4 py-2 text-xs font-bold cursor-pointer shrink-0"
              >
                {creatingUser ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <UserPlus className="h-3.5 w-3.5" />
                )}
                Cadastrar
              </button>
            </div>
          </div>

          {userFeedback && (
            <div
              className={`rounded-xl px-3 py-2 text-xs font-medium ${
                userFeedback.type === 'ok'
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-red-50 text-red-700 border border-red-200'
              }`}
            >
              {userFeedback.text}
            </div>
          )}

          {teamUsers.length > 0 && (
            <div className="divide-y divide-[#e5e9f0] rounded-xl bg-[#f6f7f9] border border-[#d8e0ec] overflow-hidden">
              {teamUsers.map((u) => (
                <div
                  key={u.id}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-[#0f1f38] truncate">
                      {u.full_name}{' '}
                      <span className="ml-1 rounded-full bg-[#012d63]/8 px-2 py-0.5 text-[10px] uppercase text-[#012d63]">
                        {u.role}
                      </span>
                    </p>
                    <p className="text-[#5a6577]">{formatPhoneMask(u.phone)}</p>
                  </div>
                  {u.id !== user?.id && (
                    <button
                      type="button"
                      onClick={() => handleDeleteUser(u.id, u.full_name)}
                      title="Remover usuário"
                      className="p-1.5 rounded-lg text-[#8a94a6] hover:text-red-600 hover:bg-red-50 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </form>
  );
}
