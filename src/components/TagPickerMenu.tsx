import { TagPicker } from './TagPicker';

/*
 * The compact tag menu used inside popovers (Focus, Library details, calendar
 * events, Insights). It is the same universal picker as everywhere else.
 */

interface TagPickerMenuProps {
  value: string;
  onChange: (value: string) => void;
  onClose: () => void;
  showNewOption?: boolean;
}

export function TagPickerMenu({ value, onChange, onClose, showNewOption = true }: TagPickerMenuProps) {
  return <TagPicker variant="menu" value={value} onChange={onChange} onClose={onClose} allowCreate={showNewOption} />;
}
