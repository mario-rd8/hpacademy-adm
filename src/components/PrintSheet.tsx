import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface PrintSheetProps {
  children: ReactNode;
  className?: string;
}

/**
 * Portal de impressão A4 direto no document.body:
 * - Fica 100% fora de SlideDrawer, AppModal, overflows e animações CSS.
 * - Oculto na tela (hidden) e exibido exclusivamente em @media print,
 *   começando sempre colado no topo (0, 0) da folha A4 com paginação natural.
 */
export function PrintSheet({ children, className = '' }: PrintSheetProps) {
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className={`hp-print-portal hidden print:block ${className}`}>{children}</div>,
    document.body
  );
}
