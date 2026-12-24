import { h } from 'preact';
import type { TargetedKeyboardEvent, TargetedMouseEvent } from 'preact';
import { useState, useRef, useEffect, useLayoutEffect } from 'preact/hooks';
import type { MutableRef } from 'preact/hooks';
import { BudgetItem, BudgetItemField, getTagColor, normalizeAccount } from '../parser';
import { ItemSortOption, detectItemSort } from '../sorting';
import { BudgetBill, hasBills } from '../bills';
import { formatDollars } from '../currency';
import { BillSheet } from './BillSheet';
import { normalizeTag } from './tagSelection';
import { getContrastTextColor, getFaintColorClass } from '../tagUtils';
import { EditCommitGuard } from './editCommitGuard';
import { AccountSuggestInput, collectAccountOptions } from './AccountSuggest';
import { AddItemCard, AddItemPick, NewItem } from './AddItemCard';
import type { UndoNotice } from './UndoBar';
import { blurInside } from './domFocus';
import { isTypingInTextField } from '../views/textFieldFocus';
import { useRowIds } from './rowIds';
import { RowElements, useRowDrag } from './useRowDrag';
import { useRowMotion } from './useRowMotion';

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
  /** Goes up on every undo and redo. */
  restoreCount?: number;
  /** Shown in the add card, for an item that was added there. */
  addUndoNotice?: UndoNotice | null;
  /** Goes up by one when a command or a link asks for the add card. */
  addItemRequest?: number;
  /** The last request that opened the card. Held by the parent, because the phone layout unmounts this list. */
  openedAddRequestRef?: MutableRef<number>;
}

type EditingField = { index: number; field: BudgetItemField } | null;

// Tab moves through the fields of a row in this order.
const FIELD_ORDER: BudgetItemField[] = ['tag', 'name', 'account', 'amount'];

// With bills the amount is calculated, so there is no amount field to edit.
const getEditableFields = (item: BudgetItem): BudgetItemField[] =>
  hasBills(item) ? FIELD_ORDER.filter((field) => field !== 'amount') : FIELD_ORDER;

// A new order that was asked for but is not on screen yet: the note is saved first.
const PENDING_ORDER_MS = 500;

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

