import { h } from 'preact';
import { useState, useRef, useEffect } from 'preact/hooks';
import { BudgetItem, BudgetItemField, getTagColor, normalizeAccount } from '../parser';
import { ItemSortOption, detectItemSort } from '../sorting';
import { BudgetBill, hasBills } from '../bills';
import { BillSheet } from './BillSheet';
import { normalizeTag } from './tagSelection';
import { getFaintColorClass } from '../tagUtils';
import { EditCommitGuard } from './editCommitGuard';
import { AccountSuggestInput, collectAccountOptions } from './AccountSuggest';

interface ItemListProps {
  items: BudgetItem[];
  tagColors: Record<string, string>;
  disabled?: boolean;
  disabledMessage?: string;
  onItemUpdate: (index: number, field: BudgetItemField, value: string | number) => void;
  onItemBillsChange: (index: number, update: (bills: BudgetBill[]) => BudgetBill[]) => void;
  onAddItem: (tag: string, name: string, amount: number, account?: string, bills?: BudgetBill[]) => void;
  onDeleteItem: (index: number) => void;
  onReorderItem: (fromIndex: number, toIndex: number) => void;
  onSortItems: (sortBy: ItemSortOption) => void;
}

type EditingField = { index: number; field: BudgetItemField } | null;

// Tab moves through the fields of a row in this order.
const FIELD_ORDER: BudgetItemField[] = ['tag', 'name', 'account', 'amount'];

// With bills the amount is calculated, so there is no amount field to edit.
const getEditableFields = (item: BudgetItem): BudgetItemField[] =>
  hasBills(item) ? FIELD_ORDER.filter((field) => field !== 'amount') : FIELD_ORDER;

// The row whose bill sheet is open. The name guards against the index pointing
// at another row after the note changed on disk.
type OpenBills = { index: number; name: string } | null;

const DEFAULT_NEW_TAG = 'Item';
const SMOOTHED_TAG = 'Smoothed';
const SMOOTHED_NAME = 'Smoothed Bills';
const EMPTY_NEW_ITEM = { tag: DEFAULT_NEW_TAG, name: '', account: '', amount: '0' };

interface SortColumn {
  label: string;
  className: string;
  ascending: ItemSortOption;
  descending: ItemSortOption;
  initial: ItemSortOption;
}

// Each header label sorts its column; a second click reverses the direction.
const SORT_COLUMNS: Record<'name' | 'account' | 'amount', SortColumn> = {
  name: { label: 'Item', className: 'budget-item-sort-name', ascending: 'name', descending: 'name-desc', initial: 'name' },
  account: { label: 'Account', className: 'budget-item-sort-account', ascending: 'account', descending: 'account-desc', initial: 'account' },
  amount: { label: 'Amount', className: 'budget-item-sort-amount', ascending: 'amount-asc', descending: 'amount-desc', initial: 'amount-desc' }
};

const getFieldValue = (item: BudgetItem, field: BudgetItemField): string | number =>
  field === 'account' ? item.account ?? '' : item[field];

// Where the row at `index` ends up after the row at `from` moves to `to`.
const indexAfterMove = (index: number, from: number, to: number): number => {
  if (index === from) return to;
  if (from < index && index <= to) return index - 1;
  if (to <= index && index < from) return index + 1;
  return index;
};

// Capitalize first letter of a string
const capitalizeFirst = (str: string) => {
  if (!str) return str;
  return str.charAt(0).toUpperCase() + str.slice(1).toLowerCase();
};

// Calculate relative luminance and return appropriate text color
const getContrastTextColor = (bgColor: string): string => {
  // Parse hex color
  const hex = bgColor.replace('#', '');
  const r = parseInt(hex.substr(0, 2), 16) / 255;
  const g = parseInt(hex.substr(2, 2), 16) / 255;
  const b = parseInt(hex.substr(4, 2), 16) / 255;
  
  // Calculate relative luminance (WCAG formula)
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  
  // Return black for light backgrounds, white for dark
  return luminance > 0.5 ? '#000000' : '#ffffff';
};

