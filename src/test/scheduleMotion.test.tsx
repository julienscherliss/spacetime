import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useScheduleMotion } from '@/hooks/useScheduleMotion';

function Surface({ value, kind }: { value: string; kind: 'view' | 'date' }) {
  const ref = useScheduleMotion(value, kind);
  return <div ref={ref}>{value}</div>;
}

function observe(reduced = false) {
  const cancel = vi.fn();
  const animate = vi.fn(() => ({ cancel }));
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
  return { animate, cancel };
}

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLElement.prototype, 'animate');
  vi.unstubAllGlobals();
});

it('fades once on a view change and leaves initial entry and layout toggles alone', () => {
  const { animate } = observe();
  const view = render(<Surface value="day" kind="view" />);
  view.rerender(<Surface value="day" kind="view" />);
  expect(animate).not.toHaveBeenCalled();
  view.rerender(<Surface value="week" kind="view" />);
  expect(animate).toHaveBeenCalledWith([{ opacity: 0.45 }, { opacity: 1 }], expect.objectContaining({ duration: 140 }));
  view.rerender(<Surface value="focus" kind="view" />);
  expect(animate).toHaveBeenLastCalledWith(expect.any(Array), expect.objectContaining({ duration: 120 }));
});

it('reverses date direction across a year boundary and cancels the interrupted transition', () => {
  const { animate, cancel } = observe();
  const view = render(<Surface value="2026-12-31" kind="date" />);
  view.rerender(<Surface value="2027-01-01" kind="date" />);
  expect(animate).toHaveBeenCalledWith([expect.objectContaining({ translate: '12px' }), expect.anything()], expect.anything());
  view.rerender(<Surface value="2026-12-31" kind="date" />);
  expect(cancel).toHaveBeenCalledOnce();
  expect(animate).toHaveBeenLastCalledWith([expect.objectContaining({ translate: '-12px' }), expect.anything()], expect.anything());
});

it('skips motion when reduced motion is requested', () => {
  const { animate } = observe(true);
  const view = render(<Surface value="day" kind="view" />);
  view.rerender(<Surface value="week" kind="view" />);
  expect(animate).not.toHaveBeenCalled();
});