const HandleIcon = () => (
  <svg width="10" height="16" viewBox="0 0 10 16" fill="currentColor" aria-hidden="true">
    {[3, 8, 13].map((y) => [2.5, 7.5].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.35" />))}
  </svg>
);

const TrashIcon = () => (
  <svg
    width="17"
    height="17"
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M3.5 5.5h13M8 5.5V3.8c0-.5.4-.8.8-.8h2.4c.4 0 .8.3.8.8v1.7M5.2 5.5l.7 10c0 .8.7 1.5 1.5 1.5h5.2c.8 0 1.5-.7 1.5-1.5l.7-10M8.4 9v4.6M11.6 9v4.6" />
  </svg>
);

// Capitalize first letter of a string
const capitalizeFirst = (str: string) => {
  if (!str) return str;
  return str.charAt(0).toUpperCase() + str.slice(1).toLowerCase();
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
  onSortItems,
  restoreCount = 0,
  addUndoNotice = null,
  addItemRequest = 0,
  openedAddRequestRef
}: ItemListProps) {
  // Get color for tag (custom colors override defaults)
  const getColor = (tag: string) => {
    const normalized = normalizeTag(tag);
    return tagColors[normalized] || getTagColor(tag);
  };
  const [editing, setEditing] = useState<EditingField>(null);
  const [editValue, setEditValue] = useState('');
  const [isAdding, setIsAdding] = useState(false);
  // The next item starts with the tag and account of the last one.
  const [addPick, setAddPick] = useState<AddItemPick>({ tag: '', account: '' });
  // Row state is kept by row id, so it stays with the row when the order changes.
  const { ids: rowIds, nextId } = useRowIds(items);
  // The row that was just added is lit for a moment.
  const [addedId, setAddedId] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [openBillsId, setOpenBillsId] = useState<number | null>(null);
  const selectedIndex = selectedId === null ? -1 : rowIds.indexOf(selectedId);

  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const ghostsRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  const rowElementsRef = useRef<RowElements>(new Map());
  const pointerTypeRef = useRef('');
  const pendingOrderRef = useRef<{ ids: number[]; since: number } | null>(null);
  const keepInViewRef = useRef(false);
  const shownRestoreCountRef = useRef(restoreCount);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const focusAddButtonRef = useRef(false);
  const editCommitGuardRef = useRef(new EditCommitGuard());
  // The edit session that is live right now. Handlers from an older render
  // (a late blur from an input that was replaced) compare against it and stop.
  const editingRef = useRef<EditingField>(null);

  const stopEditing = () => {
    editingRef.current = null;
    setEditing(null);
  };

  const isBillsOpen = (index: number) => rowIds[index] === openBillsId && hasBills(items[index]);

  // Saves an edit that is still open. An iPhone keeps the focus in the input when a button
  // is tapped, and not every browser fires blur when the input is removed.
  const finishEdit = () => {
    blurInside(rowsRef.current);
  };

  const toggleBills = (index: number) => {
    finishEdit();
    setSelectedId(rowIds[index]);
    setOpenBillsId(isBillsOpen(index) ? null : rowIds[index]);
  };

  // The arrow keys work while the rows have the focus. A touch screen has no use for that.
  const focusRows = () => {
    if (pointerTypeRef.current !== 'touch') rowsRef.current?.focus({ preventScroll: true });
  };

  const scrollToRow = (id: number) => {
    rowElementsRef.current.get(id)?.scrollIntoView?.({ block: 'nearest' });
  };

  // A second key press must not use the old positions.
  const changeOrder = (change: () => void) => {
    const pending = pendingOrderRef.current;
    if (pending && pending.ids === rowIds && Date.now() - pending.since < PENDING_ORDER_MS) return;
    pendingOrderRef.current = { ids: rowIds, since: Date.now() };
    change();
  };

  const drag = useRowDrag({
    ids: rowIds,
    rows: rowElementsRef.current,
    getContainer: () => rowsRef.current,
    disabled,
    onMove: onReorderItem,
    onReturn: (id) => {
      motion.glideFrom(() => { drag.release(); });
      setSelectedId(id);
    }
  });

  const motion = useRowMotion({
    ids: rowIds,
    rows: rowElementsRef.current,
    getContainer: () => rowsRef.current,
    getGhosts: () => ghostsRef.current,
    getFooter: () => (isAdding ? null : footerRef.current),
    onNewOrder: ({ appeared }) => {
      const droppedId = drag.release();
      if (droppedId !== null) setSelectedId(droppedId);

      // A row that undo brought back is the one to look at.
      if (shownRestoreCountRef.current !== restoreCount && appeared.length === 1) setSelectedId(appeared[0]);

      if (keepInViewRef.current && selectedId !== null) scrollToRow(selectedId);
      keepInViewRef.current = false;
    }
  });

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      const length = inputRef.current.value.length;
      inputRef.current.setSelectionRange(length, length);
    }
  }, [editing]);

  useEffect(() => {
    const handlePointerDownOutside = (event: PointerEvent) => {
      if (!listRef.current?.contains(event.target as Node)) {
        setSelectedId(null);
      }
    };

    const doc = listRef.current?.ownerDocument;
    doc?.addEventListener('pointerdown', handlePointerDownOutside);
    return () => doc?.removeEventListener('pointerdown', handlePointerDownOutside);
  }, []);

  useEffect(() => {
    if (disabled || !openedAddRequestRef || openedAddRequestRef.current === addItemRequest) return;
    openedAddRequestRef.current = addItemRequest;
    finishEdit();
    setIsAdding(true);
  }, [addItemRequest, disabled]);

  const startEditing = (index: number, field: BudgetItemField, currentValue: string | number) => {
    if (disabled) return;
    editCommitGuardRef.current.startEditing();
    setSelectedId(rowIds[index]);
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
    onItemUpdate(index, field, value);
  };

  const saveEdit = () => commitEdit(editValue);

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      saveEdit();
      focusRows();
    } else if (e.key === 'Escape') {
      editCommitGuardRef.current.reset();
      stopEditing();
      focusRows();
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
    setSelectedId(null);
    drag.release();
  }, [disabled]);

  // An edit is bound to an index, and undo can put rows at other indexes.
  useEffect(() => {
    shownRestoreCountRef.current = restoreCount;
    stopEditing();
    setAddedId(null);
  }, [restoreCount]);

  useLayoutEffect(() => {
    if (isAdding || !focusAddButtonRef.current) return;
    focusAddButtonRef.current = false;
    addButtonRef.current?.focus({ preventScroll: true });
  }, [isAdding]);

  const deleteRow = (index: number, selectNext = false) => {
    if (disabled) return;
    changeOrder(() => {
      // An edit is bound to an index, and the rows below this one move up.
      finishEdit();
      const nextSelected = selectNext ? rowIds[index + 1] ?? rowIds[index - 1] ?? null : null;
      if (selectNext || rowIds[index] === selectedId) setSelectedId(nextSelected);
      if (rowIds[index] === openBillsId) setOpenBillsId(null);
      onDeleteItem(index);
      focusRows();
    });
  };

  const handleDeleteClick = (e: TargetedMouseEvent<HTMLButtonElement>, index: number) => {
    e.stopPropagation();
    // The next row slides under the pointer, and the rest of a double click must not hit it.
    if (e.detail > 1) return;
    deleteRow(index);
  };

  const handleRowsKeyDown = (e: TargetedKeyboardEvent<HTMLDivElement>) => {
    const target = e.target as Element;
    if (disabled || editing || isTypingInTextField(target) || target.closest('.budget-bill-sheet')) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;

    const step = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (step !== 0) {
      e.preventDefault();
      const nextIndex = selectedIndex + step;
      if (e.altKey) {
        if (selectedIndex === -1 || nextIndex < 0 || nextIndex >= items.length) return;
        changeOrder(() => {
          keepInViewRef.current = true;
          onReorderItem(selectedIndex, nextIndex);
        });
        return;
      }
      const id = rowIds[selectedIndex === -1 ? 0 : Math.max(0, Math.min(items.length - 1, nextIndex))];
      if (id === undefined) return;
      setSelectedId(id);
      scrollToRow(id);
      return;
    }

    if (e.altKey || selectedIndex === -1) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      // A key that is held down must not empty the list.
      if (!e.repeat) deleteRow(selectedIndex, true);
    } else if (e.key === 'Enter' && target === rowsRef.current) {
      e.preventDefault();
      startEditing(selectedIndex, 'name', items[selectedIndex].name);
    } else if (e.key === 'Escape') {
      setSelectedId(null);
      rowsRef.current?.blur();
    }
  };

  const handleAddItem = (item: NewItem) => {
    if (disabled) return;
    setAddedId(nextId);
    if (item.smoothed) {
      // The next step is the list of bills.
      setOpenBillsId(nextId);
      setSelectedId(nextId);
      setIsAdding(false);
    }
    onAddItem(item.tag, item.name, item.amount, item.account, item.smoothed ? [] : undefined);
  };

  const closeAddCard = () => {
    focusAddButtonRef.current = true;
    setIsAdding(false);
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
          finishEdit();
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
            {formatDollars(item.amount)}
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
          {formatDollars(item.amount)}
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
            spellcheck={false}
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
          {formatDollars(item.amount)}
        </span>
      );
    }
  };

  const renderRow = (item: BudgetItem, index: number) => {
    const id = rowIds[index];
    const isSelected = id === selectedId;
    const stateClasses = [
      isSelected && 'row-focused',
      drag.pressedId === id && 'row-pressed',
      drag.draggedId === id && 'dragging'
    ].filter(Boolean).join(' ');

    return (
      <div
        key={id}
        ref={(el) => {
          if (el) rowElementsRef.current.set(id, el);
          else rowElementsRef.current.delete(id);
        }}
        className={`budget-item-group ${stateClasses}`}
        style={{ '--budget-row-color': getColor(item.tag) }}
      >
        <div
          className={`budget-item ${addedId === id ? 'just-added' : ''}`}
          onAnimationEnd={() => setAddedId(null)}
          onPointerDown={(e) => drag.handlePointerDown(e, id, false)}
          onClick={() => {
            if (disabled) return;
            setSelectedId(isSelected ? null : id);
            focusRows();
          }}
        >
          <span className="budget-item-lead">
            <span className="budget-item-dot" title={item.tag} />
            {!disabled && (
              <span
                className="budget-item-drag-handle"
                title="Drag to move"
                data-ignore-swipe="true"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  drag.handlePointerDown(e, id, true);
                }}
              >
                <HandleIcon />
              </span>
            )}
          </span>
          <div className="budget-item-left">
            {renderEditableField(item, index, 'name')}
            {hasBills(item) && renderBillsToggle(item, index)}
            {renderEditableField(item, index, 'tag')}
          </div>
          {renderAccountCell(item, index)}
          <div className="budget-item-right">
            {renderEditableField(item, index, 'amount')}
            <button
              type="button"
              className="budget-item-delete"
              disabled={disabled}
              onClick={(e) => handleDeleteClick(e, index)}
              title="Delete"
              aria-label={`Delete ${item.name}`}
            >
              <TrashIcon />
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
    );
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
            {renderSortButton(SORT_COLUMNS.name)}
          </div>
          <div className="budget-item-header-account">
            {renderSortButton(SORT_COLUMNS.account)}
          </div>
          <div className="budget-item-header-right">
            {renderSortButton(SORT_COLUMNS.amount)}
          </div>
        </div>
      )}
      <div
        ref={rowsRef}
        className="budget-item-rows"
        role="group"
        aria-label="Budget items"
        tabIndex={disabled || items.length === 0 ? undefined : 0}
        onPointerDownCapture={(e) => { pointerTypeRef.current = e.pointerType; }}
        onClickCapture={drag.handleClickCapture}
        onKeyDown={handleRowsKeyDown}
      >
        <div ref={ghostsRef} className="budget-item-ghosts" aria-hidden="true" />
        {items.map(renderRow)}
      </div>

      <div ref={footerRef}>
        {!disabled && isAdding ? (
          <AddItemCard
            items={items}
            getColor={getColor}
            pick={addPick}
            onPickChange={setAddPick}
            onAdd={handleAddItem}
            onClose={closeAddCard}
            undoNotice={addUndoNotice}
          />
        ) : !disabled ? (
          <button
            ref={addButtonRef}
            type="button"
            className="budget-add-item-btn"
            onClick={() => setIsAdding(true)}
          >
            + Add item
          </button>
        ) : null}
      </div>
    </div>
  );
}
