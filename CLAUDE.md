# CLAUDE.md — BudgetBase

BudgetBase is an Obsidian community plugin (id `budgetbase`) for zero-based monthly budgets. A budget is a plain Markdown note with `type: budget` frontmatter.
The plugin renders the note as a Preact dashboard and writes edits back to the same note. It runs on desktop and mobile (`isDesktopOnly: false`).

## Privacy rule (public repo)

- This repo is public. Never commit personal data: no vault names or paths, no real pay or tax figures, no employer or bank names, no personal note names, no screenshots of real budgets.
- Personal data includes anything that identifies the owner's finances: real item, bill, subscription, biller, insurer, or account names; their amounts, due dates, and renewal dates; balances. Do not copy these from the vault, a chat, or a mockup, not even into a code comment or a test name.
- Tests, fixtures, docs, and commit messages use round synthetic numbers (gross 1000, rent 500) and generic names (Insurance, Trash, Membership, Checking).
- Before each commit, compare the full diff, the new files, and the built `main.js` with the names and amounts in the owner's budget notes. Fix every real match first. Git history is public too: a later commit does not remove a leak.
- The vault location lives only in `.vault-path` (gitignored) or the `VAULT` env var. Get the vault name at runtime with `obsidian vaults verbose`; never copy that output into tracked files. `KANBAN.md` is also gitignored.

## Architecture

Data flow: note Markdown → `parseBudgetMarkdown` → `BudgetData` → Preact `BudgetView` → `onUpdate(updater)` → `BudgetPersistenceService` (per-file `LatestWriteQueue`) → `serializeBudgetMarkdown` → `app.vault.process`. A vault `modify` event re-renders open dashboards for that file.

| File | Role |
|---|---|
| `src/main.ts` | Entry. Registers the view `budgetbase-dashboard`, the tab router, commands, CLI commands, the `obsidian://budgetbase` link, menu and header buttons, next-month clone, item sort. |
| `src/services/budgetLeafRouter.ts` | Wraps `WorkspaceLeaf.setViewState`, so a budget note opens in the dashboard before an editor is made. Knows which tabs show the Markdown on purpose. |
| `src/deviceStorage.ts` | What belongs to one device: mobile zoom and open conflicts, in `app.saveLocalStorage`. |
| `src/cli.ts` | Pure logic of `obsidian budgetbase:show`, `:add` and `:set`. |
| `src/parser.ts` | Types, frontmatter and body parse, serialize, unknown-key passthrough, compensation migration. |
| `src/compensation.ts` | Normalize and compute compensation in integer cents. |
| `src/bills.ts` | Bills inside an item: monthly math in cents, normalize, add/update/remove, text forms of `Every` and `Due`, section labels. |
| `src/yamlAdapter.ts` | Obsidian `parseYaml`/`stringifyYaml` at runtime; strict fallback (used in tests) refuses unsupported YAML. |
| `src/writeQueue.ts` | `LatestWriteQueue`: coalesces updates, writes only the latest snapshot. |
| `src/services/budgetPersistence.ts` | Per-file sync state, external-change detection, conflict latch and resolution. |
| `src/undo.ts`, `src/components/UndoBar.tsx` | Undo steps and their labels (`describeBudgetChange`); the bar that names the last change and offers Undo or Redo. |
| `src/services/budgetFileService.ts` | Find budget notes (by month from the metadata cache), create them, new-budget template, next-month path. |
| `src/views/BudgetDashboardView.ts`, `budgetDashboardPaneMenu.ts` | `FileView` host rendering into `.budgetbase-dashboard-root`; pane menu (`...`): sort, open source note, next month; header buttons for the source note and next month. |
| `src/components/BudgetView.tsx` | Root UI: header, item list, chart, splitter, mobile list/chart toggle, pinch scale, conflict banner. |
| `src/components/BudgetHeader.tsx` | Date title and the compensation equation with inline edit slots. |
| `src/currency.ts` | Dollar formats, made once. Do not create an `Intl.NumberFormat` during a render. |
| `src/chartGroups.ts` | Groups items by tag or account for the chart; fixed account colors (`--budget-account-N` in `styles.css`). |
| `src/sorting.ts` | Item sort options, `detectItemSort` (which sort the list is in now), `sortBudgetData`. |
| `src/components/BillSheet.tsx` | The bill table that opens under an item row. |
| `src/components/AddItemCard.tsx` | The card that adds an item: name, amount, tag and account buttons, smoothed bills. |
| `src/components/ItemList.tsx`, `AllocationPieChart.tsx` | Items (column header sort, inline edit, account suggestions, selection, keys, delete) and the donut chart. |
| `src/matchRowIds.ts`, `src/components/rowIds.ts` | Match the rows of two versions of a list; give each row an id that stays with it when the note is read again, moved, or edited. |
| `src/components/useRowDrag.ts`, `useRowMotion.ts` | Press, hold, and drag for mouse and touch; the glide of rows to their new places. |
| `src/settings.ts`, `src/settingsModel.ts`, `src/mobileUiScale.ts`, `styles.css` | Settings tab (declarative, Obsidian 1.13+); shared settings and their checks; mobile scale clamp (0.5–1.35); all styles (mobile rules in `@media (max-width: 768px), (pointer: coarse)`). |

