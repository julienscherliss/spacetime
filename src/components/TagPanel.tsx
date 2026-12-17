import { TagPicker } from './TagPicker';

/** The task editor's tag panel: the universal tag picker, inside the sheet. */
export function TagPanel({ value, onChange, onDone, useEscape }: {
  value: string; onChange: (value: string) => void; onDone: () => void; useEscape: (fn: () => void) => void;
}) {
  return <TagPicker variant="panel" value={value} onChange={onChange} onClose={onDone} registerEscape={useEscape} />;
}
