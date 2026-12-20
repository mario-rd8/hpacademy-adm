import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, LogOut, Menu, ShieldAlert } from 'lucide-react';
import { AuthProvider, useAuth, type AdmFeatureKey } from './context/AuthContext';
import { HUB_URL, isRunningOnHpDomain } from './services/supabaseClient';
import { LoginScreen } from './components/LoginScreen';
import { Sidebar, type DrawerSection } from './components/Sidebar';
import { MiniDashboard } from './components/MiniDashboard';
import {
  ConversationalHome,
  type AiActionCard,
  type ChatMessage,
} from './components/ConversationalHome';
import { SlideDrawer } from './components/SlideDrawer';
import { UnsavedChangesModal } from './components/UnsavedChangesModal';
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
import { PublicContractPage } from './components/PublicContractPage';

export interface AttendancePrefill {
  classId: string;
  sessionDate: string;
  mode: 'past' | 'upcoming';
}

const DRAWER_META: Record<
  Exclude<DrawerSection, null>,
  { title: string; subtitle: string; expanded?: boolean }
> = {
  students: {
    title: 'Cadastro de Alunos & Matrículas',
    subtitle: 'Matrículas por curso, aulas particulares e acompanhamento financeiro',
  },
  teachers: {
    title: 'Cadastro de Professores',
    subtitle: 'Dados bancários, chave Pix (fonte única), contrato PDF e aluguel mensal',
  },
  courses: {
    title: 'Matérias e Turmas',
    subtitle: 'Disciplinas, cursos ativos, professores vinculados e horários fixos',
  },
  calendar: {
    title: 'Calendário de Aulas',
    subtitle: 'Timeline semanal e mensal · filtros por curso/evento, modal do dia e PDF',
    expanded: true,
  },
  attendance: {
    title: 'Ata de Aula',
    subtitle: 'Impressão A4, lançamento de presenças e histórico com impressão em lote',
  },
  dashboard: {
    title: 'Dashboard Financeiro',
    subtitle: 'Separação estrita entre Caixa Real HP (SSA + Aluguel) e Parceiros (ENEM + Particular)',
    expanded: true,
  },
  billing: {
    title: 'Central de Cobrança',
    subtitle: 'Cobrança progressiva por aluno (SSA Caixa HP, ENEM e Aulas Particulares)',
  },
  settings: {
    title: 'Configurações',
    subtitle: 'Cursos dinâmicos, combos, gateways (Asaas/PagBank), OpenRouter, WhatsApp e equipe',
  },
  profile: {
    title: 'Perfil do Usuário',
    subtitle: 'Edite seus dados pessoais, foto e senha de acesso',
  },
};

const SECTION_FEATURE_MAP: Partial<Record<Exclude<DrawerSection, null>, AdmFeatureKey>> = {
  students: 'operational',
  courses: 'operational',
  calendar: 'operational',
  attendance: 'operational',
  teachers: 'teachers',
  billing: 'billing',
  dashboard: 'financial',
  settings: 'settings',
};

