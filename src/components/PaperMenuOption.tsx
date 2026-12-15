import type { ReactNode } from 'react';
import { Check } from 'lucide-react';

/** A checkable row in a paper popover menu (Options, Filter, period). */
export function MenuOption({ checked, depth = 0, onClick, children }: {
  checked: boolean; depth?: number; onClick: () => void; children: ReactNode;
}) {
  return (
    <button type="button" role="menuitemradio" aria-checked={checked} onClick={onClick}
      className="paper-pop-option" style={depth ? { paddingLeft: 10 + depth * 16 } : undefined}>
      <span className="min-w-0 flex-1">{children}</span>
      {checked && <Check size={15} strokeWidth={1.5} aria-hidden />}
    </button>
  );
}
