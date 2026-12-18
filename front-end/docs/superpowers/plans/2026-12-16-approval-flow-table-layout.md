# Approval flows table layout implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Render the approval-flow review levels as a Departments-style table (Level badge / Approver select / icon actions) without changing behaviour.

**Architecture:** Only the JSX of `FlowEditor` in `ApprovalFlowsPage.tsx` changes: the level cards become rows of a `data-table` inside the Departments wrapper. State, submit, error mapping and focus logic stay as they are. Two row icons are added to `Icons.tsx`.

**Tech Stack:** React 19, TypeScript, Tailwind CSS 4, Vitest + Testing Library + MSW, Playwright for the visual check.

**Spec:** `front-end/docs/superpowers/specs/2026-12-16-approval-flow-table-layout.md`

## Global Constraints

- The working tree already has uncommitted theme and alignment edits in these files. Build on them and never revert them.
- Keep these accessible names exactly: `Document type`, `Level N` (select label), `Add level`, `Move level N up`, `Move level N down`, `Remove level N`, `Save flow`, `Discard changes`, `Clear flow`, `Confirm removal`.
- Keep select ids `level-{index}` and error ids `level-{index}-error`. The focus logic calls `document.getElementById('level-' + i)`.
- Use theme tokens (`border-stroke`, `bg-field`, `bg-panel`, `text-placeholder`, `text-hint`) and no hex colours, so light and dark mode both work.
- No new dependencies. No AI attribution in commits (no `Co-Authored-By`, no "Generated with").
- Commit only when Huy asks.

## Review Focus

- Stale approver (`userId: 999`): the error shows inside the Approver cell, and Save focuses that select. Covered by the existing test `retains a stale target and focuses the missing level`.
- Server error on one level: only that row's select gets `aria-invalid="true"`. Covered by the existing test `applies a server error only to its matching approval level…`.
- Move up/down: focus follows the moved select, and the first/last buttons are disabled. Covered by the existing tests at `Move level 2 up` / `Move level 1 down`.
- Empty flow (all levels removed): one full-width row with the "No levels selected" text and a count of `0 levels`. Covered by the new test in Task 1.
- Narrow screens (390px) and light mode: the table scrolls horizontally inside its wrapper, the page itself does not overflow, and the badge and icons stay readable. Covered by the Task 2 browser check.

---

### Task 1: Table layout for review levels

**Files:**
- Modify: `front-end/src/shared/components/Icons.tsx`
- Modify: `front-end/src/features/documents/pages/ApprovalFlowsPage.tsx`
- Test: `front-end/src/features/documents/pages/DocumentSetup.test.tsx`

**Interfaces:**
- Produces: `export function ArrowUpIcon()` and `export function ArrowDownIcon()` in `Icons.tsx`. Both are no-arg and wrap the private `RowIcon` like `EditIcon` (16px, stroke icons, `aria-hidden`).

- [ ] **Step 1: Write the failing test** (append to `DocumentSetup.test.tsx`; it uses the `beforeEach` fixtures where user 7 = `mia` and department 3 = `Finance`)

```tsx
it('shows review levels in a departments-style table', async () => {
  server.use(
    http.get(path, () =>
      HttpResponse.json({
        docTypeId: 5,
        levels: [{ userId: 7 }, { departmentId: 3 }],
      }),
    ),
  )
  const user = userEvent.setup()
  await renderDocumentRoute('/admin/approval-flows')
  await user.selectOptions(await screen.findByLabelText('Document type'), '5')
  const table = await screen.findByRole('table', {
    name: 'Approval levels table',
  })
  expect(
    within(table)
      .getAllByRole('columnheader')
      .map((cell) => cell.textContent),
  ).toEqual(['Level', 'Approver', 'Actions'])
  expect(within(table).getAllByRole('row')).toHaveLength(3)
  expect(screen.getByText('2 levels')).toBeVisible()
  const remove = within(table).getByRole('button', { name: 'Remove level 2' })
  expect(remove).toHaveAttribute('title', 'Remove level 2')
  await user.click(remove)
  expect(screen.getByText('1 level')).toBeVisible()
  await user.click(within(table).getByRole('button', { name: 'Remove level 1' }))
  expect(within(table).getByText(/No levels selected/)).toBeVisible()
  expect(screen.getByText('0 levels')).toBeVisible()
})
```

- [ ] **Step 2: Run it and confirm it fails**

Run (in `front-end/`): `npx vitest run src/features/documents/pages/DocumentSetup.test.tsx -t "departments-style table"`
Expected: FAIL, no table named `Approval levels table`.