function AdmWorkspace() {
  const {
    session,
    displayName,
    hasAdmAccess,
    mustChangePassword,
    canAccessFeature,
    loading,
    signOut,
  } = useAuth();
  const [activeSection, setActiveSection] = useState<DrawerSection>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<
    Array<{ id: string; title: string; last_message_at: string }>
  >([]);
  const [conversationKey, setConversationKey] = useState(0);
  const [chatBusy, setChatBusy] = useState(false);
  const [dashRefreshKey, setDashRefreshKey] = useState(0);
  const [billingStudentId, setBillingStudentId] = useState<string | null>(null);
  const [attendancePrefill, setAttendancePrefill] = useState<AttendancePrefill | null>(null);

  // Proteção global contra perda de dados (Dirty State)
  const [isDrawerDirty, setIsDrawerDirty] = useState(false);
  const saveHandlerRef = useRef<(() => Promise<boolean>) | null>(null);
  const [pendingNav, setPendingNav] = useState<(() => void) | null>(null);
  const [savingBeforeLeave, setSavingBeforeLeave] = useState(false);

  const registerSaveHandler = useCallback((fn: (() => Promise<boolean>) | null) => {
    saveHandlerRef.current = fn;
  }, []);

  // Aviso nativo do navegador ao tentar fechar/atualizar aba com alterações pendentes
  useEffect(() => {
    if (!isDrawerDirty) return;
    function onBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = '';
    }
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDrawerDirty]);

  const loadConversationList = useCallback(async () => {
    if (!session?.access_token) return;
    try {
      const resp = await fetch('/api/ai/conversations', {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!resp.ok) return;
      const data = await resp.json();
      if (Array.isArray(data.conversations)) {
        setConversations(data.conversations);
      }
    } catch {
      // ok em modo vite-only
    }
  }, [session?.access_token]);

  // Carrega memória persistida da conversa ativa do usuário + lista de histórico ao iniciar sessão
  useEffect(() => {
    if (!session?.access_token) return;
    let active = true;
    async function loadConversation() {
      try {
        const resp = await fetch('/api/ai/conversation', {
          headers: { Authorization: `Bearer ${session?.access_token || ''}` },
        });
        if (!resp.ok || !active) return;
        const data = await resp.json();
        if (!active) return;
        if (data.conversationId) setConversationId(data.conversationId);
        if (Array.isArray(data.messages) && data.messages.length > 0) {
          setMessages(data.messages as ChatMessage[]);
        }
      } catch {
        // ok em modo vite-only
      }
    }
    loadConversation();
    loadConversationList();
    return () => {
      active = false;
    };
  }, [session?.access_token, loadConversationList]);

  function guardNavigation(action: () => void) {
    if (isDrawerDirty && activeSection) {
      setPendingNav(() => action);
    } else {
      action();
    }
  }

  function handleSelectSection(next: DrawerSection) {
    if (next === activeSection) return;
    if (next) {
      const requiredFeature = SECTION_FEATURE_MAP[next];
      if (requiredFeature && !canAccessFeature(requiredFeature)) {
        return;
      }
    }
    guardNavigation(() => {
      setIsDrawerDirty(false);
      saveHandlerRef.current = null;
      if (next !== 'attendance') setAttendancePrefill(null);
      setActiveSection(next);
    });
  }

  function handleCloseDrawer() {
    guardNavigation(() => {
      setIsDrawerDirty(false);
      saveHandlerRef.current = null;
      setActiveSection(null);
    });
  }

  async function handleModalSaveAndLeave() {
    if (!saveHandlerRef.current) {
      handleModalDiscard();
      return;
    }
    setSavingBeforeLeave(true);
    try {
      const ok = await saveHandlerRef.current();
      if (ok) {
        setIsDrawerDirty(false);
        const nav = pendingNav;
        setPendingNav(null);
        nav?.();
      }
    } finally {
      setSavingBeforeLeave(false);
    }
  }

  function handleModalDiscard() {
    setIsDrawerDirty(false);
    saveHandlerRef.current = null;
    const nav = pendingNav;
    setPendingNav(null);
    nav?.();
  }

  // SSO: em produção (*.hpacademy.com.br), redireciona automaticamente para o HP Hub se deslogado ou com 1º acesso pendente
  useEffect(() => {
    if (loading) return;
    if (!session && isRunningOnHpDomain()) {
      const target = `${HUB_URL}/?redirect=${encodeURIComponent(window.location.href)}`;
      window.location.replace(target);
      return;
    }
    if (session && mustChangePassword && isRunningOnHpDomain()) {
      window.location.replace(HUB_URL);
    }
  }, [loading, session, mustChangePassword]);

  if (loading) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#f6f7f9] text-[#012d63] gap-2">
        <Loader2 className="h-5 w-5 animate-spin text-[#eb5b29]" />
        <span className="text-sm font-semibold">Carregando HP Academy ADM...</span>
      </div>
    );
  }

  if (!session) {
    if (isRunningOnHpDomain()) {
      return (
        <div className="min-h-dvh flex items-center justify-center bg-[#012d63] text-white gap-2.5">
          <Loader2 className="h-5 w-5 animate-spin text-[#eb5b29]" />
          <span className="text-sm font-semibold">Redirecionando para o HP Academy Hub...</span>
        </div>
      );
    }
    return <LoginScreen />;
  }

  if (mustChangePassword) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#012d63] text-white gap-2.5">
        <Loader2 className="h-5 w-5 animate-spin text-[#eb5b29]" />
        <span className="text-sm font-semibold">Redirecionando para definir sua nova senha no Hub...</span>
      </div>
    );
  }

  if (!hasAdmAccess) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#f6f7f9] px-5 py-10">
        <div className="w-full max-w-md rounded-3xl bg-white border border-[#d0d9e6] p-7 text-center">
          <div className="mx-auto mb-4 h-12 w-12 rounded-2xl bg-[#eb5b29]/12 text-[#eb5b29] flex items-center justify-center">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1 className="text-lg font-bold text-[#012d63]">Acesso não liberado</h1>
          <p className="text-sm text-[#5a6577] mt-2 leading-relaxed">
            Olá, <strong>{displayName}</strong>. Sua conta não possui permissão para acessar o{' '}
            <strong>HP ADM</strong>. Fale com o Mário caso precise de liberação.
          </p>
          <div className="mt-6 flex flex-col sm:flex-row gap-2.5 justify-center">
            <a
              href={HUB_URL}
              className="inline-flex items-center justify-center rounded-xl bg-[#012d63] hover:bg-[#001f47] text-white px-5 py-2.5 text-xs font-bold uppercase tracking-wider transition-colors"
            >
              Voltar ao HP Hub
            </a>
            <button
              type="button"
              onClick={signOut}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#d0d9e6] bg-[#f6f7f9] hover:bg-[#e8edf5] text-[#5a6577] px-4 py-2.5 text-xs font-semibold transition-colors cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sair
            </button>
          </div>
        </div>
      </div>
    );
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
          conversationId,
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

      if (data.conversationId) {
        setConversationId(data.conversationId);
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
    if (approved && card.type === 'open_billing') {
      const sid = typeof card.payload?.student_id === 'string' ? card.payload.student_id : null;
      if (sid) setBillingStudentId(sid);
      handleSelectSection('billing');
    } else if (approved && card.type === 'prefill_student') {
      handleSelectSection('students');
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

  async function handleNewConversation() {
    guardNavigation(async () => {
      setIsDrawerDirty(false);
      saveHandlerRef.current = null;
      setMessages([]);
      setActiveSection(null);
      setConversationKey((k) => k + 1);
      try {
        const resp = await fetch('/api/ai/conversation/new', {
          method: 'POST',
          headers: { Authorization: `Bearer ${session?.access_token || ''}` },
        });
        if (resp.ok) {
          const data = await resp.json();
          setConversationId(data.conversationId || null);
          loadConversationList();
        }
      } catch {
        setConversationId(null);
      }
    });
  }

  async function handleSelectConversation(targetId: string) {
    if (!session?.access_token || !targetId) return;
    try {
      const resp = await fetch(`/api/ai/conversation?id=${encodeURIComponent(targetId)}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!resp.ok) return;
      const data = await resp.json();
      setConversationId(data.conversationId || targetId);
      setMessages(Array.isArray(data.messages) ? (data.messages as ChatMessage[]) : []);
      setConversationKey((k) => k + 1);
    } catch {
      // ignora erro de rede silenciosamente
    }
  }

  const drawerInfo = activeSection ? DRAWER_META[activeSection] : null;

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-[#f6f7f9]">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={handleSelectSection}
        onNewConversation={handleNewConversation}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <main className="flex-1 flex flex-col min-w-0 h-dvh relative">
        <header className="md:hidden shrink-0 z-30 flex items-center justify-between px-4 py-3 bg-white border-b border-[#d8e0ec]">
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
            onClick={handleCloseDrawer}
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
          conversations={conversations}
          activeConversationId={conversationId}
          onSelectConversation={handleSelectConversation}
          onRefreshConversations={loadConversationList}
          onSendMessage={handleSendMessage}
          onResolveActionCard={handleResolveActionCard}
        />
      </main>

      <SlideDrawer
        open={Boolean(activeSection)}
        title={drawerInfo?.title ?? ''}
        subtitle={drawerInfo?.subtitle}
        expanded={Boolean(drawerInfo?.expanded)}
        onClose={handleCloseDrawer}
      >
        {activeSection === 'profile' && <ProfileView />}
        {activeSection === 'settings' && (
          <SettingsView
            onDirtyChange={setIsDrawerDirty}
            registerSaveHandler={registerSaveHandler}
          />
        )}
        {activeSection === 'teachers' && <TeachersView />}
        {activeSection === 'courses' && (
          <CoursesView
            onDirtyChange={setIsDrawerDirty}
            registerSaveHandler={registerSaveHandler}
          />
        )}
        {activeSection === 'students' && (
          <StudentsView
            onDataChanged={() => setDashRefreshKey((k) => k + 1)}
            onDirtyChange={setIsDrawerDirty}
            registerSaveHandler={registerSaveHandler}
            onEmitBilling={(studentId) => {
              setBillingStudentId(studentId);
              handleSelectSection('billing');
            }}
          />
        )}
        {activeSection === 'billing' && <BillingView initialStudentId={billingStudentId} />}
        {activeSection === 'calendar' && (
          <CalendarView
            onOpenAttendance={(prefill) => {
              setAttendancePrefill(prefill);
              setActiveSection('attendance');
            }}
          />
        )}
        {activeSection === 'attendance' && (
          <AttendanceView initialPrefill={attendancePrefill} />
        )}
        {activeSection === 'dashboard' && <DashboardView />}
      </SlideDrawer>

      <UnsavedChangesModal
        open={Boolean(pendingNav)}
        screenLabel={drawerInfo?.title || 'esta tela'}
        saving={savingBeforeLeave}
        canSave={Boolean(saveHandlerRef.current)}
        onSaveAndLeave={handleModalSaveAndLeave}
        onDiscard={handleModalDiscard}
        onContinueEditing={() => setPendingNav(null)}
      />
    </div>
  );
}

function getPublicRoute():
  | { type: 'reservation'; token: string | null }
  | { type: 'contract'; token: string }
  | { type: 'none' } {
  if (typeof window === 'undefined') return { type: 'none' };
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/reserva') return { type: 'reservation', token: null };
  if (path.startsWith('/reserva/')) {
    const token = decodeURIComponent(path.slice('/reserva/'.length).split('/')[0] || '');
    return { type: 'reservation', token: token || null };
  }
  if (path.startsWith('/contrato/')) {
    const token = decodeURIComponent(path.slice('/contrato/'.length).split('/')[0] || '');
    if (token) return { type: 'contract', token };
  }
  return { type: 'none' };
}

export function App() {
  const publicRoute = getPublicRoute();
  if (publicRoute.type === 'reservation') {
    return <PublicReservationPage token={publicRoute.token} />;
  }
  if (publicRoute.type === 'contract') {
    return <PublicContractPage token={publicRoute.token} />;
  }

  return (
    <AuthProvider>
      <AdmWorkspace />
    </AuthProvider>
  );
}

export default App;