### Note format (v3, synthetic)

Keys are in serializer order. The YAML comments are for this doc only; a write drops them.

```yaml
---
type: budget
month: 2026-03              # YYYY-MM
income: 649                 # cache: overwritten with take-home on every write
paycheckDate: 2026-03-15    # optional, YYYY-MM-DD
compensation:
  version: 3
  gross: 1000
  taxPercentBps: 2600       # flat-mode input; derived effective rate when taxModel exists
  retirementPercentBps: 1000
  benefits: 50              # optional pre-tax benefit deductions; written only when > 0
  reimbursement: 20         # optional; written only when > 0
  taxModel:                 # optional; presence switches to model mode
    federalRateBps: 2000
    federalOffset: 50
    ficaRateBps: 800        # optional; on gross − benefits; written only when > 0
    flatRateBps: 200        # on full gross
    fixedDeductions: 5
  computed:                 # cache: ignored on parse, rewritten on serialize
    taxableIncome: 850
    taxAmount: 221
    retirementAmount: 100
    takeHome: 649
---

## Items

| Item | Tag | Account | Amount |
| --- | --- | --- | --- |
| Rent | Bill | Checking | 500 |
| Savings | Vault |  | 200 |
```

- Optional maps `tagColors` (keys normalized, e.g. `Bill: "#dc2626"`), `layout.splitRatio`, and `chart.size` follow `compensation`.
- `## Name` starts a category. Each category holds one Markdown table with the columns `Item | Tag | Account | Amount`, always written in that order. Lines before the first `##` are ignored, and body lines that are not items are dropped on the next write.
- The Markdown is for LLMs to read; the owner edits only through the dashboard. Keep the body self-describing. Compatibility with older plugin versions is not a goal.
- Parse maps columns by header name (any order, any letter case). `Item` and `Amount` are required; a missing or empty `Tag` becomes `Item`. `\|` is a literal pipe in a cell. `$` and commas are stripped from amounts. Rows without a name are skipped. Unknown columns are dropped.
- `Account` is optional: the account the money is drawn from. `BudgetItem.account` is absent when the cell is empty, never `''`. `normalizeAccount` trims and collapses whitespace and keeps letter case.
- `BudgetItem.bills` marks a smoothed item and holds bills that are not due every month. An empty list is valid (amount 0) and writes an empty table, so the row keeps its arrow. The tag is only a label; never attach behavior to it. The only way to make a smoothed item is `Smooth out bills` in the add card. Each item with bills gets a section after the categories: `## Bills: <item name>`, one fixed sentence, and a table `Bill | Amount | Every | Due | Amount Set | Monthly`. Any section whose table has a `Bill` and an `Amount` column is a bill section, not a category. Items that share a name get ` #2`, ` #3` in the heading (`buildBillSectionLabels`).
- With bills, the item `Amount` is derived: yearly total ÷ 12, rounded up to a whole dollar. `Monthly` and the item `Amount` are caches. `Every` is `N months` or `N years`; `Due` is a month name or empty.
- `Amount Set` (`amountSet`) is the day the bill amount last changed. It is for LLMs that read the note; do not show it in the UI.
- A bill section with bills whose item is gone becomes an item again, so no bill is lost. Plugin versions before 0.1.11 drop bill sections on their first write.
- A budget note never reads, compares with, or updates another note. The next-month clone copies the bills.
- Legacy list items `- [tag] Name: amount` still parse (the last colon splits name and amount). On those lines only, a trailing ` - Account` on the name becomes the account. The first write converts the note to tables.
- The dashboard shows one flat item list. Any item edit or sort rewrites the body into a single `## Items` category. A sort (column header click or pane menu) is a one-time reorder of the note; the header arrow comes from `detectItemSort`, not from stored state.
- Without a `compensation` block the header shows zeros, allocations are locked, and the first header edit creates the block.
- Unknown keys (top level, `compensation`, `taxModel`, `tagColors`, `chart`, `layout`) are kept and written before the known keys.

