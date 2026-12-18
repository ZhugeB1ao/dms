# Dark and Light Mode Implementation Plan

**Goal** Give every visitor a keyboard-accessible theme button and keep the current dark interface as the default.

**Architecture** Restore the saved preference on the document element before rendering. A button in the common header changes that attribute and stores a browser-local preference. CSS variables provide colors to React views and native controls, including dialogs outside the app shell.

**Tech Stack** React 19, TypeScript, Tailwind CSS v4, localStorage, Vitest, Testing Library and Playwright.

**Spec** The agreed two modes apply to signed-out visitors, admins, managers and employees. Use the sun to switch to light and the moon to switch to dark. Switching must preserve the current route and form input. Only a saved light selection should override dark on startup.

## Global Constraints

- Keep the existing dark palette and English UI labels. Do not add packages, APIs, or account settings.
- Scope changes to presentation. Preserve document previews and white foregrounds on solid accent buttons.
- Audit at baseline 704f5b0 found hexadecimal colors in 18 TSX files, two stylesheets and the shared filter class in crudStyles.ts. Include Tailwind status, neutral and white utilities in the review.

## Review Focus

- Missing, inaccessible or invalid storage must still allow the default dark UI.
- Reloading a light page must restore light promptly.
- Keyboard focus and search text must survive switching.
- Light mode must preserve legibility in tables, status badges, pickers, dialogs and chat.
- The authenticated header must fit a 320px viewport.

## Tasks

- [x] Add failing tests in src/layouts/AppLayout/ThemeToggle.test.tsx for the default, keyboard use, restored selection and storage errors. Run the focused test before implementation.
- [x] Implement startup in index.html and ThemeToggle.tsx beside Log out in Header.tsx. Run the focused test again.
- [x] Update src/shared/styles/styles.css, src/shared/components/Select.css and crudStyles.ts. Replace fixed colors in the header, shared toolbar, admin pages, documents, dossiers, OCR and chat. Repeat the source audit.
- [x] Exercise both modes in a browser with storage, keyboard, reload and narrow viewport checks. Verify controls and content colors.
- [x] Run npm run check in front-end and GitNexus detect-changes for docs. Review the diff for unintended changes.

## Verification

The three header tests failed before implementation and passed afterwards. All 353 tests, lint, formatting and the production build passed. Chrome checks used mocked API responses for authenticated screens and covered widths from 320 to 1366 px.

GitNexus classified the working diff as critical across 19 processes. In the 21 existing TypeScript files outside Header.tsx, the syntax trees matched the originals after normalizing color classes and whitespace. The new component changes the document theme and browser preference locally.