- [ ] **Step 3: Add `ArrowUpIcon` / `ArrowDownIcon` to `Icons.tsx`**, next to `DeleteIcon`. Use Lucide-style paths: up is `m18 15-6-6-6 6`, down is `m6 9 6 6 6-6`.

- [ ] **Step 4: Rewrite the `FlowEditor` render in `ApprovalFlowsPage.tsx`**

Change only what is listed here. Everything else in `FlowEditor` and the page shell stays.
- Heading row: `<h2>Review levels</h2>`, then `<span className="text-sm text-hint">{n} {n === 1 ? 'level' : 'levels'}</span>` and the `Add level` button.
- Replace the `!levels.length` paragraph and the card `levels.map` with a wrapper `div` that has the same classes as Departments: `overflow-x-auto rounded-xl border border-stroke/80 bg-field/30`. Inside it goes `<table className="data-table" aria-label="Approval levels table">` with header cells `Level`, `Approver` and `Actions` (`text-right`). Each `th` has `scope="col"`.
- Empty flow: `<tr><td colSpan={3} className="text-center py-10 text-hint">No levels selected. Add up to 10 reviewers or departments in order.</td></tr>`.
- One `<tr key={index} className="transition-colors hover:bg-row-hover/40">` per level:
  - Level cell (`w-28 whitespace-nowrap`): `<label htmlFor={'level-' + index}>` with the badge classes from Departments (`text-[11px] font-normal px-2 py-0.5 rounded-full bg-panel text-placeholder`) and the text `Level {index + 1}`. This replaces `FormField`, so `getByLabelText('Level N')` still resolves.
  - Approver cell (`min-w-56`): the existing `Select` with the same props, then, if `errors[index]`, `<p id={'level-' + index + '-error'} className="field-error" role="alert">`.
  - Actions cell (`text-right`): an `inline-flex items-center justify-end gap-1` wrapper with three `Button variant="icon" className={crudRowIconClassName}`, in this order: up, down, remove. Keep the existing `aria-label`, `disabled` and `onClick` and add a `title` equal to the aria-label. Remove also gets `row-action--danger`.
- The page shell keeps `max-w-3xl` on the Document type field only. Move the `FlowEditor` out of that wrapper so the table spans the page width.
- Drop the `FormField` import if nothing uses it any more. Import `crudRowIconClassName` from `@/shared/components/crudStyles.ts`.

- [ ] **Step 5: Run the approval-flow tests**

Run: `npx vitest run src/features/documents/pages/DocumentSetup.test.tsx`
Expected: all PASS, including the new test and the existing stale-target, server-error, move and clear-flow tests.

- [ ] **Step 6: Run the full check**

Run (in `front-end/`): `npm run check`
Expected: lint, format check, tests and build all pass. If only the format check fails, run `npx prettier --write` on the touched files and re-run.

### Task 2: Browser check and change analysis

**Files:** none changed. Screenshots go to `front-end/output/playwright/approval-flow-table-20261216/`.

- [ ] **Step 1: Visual check with Playwright and mocks.** The built-in browser cannot run MSW. Use Playwright with one new context per login, as the user memory notes. Open `/admin/approval-flows` as admin, choose `Quyết định`, and take screenshots at 1920px and 390px in dark and light mode. Next to them, capture `/admin/departments` at 1920px dark.
Expected: the table wrapper, header, badge and row icons match Departments. At 390px only the table wrapper scrolls (`document.documentElement.scrollWidth <= innerWidth`). The AI Assistant button does not cover `Save flow` at 390px.

- [ ] **Step 2: Graph change analysis** (from the repo root `docs/`)

Run: `node .gitnexus/run.cjs detect-changes --scope all --repo docs`
Expected: not `partial` or `truncated`. Changed symbols are limited to `ApprovalFlowsPage` / `FlowEditor` and the two new icons, on top of the existing uncommitted theme work.

- [ ] **Step 3: Commit (only if Huy asks)**, by path so the unrelated theme edits stay out:

```bash
git commit -m "feat(front-end): show approval flow levels in a departments-style table" -- \
  front-end/src/features/documents/pages/ApprovalFlowsPage.tsx \
  front-end/src/shared/components/Icons.tsx \
  front-end/src/features/documents/pages/DocumentSetup.test.tsx
```

Caution: `ApprovalFlowsPage.tsx` already holds uncommitted alignment edits, and those will go into this commit. Tell Huy before committing. Afterwards confirm that `git log -1 --format=%B` contains no AI attribution.
