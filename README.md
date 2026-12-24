# BudgetBase — Obsidian Budget Plugin

📊 Zero-based budgeting inside Obsidian. Markdown underneath, rich UI on top.

![Obsidian](https://img.shields.io/badge/Obsidian-v1.13+-7c3aed)
![License](https://img.shields.io/badge/license-MIT-blue)

## Features

- **Dashboard** — Gross pay, tax, take-home and what is left, with one list of items and a donut chart by tag or account
- **Inline editing** — Click a value to change it, drag a row to move it, and undo any change
- **Smoothed bills** — Yearly and quarterly bills become one monthly amount
- **Markdown-first** — Each budget is one plain Markdown note that you own
- **Phone and computer** — The same dashboard in Obsidian mobile
- **Commands, links and CLI** — Open or change a budget from the command palette, a home screen shortcut, or the terminal

## Installation

### From GitHub (Manual)

1. Download the latest release (`main.js`, `manifest.json`, `styles.css`)
2. Create folder: `<vault>/.obsidian/plugins/budgetbase/`
3. Copy the three files into that folder
4. Restart Obsidian
5. Enable "BudgetBase" in Settings → Community plugins

### From Source (Local Development)

**Prerequisites:**
- Node.js 20.19+ (`brew install node` or use nvm)
- Your Obsidian vault path (find via Obsidian → Settings → About → scroll down)

**Setup:**

```bash
# 1. Clone the repo
git clone https://github.com/ConnerV42/obsidian-budget-base.git
cd obsidian-budget-base

# 2. Install dependencies
npm install

# 3. Build the plugin
npm run build

# 4. Deploy to your vault (replace with your vault path)
VAULT="$HOME/path/to/your/vault"
mkdir -p "$VAULT/.obsidian/plugins/budgetbase"
cp main.js manifest.json styles.css "$VAULT/.obsidian/plugins/budgetbase/"

# 5. Reload Obsidian (Cmd+R) and enable the plugin
#    Settings → Community plugins → Enable "BudgetBase"
```

**Development workflow:**

```bash
# Watch mode — rebuilds on file changes
npm run dev

# In another terminal, auto-deploy on rebuild:
VAULT="$HOME/path/to/your/vault"
fswatch -o main.js | xargs -n1 -I{} cp main.js manifest.json styles.css "$VAULT/.obsidian/plugins/budgetbase/"

# Or just manually copy + Cmd+R to reload after changes
```

**Using Make (recommended):**

```bash
# One-time setup: set local vault path for this repo
echo "$HOME/path/to/your/vault" > .vault-path

# Or override per command
export VAULT="$HOME/path/to/your/vault"

# One command: build + deploy
make deploy

# Verify deployed files match local build output
make verify-deploy

# Mobile-safe release flow (Obsidian Sync): bump version + deploy + verify
make release-mobile-ready

# Diagnose stale mobile plugin UI without writing files
make diagnose-mobile-stale

# Or full setup from scratch
make setup
```

### Mobile via Obsidian Sync (stale UI runbook)

If desktop shows new UI but mobile still shows old plugin UX:

1. Run `make release-mobile-ready` from this repo.
2. Confirm `make verify-deploy` passes.
3. Wait for Obsidian Sync to finish on desktop.
4. Open mobile Obsidian and wait for sync to finish.
5. If still stale: disable and re-enable `BudgetBase` on mobile.
6. If still stale: fully close and reopen mobile Obsidian.
7. Run `make diagnose-mobile-stale` to confirm deployed marker/version/hash.

## Usage

### Budget File Format

Create a markdown file with this structure:

```markdown
---
type: budget
month: 2026-02
income: 5000
---

## Items

| Item | Tag | Account | Amount |
| --- | --- | --- | --- |
| Emergency Fund | vault |  | 500 |
| Roth IRA | roth | Checking | 250 |
| Rent | bill | Checking | 1500 |
| Streaming | sub | Credit Card | 15 |
| Groceries | flex |  | 400 |
```

Each `## Heading` holds one table. `Account` is optional: it names the account the money is drawn from. Notes that use the older list form (`- [tag] Name: amount`) still open; the plugin rewrites them as a table on the first edit.

A smoothed item is a small sinking fund: it holds bills that are not due every month, and its amount is what to set aside each month. The plugin saves the bills in a second table:

```markdown
## Bills: Smoothed Bills

The Amount of this item is the monthly total of these bills, rounded up to a whole dollar.

| Bill | Amount | Every | Due | Amount Set | Monthly |
| --- | --- | --- | --- | --- | --- |
| Insurance | 600 | 6 months | Mar | 2026-01-10 | 100 |
| Trash | 60 | 3 months | Mar | 2026-01-10 | 20 |
```

`Amount` is the full amount of one bill. The plugin calculates `Monthly` and the item amount. `Amount Set` is the day you last changed the amount. It is saved in the note and not shown in the dashboard.

### Compensation (take-home equation)

The header shows one equation and computes `income` (take-home) from it:

```
Gross − Retirement ( % = $ ) − Benefits $ − Tax ( % = $ ) + Reimb $ = Take-home
```

- **Retirement is pre-tax.** The retirement percent is applied to gross; the tax percent is applied to *taxable pay* = gross − retirement − benefits.
- **Benefits** is an optional pre-tax deduction in dollars (health, dental, vision premiums). It comes out before tax, so it lowers taxable pay. It does not change the retirement amount. It carries forward when you create next month's budget.
- **Reimb** is an optional, non-taxable add-back (mileage, expense reimbursement). It is reset when you create next month's budget.
- Percents are stored as integer basis points (`2500` = 25.00%). All math is done in whole cents.
- Click any editable value in the equation to edit it (the tax percent becomes read-only in model mode, see below). The `computed` block is a write-only cache; it is recalculated on every save and ignored on load.

Flat-rate example (synthetic numbers):

```yaml
---
type: budget
month: 2026-02
income: 695
compensation:
  version: 3
  gross: 1000
  taxPercentBps: 2500
  retirementPercentBps: 1000
  reimbursement: 20
  computed:
    taxableIncome: 900
    taxAmount: 225
    retirementAmount: 100
    takeHome: 695
---
```

Retirement = 1000 × 10% = 100 → taxable = 900 → tax = 900 × 25% = 225 → take-home = 900 − 225 + 20 = 695.

#### Optional payroll tax model

If you want the header to reproduce your real withholding instead of a single flat percent, add a `taxModel` block. When it is present the tax % in the header becomes read-only and is derived from the model:

```yaml
compensation:
  version: 3
  gross: 1000
  taxPercentBps: 2611
  retirementPercentBps: 1000
  reimbursement: 20
  taxModel:
    federalRateBps: 2000
    federalOffset: 50
    flatRateBps: 1000
    fixedDeductions: 5
```

| Field | Applied to | Meaning |
|-------|-----------|---------|
| `federalRateBps` | taxable pay (gross − retirement − benefits) | linear withholding rate; `federal = max(0, rate × taxable − federalOffset)` |
| `federalOffset` | — | dollars subtracted after the rate (may be negative) |
| `ficaRateBps` | gross − benefits | optional; flat programs that exempt pre-tax benefits (Social Security, Medicare) |
| `flatRateBps` | full gross | flat programs that do not exempt benefits (for example state payroll programs) |
| `fixedDeductions` | — | flat dollars per paycheck folded into the tax term |

`federalRateBps`, `ficaRateBps` and `flatRateBps` may carry two decimal places (`912.34` = 9.1234%), unlike the whole-number `taxPercentBps` and `retirementPercentBps`.

With the numbers above: federal = 900 × 20% − 50 = 130, flat = 1000 × 10% = 100, fixed = 5 → tax = 235 (effective 26.11% of taxable) → take-home = 900 − 235 + 20 = 685. `taxPercentBps` is rewritten with the derived effective rate on save; editing it by hand has no effect while `taxModel` exists. The tax model carries forward when you create next month's budget.

With pre-tax benefits, split the flat rate so each part uses the right base. Example: the same note with `benefits: 50`, `ficaRateBps: 800` and `flatRateBps: 200`. Retirement stays 100 (full gross). Taxable = 1000 − 100 − 50 = 850. Federal = 850 × 20% − 50 = 120. FICA = (1000 − 50) × 8% = 76. Flat = 1000 × 2% = 20. Fixed = 5. Tax = 221 (26% of taxable). Take-home = 850 − 221 + 20 = 649. Without benefits, a split rate and a single `flatRateBps` give the same result (each part rounds to the cent on its own, so the total can differ by one cent).

#### Migration from older notes

Notes with `compensation.version` 1 or 2 (or no version) applied the tax percent to full gross. On load they are converted to version 3 with a tax percent that preserves the same take-home, and the file is rewritten on your next edit. Because basis points are integers the converted percent can move take-home by a few cents (for example, gross 1000 / tax 25% / retirement 10% becomes `taxPercentBps: 2778` and take-home 649.98 instead of 650). Version 3 notes load as-is.

### Tags

| Tag | Purpose | Color |
|-----|---------|-------|
| `vault` | Savings buckets | 🟢 Emerald |
| `roth` | Retirement accounts | 🔵 Cyan |
| `taxable` | Investment accounts | 🟣 Indigo |
| `bill` | Fixed expenses | 🔴 Red |
| `sub` | Subscriptions | 🟠 Amber |
| `flex` | Discretionary spending | 🟣 Violet |
| `smoothed` | Bills that are not due every month | 🟢 Muted green |

### Interaction

- **Edit amounts** — Click any dollar value to edit inline
- **Add items** — Click "+ Add item" at the bottom of the list, type a name and an amount, and pick a tag and an account. The account is optional. The card stays open for the next item; close it with the ×
- **Set an account** — Click the Account cell of an item; accounts already used in the note are suggested
- **Smooth out yearly and quarterly bills** — Click "+ Add item", then **Smooth out bills** and **Add bills**. Enter the full amount of each bill and how often it is due; the item amount becomes the monthly total. Click the arrow to open or close the list
- **Sort items** — Click a column header (Item, Account, Amount), or use the pane menu (`...`)
- **Delete items** — Hover and click the × button
- **Reorder items** — Drag the row; on a phone, hold it or use the ⋮⋮ handle of the selected row
- **Undo** — Use the bar that names the change, `Cmd/Ctrl+Z` and `Cmd/Ctrl+Shift+Z`, or the pane menu (`...`). Undo covers the changes since Obsidian started, until something else changes the note
- **Open chart on mobile** — Tap the ring button beside the amount left, at the top, to switch between the list and the chart
- **See the chart by account** — Click **Account** above the chart. Click a line in either view to see its items
- **Rename or recolor a tag** — Click the pencil or the color square on its line in the chart
- **Switch to the Markdown and back** — Click the note icon in the header of the dashboard, and the wallet icon in the header of the note
- **Create next month** — Open the dashboard pane menu (`...`) and choose **Create next month budget**

### Rendering Safety Notes

- BudgetBase uses a dedicated custom workspace view (`budgetbase-dashboard`) registered with Obsidian's `registerView` API.
- Obsidian has no setting that gives one kind of note its own view, so the plugin wraps `WorkspaceLeaf.setViewState` to open a budget in the dashboard. If that ever stops working, the plugin opens the dashboard right after the note.
- Dashboard rendering no longer depends on Markdown preview DOM internals.
- Markdown remains the source of truth; the dashboard parses and writes the same `.md` budget file content.
- Use the dashboard pane menu (`...`) action **Open budget source note** to jump to the raw Markdown note.

### Conflict Recovery (Writes Paused)

When BudgetBase detects external file divergence while you have local edits, it pauses writes and shows an in-view banner:

- **State shown:** `External change detected. Writes paused.`
- **Use Remote** — Discard local pending edits and adopt current file contents from disk.
- **Retry Local** — Attempt to write your local pending snapshot only if remote still matches the conflict checkpoint.
- **Open Diff** — Expand an inline inspect view with local pending vs remote current snapshots.

Conflict state is persisted by file path, including your pending local snapshot. It is kept on the device where the edit was made and is not synced. If Obsidian reloads/restarts before you resolve, the conflict banner and recovery actions are restored.

### YAML Safety Notes

- In Obsidian runtime, YAML parsing/serialization uses Obsidian's YAML helpers when available.
- Fallback YAML mode supports a conservative subset and intentionally refuses unsupported constructs instead of rewriting them.

## Settings

Access via Settings → BudgetBase:

- **Dashboard size** — Text and row size on phones and tablets; a pinch in the dashboard changes it too. Each device keeps its own size
- **Gross pay** — A new budget starts with this amount
- **Categories** — A new budget gets one item for each category

## Commands

- **Create new budget** — Generate a budget file for the current month
- **Open budget dashboard** — Open the budget you are in now
- **Switch between dashboard and source note**
- **Add item**, **Create next month budget**, **Undo last change**, **Redo last change**
- **Sort items by** amount, tag, name or account

The last three lines appear only while a budget is open. Every command can have a hotkey, and on a phone it can be the pull-down action or a toolbar button.

## Links

| Link | Opens |
| --- | --- |
| `obsidian://budgetbase` | The budget you are in now |
| `obsidian://budgetbase?month=2026-02` | The budget of that month |
| `obsidian://budgetbase?add` | The budget you are in now, with the card for a new item |

The budget you are in now is the one whose payday comes next. It stays open through its payday, and the next budget takes over the day after. A budget without a paycheck date ends with its month. Only notes whose file name starts with their month count, like `2026-02-budget`.

On an iPhone, make a shortcut with the action **Open URLs** and add it to the home screen.

## Command line

With the [Obsidian CLI](https://help.obsidian.md/cli), scripts and AI assistants can use the plugin and do not have to edit the note. A change can be undone in the dashboard.

```bash
obsidian budgetbase:show month=2026-02
obsidian budgetbase:add name=Trash amount=20 tag=Bill account=Checking
obsidian budgetbase:set item=Trash amount=25
obsidian budgetbase:set item="Smoothed Bills" bill=Insurance amount=600 every="6 months" due=Mar
```

Without `month=` the commands use the budget you are in now. The output is JSON, or a line that starts with `Error:`.

## Development

```bash
# Install dependencies
npm install

# Development build (watch mode)
npm run dev

# Production build
npm run build

# Tests, Obsidian's plugin checker, and types
npm test
npm run lint
npm run typecheck

# Try the build in a second Obsidian with made-up budgets (macOS)
make bench-test

# Check, build, copy to your vault, reload, wait for Sync
make ship
```

### Tech Stack

- **[Preact](https://preactjs.com/)** — 3KB React alternative
- **[esbuild](https://esbuild.github.io/)** — Fast bundler

## Release Notes

- Conflict-safety UX pass: external divergence now shows an in-view paused-writes banner with `Use Remote`, `Retry Local`, and inline `Open Diff` inspect flow. Unresolved local snapshots/conflict metadata now persist across reload/restart, and conflict resolution transitions are explicit via strategy-based API.

## License

MIT © Conner Verret

---

Built with ☕ for personal finance nerds who live in Obsidian.
