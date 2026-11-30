import { useEffect, useState } from 'react';
import {
  GraduationCap,
  Loader2,
  Plus,
  Search,
  Sparkles,
  UserPlus,
} from 'lucide-react';
import { admDb, crmDb } from '../services/supabaseClient';
import type { CrmPendingLead, Student } from '../types/database.types';
import { formatPhoneMask } from '../utils/format';
import { StudentEnrollmentForm } from './StudentEnrollmentForm';

interface StudentsViewProps {
  onDataChanged: () => void;
  onEmitBilling: (studentId: string) => void;
}

export function StudentsView({ onDataChanged, onEmitBilling }: StudentsViewProps) {
  const [tab, setTab] = useState<'students' | 'crm_queue'>('students');
  const [students, setStudents] = useState<Student[]>([]);
  const [crmLeads, setCrmLeads] = useState<CrmPendingLead[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'active' | 'inactive' | 'all'>('active');

  const [selectedStudentId, setSelectedStudentId] = useState<string | 'new' | null>(null);
  const [prefillLead, setPrefillLead] = useState<CrmPendingLead | null>(null);

  async function loadLists() {
    setLoading(true);
    const [stuRes, stagesRes] = await Promise.all([
      admDb().from('students').select('*').order('full_name'),
      crmDb().from('stages').select('id, slug, name'),
    ]);

    setStudents((stuRes.data ?? []) as Student[]);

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

  if (selectedStudentId !== null) {
    return (
      <StudentEnrollmentForm
        studentId={selectedStudentId}
        prefillLead={prefillLead}
        onBack={() => {
          setSelectedStudentId(null);
          setPrefillLead(null);
          loadLists();
        }}
        onSaved={(newId) => {
          setSelectedStudentId(newId);
          setPrefillLead(null);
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
    if (!q) return true;
    return (
      s.full_name.toLowerCase().includes(q) ||
      s.registration_number.toLowerCase().includes(q) ||
      (s.whatsapp || '').includes(q) ||
      (s.guardian_name || '').toLowerCase().includes(q) ||
      (s.guardian_cpf || '').includes(q)
    );
  });

  const filteredLeads = crmLeads.filter((l) => {
    if (!q) return true;
    return l.name.toLowerCase().includes(q) || l.phone.includes(q);
  });

  return (
    <div className="space-y-4">
      {/* Abas: Alunos Matriculados | Pendentes do CRM */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-xl bg-[#f6f7f9] p-1 border border-[#e5e9f0]">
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
            onClick={() => setTab('crm_queue')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-all cursor-pointer ${
              tab === 'crm_queue'
                ? 'bg-[#eb5b29] text-white shadow-2xs'
                : 'text-[#5a6577] hover:text-[#eb5b29]'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Vindos do CRM ({crmLeads.length})
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            setPrefillLead(null);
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
                : 'Buscar lead do CRM por nome ou WhatsApp...'
            }
            className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] pl-9 pr-3 py-2 text-sm text-[#0f1f38] focus:border-[#012d63] focus:bg-white focus:outline-none"
          />
        </div>

        {tab === 'students' && (
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'active' | 'inactive' | 'all')}
            className="rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-3 py-2 text-xs font-bold text-[#012d63]"
          >
            <option value="active">Ativos</option>
            <option value="inactive">Inativos</option>
            <option value="all">Todos</option>
          </select>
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
              Clique em <strong>Novo Aluno</strong> ou importe um lead da aba{' '}
              <strong>Vindos do CRM</strong>.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {filteredStudents.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSelectedStudentId(s.id)}
                className="w-full text-left rounded-2xl border border-[#e5e9f0] bg-white hover:border-[#012d63]/35 hover:shadow-xs p-3.5 transition-all flex items-center justify-between gap-3 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-[#012d63] truncate">{s.full_name}</span>
                    <span className="rounded-md bg-[#f6f7f9] border border-[#e5e9f0] px-1.5 py-0.5 text-[10px] font-bold text-[#5a6577]">
                      #{s.registration_number}
                    </span>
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
            ))}
          </div>
        )
      ) : filteredLeads.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#cbd5e1] bg-[#f6f7f9]/60 p-8 text-center">
          <p className="text-sm font-semibold text-[#0f1f38]">Nenhum lead pendente no CRM</p>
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