### Writes, conflicts, mobile

- `updateBudgetFile` applies the updater to the queue, re-renders, then flushes. Each flush serializes the latest snapshot and re-reads the file. If disk content differs from both the last base and the new output, the write aborts and a conflict latches.
- The check and the write are one step (`vault.process`). `readFile` must read the file, not the cache: with `cachedRead` an outside edit in the last few milliseconds was lost with no warning.
- A failed write keeps the change in memory, shows a notice, and goes out with the next change. It does not retry by itself.
- State is kept by path. `handleRename` moves undo steps and conflicts when a note or its folder gets a new name.
- A conflict pauses writes, keeps local edits, and persists across reloads in the storage of this device. Banner actions: Use Remote, Retry Local (writes only if disk still equals the conflict checkpoint), Open Diff.
- Undo lives in `BudgetPersistenceService`, so every write through `updateBudgetFile` is one step, whatever caused it. A step keeps the whole earlier `BudgetData`; undo is a normal write with the same conflict check. The steps last until the plugin unloads and are not saved.
- Undo steps apply only while the note is exactly what the plugin last wrote (`historyContent`). An outside change drops them. A pane width change is written but is not a step, and undo keeps the current width.
- A row moved by hand (drag or Alt+arrow) is written but is not a step either: the caller passes `movedRowTo`. `followMove` makes the same move in the kept steps, so undo of an earlier change leaves the row in place. It stops at a sort, because undo of a sort brings the whole old order back. A sort is a step.
- The undo bar shows for deletes, sorts and renames, and in the mobile layout for every change, because there is no undo key. `Mod+Z` and `Mod+Shift+Z` work through the view `scope`; in a text field they keep their normal job. The pane menu also has both.
- For an item added in the add card, the card's title line shows the undo notice in place of the bar, because the bar would cover the card. `useUndoNotice` holds the one notice for both places.
- `describeBudgetChange` finds changed rows by object identity. An update must return unchanged items as the same objects.
- Change detection is a string compare, so serialization must be byte-deterministic.
- Mobile layout = `matchMedia('(max-width: 768px), (pointer: coarse)')`. The date row holds the amount left and the chart button, and stays at the top while the view scrolls (`.budget-header` is `display: contents` there). The equation is the same at every width and scrolls sideways. Pinch sets `mobileUiScale`, which lives in the storage of the device, not in the note and not in `data.json`. A new scale lays out the whole page again, so the page follows the fingers in steps of `PINCH_STEP` and takes the exact scale at the end.
- The item list keeps the `Item | Account | Amount` columns and header at every width; there is no stacked layout. `.budget-item-list` is a size container (`budget-items`). At 520px or less the columns tighten and the bill table hides `Due`. At 440px or less the tag is a color dot before the name, and the drag handle takes the place of the dot in the selected row, which also shows the tag chip. Wider lists always show the chip after the name.
- Row state classes are on `.budget-item-group`: `row-pressed`, `row-focused` (selected), `dragging`. `--budget-row-color` is the tag color. A row is 47px high on desktop, and nothing in it moves on hover or selection: the place of the delete button is always free. In the mobile layout the selected row grows to at least 46px and the delete button slides in.
- Keep row state (selected, open bills, just added) by row id, never by index. After each save the plugin reads the note again and every item is a new object, so `matchRowIds` matches by object, then by content, then by place.
- A drag changes only the CSS `translate` of the row groups and saves the order once, on release. The drag styles stay until the new order arrives (`release` in `onNewOrder`). `scale` is for the pressed and lifted looks.
- A mouse drags from any part of the row; a finger drags the handle, or rests on the row for 220 ms (`HOLD_MS`; Obsidian can start a sidebar swipe in the first 200 ms). Do not call `preventDefault` on `contextmenu` for rows, or Obsidian vibrates at 800 ms. The handle has `data-ignore-swipe`, so it does not open a sidebar.
- Delete is one click with no confirm step, because of undo. An open edit is bound to an index: call `finishEdit` before any change of the order.
- Keys while the rows have the focus: Up and Down select, Alt+Up and Alt+Down move the row, Delete or Backspace deletes it, Enter edits the name, Escape clears the selection.
- The add card stays open after each item and keeps the tag and account for the next one. No tag chosen writes `Item`; `No account` writes no account. Its tag and account buttons are the ones in use in this note, most used first, and do not move while the card is open. On a touch screen, choosing one closes the keyboard, and adding does not open it again.
- The bottom space on a phone is Obsidian's `--view-bottom-spacing`, which follows its floating bar and the vertical bar of the iPhone Duo. It is a length only with the body classes `is-phone is-floating-nav` or `is-phone auto-full-screen`; elsewhere it is a bare `0`, which breaks `calc()`.
- The dashboard can be in a pop-out window. Use `hostWindow`, `ownerDocument`, and `blurInside`, never the global `document` or `instanceof HTMLElement`. A tab that moves to another window is rendered again.
- Obsidian marks an open foldable or a tablet `is-tablet` and pads its buttons with `.is-tablet button:not(.clickable-icon)` (specificity 0,2,1). A new button needs a stronger selector. Test with the body classes `is-mobile is-tablet is-ios` and `is-mobile is-phone is-ios`.
- The phone gets the plugin through Obsidian Sync of the vault plugin folder. The CLI cannot reach the phone.

