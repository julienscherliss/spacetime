function canAnimate() {
  return typeof window !== 'undefined' && typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function' &&
    !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

// A task crossing noon has two visible fragments. Only touch the current
// render, never queue an entrance for a later page visit or data load.
function blocks(id: string) {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-paper-task][data-task-id]'))
    .filter(el => el.dataset.taskId === id);
}

function towardSpace(el: HTMLElement): Keyframe {
  const target = document.querySelector<HTMLElement>('[data-library-nav-btn]');
  const box = el.getBoundingClientRect();
  const nav = target?.getBoundingClientRect();
  const x = nav ? nav.left + nav.width / 2 - box.left - box.width / 2 : 0;
  const y = nav ? nav.top + nav.height / 2 - box.top - box.height / 2 : 40;
  const scale = Math.min(1, 44 / Math.max(1, Math.hypot(x, y)));
  return { opacity: 0, transform: `translate(${x * scale}px, ${y * scale}px) scale(.86)` };
}

export function showTimelineTask(id: string, source: 'create' | 'space') {
  if (!canAnimate()) return;
  requestAnimationFrame(() => {
    for (const block of blocks(id)) {
      if (block.hasAttribute('data-origin')) continue;
      const first = source === 'space' ? towardSpace(block) : { opacity: 0 };
      block.animate([first, { opacity: 1, transform: 'none' }], {
        duration: source === 'space' ? 210 : 120, easing: 'ease-out',
      });
    }
  });
}

// Let the store commit immediately. Animate a non-interactive copy inside the
// original column so it obeys the same clipping and scroll position.
export function sendToSpace(id: string) {
  if (!canAnimate()) return;
  for (const block of blocks(id)) {
    const copy = block.cloneNode(true) as HTMLElement;
    copy.inert = true;
    copy.setAttribute('aria-hidden', 'true');
    copy.removeAttribute('data-task-id');
    copy.removeAttribute('data-task-block');
    copy.removeAttribute('data-origin');
    copy.style.pointerEvents = 'none';
    block.after(copy);
    const animation = copy.animate([{ opacity: 1, transform: 'none' }, towardSpace(block)], {
      duration: 210, easing: 'ease-out',
    });
    animation.onfinish = animation.oncancel = () => copy.remove();
  }
}
