import { create } from 'zustand';
import { useState } from 'react';

// Keep the weekly viewport when moving between the grid, list and Focus.
// The phone's three-day strip has a different stride and its own offset.
interface WeekPosition {
  weekOffset: number;
  dayShift: number;
  setWeekOffset: (change: React.SetStateAction<number>) => void;
  setDayShift: (change: React.SetStateAction<number>) => void;
}
const resolve = (n: React.SetStateAction<number>, old: number) => typeof n === 'function' ? n(old) : n;
const usePosition = create<WeekPosition>(set => ({
  weekOffset: 0, dayShift: 0,
  setWeekOffset: change => set(s => ({weekOffset: resolve(change, s.weekOffset)})),
  setDayShift: change => set(s => ({dayShift: resolve(change, s.dayShift)})),
}));

export function useWeekPosition(compact = false): WeekPosition {
  const position = usePosition();
  const [weekOffset, setWeekOffset] = useState(0);
  return compact ? { ...position, weekOffset, setWeekOffset, dayShift: 0 } : position;
}
