import { useEffect, useState, type ReactNode } from 'react';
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
 * - Entrada e saída suaves pela lateral direita tanto no desktop quanto no mobile.
 * - No mobile, fica abaixo do header fixo (top-[57px]) para manter logo + menu sanduíche sempre visíveis.
 * - No desktop, nunca cobre o menu lateral esquerdo (md:left-64).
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
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (open) {
      setMounted(true);
      const raf1 = requestAnimationFrame(() => {
        requestAnimationFrame(() => setVisible(true));
      });
      return () => cancelAnimationFrame(raf1);
    } else {
      setVisible(false);
      const timer = setTimeout(() => setMounted(false), 320);
      return () => clearTimeout(timer);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!mounted) return null;

  return (
    <div className="fixed inset-x-0 bottom-0 top-[57px] md:top-0 md:left-64 z-20 flex justify-end pointer-events-none">
      {/* Backdrop suave (clicar fora fecha com animação) */}
      <div
        onClick={onClose}
        className={`fixed inset-x-0 bottom-0 top-[57px] md:top-0 md:left-64 bg-[#012d63]/20 backdrop-blur-[1.5px] transition-opacity duration-300 ease-out ${
          visible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      />

      {/* Painel da Gaveta — desliza suavemente pela direita em desktop e mobile */}
      <section
        aria-label={title}
        className={`relative z-10 pointer-events-auto h-full bg-[#f6f7f9] border-l border-[#d0d9e6] flex flex-col transform transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          expanded ? 'w-full' : 'w-full md:w-[640px] lg:w-[700px] max-w-full'
        } ${visible ? 'translate-x-0' : 'translate-x-full'}`}
      >
        <header className="shrink-0 flex items-center justify-between gap-3 px-5 py-4 border-b border-[#d8e0ec] bg-white">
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

        <div className="flex-1 overflow-y-auto px-5 pt-5 pb-24 sm:pb-20 safe-pb animate-view-in">
          {children}
        </div>
      </section>
    </div>
  );
}