export function ItemList({ 
  items,
  tagColors,
  disabled = false,
  disabledMessage = 'Set compensation first to unlock allocation editing.',
  onItemUpdate, 
  onItemBillsChange,
  onAddItem, 
  onDeleteItem, 
  onReorderItem,
  onSortItems
}: ItemListProps) {
  // Get color for tag (custom colors override defaults)
  const getColor = (tag: string) => {
    const normalized = normalizeTag(tag);
    return tagColors[normalized] || getTagColor(tag);
  };
  const [editing, setEditing] = useState<EditingField>(null);
  const [editValue, setEditValue] = useState('');
  const [isAdding, setIsAdding] = useState(false);
  const [newItem, setNewItem] = useState(EMPTY_NEW_ITEM);
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [focusedRowIndex, setFocusedRowIndex] = useState<number | null>(null);
  const [pendingDeleteIndex, setPendingDeleteIndex] = useState<number | null>(null);
  
  const [openBills, setOpenBills] = useState<OpenBills>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<(HTMLDivElement | null)[]>([]);
  const dragOverRef = useRef<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const deleteTimeoutRef = useRef<number | null>(null);
  const editCommitGuardRef = useRef(new EditCommitGuard());
  // The edit session that is live right now. Handlers from an older render
  // (a late blur from an input that was replaced) compare against it and stop.
  const editingRef = useRef<EditingField>(null);

  const stopEditing = () => {
    editingRef.current = null;
    setEditing(null);
  };

  const isBillsOpen = (index: number) =>
    openBills?.index === index && openBills.name === items[index]?.name && hasBills(items[index]);

  const toggleBills = (index: number) => {
    // Closing removes the cell being typed in, and not every browser fires blur then.
    const active = document.activeElement;
    if (active instanceof HTMLElement && listRef.current?.contains(active)) active.blur();
    setFocusedRowIndex(index);
    setPendingDeleteIndex(null);
    setOpenBills(isBillsOpen(index) ? null : { index, name: items[index].name });
  };

  const setItemRef = (index: number) => (el: HTMLDivElement | null) => {
    itemRefs.current[index] = el;
  };

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      const length = inputRef.current.value.length;
      inputRef.current.setSelectionRange(length, length);
    }
  }, [editing]);

  useEffect(() => {
    return () => {
      if (deleteTimeoutRef.current !== null) {
        window.clearTimeout(deleteTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const handlePointerDownOutside = (event: PointerEvent) => {
      if (!listRef.current?.contains(event.target as Node)) {
        setFocusedRowIndex(null);
        setPendingDeleteIndex(null);
      }
    };

    document.addEventListener('pointerdown', handlePointerDownOutside);
    return () => document.removeEventListener('pointerdown', handlePointerDownOutside);
  }, []);

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0
    }).format(amount);
  };

  const startEditing = (index: number, field: BudgetItemField, currentValue: string | number) => {
    if (disabled) return;
    editCommitGuardRef.current.startEditing();
    setFocusedRowIndex(index);
    setPendingDeleteIndex(null);
    const nextEditing = { index, field };
    editingRef.current = nextEditing;
    setEditing(nextEditing);
    setEditValue(String(currentValue));
  };

  const commitEdit = (rawValue: string) => {
    if (disabled) return;
    if (!editing || editingRef.current !== editing) return;
    if (!editCommitGuardRef.current.beginCommit()) return;
    
    const { index, field } = editing;
    let value: string | number = rawValue;
    
    if (field === 'amount') {
      value = parseFloat(rawValue.replace(/[^0-9.-]/g, '')) || 0;
    } else if (field === 'tag') {
      value = capitalizeFirst(rawValue.trim());
    } else if (field === 'account') {
      // Case is kept as typed. An empty value clears the account.
      value = normalizeAccount(rawValue) ?? '';
      if (value === (items[index]?.account ?? '')) {
        stopEditing();
        return;
      }
    }
    
    stopEditing();
    if (field === 'name' && isBillsOpen(index)) {
      setOpenBills({ index, name: String(value) });
    }
    onItemUpdate(index, field, value);
  };

  const saveEdit = () => commitEdit(editValue);

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      saveEdit();
    } else if (e.key === 'Escape') {
      editCommitGuardRef.current.reset();
      stopEditing();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      navigateField(e.shiftKey ? 'prev' : 'next');
    }
  };

  const navigateField = (direction: 'next' | 'prev') => {
    if (disabled) return;
    if (!editing) return;
    
    const { index, field } = editing;
    const fields = getEditableFields(items[index]);
    const currentFieldIndex = fields.indexOf(field);
    
    saveEdit();
    
    if (direction === 'next') {
      if (currentFieldIndex < fields.length - 1) {
        const nextField = fields[currentFieldIndex + 1];
        const item = items[index];
        startEditing(index, nextField, getFieldValue(item, nextField));
      } else if (index < items.length - 1) {
        const item = items[index + 1];
        startEditing(index + 1, 'tag', item.tag);
      }
    } else {
      if (currentFieldIndex > 0) {
        const prevField = fields[currentFieldIndex - 1];
        const item = items[index];
        startEditing(index, prevField, getFieldValue(item, prevField));
      } else if (index > 0) {
        const item = items[index - 1];
        const lastField = getEditableFields(item).slice(-1)[0];
        startEditing(index - 1, lastField, getFieldValue(item, lastField));
      }
    }
  };

  useEffect(() => {
    if (!editing) {
      editCommitGuardRef.current.reset();
    }
  }, [editing]);

  useEffect(() => {
    if (!disabled) return;
    stopEditing();
    setIsAdding(false);
    setPendingDeleteIndex(null);
    setFocusedRowIndex(null);
    setDraggedIndex(null);
    setDragOverIndex(null);
  }, [disabled]);

  // PointerEvent-based drag and drop (works on both mouse and touch)
  const handlePointerDown = (e: PointerEvent, index: number) => {
    if (disabled) return;
    if (e.button !== 0) return;
    e.preventDefault();

    const draggedEl = itemRefs.current[index];
    const startY = e.clientY;
    const itemHeight = draggedEl?.getBoundingClientRect().height ?? 0;

    setDraggedIndex(index);
    dragOverRef.current = null;

    // Snapshot midpoints of all items before any transforms
    const midpoints: number[] = [];
    for (let i = 0; i < itemRefs.current.length; i++) {
      const el = itemRefs.current[i];
      if (el) {
        const rect = el.getBoundingClientRect();
        midpoints[i] = rect.top + rect.height / 2;
      }
    }

    // Add transition to non-dragged items for smooth shifting
    for (let i = 0; i < itemRefs.current.length; i++) {
      const el = itemRefs.current[i];
      if (!el || i === index) continue;
      el.style.transition = 'transform 150ms ease';
    }

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const y = moveEvent.clientY;

      // Move the dragged element to follow the pointer
      if (draggedEl) {
        draggedEl.style.transform = `translateY(${y - startY}px)`;
        draggedEl.style.zIndex = '100';
      }

      // Calculate insertion index by counting how many midpoints
      // the pointer has crossed past the dragged item's original position
      let insertionIndex = index;

      // Check items below: each crossed midpoint moves insertion down
      for (let i = index + 1; i < midpoints.length; i++) {
        if (midpoints[i] !== undefined && y > midpoints[i]) {
          insertionIndex = i;
        } else {
          break;
        }
      }

      // Check items above: each crossed midpoint moves insertion up
      if (insertionIndex === index) {
        for (let i = index - 1; i >= 0; i--) {
          if (midpoints[i] !== undefined && y < midpoints[i]) {
            insertionIndex = i;
          } else {
            break;
          }
        }
      }

      const newOverIndex = insertionIndex === index ? null : insertionIndex;

      if (newOverIndex !== dragOverRef.current) {
        dragOverRef.current = newOverIndex;

        // Shift items between original position and insertion point
        for (let i = 0; i < itemRefs.current.length; i++) {
          const el = itemRefs.current[i];
          if (!el || i === index) continue;

          let offset = 0;
          if (newOverIndex !== null) {
            if (index < newOverIndex && i > index && i <= newOverIndex) {
              offset = -itemHeight;
            }
            if (index > newOverIndex && i >= newOverIndex && i < index) {
              offset = itemHeight;
            }
          }

          el.style.transform = offset ? `translateY(${offset}px)` : '';
        }
      }
    };

    const handlePointerUp = () => {
      document.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('pointerup', handlePointerUp);

      // Reset all element styles
      for (let i = 0; i < itemRefs.current.length; i++) {
        const el = itemRefs.current[i];
        if (!el) continue;
        el.style.transition = '';
        el.style.transform = '';
        el.style.zIndex = '';
      }

      const toIndex = dragOverRef.current;
      if (toIndex !== null && toIndex !== index) {
        setOpenBills((open) => open && { ...open, index: indexAfterMove(open.index, index, toIndex) });
        onReorderItem(index, toIndex);
      }

      dragOverRef.current = null;
      setDraggedIndex(null);
      setDragOverIndex(null);
    };

    document.addEventListener('pointermove', handlePointerMove);
    document.addEventListener('pointerup', handlePointerUp);
  };

  const handleAddItem = () => {
    if (disabled) return;
    if (newItem.name.trim()) {
      const amount = parseFloat(newItem.amount.replace(/[^0-9.-]/g, '')) || 0;
      const tag = capitalizeFirst(newItem.tag.trim()) || DEFAULT_NEW_TAG;
      onAddItem(tag, newItem.name.trim(), amount, normalizeAccount(newItem.account));
      setNewItem(EMPTY_NEW_ITEM);
      setIsAdding(false);
    }
  };

  // Anything already typed in the add row is kept.
  const handleAddSmoothedItem = () => {
    if (disabled) return;
    const typedTag = capitalizeFirst(newItem.tag.trim());
    const tag = typedTag && typedTag !== DEFAULT_NEW_TAG ? typedTag : SMOOTHED_TAG;
    const name = newItem.name.trim() || SMOOTHED_NAME;
    setOpenBills({ index: items.length, name });
    setFocusedRowIndex(items.length);
    onAddItem(tag, name, 0, normalizeAccount(newItem.account), []);
    setNewItem(EMPTY_NEW_ITEM);
    setIsAdding(false);
  };

  const handleAddKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') handleAddItem();
    if (e.key === 'Escape') setIsAdding(false);
  };

  const accountOptions = collectAccountOptions(items);
  const activeSort = detectItemSort(items);

  const renderSortButton = (column: SortColumn) => {
    const direction = activeSort === column.ascending
      ? 'ascending'
      : activeSort === column.descending
        ? 'descending'
        : undefined;
    const nextSort = direction === undefined
      ? column.initial
      : direction === 'ascending' ? column.descending : column.ascending;

    return (
      <button
        type="button"
        className={`budget-item-sort-btn ${column.className} ${direction ? 'active' : ''}`}
        aria-sort={direction}
        disabled={disabled}
        title={`Sort by ${column.label.toLowerCase()}`}
        onClick={() => {
          // Row indexes change with the order, so drop row-bound state.
          setFocusedRowIndex(null);
          setPendingDeleteIndex(null);
          setOpenBills(null);
          onSortItems(nextSort);
        }}
      >
        <span>{column.label}</span>
        {direction && (
          <span className="budget-item-sort-arrow" aria-hidden="true">
            {direction === 'ascending' ? '↑' : '↓'}
          </span>
        )}
      </button>
    );
  };

  const renderAccountCell = (item: BudgetItem, index: number) => {
    const isEditing = editing?.index === index && editing?.field === 'account';
    const hasAccount = Boolean(item.account);
    const cellClass = `budget-item-account-cell ${!hasAccount && !isEditing ? 'is-empty' : ''} ${isEditing ? 'is-editing' : ''}`;

    if (disabled) {
      return (
        <div className={cellClass}>
          {hasAccount && <span className="budget-item-account">{item.account}</span>}
        </div>
      );
    }

    if (isEditing) {
      return (
        <div className={cellClass}>
          <AccountSuggestInput
            inputRef={inputRef}
            value={editValue}
            options={accountOptions}
            className="budget-item-account-input budget-inline-edit-input"
            onInput={setEditValue}
            onPick={commitEdit}
            onBlur={saveEdit}
            onKeyDown={handleKeyDown}
          />
        </div>
      );
    }

    return (
      <div className={cellClass}>
        {hasAccount ? (
          <span
            className="budget-item-account clickable"
            title={item.account}
            onClick={(e) => { e.stopPropagation(); startEditing(index, 'account', item.account ?? ''); }}
          >
            {item.account}
          </span>
        ) : (
          <button
            type="button"
            className="budget-item-account-empty"
            onClick={(e) => { e.stopPropagation(); startEditing(index, 'account', ''); }}
          >
            + Account
          </button>
        )}
      </div>
    );
  };

  const schedulePendingDeleteReset = () => {
    if (deleteTimeoutRef.current !== null) {
      window.clearTimeout(deleteTimeoutRef.current);
    }
    deleteTimeoutRef.current = window.setTimeout(() => {
      setPendingDeleteIndex(null);
    }, 2500);
  };

  const handleDeleteClick = (e: h.JSX.TargetedMouseEvent<HTMLButtonElement>, index: number) => {
    if (disabled) return;
    e.stopPropagation();
    setFocusedRowIndex(index);
    if (pendingDeleteIndex === index) {
      if (deleteTimeoutRef.current !== null) {
        window.clearTimeout(deleteTimeoutRef.current);
      }
      setPendingDeleteIndex(null);
      setFocusedRowIndex(null);
      setOpenBills((open) => {
        if (!open || open.index === index) return null;
        return open.index > index ? { ...open, index: open.index - 1 } : open;
      });
      onDeleteItem(index);
      return;
    }
    setPendingDeleteIndex(index);
    schedulePendingDeleteReset();
  };

  const renderBillsToggle = (item: BudgetItem, index: number) => {
    const open = isBillsOpen(index);
    return (
      <button
        type="button"
        className={`budget-bills-toggle ${open ? 'open' : ''}`}
        aria-expanded={open}
        aria-label={`Bills in ${item.name}`}
        onClick={(e) => { e.stopPropagation(); toggleBills(index); }}
      >
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <path d="M5 3l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.8" />
        </svg>
      </button>
    );
  };

  const renderEditableField = (item: BudgetItem, index: number, field: 'tag' | 'name' | 'amount') => {
    if (disabled) {
      if (field === 'amount') {
        return (
          <span className="budget-item-amount">
            {formatCurrency(item.amount)}
          </span>
        );
      }
      if (field === 'tag') {
        const bgColor = getColor(item.tag);
        return (
          <span className={`budget-item-tag ${getFaintColorClass(bgColor)}`} title={item.tag} style={{ backgroundColor: bgColor, color: getContrastTextColor(bgColor) }}>
            {item.tag}
          </span>
        );
      }
      return <span className="budget-item-name">{item.name}</span>;
    }

    if (field === 'amount' && hasBills(item)) {
      return (
        <button
          type="button"
          className="budget-item-amount budget-item-amount-calculated"
          title="Calculated from its bills"
          onClick={(e) => { e.stopPropagation(); toggleBills(index); }}
        >
          {formatCurrency(item.amount)}
        </button>
      );
    }

    const isEditing = editing?.index === index && editing?.field === field;
    
    if (field === 'tag') {
      if (isEditing) {
        return (
          <input
            ref={inputRef}
            type="text"
            className="budget-item-tag-input budget-inline-edit-input"
            value={editValue}
            size={Math.min(Math.max(editValue.length, 4), 14)}
            onInput={(e) => setEditValue((e.target as HTMLInputElement).value)}
            onBlur={saveEdit}
            onKeyDown={handleKeyDown}
          />
        );
      }
      const bgColor = getColor(item.tag);
      return (
        <span 
          className={`budget-item-tag clickable ${getFaintColorClass(bgColor)}`}
          title={item.tag}
          style={{ backgroundColor: bgColor, color: getContrastTextColor(bgColor) }}
          onClick={(e) => { e.stopPropagation(); startEditing(index, 'tag', item.tag); }}
        >
          {item.tag}
        </span>
      );
    }
    
    if (field === 'name') {
      if (isEditing) {
        return (
          <input
            ref={inputRef}
            type="text"
            className="budget-item-name-input budget-inline-edit-input"
            value={editValue}
            size={Math.min(Math.max(editValue.length, 6), 32)}
            onInput={(e) => setEditValue((e.target as HTMLInputElement).value)}
            onBlur={saveEdit}
            onKeyDown={handleKeyDown}
          />
        );
      }
      return (
        <span 
          className="budget-item-name clickable"
          title={item.name}
          onClick={(e) => { e.stopPropagation(); startEditing(index, 'name', item.name); }}
        >
          {item.name}
        </span>
      );
    }
    
    if (field === 'amount') {
      if (isEditing) {
        return (
          <input
            ref={inputRef}
            type="text"
            className="budget-item-input budget-inline-edit-input"
            value={editValue}
            size={Math.min(Math.max(editValue.length, 4), 10)}
            enterKeyHint="done"
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
            onInput={(e) => setEditValue((e.target as HTMLInputElement).value)}
            onBlur={saveEdit}
            onKeyDown={handleKeyDown}
          />
        );
      }
      return (
        <span 
          className="budget-item-amount clickable"
          onClick={(e) => { e.stopPropagation(); startEditing(index, 'amount', item.amount); }}
        >
          {formatCurrency(item.amount)}
        </span>
      );
    }
  };

  return (
    <div className={`budget-item-list ${disabled ? 'locked' : ''}`} ref={listRef}>
      {disabled && (
        <div className="budget-item-lock-note" role="note">
          {disabledMessage}
        </div>
      )}
      {items.length > 0 && (
        <div className="budget-item-header">
          <div className="budget-item-header-left">
            <span className="budget-item-drag-handle budget-item-header-spacer" aria-hidden="true">⋮⋮</span>
            {renderSortButton(SORT_COLUMNS.name)}
          </div>
          <div className="budget-item-header-account">
            {renderSortButton(SORT_COLUMNS.account)}
          </div>
          <div className="budget-item-header-right">
            {renderSortButton(SORT_COLUMNS.amount)}
            <span className="budget-item-delete budget-item-header-spacer" aria-hidden="true">×</span>
          </div>
        </div>
      )}
      {items.map((item, index) => (
        <div
          ref={setItemRef(index)}
          key={`${index}-${item.name}`}
          className="budget-item-group"
        >
          <div
            className={`budget-item ${draggedIndex === index ? 'dragging' : ''} ${dragOverIndex === index ? 'drag-over' : ''} ${focusedRowIndex === index ? 'row-focused' : ''}`}
            onClick={() => {
              setFocusedRowIndex(index);
              if (pendingDeleteIndex !== index) {
                setPendingDeleteIndex(null);
              }
            }}
          >
            <div className="budget-item-left">
              <span
                className="budget-item-drag-handle"
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => handlePointerDown(e as unknown as PointerEvent, index)}
              >⋮⋮</span>
              {hasBills(item) && renderBillsToggle(item, index)}
              {renderEditableField(item, index, 'name')}
              {renderEditableField(item, index, 'tag')}
            </div>
            {renderAccountCell(item, index)}
            <div className="budget-item-right">
              {renderEditableField(item, index, 'amount')}
              <button
                className={`budget-item-delete ${pendingDeleteIndex === index ? 'confirming' : ''}`}
                disabled={disabled}
                onClick={(e) => handleDeleteClick(e, index)}
                title={pendingDeleteIndex === index ? 'Tap again to confirm delete' : 'Delete item'}
              >
                {pendingDeleteIndex === index ? 'Delete?' : '×'}
              </button>
            </div>
          </div>
          {isBillsOpen(index) && (
            <BillSheet
              itemName={item.name}
              bills={item.bills ?? []}
              disabled={disabled}
              onChange={(update) => onItemBillsChange(index, update)}
            />
          )}
        </div>
      ))}

      {!disabled && isAdding ? (
        <div className="budget-item-add-form">
          <div className="budget-item budget-item-adding">
            <div className="budget-item-left">
              <span className="budget-item-drag-handle" style={{ opacity: 0 }}>⋮⋮</span>
              <input
                type="text"
                className="budget-item-tag-input budget-inline-edit-input"
                placeholder="tag"
                value={newItem.tag}
                size={Math.min(Math.max(newItem.tag.length, 4), 10)}
                onInput={(e) => setNewItem({ ...newItem, tag: (e.target as HTMLInputElement).value })}
                onKeyDown={handleAddKeyDown}
                autoFocus
              />
              <input
                type="text"
                className="budget-item-name-input budget-inline-edit-input budget-inline-edit-flex"
                placeholder="Item name"
                value={newItem.name}
                onInput={(e) => setNewItem({ ...newItem, name: (e.target as HTMLInputElement).value })}
                onKeyDown={handleAddKeyDown}
              />
            </div>
            <div className="budget-item-account-cell">
              <AccountSuggestInput
                value={newItem.account}
                options={accountOptions}
                className="budget-item-account-input budget-inline-edit-input"
                placeholder="Account"
                onInput={(account) => setNewItem({ ...newItem, account })}
                onPick={(account) => setNewItem({ ...newItem, account })}
                onKeyDown={handleAddKeyDown}
              />
            </div>
            <div className="budget-item-right">
              <input
                type="text"
                className="budget-item-input budget-inline-edit-input"
                placeholder="0"
                value={newItem.amount}
                size={Math.min(Math.max(newItem.amount.length, 4), 10)}
                enterKeyHint="done"
                autoCapitalize="off"
                autoComplete="off"
                spellCheck={false}
                onInput={(e) => setNewItem({ ...newItem, amount: (e.target as HTMLInputElement).value })}
                onKeyDown={handleAddKeyDown}
              />
              <button className="budget-item-save" onClick={handleAddItem}>✓</button>
              <button className="budget-item-cancel" onClick={() => setIsAdding(false)}>×</button>
            </div>
          </div>
          <button type="button" className="budget-add-smoothed-btn" onClick={handleAddSmoothedItem}>
            Not due every month? <strong>Smooth out bills</strong>
          </button>
        </div>
      ) : !disabled ? (
        <button className="budget-add-item-btn" onClick={() => setIsAdding(true)}>
          + Add item
        </button>
      ) : null
      }
    </div>
  );
}
