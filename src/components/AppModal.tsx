import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface AppModalProps {
  open: boolean;
  onClose: () => void;
  /** Se true, ao clicar fora ou pressionar ESC dispara onRequestCloseDirty (ou confirm nativo) */
  isDirty?: boolean;
  onRequestCloseDirty?: () => void;
  maxWidthClass?: string;
  /** Animação extra de zoom (usada nos gráficos do Dashboard) */
  zoom?: boolean;
  zIndexClass?: string;
  children: ReactNode;
}

/**
 * Modal global padrão do HP Academy ADM:
 * - Renderizado via React Portal direto no document.body (nunca afetado por transform/scroll do SlideDrawer)
 * - Overlay fixo 100% da viewport (fixed inset-0) + trava de scroll enquanto aberto
 * - Animações suaves de abertura e fechamento (opacidade + escala/zoom)
 * - Fecha com ESC ou clique no backdrop preservando estado da tela
 */
export function AppModal({
  open,
  onClose,
  isDirty = false,
  onRequestCloseDirty,
  maxWidthClass = 'max-w-lg',
  zoom = false,
  zIndexClass = 'z-[60]',
  children,
}: AppModalProps) {
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (open) {
      setMounted(true);
      const raf = requestAnimationFrame(() => {
        requestAnimationFrame(() => setVisible(true));
      });
      return () => cancelAnimationFrame(raf);
    } else {
      setVisible(false);
      const timer = setTimeout(() => setMounted(false), 200);
      return () => clearTimeout(timer);
    }
  }, [open]);

  function attemptClose() {
    if (isDirty) {
      if (onRequestCloseDirty) {
        onRequestCloseDirty();
      } else if (
        window.confirm('Você tem alterações não salvas. Deseja realmente sair e descartar?')
      ) {
        onClose();
      }
      return;
    }
    onClose();
  }

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        attemptClose();
      }
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, isDirty]);

  if (!mounted || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={`fixed inset-0 ${zIndexClass} flex items-center justify-center p-4 transition-opacity duration-200 ease-out ${
        visible ? 'opacity-100' : 'opacity-0 pointer-events-none'
      }`}
    >
      {/* Backdrop 100% viewport */}
      <div
        onClick={attemptClose}
        className="fixed inset-0 bg-[#012d63]/45 backdrop-blur-[2px]"
      />

      {/* Conteúdo centralizado na viewport atual */}
      <div
        role="dialog"
        aria-modal="true"
        className={`relative z-10 w-full ${maxWidthClass} max-h-[90dvh] flex flex-col rounded-2xl border border-[#d0d9e6] bg-white overflow-hidden transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          visible
            ? 'opacity-100 scale-100 translate-y-0'
            : zoom
              ? 'opacity-0 scale-90 translate-y-2'
              : 'opacity-0 scale-[0.97] translate-y-2'
        }`}
      >
        {children}
      </div>
    </div>,
    document.body
  );
}
