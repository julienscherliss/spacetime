import { useState, useRef, useCallback } from 'react';
import { canMoveToPersonal } from '@/lib/billing/workTree';
import { useMoveToPersonal, useMoveToWork, useWorkData } from '@/components/tagTree';
import { motion, AnimatePresence } from 'framer-motion';
import { useLibraryStore, CategoryDef } from '@/store/libraryStore';
import {
  X, Plus, Archive, Tag, ChevronRight, GripVertical,
} from 'lucide-react';
import { getIconByName } from '@/lib/iconLibrary';
import { IconPicker } from '@/components/IconPicker';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';

/** Check if child is a DIRECT subtag of parent (one level only) */
function isDirectChild(childValue: string, parentValue: string): boolean {
  if (!childValue.startsWith(parentValue + '/')) return false;
  const remainder = childValue.slice(parentValue.length + 1);
  return !remainder.includes('/');
}

/** Get leaf label */
function getLeafLabel(label: string): string {
  const parts = label.split(' / ');
  return parts[parts.length - 1] || label;
}

interface TagManagerPanelProps {
  open: boolean;
  onClose: () => void;
}

export function TagManagerPanel({ open, onClose }: TagManagerPanelProps) {
  const allCategories = useLibraryStore((s) => s.categories);
  const categories = allCategories.filter(c => !c.archived);
  const allItems = useLibraryStore((s) => s.items);
  const archiveCategory = useLibraryStore((s) => s.archiveCategory);
  const renameCategory = useLibraryStore((s) => s.renameCategory);
  const addCategory = useLibraryStore((s) => s.addCategory);
  const moveCategory = useLibraryStore((s) => s.moveCategory);
  const reparentTag = useLibraryStore((s) => s.reparentTag);
  const setCategoryIcon = useLibraryStore((s) => s.setCategoryIcon);
  const { tree: { tags: workTags }, settings: billingSettings } = useWorkData();
  const moveToWork = useMoveToWork();
  const moveToPersonal = useMoveToPersonal();

  const [columnPath, setColumnPath] = useState<(string | null)[]>([null]);
  const [editingTag, setEditingTag] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState('');
  const [newTagInput, setNewTagInput] = useState<{ columnParent: string | null } | null>(null);
  const [newTagValue, setNewTagValue] = useState('');
  const [archivingTag, setArchivingTag] = useState<{ value: string; label: string; count: number } | null>(null);
  const [dragTag, setDragTag] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [dropColumnParent, setDropColumnParent] = useState<string | null | undefined>(undefined);

  const getColumnItems = (parentValue: string | null): CategoryDef[] => {
    if (parentValue === null) {
      return categories.filter(c => !c.value.includes('/'));
    }
    return categories.filter(c => isDirectChild(c.value, parentValue));
  };

  const getItemCount = (catValue: string): number => {
    return allItems.filter(
      i => i.category === catValue || (i.category && i.category.startsWith(catValue + '/'))
    ).length;
  };

  const hasChildren = (catValue: string): boolean => {
    return categories.some(c => isDirectChild(c.value, catValue));
  };

  const drillInto = (catValue: string) => {
    const currentIdx = columnPath.findIndex(p => {
      const items = getColumnItems(p);
      return items.some(c => c.value === catValue);
    });
    const newPath = [...columnPath.slice(0, currentIdx + 1), catValue];
    setColumnPath(newPath);
  };

  const navigateToColumn = (colIndex: number) => {
    setColumnPath(prev => prev.slice(0, colIndex + 1));
  };

  const handleArchiveTag = (catValue: string) => {
    const cat = categories.find(c => c.value === catValue);
    if (!cat) return;
    const count = getItemCount(catValue);
    if (count > 0) {
      setArchivingTag({ value: catValue, label: cat.label, count });
    } else {
      archiveCategory(catValue);
    }
  };

  const confirmArchiveTag = () => {
    if (!archivingTag) return;
    archiveCategory(archivingTag.value);
    setArchivingTag(null);
  };

  const handleAddNew = (parentValue: string | null) => {
    if (!newTagValue.trim()) {
      setNewTagInput(null);
      setNewTagValue('');
      return;
    }
    const trimmed = newTagValue.trim();
    if (parentValue) {
      const parentCat = categories.find(c => c.value === parentValue);
      const parentLabel = parentCat?.label || parentValue;
      const subValue = `${parentValue}/${trimmed.toLowerCase().replace(/\s+/g, '-')}`;
      const subLabel = `${parentLabel} / ${trimmed}`;
      addCategory(subLabel, subValue);
    } else {
      addCategory(trimmed);
    }
    setNewTagInput(null);
    setNewTagValue('');
  };

  // Drop onto a tag = nest into it
  const handleDropOnTag = (targetValue: string) => {
    if (!dragTag || dragTag === targetValue) {
      resetDrag();
      return;
    }
    // Don't allow dropping into itself or its children
    if (targetValue.startsWith(dragTag + '/')) {
      resetDrag();
      return;
    }
    // Check depth limit
    if (targetValue.split('/').length >= 4) {
      resetDrag();
      return;
    }
    reparentTag(dragTag, targetValue);
    resetDrag();
  };

  // Drop onto column empty space = reparent to that column's parent
  const handleDropOnColumn = (columnParentValue: string | null) => {
    if (!dragTag) {
      resetDrag();
      return;
    }
    // Get current parent of the dragged tag
    const segments = dragTag.split('/');
    const currentParent = segments.length > 1 ? segments.slice(0, -1).join('/') : null;
    
    // If already at this level, treat as reorder (no-op for column drop)
    if (currentParent === columnParentValue) {
      resetDrag();
      return;
    }

    // Check depth limit
    if (columnParentValue && columnParentValue.split('/').length >= 4) {
      resetDrag();
      return;
    }

    reparentTag(dragTag, columnParentValue);
    resetDrag();
  };

  const resetDrag = () => {
    setDragTag(null);
    setDropTarget(null);
    setDropColumnParent(undefined);
  };

  if (!open) return null;

  const breadcrumbs = columnPath.map((p, i) => {
    if (p === null) return { label: 'All Tags', value: null, index: i };
    const cat = categories.find(c => c.value === p);
    return { label: cat ? getLeafLabel(cat.label) : p, value: p, index: i };
  });

  return (
    <>
      <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center">
        <div className="paper-sheet-overlay absolute inset-0" onClick={onClose} />
        <motion.div
          initial={{ y: '100%', opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: '100%', opacity: 0 }}
          transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
          className="paper-sheet relative w-full sm:max-w-2xl max-h-[80vh] flex flex-col"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between px-5 py-3 border-b border-border/40">
            <span className="text-[12px] font-mono tracking-[0.14em] text-foreground font-semibold">Manage tags</span>
            <button onClick={onClose} className="text-muted-foreground hover:text-foreground transition-colors">
              <X size={16} strokeWidth={1.5} />
            </button>
          </div>

          {/* Breadcrumb */}
          <div className="flex items-center gap-1 px-5 py-2 border-b border-border/20 overflow-x-auto">
            {breadcrumbs.map((bc, i) => (
              <div key={bc.index} className="flex items-center gap-1 shrink-0">
                {i > 0 && <ChevronRight size={10} className="text-muted-foreground/30" />}
                <button
                  onClick={() => navigateToColumn(bc.index)}
                  className={`text-[11px] font-mono px-1.5 py-0.5 rounded-sm transition-colors ${
                    i === breadcrumbs.length - 1
                      ? 'text-foreground font-medium'
                      : 'text-muted-foreground/50 hover:text-foreground'
                  }`}
                >
                  {bc.label}
                </button>
              </div>
            ))}
          </div>

          {/* Column view */}
          <div className="flex-1 overflow-hidden flex">
            <div className="flex overflow-x-auto flex-1">
              {columnPath.map((parentValue, colIndex) => {
                const items = getColumnItems(parentValue);
                const isLastColumn = colIndex === columnPath.length - 1;
                const depth = parentValue ? parentValue.split('/').length : 0;
                const canAddSubtag = depth < 4;
                const isColumnDropTarget = dropColumnParent === parentValue && dragTag;

                return (
                  <div
                    key={`col-${colIndex}-${parentValue || 'root'}`}
                    className={`flex-shrink-0 border-r border-border/20 flex flex-col transition-colors duration-100 ${
                      isLastColumn ? 'flex-1 min-w-[240px]' : 'w-[220px]'
                    } ${isColumnDropTarget ? 'bg-primary/5' : ''}`}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (dragTag) {
                        setDropColumnParent(parentValue);
                        setDropTarget(null);
                      }
                    }}
                    onDragLeave={(e) => {
                      // Only clear if leaving the column entirely
                      const rect = e.currentTarget.getBoundingClientRect();
                      const x = e.clientX;
                      const y = e.clientY;
                      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) {
                        if (dropColumnParent === parentValue) {
                          setDropColumnParent(undefined);
                        }
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      handleDropOnColumn(parentValue);
                    }}
                  >
                    {/* Column header showing level */}
                    {dragTag && (
                      <div className={`px-3 py-1.5 text-[9px] font-mono tracking-wider text-center transition-colors duration-100 border-b border-border/10 ${
                        isColumnDropTarget
                          ? 'text-primary bg-primary/8'
                          : 'text-muted-foreground/30'
                      }`}>
                        {isColumnDropTarget ? '↓ DROP TO MOVE HERE' : parentValue ? `LEVEL ${depth + 1}` : 'ROOT'}
                      </div>
                    )}
                    <div className="flex-1 overflow-y-auto py-2 px-2 space-y-0.5">
                      {items.length === 0 && !newTagInput ? (
                        <p className="text-center text-[11px] font-mono text-muted-foreground/30 py-6">
                          {dragTag 
                            ? 'Drop here to move to this level'
                            : parentValue ? 'No subtags' : 'No tags yet'}
                        </p>
                      ) : (
                        items.map((cat) => {
                          const count = getItemCount(cat.value);
                          const hasSubs = hasChildren(cat.value);
                          const isSelected = columnPath.includes(cat.value);
                          const isDragOverTag = dropTarget === cat.value;
                          const isDragging = dragTag === cat.value;
                          // Can this tag accept a drop (nesting)?
                          const canAcceptNest = dragTag && dragTag !== cat.value && 
                            !cat.value.startsWith(dragTag + '/') &&
                            cat.value.split('/').length < 4;

                          return (
                            <div
                              key={cat.value}
                              draggable
                              onDragStart={(e) => {
                                setDragTag(cat.value);
                                e.dataTransfer.effectAllowed = 'move';
                              }}
                              onDragEnd={resetDrag}
                              onDragOver={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                if (dragTag && dragTag !== cat.value && canAcceptNest) {
                                  setDropTarget(cat.value);
                                  setDropColumnParent(undefined);
                                }
                              }}
                              onDragLeave={(e) => {
                                e.stopPropagation();
                                if (dropTarget === cat.value) {
                                  setDropTarget(null);
                                }
                              }}
                              onDrop={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                if (canAcceptNest) {
                                  handleDropOnTag(cat.value);
                                }
                              }}
                              className={`group flex items-center gap-2 px-2.5 py-2 rounded-md cursor-pointer select-none transition-all duration-100 ${
                                isSelected
                                  ? 'bg-primary/8 text-foreground'
                                  : 'hover:bg-muted/40 text-foreground/80'
                              } ${isDragOverTag && canAcceptNest ? 'ring-2 ring-primary/50 bg-primary/10 scale-[1.02]' : ''} ${
                                isDragging ? 'opacity-30 scale-95' : ''
                              }`}
                              onClick={() => {
                                if (hasSubs || canAddSubtag) drillInto(cat.value);
                              }}
                            >
                              <GripVertical
                                size={12}
                                className="text-muted-foreground/20 shrink-0 cursor-grab opacity-0 group-hover:opacity-100 transition-opacity"
                              />
                              <Popover>
                                <PopoverTrigger asChild>
                                  <button
                                    onClick={(e) => e.stopPropagation()}
                                    className="shrink-0 p-0.5 rounded-sm hover:bg-muted/40 text-muted-foreground/60 hover:text-foreground transition-colors"
                                    title="Set icon"
                                  >
                                    {(() => {
                                      const TagIcon = getIconByName(cat.icon);
                                      return TagIcon
                                        ? <TagIcon size={12} strokeWidth={1.5} className="text-foreground" />
                                        : <Tag size={11} className="text-muted-foreground/40" />;
                                    })()}
                                  </button>
                                </PopoverTrigger>
                                <PopoverContent
                                  className="p-0 z-[10000]"
                                  align="start"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <IconPicker
                                    value={cat.icon}
                                    suggestFor={cat.label}
                                    clearLabel="No icon"
                                    onChange={(name) => setCategoryIcon(cat.value, name)}
                                  />
                                </PopoverContent>
                              </Popover>

                              {editingTag === cat.value ? (
                                <input
                                  autoFocus
                                  value={editingLabel}
                                  onChange={(e) => setEditingLabel(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      if (editingLabel.trim()) renameCategory(cat.value, editingLabel.trim());
                                      setEditingTag(null);
                                    }
                                    if (e.key === 'Escape') setEditingTag(null);
                                  }}
                                  onBlur={() => {
                                    if (editingLabel.trim()) renameCategory(cat.value, editingLabel.trim());
                                    setEditingTag(null);
                                  }}
                                  onClick={(e) => e.stopPropagation()}
                                  className="flex-1 font-mono text-[12px] text-foreground bg-transparent border-b border-primary/40 focus:outline-none py-0.5 min-w-0"
                                />
                              ) : (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setEditingTag(cat.value);
                                    setEditingLabel(getLeafLabel(cat.label));
                                  }}
                                  className="flex-1 text-left font-mono text-[12px] hover:text-primary transition-colors truncate min-w-0"
                                >
                                  {getLeafLabel(cat.label)}
                                </button>
                              )}

                              <span className="text-[10px] font-mono text-muted-foreground/30 shrink-0 tabular-nums">
                                {count}
                              </span>

                              {/* Work is a virtual folder: top-level tags move in and out of it here. */}
                              {!cat.value.includes('/') && (workTags.has(cat.value)
                                ? canMoveToPersonal(cat.value, billingSettings) && (
                                    <button type="button" onClick={(e) => { e.stopPropagation(); void moveToPersonal(cat.value); }}
                                      className="shrink-0 px-1 text-[10px] font-mono text-muted-foreground/40 hover:text-foreground opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity">
                                      Move to Personal
                                    </button>
                                  )
                                : (
                                    <button type="button" onClick={(e) => { e.stopPropagation(); void moveToWork(cat.value); }}
                                      className="shrink-0 px-1 text-[10px] font-mono text-muted-foreground/40 hover:text-foreground opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity">
                                      Move to Work
                                    </button>
                                  ))}
                              {!cat.value.includes('/') && workTags.has(cat.value) && (
                                <span className="shrink-0 text-[10px] font-mono text-muted-foreground/40">Work</span>
                              )}

                              {/* Archive - prominent when count==0, hover-revealed otherwise */}
                              <div className={`flex items-center shrink-0 transition-opacity ${
                                count === 0 ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                              }`}>
                                <button
                                  onClick={(e) => { e.stopPropagation(); handleArchiveTag(cat.value); }}
                                  className={`p-1 transition-colors ${
                                    count === 0
                                      ? 'text-muted-foreground/60 hover:text-foreground'
                                      : 'text-muted-foreground/30 hover:text-foreground'
                                  }`}
                                  title={count === 0 ? 'Archive (unused tag)' : 'Archive tag'}
                                >
                                  <Archive size={12} />
                                </button>
                              </div>

                              {(hasSubs || canAddSubtag) && (
                                <ChevronRight size={12} className={`shrink-0 transition-colors ${
                                  isSelected ? 'text-foreground/50' : 'text-muted-foreground/20'
                                }`} />
                              )}
                            </div>
                          );
                        })
                      )}

                      {/* New tag input */}
                      {newTagInput && newTagInput.columnParent === parentValue ? (
                        <div className="px-2.5 py-1.5">
                          <input
                            autoFocus
                            value={newTagValue}
                            onChange={(e) => setNewTagValue(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleAddNew(parentValue);
                              if (e.key === 'Escape') { setNewTagInput(null); setNewTagValue(''); }
                            }}
                            onBlur={() => handleAddNew(parentValue)}
                            placeholder={parentValue ? 'New subtag…' : 'New tag…'}
                            className="w-full bg-transparent text-[12px] font-mono text-foreground placeholder:text-muted-foreground/30 focus:outline-none border-b border-primary/30 py-1"
                          />
                        </div>
                      ) : (
                        <button
                          onClick={() => { setNewTagInput({ columnParent: parentValue }); setNewTagValue(''); }}
                          className="w-full text-left px-2.5 py-2 text-[11px] font-mono text-primary/50 hover:text-primary flex items-center gap-1.5 rounded-md hover:bg-muted/30 transition-colors"
                        >
                          <Plus size={11} />
                          {parentValue ? 'Add subtag' : 'New tag'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Hint */}
          <div className="px-5 py-2.5 border-t border-border/20">
            <p className="text-[10px] font-mono text-muted-foreground/30 text-center">
              Click to drill in · Drag to nest · Archive icon hides unused tags
            </p>
          </div>
        </motion.div>
      </div>

      {/* Archive confirmation */}
      <Dialog open={!!archivingTag} onOpenChange={(o) => { if (!o) setArchivingTag(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="font-mono text-[14px]">Archive "{archivingTag?.label}"?</DialogTitle>
            <DialogDescription className="font-mono text-[12px]">
              {archivingTag?.count} item{archivingTag?.count !== 1 ? 's' : ''} use{archivingTag?.count === 1 ? 's' : ''} this tag. The tag stays attached to those tasks but will be hidden from the tag picker. You can restore it from the Archive panel.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" size="sm" onClick={() => setArchivingTag(null)} className="font-mono text-[11px]">
              Cancel
            </Button>
            <Button variant="default" size="sm" onClick={confirmArchiveTag} className="font-mono text-[11px]">
              Archive
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