### Opening, commands, storage

- Obsidian has no official way to give one kind of note its own view, so `BudgetLeafRouter` wraps `setViewState` (the Kanban plugin does the same). Budget means `type: budget` in the metadata cache. A `file-open` handler is the fallback for a note that is not indexed yet; it replaces the view after the tab is done opening.
- A tab shows the Markdown only when the user asked for it, or when Back or the last session brings it back (`popstate`, or the layout is not ready). It forgets that when the tab opens another note.
- Do not call `detachLeavesOfType` in `onunload`: dashboards stay open over an update.
- `data.json` is shared by Sync and holds only `settings`. Never put state of one device in it. Its old `mobileUiScale` stays there on purpose, for a device that updates later.
- Dashboard commands use `checkCallback` and show only for an active dashboard. No default hotkeys.
- The current budget (link, wallet button, `open-budget-view`, CLI without `month`) is the one with the next `paycheckDate`, through that day; without a date a budget ends with its month. After the last payday it is the last budget. Only file names that start with their month count, so a budget for one event is never picked. This only reads dates; budgets still do not read each other.
- In a link, the key `action` is the name of the link itself. Use other keys (`month`, `add`).
- CLI commands run on desktop only, go through `updateBudgetFile`, answer with JSON, or with a line that starts with `Error:`.
- `minAppVersion` is the lowest version that has every API in use. `npm run lint` checks it.

## Compensation model (v3, current)

Integer cents for all money; percentages are basis points (bps, 0..10000). `taxPercentBps` and `retirementPercentBps` are whole bps; `taxModel` rates keep two decimals (`912.34`). Retirement and benefits are pre-tax.

```
ret      = round(gross × retirementPercentBps / 10000)     # on FULL gross; benefits do not reduce it
taxable  = max(0, gross − ret − benefits)
flat mode (no taxModel):
  tax    = round(taxable × taxPercentBps / 10000)
model mode (taxModel present):
  federal = max(0, round(taxable × federalRateBps / 10000) − federalOffset)
  fica    = round(max(0, gross − benefits) × ficaRateBps / 10000)   # absent rate = 0
  flat    = round(gross × flatRateBps / 10000)             # on FULL gross
  tax     = federal + fica + flat + fixedDeductions
  taxPercentBps = taxable > 0 ? round(tax × 10000 / taxable) : 0   # derived; clamp for display only
takeHome = gross − ret − benefits − tax + reimbursement
```

- `benefits` (dollars, absent or > 0) is a pre-tax deduction such as health premiums. It leaves the income-tax base and the FICA base. It does not leave the retirement base or the `flatRateBps` base.
- `ficaRateBps` holds the rates that exempt pre-tax benefits (Social Security, Medicare). `flatRateBps` holds the rates that do not. Without benefits both use full gross, so a note with one lumped `flatRateBps` stays correct until it gains benefits.

