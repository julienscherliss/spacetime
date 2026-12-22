import { useLayoutEffect, useRef } from 'react';

const ease = 'cubic-bezier(.22, 1, .36, 1)';

export function motionAllowed() {
  return typeof window !== 'undefined' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/** No enter animation on first render. A layout toggle keeps its own row stagger. */
export function useScheduleMotion(key: string, kind: 'view' | 'date') {
  const ref = useRef<HTMLDivElement>(null);
  const previous = useRef(key);
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = key;
    const node = ref.current;
    if (before === key || !node?.animate || !motionAllowed()) return;
    const frames: Keyframe[] = [{ opacity: 0.45 }, { opacity: 1 }];
    if (kind === 'date') {
      // Compare ISO dates. Translate independently of the finger's swipe transform.
      frames[0].translate = key > before ? '12px' : '-12px';
      frames[1].translate = '0px';
    }
    const animation = node.animate(frames, {
      duration: kind === 'view' && [key, before].includes('focus') ? 120 : 140, easing: ease,
    });
    return () => animation.cancel();
  }, [key, kind]);
  return ref;
}

export function useViewDot(active: number) {
  const ref = useRef<HTMLDivElement>(null);
  const previous = useRef(active);
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = active;
    const dot = ref.current?.querySelector<HTMLElement>('[aria-current="page"] .view-dot');
    const from = ref.current?.children[before];
    if (Math.abs(before - active) !== 1 || !dot?.animate || !from || !motionAllowed()) return;
    const rect = from.getBoundingClientRect();
    const target = dot.getBoundingClientRect();
    const dx = rect.left + rect.width / 2 - target.left - target.width / 2;
    const animation = dot.animate([{ translate: dx + 'px' }, { translate: '0px' }], { duration: 140, easing: ease });
    return () => animation.cancel();
  }, [active]);
  return ref;
}
