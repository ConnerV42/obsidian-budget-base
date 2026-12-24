import { h } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { BudgetItem, normalizeAccount } from '../parser';
import { getContrastTextColor, getFaintColorClass, normalizeTag } from '../tagUtils';
import { collectAccountOptions, rankLabels } from './AccountSuggest';
import { UndoButton, UndoNotice } from './UndoBar';
import { blurInside } from './domFocus';

const DEFAULT_TAG = 'Item';
const SMOOTHED_TAG = 'Smoothed';
const SMOOTHED_NAME = 'Smoothed Bills';

/** The chosen tag and account. Empty means none. */
export interface AddItemPick {
  tag: string;
  account: string;
}

export interface NewItem {
  tag: string;
  name: string;
  amount: number;
  account?: string;
  /** The item gets a list of bills, and its amount comes from them. */
  smoothed: boolean;
}

interface AddItemCardProps {
  items: BudgetItem[];
  getColor: (tag: string) => string;
  /** Held by the list, so the next item starts with the same tag and account. */
  pick: AddItemPick;
  onPickChange: (pick: AddItemPick) => void;
  onAdd: (item: NewItem) => void;
  onClose: () => void;
  /** Set while the last thing that happened is an item added here. */
  undoNotice?: UndoNotice | null;
}

type PickKind = keyof AddItemPick;

const isSameLabel = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

const isTouchScreen = (element: HTMLElement | null): boolean =>
  element?.ownerDocument.defaultView?.matchMedia?.('(pointer: coarse)').matches ?? false;

/** Labels stay where they are while the card is open; new ones go to the end. */
function useStableOptions(labels: string[], selected: string): string[] {
  const ref = useRef<string[]>([]);
  for (const label of selected ? [...labels, selected] : labels) {
    if (!ref.current.some((known) => isSameLabel(known, label))) {
      ref.current = [...ref.current, label];
    }
  }
  return ref.current;
}

