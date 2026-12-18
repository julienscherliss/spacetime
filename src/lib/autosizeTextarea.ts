export function autosizeTextarea(el: HTMLTextAreaElement | null) {
  if (!el) return;
  const previous = el.style.height;
  el.style.height = 'auto';
  const height = el.scrollHeight;
  // Hidden sheets cannot be measured; keep the last usable height until visible.
  el.style.height = height > 0 ? `${height}px` : previous;
}
