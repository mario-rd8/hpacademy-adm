import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  FileText,
  Landmark,
  Loader2,
  Plus,
  QrCode,
  Save,
  Search,
  Upload,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { admDb, supabase } from '../services/supabaseClient';
import type { PixKeyType, Teacher, TeacherRentPayment } from '../types/database.types';
import {
  formatCpfMask,
  formatCurrencyBr,
  formatPhoneMask,
  MONTHS_SHORT,
  normalizePhoneToDb,
  removeAccentsUpper,
} from '../utils/format';
import { DEFAULT_SSA_CONTRACT_TEMPLATE } from '../utils/contractTemplates';

function adaptSettingsTemplateForTeacher(raw: string): string {
  const base = (raw || '').trim() || DEFAULT_SSA_CONTRACT_TEMPLATE;
  let adapted = base.replace(
    /celebrado\s+entre\s+[\s\S]*?,\s*doravante\s+denominado(?:\(a\))?/i,
    'celebrado entre {{professor}}, inscrito(a) no CPF/CNPJ nº {{cpf_professor}}, doravante denominado(a)'
  );
  adapted = adapted
    .replace(/ESPAÇO QUÍMICA PROFESSOR PAULO WENDEL EIRELI\s*[–-]\s*EPP/gi, '{{professor}}')
    .replace(/18\.813\.065\/0001-11/g, '{{cpf_professor}}');
  return adapted;
}

const EMPTY_TEACHER: Omit<Teacher, 'id' | 'created_at' | 'updated_at'> = {
  full_name: '',
  whatsapp: '',
  email: '',
  cpf: '',
  bank_name: '',
  bank_agency: '',
  bank_account: '',
  pix_key: '',
  pix_key_type: 'cpf',
  pix_receiver_name: '',
  pix_city: 'RECIFE',
  is_partner_owner: false,
  monthly_rent: 2200,
  rent_due_day: 10,
  ssa_payout_per_student: 100,
  contract_path: null,
  contract_name: null,
  contract_template: '',
  active: true,
  notes: '',
};