export function AddItemCard({
  items,
  getColor,
  pick,
  onPickChange,
  onAdd,
  onClose,
  undoNotice = null
}: AddItemCardProps) {
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [smoothed, setSmoothed] = useState(false);
  // The new tag or account being typed. The ref is for a late blur from the
  // input, which must not save text that was already used or dropped.
  const [draft, setDraftState] = useState<{ kind: PickKind; text: string } | null>(null);
  const draftRef = useRef(draft);
  const setDraft = (next: typeof draft) => {
    draftRef.current = next;
    setDraftState(next);
  };

  const cardRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const draftInputRef = useRef<HTMLInputElement>(null);
  const footRef = useRef<HTMLDivElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const showWholeCardRef = useRef(true);

  const options: Record<PickKind, string[]> = {
    tag: useStableOptions(rankLabels(items.map((item) => normalizeTag(item.tag))), pick.tag),
    account: useStableOptions(collectAccountOptions(items), pick.account)
  };
  const canAdd = smoothed || name.trim().length > 0;

  useLayoutEffect(() => {
    nameRef.current?.focus({ preventScroll: true });
  }, []);

  // On open, and after each added row, which pushes the card down.
  useLayoutEffect(() => {
    if (!showWholeCardRef.current) return;
    showWholeCardRef.current = false;
    cardRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [items.length]);

  useLayoutEffect(() => {
    if (draft) draftInputRef.current?.focus();
  }, [draft?.kind]);

  /** Turns the typed tag or account into the chosen one and returns the result. */
  const applyDraft = (): AddItemPick => {
    const typed = draftRef.current;
    if (!typed) return pick;
    setDraft(null);
    if (!typed.text.trim()) return pick;

    const label = typed.kind === 'tag' ? normalizeTag(typed.text) : normalizeAccount(typed.text) ?? '';
    const known = options[typed.kind].find((option) => isSameLabel(option, label));
    const next = { ...pick, [typed.kind]: known ?? label };
    onPickChange(next);
    return next;
  };

  const choose = (kind: PickKind, label: string) => {
    const base = draftRef.current?.kind === kind ? pick : applyDraft();
    setDraft(null);
    onPickChange({ ...base, [kind]: isSameLabel(base[kind], label) ? '' : label });
    if (!isTouchScreen(cardRef.current)) return;
    // The phone keyboard covers the rest of the card, and the Add button is next.
    blurInside(cardRef.current);
    footRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  };

  const focusNextEmpty = () => {
    if (!name.trim()) nameRef.current?.focus();
    else if (!smoothed && !amount.trim()) amountRef.current?.focus();
    else addButtonRef.current?.focus();
  };

  const add = () => {
    if (!canAdd) return;
    const chosen = applyDraft();
    showWholeCardRef.current = true;
    onAdd({
      tag: chosen.tag || (smoothed ? SMOOTHED_TAG : DEFAULT_TAG),
      name: name.trim() || SMOOTHED_NAME,
      amount: smoothed ? 0 : parseFloat(amount.replace(/[^0-9.-]/g, '')) || 0,
      account: normalizeAccount(chosen.account),
      smoothed
    });
    if (smoothed) return;

    setName('');
    setAmount('');
    // Ready for the next name, but a phone keyboard that is closed stays closed.
    if (!isTouchScreen(cardRef.current) || cardRef.current?.ownerDocument.activeElement?.tagName === 'INPUT') {
      nameRef.current?.focus({ preventScroll: true });
    }
  };

  const handleNameKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (!smoothed && !amount.trim()) amountRef.current?.focus();
    else add();
  };

  const handleAmountKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (canAdd) add();
    else nameRef.current?.focus();
  };

  const handleCardKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    if (draftRef.current) {
      setDraft(null);
      nameRef.current?.focus();
    } else {
      onClose();
    }
  };

  const renderChip = (kind: PickKind, label: string, value = label) => {
    const color = kind === 'tag' ? getColor(label) : undefined;
    const faint = color ? getFaintColorClass(color) : '';
    const selected = isSameLabel(pick[kind], value);
    return (
      <button
        key={value}
        type="button"
        className={`budget-add-chip ${selected ? `selected ${faint}` : ''}`}
        aria-pressed={selected}
        title={label}
        style={selected && color ? { background: color, color: getContrastTextColor(color) } : undefined}
        onClick={() => choose(kind, value)}
      >
        {color && !selected && (
          <span className={`budget-add-chip-dot ${faint}`} style={{ background: color }} aria-hidden="true" />
        )}
        <span className="budget-add-chip-label">{label}</span>
      </button>
    );
  };

  const renderPicker = (kind: PickKind, title: string) => (
    <div className="budget-add-picker" role="group" aria-label={title}>
      <div className="budget-add-label" aria-hidden="true">{title}</div>
      <div className="budget-add-chips">
        {kind === 'account' && renderChip('account', 'No account', '')}
        {options[kind].map((label) => renderChip(kind, label))}
        {draft?.kind === kind ? (
          <input
            ref={draftInputRef}
            type="text"
            className="budget-add-input budget-add-draft"
            aria-label={`New ${kind}`}
            placeholder={`New ${kind}`}
            value={draft.text}
            enterKeyHint="done"
            autoComplete="off"
            spellcheck={false}
            onInput={(event) => setDraft({ kind, text: (event.target as HTMLInputElement).value })}
            onBlur={() => applyDraft()}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              applyDraft();
              focusNextEmpty();
            }}
          />
        ) : (
          <button
            type="button"
            className="budget-add-chip budget-add-chip-new"
            aria-label={`New ${kind}`}
            onClick={() => {
              applyDraft();
              setDraft({ kind, text: '' });
            }}
          >
            + New
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div
      ref={cardRef}
      className="budget-add-card"
      role="group"
      aria-label="New item"
      onKeyDown={handleCardKeyDown}
      // A press on a button must not end the typing first: saving a new tag
      // moves the buttons, and the click would miss.
      onMouseDown={(event) => {
        if ((event.target as Element).closest('button')) event.preventDefault();
      }}
    >
      <div className="budget-add-head">
        <span className="budget-add-title">
          {!undoNotice && 'New item'}
          <span role="status">{undoNotice?.label}</span>
        </span>
        {undoNotice && <UndoButton notice={undoNotice} />}
        <button type="button" className="budget-add-close" aria-label="Close" onClick={onClose}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3 3l10 10M13 3L3 13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      <div className="budget-add-fields">
        <input
          ref={nameRef}
          type="text"
          className="budget-add-input"
          aria-label="Item name"
          placeholder={smoothed ? SMOOTHED_NAME : 'Name'}
          value={name}
          enterKeyHint={smoothed ? 'done' : 'next'}
          autoComplete="off"
          onInput={(event) => setName((event.target as HTMLInputElement).value)}
          onKeyDown={handleNameKeyDown}
        />
        {smoothed ? (
          <span className="budget-add-hint">Bills come next</span>
        ) : (
          <input
            ref={amountRef}
            type="text"
            className="budget-add-input"
            aria-label="Amount"
            placeholder="$0"
            value={amount}
            enterKeyHint="done"
            autoCapitalize="off"
            autoComplete="off"
            spellcheck={false}
            onInput={(event) => setAmount((event.target as HTMLInputElement).value)}
            onKeyDown={handleAmountKeyDown}
          />
        )}
      </div>
      <div className="budget-add-pickers">
        {renderPicker('tag', 'Tag')}
        {renderPicker('account', 'Account')}
      </div>
      <div ref={footRef} className="budget-add-foot">
        <button type="button" className="budget-add-smooth" onClick={() => setSmoothed(!smoothed)}>
          {smoothed
            ? <strong>Back to a normal row</strong>
            : <span>Not due every month? <strong>Smooth out bills</strong></span>}
        </button>
        <button ref={addButtonRef} type="button" className="budget-add-submit" disabled={!canAdd} onClick={add}>
          {smoothed ? 'Add bills' : 'Add item'}
        </button>
      </div>
    </div>
  );
}
