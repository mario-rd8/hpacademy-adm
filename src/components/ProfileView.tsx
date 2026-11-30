import { useState, useEffect, type FormEvent, type ChangeEvent } from 'react';
import { Camera, CheckCircle2, Eye, EyeOff, KeyRound, Loader2, Save, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { crmDb, supabase } from '../services/supabaseClient';
import { formatPhoneMask, normalizePhoneToDb } from '../utils/format';

export function ProfileView() {
  const { user, profile, refreshProfile } = useAuth();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showOldPassword, setShowOldPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!profile) return;
    setFullName(profile.full_name || '');
    setEmail(profile.email || '');
    setWhatsapp(formatPhoneMask(profile.phone || ''));
    setAvatarUrl(profile.avatar_url || null);
  }, [profile]);

  useEffect(() => {
    let active = true;
    async function loadSignedAvatar() {
      if (!avatarUrl) {
        setAvatarPreview(null);
        return;
      }
      if (avatarUrl.startsWith('http')) {
        setAvatarPreview(avatarUrl);
        return;
      }
      const { data } = await supabase.storage.from('adm-media').createSignedUrl(avatarUrl, 3600);
      if (active && data?.signedUrl) {
        setAvatarPreview(data.signedUrl);
      }
    }
    loadSignedAvatar();
    return () => {
      active = false;
    };
  }, [avatarUrl]);

  async function handlePhotoUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !user) return;
    setUploadingPhoto(true);
    setFeedback(null);

    try {
      const ext = file.name.split('.').pop()?.toLowerCase() || 'png';
      const storagePath = `avatars/${user.id}-${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from('adm-media')
        .upload(storagePath, file, { upsert: true });

      if (upErr) throw upErr;

      const { error: dbErr } = await crmDb()
        .from('profiles')
        .update({ avatar_url: storagePath })
        .eq('id', user.id);

      if (dbErr) throw dbErr;

      setAvatarUrl(storagePath);
      await refreshProfile();
      setFeedback({ type: 'success', text: 'Foto de perfil atualizada!' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Não foi possível enviar a foto.',
      });
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    setFeedback(null);

    try {
      const updates: Record<string, unknown> = {
        full_name: fullName.trim(),
        email: email.trim() || null,
      };

      const cleanPhone = normalizePhoneToDb(whatsapp);
      if (cleanPhone.length >= 12) {
        updates.phone = cleanPhone;
      }

      const { error: profErr } = await crmDb().from('profiles').update(updates).eq('id', user.id);
      if (profErr) throw profErr;

      // Alteração de senha opcional
      if (newPassword.trim()) {
        if (!oldPassword.trim()) {
          throw new Error('Informe a senha antiga para definir uma nova senha.');
        }
        if (newPassword.trim().length < 6) {
          throw new Error('A nova senha deve ter pelo menos 6 caracteres.');
        }
        if (user.email) {
          const { error: verifyErr } = await supabase.auth.signInWithPassword({
            email: user.email,
            password: oldPassword,
          });
          if (verifyErr) {
            throw new Error('A senha antiga informada está incorreta.');
          }
        }
        const { error: pwErr } = await supabase.auth.updateUser({ password: newPassword.trim() });
        if (pwErr) throw pwErr;
        setOldPassword('');
        setNewPassword('');
      }

      await refreshProfile();
      setFeedback({ type: 'success', text: 'Alterações salvas com sucesso!' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erro ao salvar perfil.',
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSave} className="space-y-6">
      {/* Avatar */}
      <div className="flex items-center gap-4">
        <div className="relative h-16 w-16 rounded-2xl bg-[#012d63]/10 border border-[#e5e9f0] overflow-hidden flex items-center justify-center shrink-0">
          {avatarPreview ? (
            <img src={avatarPreview} alt={fullName} className="h-full w-full object-cover" />
          ) : (
            <User className="h-7 w-7 text-[#012d63]" />
          )}
          {uploadingPhoto && (
            <div className="absolute inset-0 bg-white/80 flex items-center justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-[#012d63]" />
            </div>
          )}
        </div>
        <div>
          <p className="text-sm font-semibold text-[#0f1f38]">{fullName || 'Usuário'}</p>
          <p className="text-xs text-[#5a6577] mb-2">
            Função: <span className="capitalize font-medium">{profile?.role || 'administrativo'}</span>
          </p>
          <label className="inline-flex items-center gap-1.5 rounded-lg border border-[#e5e9f0] bg-white px-3 py-1.5 text-xs font-semibold text-[#012d63] hover:bg-[#f6f7f9] cursor-pointer transition-colors">
            <Camera className="h-3.5 w-3.5" />
            Alterar foto
            <input type="file" accept="image/*" className="hidden" onChange={handlePhotoUpload} />
          </label>
        </div>
      </div>

      {/* Dados básicos */}
      <div className="space-y-3.5">
        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
            Nome
          </label>
          <input
            type="text"
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-3.5 py-2.5 text-sm font-medium text-[#0f1f38] focus:border-[#012d63] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#012d63]/15"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
            E-mail
          </label>
          <input
            type="email"
            placeholder="nome@hpacademy.com.br"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-3.5 py-2.5 text-sm font-medium text-[#0f1f38] focus:border-[#012d63] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#012d63]/15"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
            WhatsApp
          </label>
          <input
            type="tel"
            value={whatsapp}
            onChange={(e) => setWhatsapp(formatPhoneMask(e.target.value))}
            placeholder="(81) 99999-9999"
            className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] px-3.5 py-2.5 text-sm font-medium text-[#0f1f38] focus:border-[#012d63] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#012d63]/15"
          />
        </div>
      </div>

      {/* Mudar senha */}
      <div className="pt-4 border-t border-[#e5e9f0] space-y-3.5">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#012d63]">
          <KeyRound className="h-4 w-4 text-[#eb5b29]" />
          Mudar a senha
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
            Senha antiga
          </label>
          <div className="relative">
            <input
              type={showOldPassword ? 'text' : 'password'}
              value={oldPassword}
              onChange={(e) => setOldPassword(e.target.value)}
              placeholder="Digite sua senha atual"
              className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] pl-3.5 pr-10 py-2.5 text-sm font-medium text-[#0f1f38] focus:border-[#012d63] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#012d63]/15"
            />
            <button
              type="button"
              onClick={() => setShowOldPassword((v) => !v)}
              aria-label="Mostrar ou ocultar senha antiga"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#8a94a6] hover:text-[#012d63] transition-colors cursor-pointer"
            >
              {showOldPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-[#5a6577] mb-1">
            Senha nova
          </label>
          <div className="relative">
            <input
              type={showNewPassword ? 'text' : 'password'}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Mínimo 6 caracteres"
              className="w-full rounded-xl border border-[#e5e9f0] bg-[#f6f7f9] pl-3.5 pr-10 py-2.5 text-sm font-medium text-[#0f1f38] focus:border-[#012d63] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#012d63]/15"
            />
            <button
              type="button"
              onClick={() => setShowNewPassword((v) => !v)}
              aria-label="Mostrar ou ocultar senha nova"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#8a94a6] hover:text-[#012d63] transition-colors cursor-pointer"
            >
              {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl px-3.5 py-2.5 text-xs font-medium flex items-center gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border border-emerald-200 text-emerald-700'
              : 'bg-red-50 border border-red-200 text-red-700'
          }`}
        >
          {feedback.type === 'success' && <CheckCircle2 className="h-4 w-4 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}

      <button
        type="submit"
        disabled={saving}
        className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#eb5b29] hover:bg-[#d44d1f] text-white font-semibold py-3 text-sm shadow-md shadow-[#eb5b29]/20 disabled:opacity-60 transition-all cursor-pointer"
      >
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
        Salvar Alterações
      </button>
    </form>
  );
}