export function TeachersView() {
  const { user } = useAuth();
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  // Edição / Criação
  const [selectedId, setSelectedId] = useState<string | 'new' | null>(null);
  const [form, setForm] = useState<Omit<Teacher, 'id' | 'created_at' | 'updated_at'>>(EMPTY_TEACHER);
  const [saving, setSaving] = useState(false);
  const [uploadingContract, setUploadingContract] = useState(false);
  const [loadingDefaultContract, setLoadingDefaultContract] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Cards de Aluguel (JAN–DEZ)
  const [academicYear, setAcademicYear] = useState<number>(new Date().getFullYear());
  const [rentMap, setRentMap] = useState<Record<number, TeacherRentPayment>>({});
  const [togglingMonth, setTogglingMonth] = useState<number | null>(null);

  async function loadTeachers() {
    setLoading(true);
    const { data } = await admDb().from('teachers').select('*').order('full_name');
    setTeachers((data ?? []) as Teacher[]);
    setLoading(false);
  }

  useEffect(() => {
    loadTeachers();
  }, []);

  useEffect(() => {
    if (!selectedId || selectedId === 'new') {
      setRentMap({});
      return;
    }
    let active = true;
    async function loadRents() {
      const { data } = await admDb()
        .from('teacher_rent_payments')
        .select('*')
        .eq('teacher_id', selectedId)
        .eq('academic_year', academicYear);

      if (!active) return;
      const next: Record<number, TeacherRentPayment> = {};
      for (const row of (data ?? []) as TeacherRentPayment[]) {
        next[row.reference_month] = row;
      }
      setRentMap(next);
    }
    loadRents();
    return () => {
      active = false;
    };
  }, [selectedId, academicYear]);

  function openNew() {
    setForm({ ...EMPTY_TEACHER });
    setSelectedId('new');
    setFeedback(null);
  }

  function openTeacher(t: Teacher) {
    setForm({
      full_name: t.full_name,
      whatsapp: formatPhoneMask(t.whatsapp || ''),
      email: t.email || '',
      cpf: formatCpfMask(t.cpf || ''),
      bank_name: t.bank_name || '',
      bank_agency: t.bank_agency || '',
      bank_account: t.bank_account || '',
      pix_key: t.pix_key || '',
      pix_key_type: t.pix_key_type || 'cpf',
      pix_receiver_name: t.pix_receiver_name || '',
      pix_city: t.pix_city || 'RECIFE',
      is_partner_owner: t.is_partner_owner,
      monthly_rent: Number(t.monthly_rent ?? 2200),
      rent_due_day: t.rent_due_day ?? 10,
      ssa_payout_per_student: Number(t.ssa_payout_per_student ?? 100),
      contract_path: t.contract_path || null,
      contract_name: t.contract_name || null,
      contract_template: t.contract_template || '',
      active: t.active,
      notes: t.notes || '',
    });
    setSelectedId(t.id);
    setFeedback(null);
  }

  async function handleUploadContract(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingContract(true);
    setFeedback(null);
    try {
      const storagePath = `contracts/teachers/${selectedId || 'new'}-${Date.now()}.pdf`;
      const { error: upErr } = await supabase.storage
        .from('adm-media')
        .upload(storagePath, file, { upsert: true, contentType: 'application/pdf' });
      if (upErr) throw upErr;

      setForm((prev) => ({
        ...prev,
        contract_path: storagePath,
        contract_name: file.name,
      }));

      if (selectedId && selectedId !== 'new') {
        await admDb()
          .from('teachers')
          .update({ contract_path: storagePath, contract_name: file.name })
          .eq('id', selectedId);
        await loadTeachers();
      }
      setFeedback({ type: 'ok', text: `Contrato "${file.name}" anexado ao professor!` });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao anexar contrato PDF.',
      });
    } finally {
      setUploadingContract(false);
      e.target.value = '';
    }
  }

  async function handleUseDefaultContract() {
    setLoadingDefaultContract(true);
    setFeedback(null);
    try {
      const { data } = await admDb()
        .from('settings')
        .select('ssa_contract_template')
        .eq('id', true)
        .maybeSingle();
      const settingsText = (data as { ssa_contract_template?: string } | null)?.ssa_contract_template || '';
      const adapted = adaptSettingsTemplateForTeacher(settingsText);
      setForm((prev) => ({ ...prev, contract_template: adapted }));
      setFeedback({
        type: 'ok',
        text: 'Contrato padrão carregado com os campos automáticos {{professor}} e dos alunos! Clique em Salvar Alterações para gravar.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao carregar contrato padrão das configurações.',
      });
    } finally {
      setLoadingDefaultContract(false);
    }
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!form.full_name.trim()) return;
    setSaving(true);
    setFeedback(null);

    try {
      const payload = {
        full_name: form.full_name.trim(),
        whatsapp: form.whatsapp ? normalizePhoneToDb(form.whatsapp) : null,
        email: form.email?.trim() || null,
        cpf: form.cpf?.replace(/\D/g, '') || null,
        bank_name: form.bank_name?.trim() || null,
        bank_agency: form.bank_agency?.trim() || null,
        bank_account: form.bank_account?.trim() || null,
        pix_key: form.pix_key?.trim() || null,
        pix_key_type: form.pix_key?.trim() ? form.pix_key_type : null,
        pix_receiver_name: removeAccentsUpper(
          form.pix_receiver_name?.trim() || form.full_name,
          25
        ),
        pix_city: removeAccentsUpper(form.pix_city?.trim() || 'RECIFE', 15),
        is_partner_owner: form.is_partner_owner,
        monthly_rent: form.is_partner_owner ? 0 : Math.max(0, Number(form.monthly_rent) || 0),
        rent_due_day: Math.min(28, Math.max(1, Number(form.rent_due_day) || 10)),
        ssa_payout_per_student: Math.max(0, Number(form.ssa_payout_per_student) || 100),
        contract_path: form.contract_path || null,
        contract_name: form.contract_name || null,
        contract_template: form.contract_template || '',
        active: form.active,
        notes: form.notes?.trim() || null,
      };

      if (selectedId === 'new') {
        const { data, error } = await admDb().from('teachers').insert(payload).select('*').single();
        if (error) throw error;
        await loadTeachers();
        setSelectedId(data.id);
        setFeedback({ type: 'ok', text: 'Professor cadastrado com sucesso!' });
      } else if (selectedId) {
        const { error } = await admDb().from('teachers').update(payload).eq('id', selectedId);
        if (error) throw error;
        await loadTeachers();
        setFeedback({ type: 'ok', text: 'Dados do professor atualizados!' });
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao salvar professor.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function toggleRentPaid(month: number) {
    if (!selectedId || selectedId === 'new') return;
    setTogglingMonth(month);

    try {
      const current = rentMap[month];
      const nextPaid = current?.status !== 'paid';
      const amount = form.is_partner_owner ? 0 : Number(form.monthly_rent) || 0;

      const { data, error } = await admDb()
        .from('teacher_rent_payments')
        .upsert(
          {
            teacher_id: selectedId,
            academic_year: academicYear,
            reference_month: month,
            expected_amount: amount,
            status: nextPaid ? 'paid' : 'pending',
            paid_at: nextPaid ? new Date().toISOString() : null,
            paid_amount: nextPaid ? amount : null,
            paid_by_user_id: nextPaid ? user?.id ?? null : null,
          },
          { onConflict: 'teacher_id,academic_year,reference_month' }
        )
        .select('*')
        .single();

      if (error) throw error;
      setRentMap((prev) => ({ ...prev, [month]: data as TeacherRentPayment }));
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao atualizar pagamento de aluguel.',
      });
    } finally {
      setTogglingMonth(null);
    }
  }

  const filtered = teachers.filter((t) =>
    t.full_name.toLowerCase().includes(search.toLowerCase().trim())
  );

  // Modo Lista
  if (selectedId === null) {
    return (
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-[#8a94a6] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar professor pelo nome..."
              className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] pl-9 pr-3 py-2.5 text-sm text-[#0f1f38] focus:border-[#012d63] focus:bg-white focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={openNew}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#eb5b29] hover:bg-[#d44d1f] text-white px-4 py-2.5 text-xs font-bold uppercase tracking-wide shadow-sm cursor-pointer shrink-0"
          >
            <Plus className="h-4 w-4" />
            Novo Professor
          </button>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-12 text-sm text-[#5a6577] gap-2">
            <Loader2 className="h-5 w-5 animate-spin text-[#012d63]" />
            Carregando professores...
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#cbd5e1] bg-[#f6f7f9]/60 p-8 text-center">
            <UserCheck className="h-8 w-8 text-[#8a94a6] mx-auto mb-2" />
            <p className="text-sm font-semibold text-[#0f1f38]">Nenhum professor cadastrado</p>
            <p className="text-xs text-[#5a6577] mt-1">
              Cadastre os professores com chave Pix (fonte única da verdade) e regra de aluguel.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {filtered.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => openTeacher(t)}
                className="w-full text-left rounded-2xl border border-[#e5e9f0] bg-white hover:border-[#012d63]/35 hover:shadow-xs p-3.5 transition-all flex items-center justify-between gap-3 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-[#012d63] truncate">{t.full_name}</span>
                    {!t.active && (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-500 uppercase">
                        Inativo
                      </span>
                    )}
                    {t.is_partner_owner && (
                      <span className="rounded-full bg-[#012d63]/10 px-2 py-0.5 text-[10px] font-bold text-[#012d63] uppercase">
                        Sócio
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[#5a6577] truncate mt-0.5">
                    Pix: <span className="font-medium text-[#0f1f38]">{t.pix_key || 'Não cadastrada'}</span>
                  </p>
                </div>

                <div className="text-right shrink-0">
                  <p className="text-[11px] text-[#8a94a6] uppercase font-semibold">Aluguel</p>
                  <p className="text-xs font-bold text-[#0f1f38]">
                    {t.is_partner_owner || Number(t.monthly_rent) === 0
                      ? 'Isento'
                      : formatCurrencyBr(Number(t.monthly_rent))}
                  </p>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  // Modo Formulário + Cards de Aluguel
  return (
    <div className="space-y-5">
      <button
        type="button"
        onClick={() => setSelectedId(null)}
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#5a6577] hover:text-[#012d63] cursor-pointer"
      >
        <ArrowLeft className="h-4 w-4" />
        Voltar para lista de professores
      </button>

      <form onSubmit={handleSave} className="space-y-5">
        {/* Status + Dados Pessoais */}
        <div className="rounded-2xl border border-[#e5e9f0] bg-[#f6f7f9]/50 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#012d63]">
              Dados Pessoais
            </span>
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#0f1f38] cursor-pointer">
              <input
                type="checkbox"
                checked={form.active}
                onChange={(e) => setForm({ ...form, active: e.target.checked })}
                className="h-4 w-4 accent-[#eb5b29] rounded"
              />
              Ativo
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                Nome completo *
              </label>
              <input
                type="text"
                required
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                WhatsApp
              </label>
              <input
                type="tel"
                value={form.whatsapp || ''}
                onChange={(e) => setForm({ ...form, whatsapp: formatPhoneMask(e.target.value) })}
                placeholder="(81) 99999-9999"
                className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                CPF
              </label>
              <input
                type="text"
                value={form.cpf || ''}
                onChange={(e) => setForm({ ...form, cpf: formatCpfMask(e.target.value) })}
                placeholder="000.000.000-00"
                className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                E-mail
              </label>
              <input
                type="email"
                value={form.email || ''}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Chave Pix (Fonte Única da Verdade — BR Code) & Banco */}
        <div className="rounded-2xl border border-[#e5e9f0] bg-[#f6f7f9]/50 p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#012d63]">
            <QrCode className="h-4 w-4 text-[#eb5b29]" />
            Chave Pix (Fonte Única para Cobranças ENEM / Particular)
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                Tipo da Chave
              </label>
              <select
                value={form.pix_key_type || 'cpf'}
                onChange={(e) => setForm({ ...form, pix_key_type: e.target.value as PixKeyType })}
                className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              >
                <option value="cpf">CPF</option>
                <option value="cnpj">CNPJ</option>
                <option value="phone">Telefone</option>
                <option value="email">E-mail</option>
                <option value="random">Aleatória</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                Chave Pix
              </label>
              <input
                type="text"
                value={form.pix_key || ''}
                onChange={(e) => setForm({ ...form, pix_key: e.target.value })}
                placeholder="Digite a chave Pix exata"
                className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                Nome no BR Code (até 25 chars, sem acento)
              </label>
              <input
                type="text"
                maxLength={25}
                value={form.pix_receiver_name || ''}
                onChange={(e) => setForm({ ...form, pix_receiver_name: e.target.value })}
                placeholder="Ex: PAULO WENDEL"
                className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                Cidade (BR Code)
              </label>
              <input
                type="text"
                maxLength={15}
                value={form.pix_city || 'RECIFE'}
                onChange={(e) => setForm({ ...form, pix_city: e.target.value })}
                className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-[#e5e9f0] grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                Banco
              </label>
              <input
                type="text"
                value={form.bank_name || ''}
                onChange={(e) => setForm({ ...form, bank_name: e.target.value })}
                placeholder="Ex: Nubank, Itaú"
                className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                Agência
              </label>
              <input
                type="text"
                value={form.bank_agency || ''}
                onChange={(e) => setForm({ ...form, bank_agency: e.target.value })}
                className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                Conta
              </label>
              <input
                type="text"
                value={form.bank_account || ''}
                onChange={(e) => setForm({ ...form, bank_account: e.target.value })}
                className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Regra de Aluguel & Repasse SSA */}
        <div className="rounded-2xl border border-[#e5e9f0] bg-[#f6f7f9]/50 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#012d63]">
              <Landmark className="h-4 w-4 text-[#eb5b29]" />
              Aluguel & Repasse SSA
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#012d63] cursor-pointer">
              <input
                type="checkbox"
                checked={form.is_partner_owner}
                onChange={(e) =>
                  setForm({
                    ...form,
                    is_partner_owner: e.target.checked,
                    monthly_rent: e.target.checked ? 0 : 2200,
                  })
                }
                className="h-4 w-4 accent-[#012d63] rounded"
              />
              Sócio (isento de aluguel)
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                Aluguel Mensal (R$)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                disabled={form.is_partner_owner}
                value={form.is_partner_owner ? 0 : form.monthly_rent}
                onChange={(e) => setForm({ ...form, monthly_rent: Number(e.target.value) })}
                className="w-full rounded-xl border border-[#e5e9f0] bg-white disabled:bg-slate-100 px-3 py-2 text-sm font-semibold text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                Dia Vencimento
              </label>
              <input
                type="number"
                min="1"
                max="28"
                value={form.rent_due_day}
                onChange={(e) => setForm({ ...form, rent_due_day: Number(e.target.value) })}
                className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-sm font-semibold text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
                Repasse SSA / Aluno (R$)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={form.ssa_payout_per_student}
                onChange={(e) =>
                  setForm({ ...form, ssa_payout_per_student: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-[#e5e9f0] bg-white px-3 py-2 text-sm font-semibold text-[#0f1f38] focus:border-[#012d63] focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Contrato PDF do Professor (ENEM / Particular) */}
        <div className="rounded-2xl border border-[#e5e9f0] bg-[#f6f7f9]/50 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#012d63]">
              <FileText className="h-4 w-4 text-[#eb5b29]" />
              Contrato do Professor (PDF · ENEM / Particular)
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={loadingDefaultContract}
                onClick={handleUseDefaultContract}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#012d63] bg-white hover:bg-[#012d63] text-[#012d63] hover:text-white disabled:opacity-50 px-3 py-1.5 text-xs font-bold cursor-pointer transition-colors"
              >
                {loadingDefaultContract ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileText className="h-3.5 w-3.5" />
                )}
                Usar contrato padrão
              </button>
              <label className="inline-flex items-center gap-1.5 rounded-xl bg-[#012d63] hover:bg-[#001f47] text-white px-3 py-1.5 text-xs font-bold cursor-pointer transition-colors">
                {uploadingContract ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5" />
                )}
                {form.contract_path ? 'Substituir PDF' : 'Anexar PDF'}
                <input
                  type="file"
                  accept="application/pdf"
                  className="hidden"
                  onChange={handleUploadContract}
                />
              </label>
            </div>
          </div>
          <p className="text-xs text-[#5a6577]">
            {form.contract_name ? (
              <>
                PDF anexo opcional: <strong className="text-[#012d63]">{form.contract_name}</strong>
              </>
            ) : (
              'Opcionalmente anexe um PDF ou preencha o texto digital abaixo para assinatura eletrônica.'
            )}
          </p>
          <div className="pt-2 border-t border-[#e5e9f0] space-y-1.5">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-[#012d63]">
              Texto do Contrato Digital (Assinatura Eletrônica ENEM)
            </label>
            <textarea
              rows={5}
              value={form.contract_template || ''}
              onChange={(e) => setForm({ ...form, contract_template: e.target.value })}
              placeholder="Cole o texto do contrato deste professor. Você pode usar {{nome_aluno}}, {{nome_responsavel}}, {{cpf_responsavel}}, {{cursos_turmas}}, {{valor_mensal}}, {{dia_vencimento}}, {{ano_letivo}}, {{data_hoje}}."
              className="w-full rounded-xl border border-[#d0d9e6] bg-white p-3 text-xs text-[#0f1f38] leading-relaxed focus:border-[#012d63] focus:outline-none"
            />
          </div>
        </div>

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
          {selectedId === 'new' ? 'Cadastrar Professor' : 'Salvar Alterações'}
        </button>
      </form>

      {/* Cards de Aluguel Mês a Mês (JAN–DEZ) — apenas após salvo e quando aluguel > 0 */}
      {selectedId !== 'new' && (
        <section className="pt-4 border-t border-[#e5e9f0] space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#012d63]">
                Acompanhamento de Aluguel (Caixa HP)
              </h3>
              <p className="text-[11px] text-[#5a6577]">
                Clique no mês para marcar ou desmarcar o pagamento recebido
              </p>
            </div>
            <select
              value={academicYear}
              onChange={(e) => setAcademicYear(Number(e.target.value))}
              className="rounded-lg border border-[#e5e9f0] bg-[#f6f7f9] px-2.5 py-1 text-xs font-bold text-[#012d63]"
            >
              {[academicYear - 1, academicYear, academicYear + 1].map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>

          {form.is_partner_owner || Number(form.monthly_rent) === 0 ? (
            <div className="rounded-xl bg-[#012d63]/6 border border-[#012d63]/15 px-4 py-3 text-xs font-semibold text-[#012d63]">
              Professor sócio / isento de aluguel (valor R$ 0,00).
            </div>
          ) : (
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {MONTHS_SHORT.map((label, idx) => {
                const month = idx + 1;
                const rec = rentMap[month];
                const isPaid = rec?.status === 'paid';
                const busy = togglingMonth === month;
                const val = rec?.expected_amount ?? form.monthly_rent;

                return (
                  <button
                    key={label}
                    type="button"
                    disabled={busy}
                    onClick={() => toggleRentPaid(month)}
                    className={`rounded-xl px-2 py-2 text-center border transition-all cursor-pointer ${
                      isPaid
                        ? 'bg-emerald-500 border-emerald-600 text-white shadow-xs'
                        : 'bg-[#f6f7f9] border-[#e5e9f0] text-[#5a6577] hover:border-[#012d63]/40'
                    }`}
                  >
                    <div className="flex items-center justify-center gap-1 text-[10px] font-bold">
                      {busy ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : isPaid ? (
                        <Check className="h-3 w-3" />
                      ) : null}
                      {label}
                    </div>
                    <div className={`text-[11px] font-bold mt-0.5 ${isPaid ? 'text-white' : 'text-[#0f1f38]'}`}>
                      R$ {Math.round(Number(val))}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
