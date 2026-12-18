# Approval flows: Departments-style table layout

**Intent.** Admins see Approval flows and Departments as the same kind of screen: ordered "levels". The flow editor should look like the Departments table instead of a stack of bordered cards, so the admin pages feel like one product.

**Goals.** Show review levels in a `data-table` inside the same bordered wrapper as Departments. Use a "Level N" badge, the approver select in the middle and icon row actions on the right. The table spans the page width like Departments.

**Non-goals.** No backend or API change. No change to save, discard or clear behaviour, validation, error mapping or the 10-level cap. No shared table component: the two tables have different columns and actions. No tree indentation (`└─`).

**Anti-goals.** Any regression in the existing approval-flow tests, which pin accessible names (`Level N`, `Move level N up/down`, `Remove level N`, `Add level`, `Save flow`) and focus and error behaviour. The page must not read as a parent/child hierarchy.

**Approaches considered.**
- **A. Flat table (chosen by Huy).** Departments wrapper and `data-table`, with Level / Approver / Actions columns and icon actions. It looks the same as Departments without implying a hierarchy.
- B. Tree-style indentation like Departments. Rejected: level 2 is not a child of level 1, and 10 levels would indent too deep.
- C. Reuse `useCrudPage` / `CrudToolbar` / `CrudRowActions`. Not possible: they assume per-item CRUD, a status filter and Edit/Deactivate actions. The flow API replaces all levels at once.

**Decisions.**
- Columns: `Level` (badge styled like the Departments level pill, rendered as the `<label>` of the select), `Approver` (the existing select plus its error), `Actions` (right-aligned).
- Row actions: `variant="icon"` buttons with `crudRowIconClassName`, new `ArrowUpIcon` / `ArrowDownIcon`, existing `DeleteIcon`. The accessible names stay the same and are also used as `title`.
- Heading row keeps "Review levels" plus the `Add level` button. A level count ("3 levels") sits next to the heading.
- The Document type picker keeps its 48rem limit from the 2026-12-15 alignment plan. Only the table goes full width.
- Empty flow: one table row spanning all columns with the existing "No levels selected…" text.
