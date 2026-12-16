import { useEffect, useState } from 'react';
import {
  Check,
  ClipboardList,
  Copy,
  GraduationCap,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { admDb, crmDb } from '../services/supabaseClient';
import type { CrmPendingLead, Reservation, Student } from '../types/database.types';
import { formatPhoneMask } from '../utils/format';
import { StudentEnrollmentForm } from './StudentEnrollmentForm';

interface StudentsViewProps {
  onDataChanged: () => void;
  onEmitBilling: (studentId: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
  registerSaveHandler?: (fn: (() => Promise<boolean>) | null) => void;
}

export function StudentsView({
  onDataChanged,
  onEmitBilling,
  onDirtyChange,
  registerSaveHandler,
}: StudentsViewProps) {
  const [tab, setTab] = useState<'students' | 'reservations' | 'crm_queue'>('students');
  const [students, setStudents] = useState<Student[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [crmLeads, setCrmLeads] = useState<CrmPendingLead[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedFixedLink, setCopiedFixedLink] = useState(false);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<
    'active' | 'inactive' | 'pending' | 'unsigned_contract' | 'all'
  >('active');
  const [contractStatusByStudent, setContractStatusByStudent] = useState<
    Record<string, 'signed' | 'pending' | 'none'>
  >({});

  function getStudentPendencies(s: Student): string[] {
    const missing: string[] = [];
    if (!s.whatsapp) missing.push('WhatsApp do aluno');
    if (!s.birth_date) missing.push('Nascimento');
    if (!s.school_id) missing.push('Escola de origem');
    if (!s.guardian_name) missing.push('Responsável financeiro');
    if (!s.guardian_whatsapp) missing.push('WhatsApp resp.');
    if (!s.guardian_cpf) missing.push('CPF resp.');
    return missing;
  }

  const [selectedStudentId, setSelectedStudentId] = useState<string | 'new' | null>(null);
  const [prefillLead, setPrefillLead] = useState<CrmPendingLead | null>(null);
  const [prefillReservation, setPrefillReservation] = useState<Reservation | null>(null);

  async function loadLists() {
    setLoading(true);
    const cfgRes = await admDb()
      .from('settings')
      .select('default_academic_year')
      .eq('id', true)
      .maybeSingle();
    const currentYear = Number(cfgRes.data?.default_academic_year) || new Date().getFullYear();
    const [stuRes, resvRes, stagesRes, ctrRes] = await Promise.all([
      admDb().from('students').select('*').order('full_name'),
      admDb()
        .from('reservations')
        .select('*')
        .eq('status', 'reserva_pendente')
        .order('submitted_at', { ascending: false }),
      crmDb().from('stages').select('id, slug, name'),
      admDb()
        .from('student_contracts')
        .select('student_id, status')
        .eq('academic_year', currentYear)
        .neq('status', 'cancelled'),
    ]);

    setStudents((stuRes.data ?? []) as Student[]);
    setReservations((resvRes.data ?? []) as Reservation[]);

    const byStudent = new Map<string, string[]>();
    for (const row of (ctrRes.data ?? []) as Array<{ student_id: string; status: string }>) {
      const arr = byStudent.get(row.student_id) || [];
      arr.push(row.status);
      byStudent.set(row.student_id, arr);
    }
    const statusMap: Record<string, 'signed' | 'pending' | 'none'> = {};
    for (const [sid, statuses] of byStudent.entries()) {
      const allSigned = statuses.length > 0 && statuses.every((st) => st === 'signed');
      statusMap[sid] = allSigned ? 'signed' : 'pending';
    }
    setContractStatusByStudent(statusMap);

    // Filtra estritamente apenas a coluna "Ganho" do Kanban do CRM
    const wonStageIds = (stagesRes.data ?? [])
      .filter((st) => {
        const s = `${st.slug || ''} ${st.name || ''}`.toLowerCase();
        return s.includes('ganho') || s.includes('won');
      })
      .map((st) => st.id);

    if (wonStageIds.length > 0) {
      const { data: crmData } = await crmDb()
        .from('leads')
        .select('id, name, phone, avatar_url, source, enrollment_status, created_at')
        .in('stage_id', wonStageIds)
        .eq('enrollment_status', 'pendente')
        .order('last_activity_at', { ascending: false })
        .limit(80);
      setCrmLeads((crmData ?? []) as CrmPendingLead[]);
    } else {
      setCrmLeads([]);
    }

    setLoading(false);
  }

  useEffect(() => {
    loadLists();
  }, []);

  async function handleCancelReservation(resId: string) {
    await admDb().from('reservations').update({ status: 'cancelada' }).eq('id', resId);
    setReservations((prev) => prev.filter((r) => r.id !== resId));
  }

  function handleCopyPublicLink() {
    const url = `${window.location.origin}/reserva`;
    navigator.clipboard.writeText(url);
    setCopiedFixedLink(true);
    setTimeout(() => setCopiedFixedLink(false), 1800);
  }

  if (selectedStudentId !== null) {
    return (
      <StudentEnrollmentForm
        studentId={selectedStudentId}
        prefillLead={prefillLead}
        prefillReservation={prefillReservation}
        onDirtyChange={onDirtyChange}
        registerSaveHandler={registerSaveHandler}
        onBack={() => {
          onDirtyChange?.(false);
          registerSaveHandler?.(null);
          setSelectedStudentId(null);
          setPrefillLead(null);
          setPrefillReservation(null);
          loadLists();
        }}
        onSaved={(newId) => {
          setSelectedStudentId(newId);
          setPrefillLead(null);
          setPrefillReservation(null);
          onDataChanged();
        }}
        onEmitBilling={onEmitBilling}
      />
    );
  }

  const q = search.toLowerCase().trim();
  const filteredStudents = students.filter((s) => {
    if (statusFilter === 'active' && !s.active) return false;
    if (statusFilter === 'inactive' && s.active) return false;
    if (statusFilter === 'pending' && (!s.active || getStudentPendencies(s).length === 0)) {
      return false;
    }
    if (statusFilter === 'unsigned_contract') {
      const cst = contractStatusByStudent[s.id] || 'none';
      if (!s.active || cst === 'signed') return false;
    }
    if (!q) return true;
    return (
      s.full_name.toLowerCase().includes(q) ||
      s.registration_number.toLowerCase().includes(q) ||
      (s.whatsapp || '').includes(q) ||
      (s.guardian_name || '').toLowerCase().includes(q) ||
      (s.guardian_cpf || '').includes(q)
    );
  });

  const filteredReservations = reservations.filter((r) => {
    if (!q) return true;
    return (
      (r.student_name || '').toLowerCase().includes(q) ||
      (r.guardian_name || '').toLowerCase().includes(q) ||
      (r.guardian_whatsapp || '').includes(q) ||
      (r.guardian_cpf || '').includes(q)
    );
  });

  const filteredLeads = crmLeads.filter((l) => {
    if (!q) return true;
    return l.name.toLowerCase().includes(q) || l.phone.includes(q);
  });

  return (
    <div className="space-y-4">
      {/* Abas: Alunos | Reservas | Vindos do CRM */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap rounded-xl bg-[#f6f7f9] p-1 border border-[#e5e9f0] gap-0.5">
          <button
            type="button"
            onClick={() => setTab('students')}
            className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-all cursor-pointer ${
              tab === 'students'
                ? 'bg-[#012d63] text-white shadow-2xs'
                : 'text-[#5a6577] hover:text-[#012d63]'
            }`}
          >
            Alunos ({students.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('reservations')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-all cursor-pointer ${
              tab === 'reservations'
                ? 'bg-emerald-600 text-white shadow-2xs'
                : 'text-[#5a6577] hover:text-emerald-700'
            }`}
          >
            <ClipboardList className="h-3.5 w-3.5" />
            Reservas ({reservations.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('crm_queue')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-all cursor-pointer ${
              tab === 'crm_queue'
                ? 'bg-[#eb5b29] text-white shadow-2xs'
                : 'text-[#5a6577] hover:text-[#eb5b29]'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            CRM Ganho ({crmLeads.length})
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            setPrefillLead(null);
            setPrefillReservation(null);
            setSelectedStudentId('new');
          }}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#eb5b29] hover:bg-[#d44d1f] text-white px-4 py-2 text-xs font-bold uppercase tracking-wide shadow-sm cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          Novo Aluno
        </button>
      </div>

      {/* Busca e Filtros */}
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-[#8a94a6] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              tab === 'students'
                ? 'Buscar por nome, matrícula, WhatsApp ou CPF...'
                : tab === 'reservations'
                  ? 'Buscar reserva por aluno, responsável ou CPF...'
                  : 'Buscar lead ganho do CRM por nome ou WhatsApp...'
            }
            className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] pl-9 pr-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:bg-white focus:outline-none"
          />
        </div>

        {tab === 'students' && (
          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(
                e.target.value as 'active' | 'inactive' | 'pending' | 'unsigned_contract' | 'all'
              )
            }
            className="rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-3 py-2 text-xs font-bold text-[#012d63]"
          >
            <option value="active">Ativos</option>
            <option value="unsigned_contract">Sem contrato assinado</option>
            <option value="pending">Pendências</option>
            <option value="inactive">Inativos</option>
            <option value="all">Todos</option>
          </select>
        )}

        {tab === 'reservations' && (
          <button
            type="button"
            onClick={handleCopyPublicLink}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#012d63] bg-white hover:bg-[#012d63] text-[#012d63] hover:text-white px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer shrink-0"
          >
            {copiedFixedLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedFixedLink ? 'Link copiado!' : 'Copiar link /reserva'}
          </button>
        )}
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-12 text-sm text-[#5a6577] gap-2">
          <Loader2 className="h-5 w-5 animate-spin text-[#012d63]" />
          Carregando registros...
        </div>
      ) : tab === 'students' ? (
        filteredStudents.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#cbd5e1] bg-[#f6f7f9]/60 p-8 text-center">
            <GraduationCap className="h-8 w-8 text-[#8a94a6] mx-auto mb-2" />
            <p className="text-sm font-semibold text-[#0f1f38]">Nenhum aluno encontrado</p>
            <p className="text-xs text-[#5a6577] mt-1">
              Clique em <strong>Novo Aluno</strong> ou converta uma reserva da aba{' '}
              <strong>Reservas</strong>.
            </p>
          </div>
        ) : (
          <div className="space-y-2 pb-10">
            {filteredStudents.map((s) => {
              const pendencies = getStudentPendencies(s);
              const contractStatus = contractStatusByStudent[s.id] || 'none';
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSelectedStudentId(s.id)}
                  className="w-full text-left rounded-2xl border border-[#e5e9f0] bg-white hover:border-[#012d63]/35 hover:shadow-xs p-3.5 transition-all flex items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-bold text-[#012d63] truncate">
                        {s.full_name}
                      </span>
                      <span className="rounded-md bg-[#f6f7f9] border border-[#e5e9f0] px-1.5 py-0.5 text-[10px] font-bold text-[#5a6577]">
                        #{s.registration_number}
                      </span>
                      {s.active && (
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold border ${
                            contractStatus === 'signed'
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                              : contractStatus === 'pending'
                                ? 'bg-amber-50 border-amber-200 text-amber-800'
                                : 'bg-slate-100 border-slate-200 text-slate-600'
                          }`}
                        >
                          {contractStatus === 'signed'
                            ? 'Contrato ✅'
                            : contractStatus === 'pending'
                              ? 'Contrato Pendente'
                              : 'Sem Contrato'}
                        </span>
                      )}
                      {pendencies.length > 0 && (
                        <span
                          title={`Campos pendentes: ${pendencies.join(', ')}`}
                          className="rounded-md bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[10px] font-bold text-amber-800"
                        >
                          Pendência
                        </span>
                      )}
                      {!s.active && (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-500 uppercase">
                          Inativo
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[#5a6577] truncate mt-0.5">
                      {s.whatsapp ? formatPhoneMask(s.whatsapp) : 'Sem WhatsApp'}
                      {s.guardian_name ? ` · Resp: ${s.guardian_name}` : ''}
                    </p>
                  </div>

                  <div className="text-right shrink-0">
                    <span className="inline-block rounded-lg bg-[#012d63]/6 px-2 py-0.5 text-[10px] font-bold uppercase text-[#012d63]">
                      {s.format}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )
      ) : tab === 'reservations' ? (
        filteredReservations.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#cbd5e1] bg-[#f6f7f9]/60 p-8 text-center space-y-2">
            <ClipboardList className="h-8 w-8 text-[#8a94a6] mx-auto" />
            <p className="text-sm font-semibold text-[#0f1f38]">Nenhuma reserva pendente</p>
            <p className="text-xs text-[#5a6577]">
              Envie o link público <strong>/reserva</strong> ou um link único pelo CRM para receber
              pré-matrículas aqui.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredReservations.map((r) => (
              <div
                key={r.id}
                className="rounded-2xl border border-[#e5e9f0] bg-white p-4 space-y-2.5 shadow-2xs"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-bold text-[#012d63] truncate">
                        {r.student_name || 'Sem nome'}
                      </p>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          r.source === 'crm_link'
                            ? 'bg-[#eb5b29]/12 text-[#eb5b29]'
                            : 'bg-[#012d63]/8 text-[#012d63]'
                        }`}
                      >
                        {r.source === 'crm_link' ? 'Link CRM' : 'Link Público'}
                      </span>
                    </div>
                    <p className="text-xs text-[#5a6577] mt-0.5">
                      Resp.: <strong>{r.guardian_name || '—'}</strong> ·{' '}
                      {r.guardian_whatsapp ? formatPhoneMask(r.guardian_whatsapp) : 'Sem WA'}
                      {r.due_day ? ` · Venc. dia ${r.due_day}` : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setPrefillLead(null);
                        setPrefillReservation(r);
                        setSelectedStudentId('new');
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-2 text-xs font-bold cursor-pointer"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      Converter
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCancelReservation(r.id)}
                      title="Descartar reserva"
                      className="p-2 rounded-xl text-[#8a94a6] hover:text-red-600 hover:bg-red-50 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {Array.isArray(r.selected_courses) && r.selected_courses.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {r.selected_courses.map((c, idx) => (
                      <span
                        key={`${r.id}-${idx}`}
                        className="rounded-lg bg-[#f6f7f9] border border-[#e5e9f0] px-2 py-0.5 text-[11px] font-semibold text-[#0f1f38]"
                      >
                        {c.label}
                      </span>
                    ))}
                  </div>
                )}

                {r.notes && (
                  <p className="text-xs text-[#5a6577] italic border-t border-[#e5e9f0] pt-2">
                    “{r.notes}”
                  </p>
                )}
              </div>
            ))}
          </div>
        )
      ) : filteredLeads.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#cbd5e1] bg-[#f6f7f9]/60 p-8 text-center">
          <p className="text-sm font-semibold text-[#0f1f38]">
            Nenhum lead pendente na coluna Ganho do CRM
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {filteredLeads.map((lead) => (
            <div
              key={lead.id}
              className="rounded-2xl border border-[#e5e9f0] bg-white p-3.5 flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#0f1f38] truncate">{lead.name}</p>
                <p className="text-xs text-[#5a6577]">
                  {formatPhoneMask(lead.phone)} · Origem: {lead.source}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPrefillReservation(null);
                  setPrefillLead(lead);
                  setSelectedStudentId('new');
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#012d63] hover:bg-[#001f47] text-white px-3.5 py-2 text-xs font-bold shrink-0 cursor-pointer"
              >
                <UserPlus className="h-3.5 w-3.5" />
                Matricular
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
