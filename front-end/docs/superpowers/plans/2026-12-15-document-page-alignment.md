# Document page alignment implementation plan

**Goal** — Align Templates and Approval flows with Overview when navigating from the sidebar.

**Architecture** — Keep AppLayout and the routes unchanged. Use the responsive section padding and heading spacing from DashboardPage. Apply the width limit only to the approval controls.

**Tech Stack** — React 19, TypeScript, Tailwind CSS 4, Playwright CLI and Vitest.

**Spec** — The six supplied screenshots and the requested alignment. The reference is `src/features/dashboard/pages/DashboardPage.tsx` at the Overview heading.

## Global Constraints

Preserve existing theme edits, access rules, data loading, actions and mobile clearance for the assistant. Use installed tools. Keep the change local to the two pages.

## Review Focus

Check both heading coordinates on wide screens, mobile margins, the template action with and without admin rights, the form's left edge and clearance below a multi-level flow.

## Task 1 — Align the two document pages

- [x] With Playwright CLI and isolated API fixtures, measure heading positions relative to main for Overview, Templates and Approval flows at 1920 and 390 CSS pixels. Assert equal offsets and check that the old pages fail.
- [x] Update `src/features/documents/pages/TemplatesPage.tsx` and `src/features/documents/pages/ApprovalFlowsPage.tsx` to use the Overview spacing. Keep template cards aligned with the header and the approval controls left-aligned at up to 48rem.
- [x] Repeat the browser checks, including tablet width, with no horizontal overflow. Check New template visibility and mobile Discard changes after adding two levels.
- [x] Run `npm run check` from front-end, then `node .gitnexus/run.cjs detect-changes --scope all --repo docs` from the root. Review the scoped diff separately from existing work.

## Browser regression check

Open the sidebar routes directly with an admin fixture. Compare the first heading's bounding box with the main element's top-left corner. The offsets in CSS pixels should equal Overview on the same viewport.

| Viewport width | Left | Top | References checked |
| --- | ---: | ---: | --- |
| 390, 639 | 24 | 36 | Overview, Documents, Users |
| 640, 1440 | 40 | 52 | Overview, Documents, Users |
| 768, 1024, 1920 | 40 | 52 | Overview |

Before the change, the offsets at 1920 were (342, 24) for Templates and (470, 24) for Approval flows. Both pages now match the table. At 390, the bottom of Discard changes stays above Open AI Assistant after adding two levels and scrolling to the end. New template is available to the admin and hidden for the employee.
