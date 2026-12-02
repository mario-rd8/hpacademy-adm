import { useState } from 'react';
import { Loader2, Menu } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LoginScreen } from './components/LoginScreen';
import { Sidebar, type DrawerSection } from './components/Sidebar';
import { MiniDashboard } from './components/MiniDashboard';
import {
  ConversationalHome,
  type AiActionCard,
  type ChatMessage,
} from './components/ConversationalHome';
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
import { PublicReservationPage } from './components/PublicReservationPage';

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
  const { session, displayName, loading } = useAuth();
  const [activeSection, setActiveSection] = useState<DrawerSection>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationKey, setConversationKey] = useState(0);
  const [chatBusy, setChatBusy] = useState(false);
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

  async function handleSendMessage(text: string, attachment?: { name: string; dataUrl: string }) {
    const now = new Date().toISOString();
    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: text,
      attachmentName: attachment?.name,
      attachmentPreview: attachment?.dataUrl,
      createdAt: now,
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setChatBusy(true);

    try {
      const resp = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token || ''}`,
        },
        body: JSON.stringify({
          message: text,
          history: messages.map((m) => ({ role: m.role, content: m.content })),
          attachmentDataUrl: attachment?.dataUrl || null,
          userName: displayName,
        }),
      });

      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data.error || 'Não foi possível consultar o Assistente IA.');
      }

      if (data.didMutate) {
        setDashRefreshKey((k) => k + 1);
      }

      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: data.reply || 'Pronto!',
          actionCard: data.actionCard || null,
          createdAt: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          content:
            err instanceof Error
              ? `⚠️ ${err.message}`
              : '⚠️ Erro ao conectar com o Assistente IA.',
          createdAt: new Date().toISOString(),
        },
      ]);
    } finally {
      setChatBusy(false);
    }
  }

  async function handleResolveActionCard(
    messageId: string,
    card: AiActionCard,
    approved: boolean
  ) {
    // Ações de navegação assistida
    if (approved && card.type === 'open_billing') {
      const sid = typeof card.payload?.student_id === 'string' ? card.payload.student_id : null;
      if (sid) setBillingStudentId(sid);
      setActiveSection('billing');
    } else if (approved && card.type === 'prefill_student') {
      setActiveSection('students');
    }

    const resp = await fetch('/api/ai/confirm', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session?.access_token || ''}`,
      },
      body: JSON.stringify({
        actionCard: card,
        approved,
        userName: displayName,
      }),
    });

    const data = await resp.json().catch(() => ({}));
    const finalStatus: 'confirmed' | 'rejected' = approved && resp.ok ? 'confirmed' : 'rejected';

    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId && m.actionCard
          ? { ...m, actionCard: { ...m.actionCard, status: finalStatus } }
          : m
      )
    );

    if (approved && resp.ok) {
      setDashRefreshKey((k) => k + 1);
      if (data.message) {
        setMessages((prev) => [
          ...prev,
          {
            id: crypto.randomUUID(),
            role: 'assistant',
            content: `✅ ${data.message}`,
            createdAt: new Date().toISOString(),
          },
        ]);
      }
    }
  }

  function handleNewConversation() {
    setMessages([]);
    setActiveSection(null);
    setConversationKey((k) => k + 1);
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

      <main className="flex-1 flex flex-col min-w-0 h-dvh relative">
        <header className="md:hidden shrink-0 z-30 flex items-center justify-between px-4 py-3 bg-white border-b border-[#e5e9f0]">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Abrir menu"
            className="p-2 -ml-2 rounded-xl text-[#012d63] hover:bg-[#f6f7f9] cursor-pointer"
          >
            <Menu className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => setActiveSection(null)}
            className="flex items-center gap-1.5 cursor-pointer"
          >
            <img src="/assets/HPAcademy_horizontal.svg" alt="HP Academy" className="h-6 w-auto" />
            <span className="rounded bg-[#eb5b29]/12 px-1.5 py-0.5 text-[10px] font-bold uppercase text-[#eb5b29]">
              ADM
            </span>
          </button>
          <div className="w-9" />
        </header>

        <MiniDashboard visible={messages.length === 0} refreshKey={dashRefreshKey} />

        <ConversationalHome
          messages={messages}
          busy={chatBusy}
          conversationKey={conversationKey}
          onSendMessage={handleSendMessage}
          onResolveActionCard={handleResolveActionCard}
        />
      </main>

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
        {activeSection === 'billing' && <BillingView initialStudentId={billingStudentId} />}
        {activeSection === 'calendar' && <CalendarView />}
        {activeSection === 'attendance' && <AttendanceView />}
        {activeSection === 'dashboard' && <DashboardView />}
      </SlideDrawer>
    </div>
  );
}

function getPublicReservationRoute(): { isPublic: boolean; token: string | null } {
  if (typeof window === 'undefined') return { isPublic: false, token: null };
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/reserva') return { isPublic: true, token: null };
  if (path.startsWith('/reserva/')) {
    const token = decodeURIComponent(path.slice('/reserva/'.length).split('/')[0] || '');
    return { isPublic: true, token: token || null };
  }
  return { isPublic: false, token: null };
}

export function App() {
  const publicRoute = getPublicReservationRoute();
  if (publicRoute.isPublic) {
    return <PublicReservationPage token={publicRoute.token} />;
  }

  return (
    <AuthProvider>
      <AdmWorkspace />
    </AuthProvider>
  );
}

export default App;
