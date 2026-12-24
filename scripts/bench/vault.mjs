// The bench vault: made-up budgets with round numbers. Months are counted from today,
// because the plugin opens the budget of the current month.
import fs from 'node:fs';
import path from 'node:path';

export function benchMonths(now = new Date()) {
  const month = (offset) => {
    const date = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  };
  return { previous: month(-1), current: month(0), next: month(1) };
}

const budgetNote = (month, rent, extraRows = '', sections = '') => `---
type: budget
month: ${month}
income: 675
compensation:
  version: 3
  gross: 1000
  taxPercentBps: 2500
  retirementPercentBps: 1000
  computed:
    taxableIncome: 900
    taxAmount: 225
    retirementAmount: 100
    takeHome: 675
---

## Items

| Item | Tag | Account | Amount |
| --- | --- | --- | --- |
| Rent | Bill | Checking | ${rent} |
| Insurance | Bill | Checking | 50 |
| Trash | Bill | Checking | 10 |
| Membership | Sub |  | 20 |
| Savings | Vault |  | 100 |
${extraRows}${sections}`;

const BILLS = `
## Bills: Yearly Bills

The Amount of this item is the monthly total of these bills, rounded up to a whole dollar.

| Bill | Amount | Every | Due | Amount Set | Monthly |
| --- | --- | --- | --- | --- | --- |
| Car Check | 120 | 1 year | Mar | 2026-01-10 | 10 |
| Dentist | 60 | 6 months | Mar | 2026-01-10 | 10 |
`;

export function benchNotes(now) {
  const { previous, current, next } = benchMonths(now);
  return {
    'Plain note.md': `# Plain\n\nLinks to [[${current}-budget]].\n`,
    [`budget/${previous}-budget.md`]: budgetNote(previous, 300),
    [`budget/${current}-budget.md`]: budgetNote(current, 400),
    [`budget/${next}-budget.md`]: budgetNote(next, 450, '| Yearly Bills | Smoothed |  | 20 |\n', BILLS)
  };
}

const CONFIG = {
  'app.json': { alwaysUpdateLinks: true, promptDelete: false },
  'community-plugins.json': ['budgetbase']
};

/** Puts the notes back. Obsidian's own settings folder stays. */
export function writeBenchVault(vaultPath) {
  const config = path.join(vaultPath, '.obsidian');
  fs.mkdirSync(config, { recursive: true });
  for (const [name, value] of Object.entries(CONFIG)) {
    fs.writeFileSync(path.join(config, name), JSON.stringify(value, null, 2));
  }
  const notes = benchNotes();
  for (const name of fs.readdirSync(vaultPath)) {
    if (name !== '.obsidian' && name !== 'budget' && !(name in notes)) {
      fs.rmSync(path.join(vaultPath, name), { recursive: true });
    }
  }
  const budgetDir = path.join(vaultPath, 'budget');
  fs.mkdirSync(budgetDir, { recursive: true });
  for (const name of fs.readdirSync(budgetDir)) {
    if (!(`budget/${name}` in notes)) fs.rmSync(path.join(budgetDir, name), { recursive: true });
  }
  for (const [name, text] of Object.entries(notes)) fs.writeFileSync(path.join(vaultPath, name), text);
}
