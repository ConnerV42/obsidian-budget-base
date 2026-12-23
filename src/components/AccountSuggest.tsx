import { h, RefObject } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { BudgetItem } from '../parser';

const MAX_VISIBLE_OPTIONS = 6;

let nextListboxId = 0;

/**
 * De-duplicates labels without regard to case (the first spelling wins),
 * most used first, then A to Z. Empty labels are skipped.
 */
export function rankLabels(labels: (string | undefined)[]): string[] {
  const byKey = new Map<string, { label: string; count: number }>();

  for (const raw of labels) {
    const label = raw?.trim();
    if (!label) continue;
    const key = label.toLowerCase();
    const existing = byKey.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      byKey.set(key, { label, count: 1 });
    }
  }

  return [...byKey.values()]
    .sort((a, b) => (
      b.count - a.count
      || a.label.localeCompare(b.label, undefined, { sensitivity: 'base' })
    ))
    .map((entry) => entry.label);
}

/** Accounts already used by the items. */
export function collectAccountOptions(items: BudgetItem[]): string[] {
  return rankLabels(items.map((item) => item.account));
}

/**
 * Options that contain the typed text (case ignored). An option equal to
 * the typed text is left out, because it is already what the input holds.
 * With `showAll`, the text does not filter: use it before the user types,
 * so an input that opens on an existing account still offers the others.
 */
export function filterAccountOptions(
  options: string[],
  typed: string,
  { showAll = false, limit = MAX_VISIBLE_OPTIONS }: { showAll?: boolean; limit?: number } = {}
): string[] {
  const query = typed.trim().toLowerCase();
  return options
    .filter((option) => {
      const candidate = option.toLowerCase();
      if (candidate === query) return false;
      return showAll || query.length === 0 || candidate.includes(query);
    })
    .slice(0, limit);
}

interface AccountSuggestInputProps {
  value: string;
  options: string[];
  className: string;
  ariaLabel?: string;
  inputRef?: RefObject<HTMLInputElement>;
  onInput: (value: string) => void;
  /** The user chose a suggestion (pointer, or Enter on a highlighted option). */
  onPick: (value: string) => void;
  onBlur?: () => void;
  /** Keys the suggestion list did not use. */
  onKeyDown?: (event: KeyboardEvent) => void;
}

export function AccountSuggestInput({
  value,
  options,
  className,
  ariaLabel = 'Account',
  inputRef,
  onInput,
  onPick,
  onBlur,
  onKeyDown
}: AccountSuggestInputProps) {
  const [listboxId] = useState(() => `budget-account-suggest-${nextListboxId++}`);
  const [focused, setFocused] = useState(false);
  const [highlightIndex, setHighlightIndex] = useState(-1);
  // The value the input opened with. Until the user changes it, it is not a search.
  const [openedWith, setOpenedWith] = useState<string | null>(null);
  // A pick closes the list until the user types again.
  const [dismissed, setDismissed] = useState(false);

  const visibleOptions = focused && !dismissed
    ? filterAccountOptions(options, value, { showAll: value === openedWith })
    : [];
  const isOpen = visibleOptions.length > 0;
  const activeIndex = highlightIndex < visibleOptions.length ? highlightIndex : -1;

  // A new typed value changes the list, so the old highlight no longer applies.
  useEffect(() => {
    setHighlightIndex(-1);
  }, [value]);

  const pick = (option: string) => {
    setDismissed(true);
    onPick(option);
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (isOpen && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const count = visibleOptions.length;
      setHighlightIndex(
        event.key === 'ArrowDown'
          ? (activeIndex + 1) % count
          : (activeIndex <= 0 ? count - 1 : activeIndex - 1)
      );
      return;
    }

    if (event.key === 'Enter' && isOpen && activeIndex >= 0) {
      event.preventDefault();
      pick(visibleOptions[activeIndex]);
      return;
    }

    onKeyDown?.(event);
  };

  return (
    <span className="budget-account-suggest">
      <input
        ref={inputRef}
        type="text"
        className={className}
        value={value}
        size={Math.min(Math.max(value.length, 6), 22)}
        role="combobox"
        aria-label={ariaLabel}
        aria-autocomplete="list"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listboxId : undefined}
        aria-activedescendant={activeIndex >= 0 ? `${listboxId}-${activeIndex}` : undefined}
        enterKeyHint="done"
        autoCapitalize="off"
        autoComplete="off"
        spellcheck={false}
        onInput={(event) => {
          setOpenedWith(null);
          setDismissed(false);
          onInput((event.target as HTMLInputElement).value);
        }}
        onFocus={() => {
          setFocused(true);
          setDismissed(false);
          setOpenedWith(value);
        }}
        onBlur={() => {
          setFocused(false);
          onBlur?.();
        }}
        onKeyDown={handleKeyDown}
      />
      {isOpen && (
        <ul id={listboxId} className="budget-account-suggest-list" role="listbox" aria-label="Accounts in this budget">
          {visibleOptions.map((option, index) => (
            <li
              key={option}
              id={`${listboxId}-${index}`}
              role="option"
              aria-selected={index === activeIndex}
              className={`budget-account-suggest-option ${index === activeIndex ? 'active' : ''}`}
              // Keep focus in the input: a blur here would commit the typed text first.
              onPointerDown={(event) => {
                event.preventDefault();
                pick(option);
              }}
              onMouseDown={(event) => event.preventDefault()}
            >
              {option}
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}