- Model mode: the header tax % is a read-only span (`budget-comp-value-derived`). Change `taxModel` in frontmatter instead.
- Header order: `Gross − Retirement (% = $) − Benefits $ − Tax (% = $) + Reimb = Take-home | Allocated $ (n%) | Remaining/Over Budget $`. Benefits sits before Tax because it reduces the tax base.
- Checks: flat gross 1000, tax 2500, ret 1000 → tax 225, take-home 675; with benefits 100 → taxable 800, tax 200, take-home 600. The model example above → federal 120, fica 76, flat 20, fixed 5, tax 221, 2600 bps, take-home 649. The same model with no benefits and one `flatRateBps: 1000` → federal 130, flat 100, tax 235, 2611 bps, take-home 685.
- Migration on parse (version missing, 1, or 2). v2 applied tax to gross, so rescale to keep take-home: `taxBps_v3 = taxable > 0 ? clamp(round(gross × taxBps_v2 / taxable), 0, 10000) : taxBps_v2`.
- v1 `deductions[]` convert to v2 percents first. The file becomes v3 only on the next edit. Integer bps can move take-home by cents (v2 1000/2500/1000 = 650 → v3 2778 bps = 649.98). Versions above 3 parse as 3.
- Next-month clone keeps gross, both percents, `benefits`, and `taxModel`. It drops `reimbursement` and shifts `paycheckDate` into the new month.
- Invariants: normalize before compute; `reimbursement`, `benefits`, and `taxModel.ficaRateBps` are absent or > 0; top-level `income` and `compensation.computed` are write-only caches (never use them as input); same `BudgetData` → identical bytes.

## Build, test, deploy

```bash
npm install
npm test          # vitest run (node env; header tests opt into jsdom)
npm run lint      # Obsidian's own plugin rules; must be clean, with no inline disables
npm run typecheck # tsc
npm run build     # production, minified main.js
npm run dev       # watch build with inline sourcemaps (also writes main.js)
```

- `make ship` is the normal way to deploy: tests, lint and types together, build, copy to the vault, check the copy, reload the plugin, look for its errors, wait for Obsidian Sync. `ARGS=--bump` raises the version first, `ARGS=--dry-run` only prints the steps. It never touches notes.
- `main.js` is committed. After any `src/` change, run `npm run build` before you commit.
- Vault path order (Makefile and `scripts/verify-plugin-copy.mjs`): `VAULT` env → `.vault-path` → a built-in default path.
- `make deploy`: build, then copy `main.js`, `manifest.json`, `styles.css` to `<vault>/.obsidian/plugins/budgetbase/`; prints version and `main.js` sha256. It writes plugin files in the vault, never notes.
- `make verify-deploy`: `main.js`/`styles.css` sha256 and manifest version must match; exits 1 on mismatch.
- `make diagnose-mobile-stale`: read-only; prints deployed version and hash, and greps for the `Edit gross pay` marker.
- Mobile-ready release: `make release-mobile-ready` (same as `npm run deploy:mobile-ready`) bumps the patch version in every version file (`node scripts/bump-manifest-version.mjs --set x.y.z` for an exact one), deploys, and verifies.
  Then let Obsidian Sync finish on desktop, open the phone, and wait for sync. If the UI is stale, disable and enable the plugin on the phone, or force-quit the app.

## Obsidian CLI dev loop

The `obsidian` CLI (v1.13.x) talks to the running desktop app over a local socket. Obsidian must be open.

- Pass the vault on every call: `obsidian vault=<name> <command>`. `obsidian vaults verbose` prints names and paths; match the path in `.vault-path`. `obsidian vault=<name> vault info=path` prints one path.
- The exit code is always 0. Detect failure from output text such as `Error: …` or `Vault not found.`.
- Prefer `vault info=path` over bare `vault`; bare `vault` has hung after printing. Run CLI calls sequentially.
- Sandbox: a sandboxed call can print `The CLI is unable to find Obsidian` because it cannot reach `~/.obsidian-cli.sock`. That alone does not prove Obsidian is closed; retry the same command outside the sandbox.

`make ship` does steps 1 to 8. By hand, with `V=<vault name>`:

