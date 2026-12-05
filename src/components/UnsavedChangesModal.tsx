import { createPortal } from 'react-dom';
import { AlertCircle, Loader2, Save, Trash2, X } from 'lucide-react';

interface UnsavedChangesModalProps {
  open: boolean;
  screenLabel: string;
  saving?: boolean;
  canSave?: boolean;
  onSaveAndLeave: () => void;
  onDiscard: () => void;
  onContinueEditing: () => void;
}

export function UnsavedChangesModal({
  open,
  screenLabel,
  saving = false,
  canSave = true,
  onSaveAndLeave,
  onDiscard,
  onContinueEditing,
}: UnsavedChangesModalProps) {
  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 animate-modal-backdrop">
      <div
        onClick={() => {
          if (!saving) onContinueEditing();
        }}
        className="fixed inset-0 bg-[#012d63]/45 backdrop-blur-[2px]"
      />
      <div className="relative z-10 w-full max-w-md rounded-2xl border border-[#d0d9e6] bg-white p-5 space-y-4 animate-modal-enter">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 border border-amber-200 text-amber-600">
              <AlertCircle className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#012d63]">Alterações não salvas</h3>
              <p className="text-xs text-[#5a6577] mt-1 leading-relaxed">
                Você fez alterações em <strong className="text-[#0f1f38]">{screenLabel}</strong> que
                ainda não foram salvas. O que deseja fazer?
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onContinueEditing}
            disabled={saving}
            className="p-1 rounded-lg text-[#8a94a6] hover:text-[#012d63] hover:bg-[#f6f7f9] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-col sm:flex-row-reverse items-stretch sm:items-center gap-2 pt-2 border-t border-[#e5e9f0]">
          {canSave && (
            <button
              type="button"
              disabled={saving}
              onClick={onSaveAndLeave}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#012d63] hover:bg-[#001f47] disabled:opacity-50 text-white px-4 py-2.5 text-xs font-bold transition-colors cursor-pointer"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              Salvar e sair
            </button>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={onContinueEditing}
            className="inline-flex items-center justify-center rounded-xl border border-[#d0d9e6] bg-white hover:bg-[#f6f7f9] text-[#012d63] px-4 py-2.5 text-xs font-bold transition-colors cursor-pointer"
          >
            Continuar editando
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={onDiscard}
            className="sm:mr-auto inline-flex items-center justify-center gap-1 rounded-xl px-3 py-2.5 text-xs font-bold text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Descartar alterações
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
