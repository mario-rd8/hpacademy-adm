import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface SlideDrawerProps {
  open: boolean;
  title: string;
  subtitle?: string;
  expanded?: boolean;
  headerRight?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}

/**
 * Gaveta lateral sobreposta ao conversacional.
 * - Modo normal: ocupa ~640px à direita (desktop) para manter o chat visível.
 * - Modo expanded (Calendário / Dashboard): ocupa toda a área à direita do menu lateral fixo
 *   (md:left-64 right-0), NUNCA cobrindo o menu esquerdo.
 */
export function SlideDrawer({
  open,
  title,
  subtitle,
  expanded = false,
  headerRight,
  onClose,
  children,
}: SlideDrawerProps) {
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 md:left-64 z-20 flex justify-end pointer-events-none">
      {/* Backdrop sutil apenas na área à direita do menu */}
      <div
        className="fixed inset-0 md:left-64 bg-[#012d63]/18 backdrop-blur-[1px] pointer-events-auto transition-opacity"
        onClick={onClose}
      />

      {/* Painel da Gaveta */}
      <section
        aria-label={title}
        className={`relative z-10 pointer-events-auto h-full bg-white shadow-2xl border-l border-[#e5e9f0] flex flex-col animate-sheet-up md:animate-drawer-desktop ${
          expanded ? 'w-full' : 'w-full md:w-[640px] lg:w-[700px] max-w-full'
        }`}
      >
        <header className="shrink-0 flex items-center justify-between gap-3 px-5 py-4 border-b border-[#e5e9f0] bg-white">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-bold text-[#012d63] tracking-tight truncate">
              {title}
            </h2>
            {subtitle && <p className="text-xs text-[#5a6577] truncate mt-0.5">{subtitle}</p>}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {headerRight}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar gaveta"
              className="p-2 rounded-xl text-[#5a6577] hover:text-[#012d63] hover:bg-[#f6f7f9] transition-colors cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto px-5 py-5 safe-pb">{children}</div>
      </section>
    </div>
  );
}
