import { useEffect, useRef, useState, type PointerEvent } from 'react';

type Preview = {
  value: string;
  destination: string | null;
  zone: 'row' | 'lift';
  hint: string;
};

interface Options {
  enabled: boolean;
  parent: (value: string) => string;
  group: (value: string) => string;
  accepts: (value: string, destination: string) => boolean;
  move: (value: string, destination: string) => void;
}

export function useTagDrag({ enabled, parent, group, accepts, move }: Options) {
  const pointer = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const skipClick = useRef(false);
  const [preview, setPreview] = useState<Preview | null>(null);

  function cancel() {
    pointer.current = null;
    setPreview(null);
  }

  useEffect(() => {
    window.addEventListener('blur', cancel);
    return () => window.removeEventListener('blur', cancel);
  }, []);

  function dropZone(destination: string, groupName: string, zone: Preview['zone'] = 'row') {
    return {
      'data-tag-destination': destination,
      'data-tag-group': groupName,
      'data-tag-zone': zone,
      'data-drop': preview?.destination === destination && preview.zone === zone &&
        group(preview.value) === groupName || undefined,
    };
  }

  function destinationAt(e: PointerEvent<HTMLButtonElement>, value: string): Preview {
    const start = pointer.current!;
    const { clientX: x, clientY: y, currentTarget: source } = e;
    const panel = source.closest<HTMLElement>('.st-tags')!;
    const rect = panel.getBoundingClientRect();
    // Move the small label without rendering the tree on every mouse move.
    panel.style.setProperty('--drag-x', (x - rect.left) + 'px');
    panel.style.setProperty('--drag-y', (y - rect.top) + 'px');
    panel.style.setProperty('--drag-room', Math.max(0, rect.right - x - 18) + 'px');
    const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-tag-destination]');
    const owner = parent(value);
    const blocked = (hint: string): Preview => ({ value, hint, zone: 'row', destination: null });
    const lift = parent(owner);
    // A short horizontal pull anywhere on the source row also works when
    // starting on its icon and ending in the gutter, outside the button.
    if (owner && x >= rect.left && start.x - x >= 28 && Math.abs(start.y - y) <= 24 && accepts(value, lift)) {
      return { value, destination: lift, zone: 'lift', hint: '' };
    }
    if (!hit || !panel.contains(hit)) return blocked('Release to cancel');
    if (hit.dataset.tagGroup !== group(value)) return blocked('Work and Personal stay separate');
    const destination = hit.dataset.tagDestination!;
    if (destination === value || destination === owner) {
      return blocked(owner && accepts(value, lift) ? 'Drag left to move up' : 'Drop on another tag');
    }
    if (!accepts(value, destination)) return blocked('Can’t move here');
    return { value, destination, zone: hit.dataset.tagZone === 'lift' ? 'lift' : 'row', hint: '' };
  }

  function dragEvents(value: string, toggle: () => void) {
    return {
      'data-movable': enabled || undefined,
      'data-dragging': preview?.value === value || undefined,
      onPointerDown(e: PointerEvent<HTMLButtonElement>) {
        skipClick.current = false;
        // Leave vertical touch gestures to scrolling. Move… works with taps.
        if (!enabled || e.button !== 0 || e.pointerType === 'touch' || pointer.current) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        pointer.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
      },
      onPointerMove(e: PointerEvent<HTMLButtonElement>) {
        const start = pointer.current;
        if (!start || start.id !== e.pointerId) return;
        if (!start.moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 5) return;
        start.moved = true;
        skipClick.current = true;
        const list = e.currentTarget.closest('.st-tags-list');
        if (list) {
          const { top, bottom } = list.getBoundingClientRect();
          if (e.clientY >= top && e.clientY < top + 20) list.scrollTop -= 8;
          if (e.clientY <= bottom && e.clientY > bottom - 20) list.scrollTop += 8;
        }
        const next = destinationAt(e, value);
        setPreview(prev => prev?.value === value && prev.destination === next.destination &&
          prev.zone === next.zone && prev.hint === next.hint ? prev : next);
      },
      onPointerUp(e: PointerEvent<HTMLButtonElement>) {
        if (!pointer.current || pointer.current.id !== e.pointerId) return;
        const drop = pointer.current.moved && enabled ? destinationAt(e, value) : null;
        cancel();
        if (drop && drop.destination !== null) move(value, drop.destination);
      },
      onLostPointerCapture: cancel,
      onPointerCancel: cancel,
      onClick(e: React.MouseEvent) {
        if (skipClick.current && e.detail) { skipClick.current = false; return; }
        toggle();
      },
    };
  }

  return { preview, dropZone, dragEvents, cancel, pointer };
}
