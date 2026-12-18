import { useState, useRef, forwardRef, useImperativeHandle, useEffect, useCallback } from 'react';
import { Plus, GripVertical, X } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { autosizeTextarea } from '@/lib/autosizeTextarea';
import { parseSubtaskText } from '@/lib/parseSubtaskText';
import { splitInlineLinks } from '@/lib/inlineLinks';
import { TextWithLinks } from '@/components/TextWithLinks';

export interface Subtask {
  id: string;
  title: string;
  completed: boolean;
  scheduledTaskId?: string;
}

interface SubtaskListProps {
  subtasks: Subtask[];
  onChange: (subtasks: Subtask[]) => void;
  compact?: boolean;
  inputPlaceholder?: string;
}

export interface SubtaskListHandle {
  focus: () => void;
  setInputValue: (v: string) => void;
  flushPendingInput: () => Subtask[];
}

const generateId = () => Math.random().toString(36).substring(2, 8);

export const SubtaskList = forwardRef<SubtaskListHandle, SubtaskListProps>(
  ({ subtasks, onChange, compact = false, inputPlaceholder = '' }, ref) => {
    const [input, setInput] = useState('');
    const [editingId, setEditingId] = useState<string | null>(null);
    const inputRef = useRef<HTMLTextAreaElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const subtaskRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});
    const latestInputRef = useRef('');
    const latestSubtasksRef = useRef(subtasks);

    // Drag state
    const [dragIndex, setDragIndex] = useState<number | null>(null);
    const [overIndex, setOverIndex] = useState<number | null>(null);

    useEffect(() => {
      Object.values(subtaskRefs.current).forEach(autosizeTextarea);
      autosizeTextarea(inputRef.current);
    }, [subtasks, input, editingId]);

    // Re-measure when the editor becomes visible again after a picker/settings
    // panel or when its width changes (including phone rotation).
    useEffect(() => {
      const list = listRef.current;
      if (!list || typeof ResizeObserver === 'undefined') return;
      let previousWidth = -1;
      let frame: number | null = null;
      const observer = new ResizeObserver(([entry]) => {
        const width = entry.contentRect.width;
        if (width === previousWidth) return;
        previousWidth = width;
        if (frame !== null) cancelAnimationFrame(frame);
        frame = null;
        if (width > 0) {
          // Layout writes in a ResizeObserver callback can trigger a WebKit
          // observer-loop warning; re-measure on the next animation frame.
          frame = requestAnimationFrame(() => {
            frame = null;
            Object.values(subtaskRefs.current).forEach(autosizeTextarea);
            autosizeTextarea(inputRef.current);
          });
        }
      });
      observer.observe(list);
      return () => { observer.disconnect(); if (frame !== null) cancelAnimationFrame(frame); };
    }, [compact]);

    useEffect(() => {
      latestInputRef.current = input;
    }, [input]);

    useEffect(() => {
      latestSubtasksRef.current = subtasks;
    }, [subtasks]);

    const updateInput = useCallback((nextInput: string) => {
      latestInputRef.current = nextInput;
      setInput(nextInput);
    }, []);

    const emitSubtasks = useCallback((next: Subtask[]) => {
      latestSubtasksRef.current = next;
      onChange(next);
    }, [onChange]);

    const commitParsedText = useCallback((rawText: string) => {
      const baseSubtasks = latestSubtasksRef.current;
      const parsedItems = parseSubtaskText(rawText);

      if (parsedItems.length === 0) {
        return baseSubtasks;
      }

      const createdSubtasks = parsedItems.map((title) => ({ id: generateId(), title, completed: false }));
      const next = [...baseSubtasks, ...createdSubtasks];

      emitSubtasks(next);
      updateInput('');
      inputRef.current?.focus();
      return next;
    }, [emitSubtasks, updateInput]);

    useImperativeHandle(ref, () => ({
      focus: () => inputRef.current?.focus(),
      setInputValue: (v: string) => updateInput(v),
      flushPendingInput: () => {
        const pendingInput = latestInputRef.current;
        const trimmed = pendingInput.trim();
        if (!trimmed) return subtasks;
        return commitParsedText(pendingInput);
      },
    }), [commitParsedText, subtasks, updateInput]);

    const handleAdd = () => {
      const pendingInput = latestInputRef.current;
      if (!pendingInput.trim()) return;
      commitParsedText(pendingInput);
    };

    const handleToggle = (id: string) => {
      onChange(subtasks.map((s) => (s.id === id ? { ...s, completed: !s.completed } : s)));
    };

    const handleDelete = (id: string) => {
      onChange(subtasks.filter((s) => s.id !== id));
    };

    const handleTitleChange = (id: string, title: string) => {
      onChange(subtasks.map((s) => (s.id === id ? { ...s, title } : s)));
    };

    const focusSubtaskEnd = (id: string) => {
      const editor = subtaskRefs.current[id];
      if (!editor) return;
      editor.focus();
      editor.setSelectionRange(editor.value.length, editor.value.length);
    };

    const handleSubtaskKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>, index: number) => {
      if (e.nativeEvent.isComposing) return;
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const current = subtasks[index];
        if (!current.title.trim()) {
          // Empty subtask — delete it and focus input
          onChange(subtasks.filter((_, i) => i !== index));
          setTimeout(() => inputRef.current?.focus(), 0);
          return;
        }
        // Insert a new subtask after the current one
        const newId = generateId();
        const newSubtasks = [...subtasks];
        newSubtasks.splice(index + 1, 0, { id: newId, title: '', completed: false });
        onChange(newSubtasks);
        // Focus the new subtask
        setTimeout(() => {
          subtaskRefs.current[newId]?.focus();
        }, 0);
      } else if (e.key === 'Backspace' && subtasks[index].title === '') {
        e.preventDefault();
        onChange(subtasks.filter((_, i) => i !== index));
        // Keep backward deletion flowing from the end of the previous row.
        if (index > 0) {
          focusSubtaskEnd(subtasks[index - 1].id);
        } else {
          inputRef.current?.focus();
        }
      }
    };

    const handleSubtaskPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>, index: number) => {
      const text = e.clipboardData.getData('text');
      const parts = parseSubtaskText(text);
      if (parts.length <= 1) {
        return;
      }

      e.preventDefault();
      const ta = e.currentTarget;
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      const current = subtasks[index];
      const before = current.title.slice(0, start);
      const after = current.title.slice(end);
      const updated: Subtask[] = [...subtasks];
      updated[index] = { ...current, title: before + parts[0] };
      const inserted = parts.slice(1).map((p, i) => ({
        id: generateId(),
        title: i === parts.length - 2 ? p + after : p,
        completed: false,
      }));
      updated.splice(index + 1, 0, ...inserted);
      emitSubtasks(updated);
      const lastId = inserted[inserted.length - 1].id;
      setTimeout(() => subtaskRefs.current[lastId]?.focus(), 0);
    };

    const handleInputPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const text = e.clipboardData.getData('text');
      const ta = e.currentTarget;
      const currentInput = latestInputRef.current;
      const start = ta.selectionStart ?? currentInput.length;
      const end = ta.selectionEnd ?? currentInput.length;
      const before = latestInputRef.current.slice(0, start);
      const after = latestInputRef.current.slice(end);
      const nextValue = `${before}${text}${after}`;
      const parts = parseSubtaskText(nextValue);

      if (parts.length > 1) {
        e.preventDefault();
        commitParsedText(nextValue);
      }
    };

    // Drag handlers
    const handleDragStart = useCallback((e: React.DragEvent, index: number) => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(index));
      setDragIndex(index);
    }, []);

    const handleDragOver = useCallback((e: React.DragEvent, index: number) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setOverIndex(index);
    }, []);

    const handleDragEnd = useCallback(() => {
      setDragIndex(null);
      setOverIndex(null);
    }, []);

    const handleDrop = useCallback((e: React.DragEvent, toIndex: number) => {
      e.preventDefault();
      const fromIndex = dragIndex;
      if (fromIndex === null || fromIndex === toIndex) {
        handleDragEnd();
        return;
      }
      const reordered = [...subtasks];
      const [moved] = reordered.splice(fromIndex, 1);
      reordered.splice(toIndex, 0, moved);
      onChange(reordered);
      handleDragEnd();
    }, [dragIndex, subtasks, onChange, handleDragEnd]);

    if (compact) {
      return (
        <div className="space-y-1.5">
          {subtasks.map((s) => (
            <label key={s.id} className="flex items-start gap-2 cursor-pointer group min-w-0 w-full">
              <Checkbox
                checked={s.completed}
                onCheckedChange={() => handleToggle(s.id)}
                className="h-3.5 w-3.5 mt-0.5 shrink-0"
              />
              <span
                className={`flex-1 min-w-0 w-full text-[11px] font-mono whitespace-pre-wrap [overflow-wrap:anywhere] ${
                  s.completed ? 'line-through text-muted-foreground/40' : 'text-foreground/70'
                }`}
              >
                <TextWithLinks text={s.title} />
              </span>
            </label>
          ))}
        </div>
      );
    }

    return (
      <div ref={listRef} className="space-y-1.5">
        {subtasks.map((s, i) => (
          <div
            key={s.id}
            draggable
            onDragStart={(e) => handleDragStart(e, i)}
            onDragOver={(e) => handleDragOver(e, i)}
            onDrop={(e) => handleDrop(e, i)}
            onDragEnd={handleDragEnd}
            className={`flex items-start gap-2 group min-h-[36px] min-w-0 w-full transition-opacity ${
              dragIndex === i ? 'opacity-30' : ''
            } ${overIndex === i && dragIndex !== i ? 'border-t border-primary/40' : ''}`}
          >
            <div className="cursor-grab active:cursor-grabbing shrink-0 mt-2.5 touch-none">
              <GripVertical size={10} className="text-muted-foreground/30 hover:text-muted-foreground/60 transition-colors" />
            </div>
            <Checkbox
              checked={s.completed}
              onCheckedChange={() => handleToggle(s.id)}
              className="h-4 w-4 mt-2 shrink-0"
            />
            <div className="relative flex-1 min-w-0 w-full">
            {editingId !== s.id && splitInlineLinks(s.title).some(part => part.href) && (
              <div onClick={() => subtaskRefs.current[s.id]?.focus()}
                className={`min-h-[36px] py-2 text-[12px] font-mono leading-[1.4] whitespace-pre-wrap [overflow-wrap:anywhere] cursor-text ${
                  s.completed ? 'line-through text-muted-foreground/30' : 'text-foreground/70'
                }`}>
                <TextWithLinks text={s.title} />
              </div>
            )}
            <textarea
              ref={(el) => {
                subtaskRefs.current[s.id] = el;
                autosizeTextarea(el);
              }}
              value={s.title}
              wrap="soft"
              rows={1}
              aria-label="Edit subtask"
              onFocus={() => setEditingId(s.id)}
              onBlur={() => setEditingId(current => current === s.id ? null : current)}
              onChange={(e) => {
                handleTitleChange(s.id, e.target.value);
                autosizeTextarea(e.currentTarget);
              }}
              onInput={(e) => autosizeTextarea(e.currentTarget)}
              onKeyDown={(e) => handleSubtaskKeyDown(e, i)}
              onPaste={(e) => handleSubtaskPaste(e, i)}
              className={`block min-w-0 w-full bg-transparent text-[12px] font-mono leading-[1.4] whitespace-pre-wrap [overflow-wrap:anywhere] focus:outline-none resize-none overflow-hidden py-2 ${
                editingId !== s.id && splitInlineLinks(s.title).some(part => part.href) ? 'absolute inset-0 opacity-0 pointer-events-none' : ''
              } ${
                s.completed ? 'line-through text-muted-foreground/30' : 'text-foreground/70'
              }`}
            />
            </div>
            <button
              onClick={() => handleDelete(s.id)}
              className="p-1 mt-1.5 text-muted-foreground/20 hover:text-destructive opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
            >
              <X size={11} />
            </button>
          </div>
        ))}
        <div className="flex items-start gap-2 min-h-[36px] min-w-0 w-full">
           <Plus size={10} className="ml-[10px] shrink-0 mt-2.5 text-muted-foreground/60" aria-hidden="true" />
          <textarea
            ref={inputRef}
            onFocus={(e) => autosizeTextarea(e.currentTarget)}
            value={input}
            wrap="soft"
            rows={1}
            onChange={(e) => {
              updateInput(e.target.value);
              autosizeTextarea(e.currentTarget);
            }}
            onInput={(e) => autosizeTextarea(e.currentTarget)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Backspace' && e.currentTarget.value === '' && subtasks.length > 0) {
                e.preventDefault();
                focusSubtaskEnd(subtasks[subtasks.length - 1].id);
              } else if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleAdd();
              }
            }}
            onPaste={handleInputPaste}
            aria-label={inputPlaceholder || undefined}
            placeholder={inputPlaceholder}
            className="block flex-1 min-w-0 w-full bg-transparent text-[12px] font-mono leading-[1.4] whitespace-pre-wrap [overflow-wrap:anywhere] text-foreground/50 placeholder:text-muted-foreground/60 focus:outline-none resize-none overflow-hidden py-2"
          />
        </div>
      </div>
    );
  }
);

SubtaskList.displayName = 'SubtaskList';
