import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { crmDb, hubDb, supabase } from '../services/supabaseClient';
import type { UserProfile } from '../types/database.types';
import { phoneToVirtualEmail } from '../utils/format';

export type AdmFeatureKey =
  | 'operational'
  | 'teachers'
  | 'billing'
  | 'financial'
  | 'settings';

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: UserProfile | null;
  displayName: string;
  jobRole: string;
  hasAdmAccess: boolean;
  mustChangePassword: boolean;
  allowedFeatures: AdmFeatureKey[];
  canAccessFeature: (key: AdmFeatureKey) => boolean;
  loading: boolean;
  signInWithPhone: (phone: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [displayName, setDisplayName] = useState<string>('Equipe HP');
  const [jobRole, setJobRole] = useState<string>('administrativo');
  const [hasAdmAccess, setHasAdmAccess] = useState<boolean>(false);
  const [mustChangePassword, setMustChangePassword] = useState<boolean>(false);
  const [allowedFeatures, setAllowedFeatures] = useState<AdmFeatureKey[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  async function resolveProfileAndAccess(user: User | null) {
    if (!user) {
      setProfile(null);
      setDisplayName('Equipe HP');
      setJobRole('administrativo');
      setHasAdmAccess(false);
      setMustChangePassword(false);
      setAllowedFeatures([]);
      return;
    }

    const metaName = user.user_metadata?.full_name as string | undefined;
    if (metaName) setDisplayName(metaName);

    const [hubProfileRes, crmProfileRes, accessRes, featuresRes] = await Promise.all([
      hubDb()
        .from('profiles')
        .select('id, full_name, nickname, whatsapp, email, avatar_url, job_role, must_change_password, is_active, created_at')
        .eq('id', user.id)
        .maybeSingle(),
      crmDb()
        .from('profiles')
        .select('id, full_name, phone, email, avatar_url, role, created_at')
        .eq('id', user.id)
        .maybeSingle(),
      hubDb().rpc('has_access', { p_resource_slug: 'adm' }),
      hubDb().rpc('get_my_features', { p_resource_slug: 'adm' }),
    ]);

    const hubProf = hubProfileRes.data;
    const crmProf = crmProfileRes.data;

    if (hubProf) {
      setProfile({
        id: hubProf.id,
        full_name: hubProf.full_name,
        phone: hubProf.whatsapp,
        email: hubProf.email || crmProf?.email || '',
        avatar_url: hubProf.avatar_url || crmProf?.avatar_url || null,
        role: hubProf.job_role || crmProf?.role || 'Staff',
        created_at: hubProf.created_at,
      } as UserProfile);
      setDisplayName(hubProf.nickname || hubProf.full_name || metaName || 'Equipe HP');
      setJobRole(hubProf.job_role || 'Staff');
      setMustChangePassword(Boolean(hubProf.must_change_password));
    } else if (crmProf) {
      setProfile(crmProf as UserProfile);
      setDisplayName(crmProf.full_name || metaName || 'Equipe HP');
      setJobRole(crmProf.role || 'administrativo');
      setMustChangePassword(false);
    }

    setHasAdmAccess(Boolean(accessRes.data === true));
    const rawFeatures = Array.isArray(featuresRes.data) ? (featuresRes.data as AdmFeatureKey[]) : [];
    setAllowedFeatures(rawFeatures);
  }

  useEffect(() => {
    let active = true;

    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session);
      resolveProfileAndAccess(data.session?.user ?? null).finally(() => {
        if (active) setLoading(false);
      });
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      resolveProfileAndAccess(nextSession?.user ?? null);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  async function signInWithPhone(phone: string, password: string) {
    const email = phoneToVirtualEmail(phone);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      if (error.message.toLowerCase().includes('invalid login')) {
        throw new Error('Telefone ou senha inválidos. Verifique seus dados e tente novamente.');
      }
      throw new Error(error.message);
    }
  }

  async function signOut() {
    await supabase.auth.signOut();
  }

  async function refreshProfile() {
    await resolveProfileAndAccess(session?.user ?? null);
  }

  function canAccessFeature(key: AdmFeatureKey): boolean {
    if (jobRole === 'Desenvolvedor') return true;
    return allowedFeatures.includes(key);
  }

  return (
    <AuthContext.Provider
      value={{
        session,
        user: session?.user ?? null,
        profile,
        displayName,
        jobRole,
        hasAdmAccess,
        mustChangePassword,
        allowedFeatures,
        canAccessFeature,
        loading,
        signInWithPhone,
        signOut,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth deve ser usado dentro de AuthProvider');
  return ctx;
}
