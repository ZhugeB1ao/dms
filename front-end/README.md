# Base UI

## Interface language

English is the application UI language. Use English for navigation, headings, buttons, labels, placeholders, accessibility text, validation, notifications and authored demo data. Use English locale formatting for displayed dates/times. Keep route paths, API field names and enum codes stable. Preserve user-entered names, document contents and backend business data in their original language; interface translation must not rewrite that content. Project documentation may remain Vietnamese.

## Shared dropdown

Use `src/shared/components/Select.tsx` for single-selection dropdowns in filters and forms. It accepts native select props, including `value`/`onChange`, `defaultValue`, `name`, `required`, `disabled`, `ref` and ARIA attributes. Supply a visible linked label and normal option children:

```tsx
<label htmlFor="department">Department</label>
<Select id="department" name="departmentId" defaultValue="" required>
  <option value="">Select a department</option>
  <option value="office-a">Administration</option>
</Select>
```

`Select.css` owns shared colors, focus, disabled/error states and picker styling. Override the `--select-*` tokens to theme the dropdown across pages; use `className` only for page-specific layout. Browser-native keyboard/type-ahead, validation and FormData are retained. The styled popup uses [customizable native selects](https://developer.mozilla.org/en-US/docs/Learn_web_development/Extensions/Forms/Customizable_select); browsers without support retain their native option popup. No dropdown library is required.

Picker placement prefers opening downward (`position-try-order: normal`); the browser only uses an upward fallback when the default placement cannot fit. Avoid `most-block-size`, which can choose the upper side even when there is sufficient space below. Real-browser regression coverage checks filters, pagination, create/edit account and category forms, including constrained viewport cases.

## Account management and personal profile

Admin can manage accounts at `/admin/users`: search, combined department/role/status filters, pagination, create/edit, disable/reactivate and reset password with confirmation. All three roles can view their own `/profile` and use the existing `/change-password` page. Unauthorized menus/actions are hidden or disabled; the server enforces the same role checks.

See [user API proposal](docs/api/users-contract.md) and
[acceptance notes](docs/account-management-acceptance.md).

## Project planning documents

- [Business analysis proposal](docs/superpowers/specs/2026-10-29-document-records-business-analysis.md): proposed document workflows and roles.
- [Frontend auth scope](docs/superpowers/specs/2026-10-29-auth-role-scope.md): the original checklist and mock-first decisions.
- [Frontend auth implementation plan](docs/superpowers/plans/2026-10-29-frontend-auth-roles.md): implementation plan and completion notes.
- [Mock acceptance notes](docs/auth-acceptance.md): verification performed on 29 October 2026 and known limitations.
- [Auth API proposal](docs/api/auth-contract.md): FE-owned contract and mock limitations.

The planning documents are historical proposals, not approved backend contracts.
For the current source structure, use the section below and the code itself.

## Source structure

- `src/app/`: app setup, routing and route access rules.
- `src/layouts/AppLayout/`: shared layout, header and sidebar.
- `src/features/auth/`: mock login pages, auth API and context, plus the separate
  `SignupDemoModal` and `SignupDemoForm` components.
- `src/pages/`: shared workspace, 403 and 404 pages.
- `src/shared/`: reusable components, HTTP client and styles.
- `src/mocks/`, `src/test/`: fake backend and setup used by tests only.
- `src/config/`: environment.

Other feature directories and contexts can be added when the corresponding
features are implemented. State management uses React Context.

## DMS frontend foundation

React + JavaScript, Vite, Tailwind, React Router, Axios, Context and MSW.
This repository includes mock authentication and role navigation. Business pages
are placeholders; document CRUD and a real backend are not implemented.

```sh
npm ci
npm run dev
```

`npm run dev` serves the app and forwards `/api` to the API gateway on port
9090, so the backend must be running. Sign in with a backend account. Set
`VITE_API_BASE_URL` (see `.env.example`) to use another gateway. The app has no
mock mode; the fake backend in `src/mocks/` only serves the tests.

Admin has system management menus, Manager has department work and approvals,
Employee has personal/assigned work. Admin does not inherit document permissions.
Guests are redirected to login; forbidden routes show403; unknown routes show404.

Login/forgot/change-password pages share a small form component. Signup remains
the original UI demonstration only and does not create a business account.

```sh
npm run check
npm run lint
npm run format
```

`check` runs lint (zero warnings), formatting, tests and production build.
Tests cover concurrent refresh, one-retry limits, failed refresh, stale responses,
roles, document scope, recovery and password change. See `docs/api/auth-contract.md`
and `docs/api/openapi-auth.proposal.yaml` for the FE-owned proposal, version0.1.0.
The contract is explicitly included in Git because schema tests depend on it;
other planning documents remain ignored as configured in this repository.
