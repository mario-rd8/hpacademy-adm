import {
  BarChart3,
  BookOpen,
  CalendarDays,
  ClipboardCheck,
  ExternalLink,
  FileBarChart2,
  FolderKanban,
  GraduationCap,
  LogOut,
  MessageSquarePlus,
  Receipt,
  Settings,
  User,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { EvaFlowBadge } from './EvaFlowBadge';

export type DrawerSection =
  | null
  | 'students'
  | 'teachers'
  | 'courses'
  | 'calendar'
  | 'attendance'
  | 'dashboard'
  | 'billing'
  | 'settings'
  | 'profile';

interface SidebarProps {
  activeSection: DrawerSection;
  onSelectSection: (section: DrawerSection) => void;
  onNewConversation: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const CRM_URL = import.meta.env.VITE_CRM_URL || 'https://crm.hpacademy.com.br';

export function Sidebar({
  activeSection,
  onSelectSection,
  onNewConversation,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const { displayName, profile, signOut } = useAuth();

  function handleNav(section: DrawerSection) {
    onSelectSection(section);
    onCloseMobile();
  }

  const navItemClass = (active: boolean) =>
    `w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-semibold transition-all cursor-pointer ${
      active
        ? 'bg-[#012d63] text-white shadow-sm'
        : 'text-[#0f1f38] hover:bg-[#012d63]/6 hover:text-[#012d63]'
    }`;

  const subItemClass = (active: boolean) =>
    `w-full flex items-center gap-2 rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition-all cursor-pointer ${
      active
        ? 'bg-[#eb5b29]/12 text-[#eb5b29] font-semibold'
        : 'text-[#5a6577] hover:bg-[#012d63]/5 hover:text-[#012d63]'
    }`;

  const content = (
    <aside className="flex flex-col h-full w-64 bg-white border-r border-[#e5e9f0] select-none">
      {/* Header / Logo */}
      <div className="flex items-center justify-between px-4 py-4 border-b border-[#e5e9f0]">
        <button
          type="button"
          onClick={() => {
            onSelectSection(null);
            onCloseMobile();
          }}
          className="flex items-center gap-2 cursor-pointer"
          title="Voltar ao início"
        >
          <img
            src="/assets/HPAcademy_horizontal.svg"
            alt="HP Academy"
            className="h-7 w-auto"
          />
          <span className="rounded-md bg-[#eb5b29]/12 px-1.5 py-0.5 text-[10px] font-bold tracking-wider uppercase text-[#eb5b29]">
            ADM
          </span>
        </button>

        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Fechar menu"
          className="md:hidden p-1.5 rounded-lg text-[#5a6577] hover:bg-[#f6f7f9]"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Navegação principal */}
      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-1">
        <button
          type="button"
          onClick={() => {
            onNewConversation();
            onCloseMobile();
          }}
          className="w-full mb-3 flex items-center justify-center gap-2 rounded-xl bg-[#eb5b29] hover:bg-[#d44d1f] text-white px-3 py-2.5 text-xs font-bold tracking-wide uppercase shadow-sm shadow-[#eb5b29]/25 transition-all cursor-pointer"
        >
          <MessageSquarePlus className="h-4 w-4" />
          Nova Conversa
        </button>

        {/* Grupo Cadastros */}
        <div className="pt-1 pb-1">
          <div className="flex items-center gap-2 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-[#8a94a6]">
            <FolderKanban className="h-3.5 w-3.5 text-[#012d63]" />
            Cadastros
          </div>
          <div className="ml-4 pl-2.5 border-l border-[#e5e9f0] space-y-0.5 mt-0.5">
            <button
              type="button"
              onClick={() => handleNav('students')}
              className={subItemClass(activeSection === 'students')}
            >
              <GraduationCap className="h-3.5 w-3.5" />
              Alunos
            </button>
            <button
              type="button"
              onClick={() => handleNav('teachers')}
              className={subItemClass(activeSection === 'teachers')}
            >
              <UserCheck className="h-3.5 w-3.5" />
              Professores
            </button>
            <button
              type="button"
              onClick={() => handleNav('courses')}
              className={subItemClass(activeSection === 'courses')}
            >
              <BookOpen className="h-3.5 w-3.5" />
              Matérias e Cursos
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={() => handleNav('calendar')}
          className={navItemClass(activeSection === 'calendar')}
        >
          <CalendarDays className="h-4 w-4 shrink-0" />
          Calendário
        </button>

        <button
          type="button"
          onClick={() => handleNav('attendance')}
          className={navItemClass(activeSection === 'attendance')}
        >
          <ClipboardCheck className="h-4 w-4 shrink-0" />
          Ata de Aula
        </button>

        <button
          type="button"
          onClick={() => handleNav('dashboard')}
          className={navItemClass(activeSection === 'dashboard')}
        >
          <BarChart3 className="h-4 w-4 shrink-0" />
          Dashboard
        </button>

        <button
          type="button"
          onClick={() => handleNav('billing')}
          className={navItemClass(activeSection === 'billing')}
        >
          <Receipt className="h-4 w-4 shrink-0" />
          Emitir Cobrança
        </button>

        <button
          type="button"
          onClick={() => handleNav('settings')}
          className={navItemClass(activeSection === 'settings')}
        >
          <Settings className="h-4 w-4 shrink-0" />
          Configurações
        </button>

        <div
          className="w-full flex items-center justify-between rounded-xl px-3 py-2 text-[13px] font-semibold text-[#8a94a6] cursor-not-allowed"
          title="Previsto para a Fase 2"
        >
          <span className="flex items-center gap-2.5">
            <FileBarChart2 className="h-4 w-4 shrink-0" />
            Relatórios
          </span>
          <span className="text-[10px] font-semibold uppercase bg-[#f6f7f9] border border-[#e5e9f0] rounded-full px-2 py-0.5">
            Fase 2
          </span>
        </div>

        <div className="my-3 border-t border-[#e5e9f0]" />

        <a
          href={CRM_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="w-full flex items-center justify-between rounded-xl px-3 py-2 text-[13px] font-semibold text-[#012d63] hover:bg-[#012d63]/6 transition-colors"
        >
          <span>CRM Comercial</span>
          <ExternalLink className="h-4 w-4 text-[#eb5b29]" />
        </a>
      </nav>

      {/* Rodapé: Usuário + EvaFlow */}
      <div className="p-3 border-t border-[#e5e9f0] space-y-2.5 bg-[#f6f7f9]/60">
        <div className="rounded-2xl bg-white border border-[#e5e9f0] p-3 shadow-xs">
          <div className="flex items-center gap-2.5 mb-2.5">
            <div className="h-9 w-9 rounded-xl bg-[#012d63] text-white flex items-center justify-center font-bold text-xs shrink-0">
              {displayName.slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-[#0f1f38] truncate">{displayName}</p>
              <p className="text-[11px] text-[#8a94a6] capitalize truncate">
                {profile?.role || 'Equipe ADM'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => handleNav('profile')}
              className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold border transition-colors cursor-pointer ${
                activeSection === 'profile'
                  ? 'bg-[#012d63] text-white border-[#012d63]'
                  : 'bg-[#f6f7f9] text-[#0f1f38] border-[#e5e9f0] hover:border-[#012d63]/30'
              }`}
            >
              <User className="h-3 w-3" />
              Perfil
            </button>
            <button
              type="button"
              onClick={signOut}
              className="flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold bg-[#f6f7f9] text-[#5a6577] border border-[#e5e9f0] hover:bg-red-50 hover:text-red-600 hover:border-red-200 transition-colors cursor-pointer"
            >
              <LogOut className="h-3 w-3" />
              Sair
            </button>
          </div>
        </div>

        <div className="flex justify-center pt-0.5">
          <EvaFlowBadge inline />
        </div>
      </div>
    </aside>
  );

  return (
    <>
      {/* Desktop fixo */}
      <div className="hidden md:block shrink-0 h-dvh z-30">{content}</div>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div
            className="fixed inset-0 bg-[#012d63]/40 backdrop-blur-[2px]"
            onClick={onCloseMobile}
          />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
}
