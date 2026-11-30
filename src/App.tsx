import { useState } from 'react';
import { Loader2, Menu } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LoginScreen } from './components/LoginScreen';
import { Sidebar, type DrawerSection } from './components/Sidebar';
import { MiniDashboard } from './components/MiniDashboard';
import { ConversationalHome } from './components/ConversationalHome';
import { SlideDrawer } from './components/SlideDrawer';
import { ProfileView } from './components/ProfileView';
import { SettingsView } from './components/SettingsView';
import { TeachersView } from './components/TeachersView';
import { CoursesView } from './components/CoursesView';
import { StudentsView } from './components/StudentsView';
import { BillingView } from './components/BillingView';
import { CalendarView } from './components/CalendarView';
import { AttendanceView } from './components/AttendanceView';
import { DashboardView } from './components/DashboardView';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

const DRAWER_META: Record<
  Exclude<DrawerSection, null>,
  { title: string; subtitle: string; expanded?: boolean }
> = {
  students: {
    title: 'Cadastro de Alunos & Matrículas',
    subtitle: 'Matrículas híbridas (ENEM, SSA, Particular) e acompanhamento financeiro',
  },
  teachers: {
    title: 'Cadastro de Professores',
    subtitle: 'Dados bancários, chave Pix (fonte única) e aluguel mensal',
  },
  courses: {
    title: 'Cursos, Matérias e Turmas',
    subtitle: 'Modalidades ENEM, SSA 1/2/3 e Particular com horários',
  },
  calendar: {
    title: 'Calendário de Aulas',
    subtitle: 'Grade semanal e mensal (Seg–Dom) · turmas travadas e aulas particulares',
    expanded: true,
  },
  attendance: {
    title: 'Ata de Aula',
    subtitle: 'Impressão A4 em 1 página e lançamento de presenças (apenas alunos ativos)',
  },
  dashboard: {
    title: 'Dashboard Financeiro',
    subtitle: 'Separação estrita entre Caixa Real HP (SSA + Aluguel) e Parceiros (ENEM + Particular)',
    expanded: true,
  },
  billing: {
    title: 'Central de Cobrança',
    subtitle: 'Asaas (SSA) e Pix BR Code com QR Code (ENEM / Particular)',
  },
  settings: {
    title: 'Configurações',
    subtitle: 'Integrações OpenRouter, Evolution API, Asaas e Regras de Combos',
  },
  profile: {
    title: 'Perfil do Usuário',
    subtitle: 'Edite seus dados pessoais, foto e senha de acesso',
  },
};

function AdmWorkspace() {
  const { session, loading } = useAuth();
  const [activeSection, setActiveSection] = useState<DrawerSection>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [dashRefreshKey, setDashRefreshKey] = useState(0);
  const [billingStudentId, setBillingStudentId] = useState<string | null>(null);

  if (loading) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#f6f7f9] text-[#012d63] gap-2">
        <Loader2 className="h-5 w-5 animate-spin text-[#eb5b29]" />
        <span className="text-sm font-semibold">Carregando HP Academy ADM...</span>
      </div>
    );
  }

  if (!session) {
    return <LoginScreen />;
  }

  function handleSendMessage(text: string) {
    const now = new Date().toISOString();
    setMessages((prev) => [
      ...prev,
      { id: crypto.randomUUID(), role: 'user', content: text, createdAt: now },
      {
        id: crypto.randomUUID(),
        role: 'assistant',
        content:
          'Recebido! O motor do Assistente Conversacional com OpenRouter, consultas ao banco e leitura de comprovantes será conectado na Sprint 5. Enquanto isso, você já pode cadastrar Professores, Matérias/Turmas e Regras de Combos pelo menu lateral.',
        createdAt: now,
      },
    ]);
  }

  function handleNewConversation() {
    setMessages([]);
    setActiveSection(null);
  }

  const drawerInfo = activeSection ? DRAWER_META[activeSection] : null;

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-[#f6f7f9]">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        onNewConversation={handleNewConversation}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      {/* Área central 100% conversacional */}
      <main className="flex-1 flex flex-col min-w-0 h-dvh relative">
        {/* Header Mobile */}
        <header className="md:hidden shrink-0 flex items-center justify-between px-4 py-3 bg-white border-b border-[#e5e9f0]">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Abrir menu"
            className="p-2 -ml-2 rounded-xl text-[#012d63] hover:bg-[#f6f7f9]"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="flex items-center gap-1.5">
            <img src="/assets/HPAcademy_horizontal.svg" alt="HP Academy" className="h-6 w-auto" />
            <span className="rounded bg-[#eb5b29]/12 px-1.5 py-0.5 text-[10px] font-bold uppercase text-[#eb5b29]">
              ADM
            </span>
          </div>
          <div className="w-9" />
        </header>

        {/* Mini-dashboard no topo — desaparece ao iniciar conversa */}
        <MiniDashboard visible={messages.length === 0} refreshKey={dashRefreshKey} />

        {/* Conversacional */}
        <ConversationalHome messages={messages} onSendMessage={handleSendMessage} />
      </main>

      {/* Gaveta Lateral sobreposta ao conversacional (nunca cobre o menu esquerdo) */}
      <SlideDrawer
        open={Boolean(activeSection)}
        title={drawerInfo?.title ?? ''}
        subtitle={drawerInfo?.subtitle}
        expanded={Boolean(drawerInfo?.expanded)}
        onClose={() => setActiveSection(null)}
      >
        {activeSection === 'profile' && <ProfileView />}
        {activeSection === 'settings' && <SettingsView />}
        {activeSection === 'teachers' && <TeachersView />}
        {activeSection === 'courses' && <CoursesView />}
        {activeSection === 'students' && (
          <StudentsView
            onDataChanged={() => setDashRefreshKey((k) => k + 1)}
            onEmitBilling={(studentId) => {
              setBillingStudentId(studentId);
              setActiveSection('billing');
            }}
          />
        )}
        {activeSection === 'billing' && (
          <BillingView initialStudentId={billingStudentId} />
        )}
        {activeSection === 'calendar' && <CalendarView />}
        {activeSection === 'attendance' && <AttendanceView />}
        {activeSection === 'dashboard' && <DashboardView />}
      </SlideDrawer>
    </div>
  );
}

export function App() {
  return (
    <AuthProvider>
      <AdmWorkspace />
    </AuthProvider>
  );
}

export default App;