1. `npm test`
2. `npm run build`
3. `make deploy`
4. `make verify-deploy`
5. `obsidian vault="$V" dev:debug on` — required before `dev:console` captures anything. Otherwise: `Error: Debugger not attached. Use "dev:debug on" to start capturing console messages.`
6. `obsidian vault="$V" dev:errors clear` — a plugin reload does not clear old errors.
7. `obsidian vault="$V" plugin:reload id=budgetbase` → `Reloaded: budgetbase`. Open dashboards stay open and are drawn again.
8. `obsidian vault="$V" dev:errors`, then `obsidian vault="$V" dev:console level=error` (or `limit=50`).
9. `obsidian vault="$V" open path=<budget-note.md>` — the file-open handler shows it as the dashboard.
10. Inspect: `dev:dom selector=".budgetbase-dashboard-root" text` (also `total`, `inner`, `all`, `attr=`, `css=`); `dev:css selector=".budget-equation-line" prop=gap`;
    `dev:screenshot path="$TMPDIR/budgetbase.png"` (absolute path, 1920x1080 whole window; scratch dir only, never the vault or repo). `dev:mobile on` / `off` emulates the mobile layout on desktop.
11. `obsidian vault="$V" dev:debug off`

### Bench: a second Obsidian for tests

`scripts/bench/` starts another Obsidian with its own profile, HOME, CLI socket and vault of made-up notes in `~/.cache/budgetbase-bench/`. It cannot reach the real vault. Test behavior there, never in the owner's vault.

- `make bench-test` installs the build of this repo and runs all checks (about 45 s). `make bench-test ARGS="open save"` runs some. Run it before each deploy that changes behavior. `make bench-stop` ends it.
- `node scripts/bench/bench.mjs` lists the rest: `start --app 1.15.1 --phone`, `install [dir]`, `cli <args>`, `shot <file.png>`, `eval <js>` (`b` holds the helpers of `page-helpers.mjs`).
- One file in `scripts/bench/checks/` is one check. A new check must fail on a build that has the bug.
- It needs Node 22 or newer, and an Obsidian version that the real app has downloaded.
- The phone form is the desktop app with the phone body classes and a 466 x 678 screen. It cannot show what the iPhone itself does: keyboard, vibration, WebKit.
- From 1.16, settings open in their own window, so `shot` does not show them on desktop. Use `--phone`.

Read-only inspection (prefix each with `obsidian vault="$V"`):

- `plugin id=budgetbase` (TSV with version and enabled) · `plugins:enabled filter=community versions` · `tabs ids` · `workspace`
- `commands filter=budgetbase` → `budgetbase:create-budget` (writes a new note) and `budgetbase:open-budget-view` (can create a note if none is found). Run them with `command id=<id>` only when that write is intended.
- `eval code="app.workspace.getLeavesOfType('budgetbase-dashboard').map(l=>l.view.file?.path)"` → `=> [...]`. Use only read-only expressions.
- `files folder=<dir>` · `read path=<note.md>` · `properties path=<note.md>` · `property:read name=income path=<note.md>` · `search:context query=<text> path=<dir>`

Never run these against the real vault without the owner's explicit OK: `create`, `append`, `prepend`, `property:set`, `property:remove`, `delete`, `move`, `rename`, `plugin:enable`, `plugin:disable`, `plugin:install`, `plugin:uninstall`, `reload` (vault), `restart` (app), `command id=budgetbase:*`, and any `eval` that changes state. Edits in the dashboard UI also write the note.

## Conventions

- Header tests pin the DOM: `budget-comp-edit-slot` wraps either `budget-comp-read-proxy` (read) or the input (edit). Keep those classes, the `budget-equation-term-*` classes, blur-commit, Enter→blur, Escape→cancel, `enterKeyHint="done"`, and no `inputmode`.
- If you add or remove an equation operator, update the operator-count test in `BudgetHeader.test.tsx`.
- Keep the aria-label `Edit gross pay`. `make diagnose-mobile-stale` greps the deployed bundle for it.
- YAML in fixtures and docs: 2-space indent, block style only. No flow syntax (`[a, b]`, `{k: v}`), anchors, or block scalars; the fallback parser rejects them.
- A new frontmatter field needs parse, normalize, serialize (fixed order), passthrough, next-month clone, and round-trip tests.
- A new item field needs a table column (header name, fixed position), parse, serialize, the `BudgetItemField` union, sort and detect rules if it sorts, the `ItemList` cell, the `AddItemCard`, and byte round-trip tests in `src/itemTable.test.ts`.
- Commit messages are plain and describe the change. No AI attribution or co-author lines.
- Do not commit or push unless asked.
