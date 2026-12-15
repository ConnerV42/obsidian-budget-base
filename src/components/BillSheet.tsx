import { h } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  BILL_EVERY_OPTIONS,
  BudgetBill,
  BudgetBillPatch,
  DEFAULT_BILL_EVERY_MONTHS,
  MONTH_LABELS,
  addBill,
  billMonthlyShare,
  computeBillTotals,
  formatEveryMonths,
  removeBill,
  toIsoDate,
  updateBill
} from '../bills';

interface BillSheetProps {
  itemName: string;
  bills: BudgetBill[];
  disabled?: boolean;
  onChange: (update: (bills: BudgetBill[]) => BudgetBill[]) => void;
}

const EMPTY_BILL: BudgetBill = { name: '', amount: 0, everyMonths: DEFAULT_BILL_EVERY_MONTHS };
const REMOVE_CONFIRM_MS = 2500;

const moneyFormat = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

const formatMoney = (amount: number) => moneyFormat.format(amount);

const parseMoney = (text: string) => parseFloat(text.replace(/[^0-9.-]/g, '')) || 0;

interface CellInputProps {
  label: string;
  value: string;
  className: string;
  placeholder?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  onCommit: (value: string) => void;
}

/** A text cell. Blur or Enter saves, Escape restores the saved value. */
function CellInput({ label, value, className, placeholder, disabled, autoFocus, onCommit }: CellInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const cancelledRef = useRef(false);

  // Before paint, so it still counts as part of the tap that opened the row.
  useLayoutEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, []);

  return (
    <input
      ref={inputRef}
      type="text"
      className={`budget-bill-input ${className}`}
      aria-label={label}
      title={value}
      placeholder={placeholder}
      disabled={disabled}
      value={draft ?? value}
      enterKeyHint="done"
      autoComplete="off"
      spellCheck={false}
      onFocus={(e) => {
        cancelledRef.current = false;
        (e.target as HTMLInputElement).select();
      }}
      onInput={(e) => setDraft((e.target as HTMLInputElement).value)}
      onBlur={() => {
        if (draft !== null && !cancelledRef.current && draft !== value) {
          onCommit(draft);
        }
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') cancelledRef.current = true;
        if (e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault();
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

interface BillRowProps {
  bill: BudgetBill;
  isNew?: boolean;
  disabled?: boolean;
  confirmingRemove?: boolean;
  onPatch: (patch: BudgetBillPatch) => void;
  onRemove: () => void;
}

function BillRow({ bill, isNew, disabled, confirmingRemove, onPatch, onRemove }: BillRowProps) {
  const name = bill.name || 'new bill';
  const everyOptions = BILL_EVERY_OPTIONS.includes(bill.everyMonths)
    ? BILL_EVERY_OPTIONS
    : [...BILL_EVERY_OPTIONS, bill.everyMonths].sort((a, b) => a - b);

  return (
    <tr className={`budget-bill-row ${isNew ? 'budget-bill-row-new' : ''}`}>
      <td className="budget-bill-name">
        <CellInput
          label={`Name of ${name}`}
          value={bill.name}
          className="budget-bill-name-input"
          placeholder="Bill name"
          disabled={disabled}
          autoFocus={isNew}
          onCommit={(value) => onPatch({ name: value })}
        />
      </td>
      <td className="budget-bill-amount">
        <CellInput
          label={`Amount of ${name}`}
          value={formatMoney(bill.amount)}
          className="budget-bill-amount-input"
          disabled={disabled}
          onCommit={(value) => onPatch({ amount: parseMoney(value) })}
        />
      </td>
      <td className="budget-bill-every">
        <select
          className="budget-bill-select"
          aria-label={`How often ${name} is due`}
          disabled={disabled}
          value={String(bill.everyMonths)}
          onChange={(e) => onPatch({ everyMonths: Number((e.target as HTMLSelectElement).value) })}
        >
          {everyOptions.map((months) => (
            <option key={months} value={String(months)}>{formatEveryMonths(months)}</option>
          ))}
        </select>
      </td>
      <td className="budget-bill-due">
        <select
          className="budget-bill-select"
          aria-label={`Month ${name} is due`}
          disabled={disabled}
          value={String(bill.dueMonth ?? '')}
          onChange={(e) => {
            const month = Number((e.target as HTMLSelectElement).value);
            onPatch({ dueMonth: month || undefined });
          }}
        >
          <option value="">–</option>
          {MONTH_LABELS.map((label, index) => (
            <option key={label} value={String(index + 1)}>{label}</option>
          ))}
        </select>
      </td>
      <td className="budget-bill-monthly">${formatMoney(billMonthlyShare(bill))}</td>
      <td className="budget-bill-remove">
        {!disabled && (
          <button
            type="button"
            className={`budget-bill-remove-btn ${confirmingRemove ? 'confirming' : ''}`}
            aria-label={confirmingRemove ? `Confirm: remove ${name}` : `Remove ${name}`}
            title={confirmingRemove ? 'Press again to remove' : 'Remove bill'}
            onClick={onRemove}
          >
            ×
          </button>
        )}
      </td>
    </tr>
  );
}

/** The small spreadsheet inside an item row: the bills that make up its amount. */
export function BillSheet({ itemName, bills, disabled = false, onChange }: BillSheetProps) {
  // A new bill stays local until it has a name, because a bill without one cannot be saved.
  const [newBill, setNewBill] = useState<BudgetBill | null>(
    bills.length === 0 && !disabled ? EMPTY_BILL : null
  );
  // Fixed while the sheet is open, so the cells do not jump while the first bill is typed.
  const [showHint] = useState(bills.length === 0);
  const [confirmIndex, setConfirmIndex] = useState<number | null>(null);

  useEffect(() => {
    if (confirmIndex === null) return;
    const timeout = window.setTimeout(() => setConfirmIndex(null), REMOVE_CONFIRM_MS);
    return () => window.clearTimeout(timeout);
  }, [confirmIndex]);

  const totals = computeBillTotals(bills);
  // One list, so the new row keeps its key, and with it the focus, when it becomes a saved row.
  const rows = [
    ...bills.map((bill) => ({ bill, isNew: false })),
    ...(newBill && !disabled ? [{ bill: newBill, isNew: true }] : [])
  ];

  const patchNewBill = (patch: BudgetBillPatch) => {
    if (!newBill) return;
    const next = { ...newBill, ...patch };
    if (!next.name.trim()) {
      setNewBill(next);
      return;
    }
    setNewBill(null);
    onChange((prev) => addBill(prev, next, toIsoDate(new Date())));
  };

  const handleRemove = (index: number) => {
    if (confirmIndex !== index) {
      setConfirmIndex(index);
      return;
    }
    setConfirmIndex(null);
    onChange((prev) => removeBill(prev, index));
  };

  return (
    <div className="budget-bill-sheet">
      {showHint && (
        <p className="budget-bill-hint">
          For bills that are not due every month. Enter the full amount. The row above becomes
          what to set aside each month.
        </p>
      )}
      <table className="budget-bill-table" aria-label={`Bills in ${itemName}`}>
        <thead>
          <tr>
            <th scope="col" className="budget-bill-name">Bill</th>
            <th scope="col" className="budget-bill-amount">Amount</th>
            <th scope="col" className="budget-bill-every">Every</th>
            <th scope="col" className="budget-bill-due">Due</th>
            <th scope="col" className="budget-bill-monthly">Monthly</th>
            <th className="budget-bill-remove" />
          </tr>
        </thead>
        <tbody>
          {rows.map(({ bill, isNew }, index) => (
            <BillRow
              key={index}
              bill={bill}
              isNew={isNew}
              disabled={disabled}
              confirmingRemove={!isNew && confirmIndex === index}
              onPatch={isNew
                ? patchNewBill
                : (patch) => onChange((prev) => updateBill(prev, index, patch, toIsoDate(new Date())))}
              onRemove={isNew ? () => setNewBill(null) : () => handleRemove(index)}
            />
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td className="budget-bill-name">
              {!disabled && (
                <button
                  type="button"
                  className="budget-bill-add-btn"
                  disabled={newBill !== null}
                  onClick={() => setNewBill(EMPTY_BILL)}
                >
                  + Add bill
                </button>
              )}
            </td>
            <td className="budget-bill-amount">${formatMoney(totals.yearly)}</td>
            <td className="budget-bill-every">a year</td>
            <td className="budget-bill-due" />
            <td className="budget-bill-monthly">${formatMoney(totals.monthly)}</td>
            <td className="budget-bill-remove" />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
