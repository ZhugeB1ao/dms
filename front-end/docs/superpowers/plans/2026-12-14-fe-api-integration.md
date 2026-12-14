# Frontend API integration plan

## Goal

Complete the browser workflows supported by the running gateway. Keep backend code, configuration and business data unchanged during verification.

## Architecture

Use the existing authenticated Axios client, route guards, document adapters, useFetch and form controls. Keep real and MSW document contracts separate. The server remains the authority for reads, mutations and permissions.

## Tech Stack

React 19, TypeScript, React Router, Tailwind, Axios, Vitest, Testing Library and MSW. No new dependencies.

## Spec

The approved FE-only proposal covers manager inbox and counters, administrative approval levels, template maintenance and draft creation, dossier labels, optional OCR excerpts, access recovery and AI availability. Follow the existing document-service controllers and response records.

## Global Constraints

- Change files only under front-end. Preserve local edits and English UI text.
- Check upstream impact before changes. Confirm unresolved references in source.
- Test writes against intercepted requests only. Do not submit live mutations or edit any backend service.

## Review Focus

1. Exclude other reviewers and publish-ready records. Reject incomplete pagination and abort stale reads.
2. Restrict flow maintenance to Admin. Keep user and department targets exclusive and ordered.
3. Prevent duplicate mutations and retain an existing template attachment when editing without a replacement.
4. Keep records usable on missing catalog data and avoid inventing OCR excerpts or submission times.
5. Provide working recovery navigation and a retry path when the AI endpoint is unavailable.

## Execution

- [x] Test the backend response shape in approvalInbox.test.ts and documentBackend.test.ts. Wire DashboardPage, DocumentsPage and PendingApprovalsPage to the same manager identity and count.
- [x] Test admin permissions, level selection, replacement and removal. Add an approval flow page, route and API. Reuse the flow read on draft submission.
- [x] Test grouped templates, multipart requests, status changes and draft creation. Add a templates page and route with role-specific controls.
- [x] Verify dossier and search responses, account help, signup visibility and AI retry with MSW. Implement the missing client behavior.
- [x] Run targeted Vitest suites after each step, npm run check, browser smoke checks and GitNexus detect-changes. Review the final scope and gaps.

## Verification

- The frontend check passed all 284 tests across 52 files, lint, formatting and the production build. Vite reported a 556.74 kB JavaScript chunk.
- Admin and Employee browser sessions used the local gateway. Both loaded the templates list. Only Admin could open approval settings. No business records were written.
- Manager login returned HTTP 401 with the documented account. MSW covered manager turns, draft submission, configuration changes and template writes.
- All three active document types had empty approval flows. Staff need an administrator to configure a flow before submitting from the UI. The current API offers no staff reviewer directory.
- The AI health endpoint returned HTTP 500, including on retry. The widget displayed its offline state.
