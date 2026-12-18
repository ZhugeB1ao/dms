import { beforeEach, expect, it } from 'vitest'
import { screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import {
  documentServer as server,
  renderDocumentRoute,
} from '@/test/documentFeature.tsx'
import { env } from '@/config/env.ts'

const path = '/api/documents/approval-flows/5'
const templates = '/api/documents/templates'
const catalog = [
  { id: 5, name: 'Letter', type: 'DOC_TYPE', isActive: true },
  { id: 6, name: 'Normal', type: 'URGENCY', isActive: true },
  { id: 7, name: 'Public', type: 'CONFIDENTIALITY', isActive: true },
]
beforeEach(() => {
  env.mockEnabled = false
  server.use(
    http.get('/api/documents/:id/participants', () => HttpResponse.json([])),
    http.get('/api/documents/90/workflow/reviewers', () =>
      HttpResponse.json([]),
    ),
    http.get('/api/categories/active', ({ request }) => {
      const type = new URL(request.url).searchParams.get('type')
      return HttpResponse.json(
        catalog.filter((item) => !type || item.type === type),
      )
    }),
    http.get('/api/departments/active', () =>
      HttpResponse.json([
        { id: 3, name: 'Finance', isActive: true },
        { id: 4, name: 'No manager', isActive: true },
      ]),
    ),
    http.get('/api/accounts', ({ request }) => {
      const accounts = [
        {
          id: 7,
          role: 'MANAGER',
          active: true,
          departmentId: 3,
          username: 'mia',
        },
        {
          id: 8,
          role: 'ADMIN',
          active: true,
          departmentId: 3,
          username: 'sam',
        },
      ].filter((a) => a.role === new URL(request.url).searchParams.get('role'))
      return HttpResponse.json({
        content: accounts,
        page: 0,
        size: 50,
        totalElements: accounts.length,
        totalPages: 1,
      })
    }),
  )
})

it('lets an admin replace levels in order and confirm clearing the configuration', async () => {
  let body: unknown
  let deleted = false
  server.use(
    http.get(path, () => HttpResponse.json({ docTypeId: 5, levels: [] })),
    http.put(path, async ({ request }) => {
      body = await request.json()
      return HttpResponse.json({
        docTypeId: 5,
        levels: [
          { userId: 8, departmentId: null },
          { departmentId: 3, userId: null },
        ],
      })
    }),
    http.delete(path, () => {
      deleted = true
      return new HttpResponse(null, { status: 204 })
    }),
  )
  const user = userEvent.setup()
  await renderDocumentRoute('/admin/approval-flows')
  await user.selectOptions(
    await screen.findByRole('combobox', { name: 'Document type' }),
    '5',
  )
  await user.click(await screen.findByRole('button', { name: 'Add level' }))
  expect(screen.queryByRole('option', { name: /No manager/ })).toBeNull()
  await user.selectOptions(
    screen.getByLabelText('Level 1'),
    screen.getByRole('option', { name: /Finance/ }),
  )
  await user.click(screen.getByRole('button', { name: 'Add level' }))
  const last = screen.getByLabelText('Level 2')
  await user.selectOptions(
    last,
    within(last).getByRole('option', { name: /sam/ }),
  )
  await user.click(screen.getByRole('button', { name: 'Move level 2 up' }))
  expect(screen.getByLabelText('Level 1')).toHaveDisplayValue(/sam/)
  expect(screen.getByRole('button', { name: 'Move level 1 up' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Save flow' }))
  await screen.findByText('Approval flow saved.')
  expect(body).toEqual({ levels: [{ userId: 8 }, { departmentId: 3 }] })
  await user.click(screen.getByRole('button', { name: 'Clear flow' }))
  expect(screen.getByText(/individual reviewer/i)).toBeVisible()
  expect(deleted).toBe(false)
  await user.click(screen.getByRole('button', { name: 'Confirm removal' }))
  await waitFor(() => expect(deleted).toBe(true))
  expect(await screen.findByText('Approval flow removed.')).toBeVisible()
})

it('explains the individual reviewer option when clearing a mock flow', async () => {
  env.mockEnabled = true
  server.use(
    http.get(path, () =>
      HttpResponse.json({ docTypeId: 5, levels: [{ userId: 7 }] }),
    ),
  )
  const user = userEvent.setup()
  await renderDocumentRoute('/admin/approval-flows')
  await user.selectOptions(await screen.findByLabelText('Document type'), '5')
  await user.click(await screen.findByRole('button', { name: 'Clear flow' }))
  expect(screen.getByText(/individual reviewer/i)).toBeVisible()
})

it('keeps approval configuration admin-only', async () => {
  await renderDocumentRoute('/admin/approval-flows', 'employee')
  expect(await screen.findByText(/Access denied/)).toBeVisible()
  expect(screen.queryByRole('link', { name: 'Approval flows' })).toBeNull()
})

const template = {
  id: 10,
  docTypeId: 5,
  direction: 'OUTGOING',
  summary: 'Team update',
  name: 'Memo',
  urgencyId: 6,
  confidentialityId: 7,
  active: true,
  fileName: 'base.docx',
}
it('edits a template via multipart without replacing its file and can deactivate it', async () => {
  let edited: FormData | undefined
  let status: unknown
  server.use(
    http.get(templates, ({ request }) => {
      expect(new URL(request.url).searchParams.get('includeInactive')).toBe(
        'true',
      )
      return HttpResponse.json([
        { docTypeId: 5, templates: [{ ...template, active: !status }] },
      ])
    }),
    http.put(templates + '/10', async ({ request }) => {
      edited = await request.formData()
      return HttpResponse.json(template)
    }),
    http.patch(templates + '/10/status', async ({ request }) => {
      status = await request.json()
      return HttpResponse.json({ ...template, active: false })
    }),
  )
  const user = userEvent.setup()
  await renderDocumentRoute('/templates')
  await user.click(await screen.findByRole('button', { name: 'Edit Memo' }))
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Edit template' }),
  )
  await user.click(dialog.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(edited).toBeDefined())
  expect(edited?.has('file')).toBe(false)
  expect(JSON.parse(String(edited?.get('template')))).toEqual({
    name: 'Memo',
    direction: 'OUTGOING',
    docTypeId: 5,
    summary: 'Team update',
    urgencyId: 6,
    confidentialityId: 7,
  })
  await user.click(
    await screen.findByRole('button', { name: 'Deactivate Memo' }),
  )
  await user.click(screen.getByRole('button', { name: 'Confirm deactivation' }))
  await screen.findByRole('button', { name: 'Reactivate Memo' })
  expect(status).toEqual({ active: false })
})

const draft = {
  id: 90,
  ownerId: 3,
  departmentId: 1,
  direction: 'INTERNAL',
  summary: 'Draft from Memo',
  docTypeId: 5,
  urgencyId: 6,
  confidentialityId: 7,
  status: 'DRAFT',
  incoming: null,
  createdAt: '2026-12-14T07:00:00Z',
}
it('offers only active templates to employees and creates a draft from the selected template', async () => {
  let drafts = 0
  server.use(
    http.get(templates, ({ request }) => {
      expect(new URL(request.url).searchParams.get('includeInactive')).not.toBe(
        'true',
      )
      return HttpResponse.json([
        {
          docTypeId: 5,
          templates: [
            template,
            { ...template, id: 11, active: false, name: 'Retired' },
          ],
        },
      ])
    }),
    http.post(templates + '/10/drafts', () => {
      drafts++
      return HttpResponse.json({ id: 90 }, { status: 201 })
    }),
    http.get('/api/documents/90', () => HttpResponse.json(draft)),
  )
  const user = userEvent.setup()
  await renderDocumentRoute('/templates', 'employee')
  const create = await screen.findByRole('button', { name: 'Use Memo' })
  expect(screen.queryByRole('button', { name: 'Edit Memo' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'New template' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Use Retired' })).toBeNull()
  await user.dblClick(create)
  const editor = await screen.findByRole('dialog', { name: 'Edit draft' })
  expect(
    await within(editor).findByDisplayValue(draft.summary),
  ).toHaveAttribute('maxlength', '2000')
  await user.click(within(editor).getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog', { name: 'Edit draft' })).toBeNull()
  await waitFor(() => expect(drafts).toBe(1))
  await waitFor(() => expect(create).not.toBeInTheDocument())
})

it('creates an internal template with a file and retains the form on failure', async () => {
  const user = userEvent.setup()
  let attempts = 0
  let payload = ''
  server.use(
    http.get(templates, () => HttpResponse.json([])),
    http.post(templates, async ({ request }) => {
      attempts++
      // Node's multipart parser cannot construct the jsdom File class.
      payload = await request.text()
      return attempts === 1
        ? new HttpResponse(null, { status: 503 })
        : HttpResponse.json(template, { status: 201 })
    }),
  )
  await renderDocumentRoute('/templates')
  await user.click(await screen.findByRole('button', { name: 'New template' }))
  const form = within(
    await screen.findByRole('dialog', { name: 'New template' }),
  )
  await user.type(form.getByLabelText('Name'), 'Brief')
  await user.type(form.getByLabelText('Summary'), 'Weekly update')
  await user.selectOptions(form.getByLabelText('Direction'), 'INTERNAL')
  await user.selectOptions(form.getByLabelText('Document type'), '5')
  await user.selectOptions(form.getByLabelText('Urgency'), '6')
  await user.selectOptions(form.getByLabelText('Confidentiality'), '7')
  await user.upload(
    form.getByLabelText('Template file'),
    new File(['draft'], 'brief.pdf', { type: 'application/pdf' }),
  )
  await user.click(form.getByRole('button', { name: 'Create' }))
  await form.findByRole('alert')
  expect(form.getByLabelText('Name')).toHaveValue('Brief')
  await user.click(form.getByRole('button', { name: 'Create' }))
  await waitFor(() =>
    expect(screen.queryByRole('dialog', { name: 'New template' })).toBeNull(),
  )
  expect(attempts).toBe(2)
  expect(payload).toContain('name="file"; filename="brief.pdf"')
  expect(payload).toContain('draft')
  expect(
    JSON.parse(/name="template"\r?\n\r?\n([^\r\n]+)/.exec(payload)?.[1] ?? ''),
  ).toEqual({
    name: 'Brief',
    direction: 'INTERNAL',
    docTypeId: 5,
    summary: 'Weekly update',
    urgencyId: 6,
    confidentialityId: 7,
  })
})

it('keeps configured levels and blocks edits when the flow read fails', async () => {
  let failed = true
  server.use(
    http.get(path, () =>
      failed
        ? new HttpResponse(null, { status: 500 })
        : HttpResponse.json({ docTypeId: 5, levels: [{ userId: 7 }] }),
    ),
  )
  const user = userEvent.setup()
  await renderDocumentRoute('/admin/approval-flows')
  await user.selectOptions(
    await screen.findByRole('combobox', { name: 'Document type' }),
    '5',
  )
  await screen.findByRole('alert')
  expect(screen.queryByRole('button', { name: 'Save flow' })).toBeNull()
  failed = false
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByLabelText('Level 1')).toHaveDisplayValue(/mia/)
  expect(screen.getByRole('button', { name: 'Save flow' })).toBeDisabled()
})

it('submits to a selected reviewer when no approval flow exists', async () => {
  let body: unknown
  server.use(
    http.get('/api/documents/90', () => HttpResponse.json(draft)),
    http.get(path, () => HttpResponse.json({ docTypeId: 5, levels: [] })),
    http.get('/api/documents/90/workflow/reviewers', () =>
      HttpResponse.json([{ id: 7, name: 'mia' }]),
    ),
    http.post('/api/documents/90/submit', async ({ request }) => {
      body = await request.json()
      return HttpResponse.json({
        ...draft,
        status: 'PENDING_PUBLICATION',
        currentApproverId: 7,
      })
    }),
  )
  const user = userEvent.setup()
  await renderDocumentRoute('/documents/90', 'employee')
  await user.click(
    await screen.findByRole('button', { name: 'Submit for approval' }),
  )
  const dialog = within(screen.getByRole('dialog'))
  await user.selectOptions(await dialog.findByRole('combobox'), '7')
  await user.click(dialog.getByRole('button', { name: 'Submit for approval' }))
  await screen.findByText('Document submitted for approval.')
  expect(body).toEqual({ approverId: 7 })
})

it('guides an employee when a flow is missing and submits after configuration without a reviewer ID', async () => {
  let configured = false
  let body: unknown
  const pending = {
    ...draft,
    status: 'PENDING_PUBLICATION',
    approvalStep: 1,
    currentApproverId: 2,
  }
  server.use(
    http.get('/api/documents/90', () => HttpResponse.json(draft)),
    http.get(path, () =>
      HttpResponse.json({
        docTypeId: 5,
        levels: configured ? [{ userId: 2 }] : [],
      }),
    ),
    http.post('/api/documents/90/submit', async ({ request }) => {
      body = await request.json()
      return HttpResponse.json(pending)
    }),
  )
  const user = userEvent.setup()
  await renderDocumentRoute('/documents/90', 'employee')
  const open = await screen.findByRole('button', {
    name: 'Submit for approval',
  })
  await user.click(open)
  const first = within(
    await screen.findByRole('dialog', { name: 'Submit for approval' }),
  )
  await first.findByText(/Ask an administrator/)
  expect(
    first.getByRole('button', { name: 'Submit for approval' }),
  ).toBeDisabled()
  await user.click(first.getByRole('button', { name: 'Cancel' }))
  configured = true
  await user.click(open)
  const second = within(
    await screen.findByRole('dialog', { name: 'Submit for approval' }),
  )
  await second.findByText(/will follow the approval flow/)
  await user.click(second.getByRole('button', { name: 'Submit for approval' }))
  expect(
    await screen.findByText('Document submitted for approval.'),
  ).toBeVisible()
  expect(body).toEqual({})
})

it('lets a manager open an assigned cross-department review from the real response shape', async () => {
  const row = {
    ...draft,
    status: 'PENDING_PUBLICATION',
    departmentId: 3,
    approvalStep: 2,
    currentApproverDepartmentId: 1,
    currentApproverId: null,
  }
  server.use(
    http.get('/api/documents', () =>
      HttpResponse.json({
        content: [row],
        page: 0,
        size: 100,
        totalElements: 1,
        totalPages: 1,
      }),
    ),
    http.get('/api/documents/90', () => HttpResponse.json(row)),
  )
  await renderDocumentRoute('/documents/90', 'manager')
  expect(await screen.findByText('Approval level 2')).toBeVisible()
  expect(screen.getByText('Department #1')).toBeVisible()
  expect(await screen.findByRole('button', { name: 'Approve' })).toBeEnabled()
  expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull()
})

it('enters Templates from an outgoing list', async () => {
  server.use(http.get(templates, () => HttpResponse.json([])))
  const user = userEvent.setup()
  await renderDocumentRoute('/documents/outgoing', 'employee')
  await user.click(await screen.findByRole('link', { name: 'From template' }))
  expect(await screen.findByText('No templates available.')).toBeVisible()
})
it.each([
  '/dashboard',
  '/documents/outgoing',
  '/approvals',
  '/documents/pending-approvals',
])(
  'uses the reviewer inbox without scanning documents from %s',
  async (url) => {
    const requests: string[] = []
    server.use(
      http.get('/api/documents/pending-approvals', ({ request }) => {
        requests.push(request.url)
        return HttpResponse.json({
          content: [],
          pendingCount: 0,
          page: 0,
          size: 10,
          totalPages: 0,
          totalElements: 0,
        })
      }),
      http.get('/api/documents', ({ request }) => {
        if (
          new URL(request.url).searchParams.get('status') ===
          'PENDING_PUBLICATION'
        )
          requests.push(request.url)
        return HttpResponse.json({
          page: 0,
          size: 10,
          totalElements: 0,
          totalPages: 0,
          content: [],
        })
      }),
    )
    await renderDocumentRoute(url, 'manager')
    await waitFor(() => expect(requests).toHaveLength(1))
    expect(new URL(requests[0]).pathname).toBe(
      '/api/documents/pending-approvals',
    )
    if (url.includes('approvals'))
      await screen.findByText('No pending approvals.')
  },
)

it('retains a stale target and focuses the missing level', async () => {
  server.use(
    http.get(path, () =>
      HttpResponse.json({ docTypeId: 5, levels: [{ userId: 999 }] }),
    ),
  )
  const user = userEvent.setup()
  await renderDocumentRoute('/admin/approval-flows')
  await user.selectOptions(await screen.findByLabelText('Document type'), '5')
  expect(
    await screen.findByText('This approver is no longer available.'),
  ).toBeVisible()
  expect(screen.getByLabelText('Level 1')).toHaveDisplayValue(/999/)
  await user.click(screen.getByRole('button', { name: 'Add level' }))
  await user.click(screen.getByRole('button', { name: 'Save flow' }))
  expect(screen.getByLabelText('Level 1')).toHaveFocus()
  expect(
    screen.getByText('Choose a reviewer or department for this level.'),
  ).toBeVisible()
})
it('requires reloading an invalidated flow before retrying submit', async () => {
  let calls = 0
  server.use(
    http.get('/api/documents/90', () => HttpResponse.json(draft)),
    http.get(path, () =>
      HttpResponse.json({ docTypeId: 5, levels: [{ userId: 7 }] }),
    ),
    http.post('/api/documents/90/submit', () => {
      calls++
      return HttpResponse.json(
        {
          message:
            'An approval level has nobody who can approve this document; ask an Admin to change the approval flow',
        },
        { status: 400 },
      )
    }),
  )
  await renderDocumentRoute('/documents/90', 'employee')
  const user = userEvent.setup()
  await user.click(
    await screen.findByRole('button', { name: 'Submit for approval' }),
  )
  const dialog = within(screen.getByRole('dialog'))
  await dialog.findByText(/will follow the approval flow/)
  await user.click(dialog.getByRole('button', { name: 'Submit for approval' }))
  expect(await dialog.findByText(/no eligible approver/i)).toBeVisible()
  expect(
    dialog.getByRole('button', { name: 'Submit for approval' }),
  ).toBeDisabled()
  await user.click(dialog.getByRole('button', { name: 'Reload document' }))
  expect(calls).toBe(1)
})

const memoList = [{ docTypeId: 5, templates: [template] }]

it.each([404, 409])(
  'refreshes the template list on a stale selection (%i)',
  async (status) => {
    let removed = false
    server.use(
      http.get(templates, () => HttpResponse.json(removed ? [] : memoList)),
      http.post(templates + '/10/drafts', () => {
        removed = true
        return new HttpResponse(null, { status })
      }),
    )
    const user = userEvent.setup()
    await renderDocumentRoute('/templates', 'manager')
    await user.click(await screen.findByRole('button', { name: 'Use Memo' }))
    expect(await screen.findByText('No templates available.')).toBeVisible()
    expect(screen.getByRole('alert')).toHaveTextContent(
      /template is no longer available/i,
    )
  },
)

it.each(['invalid ID', 'lost response', '503'])(
  'does not repeat a draft request after %s',
  async (failure) => {
    let posted = 0
    server.use(
      http.get(templates, () => HttpResponse.json(memoList)),
      http.post(templates + '/10/drafts', () => {
        posted++
        if (failure === 'lost response') return HttpResponse.error()
        if (failure === '503') return new HttpResponse(null, { status: 503 })
        return HttpResponse.json({ id: 0 }, { status: 201 })
      }),
    )
    const user = userEvent.setup()
    await renderDocumentRoute('/templates', 'employee')
    await user.click(await screen.findByRole('button', { name: 'Use Memo' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Check Documents before trying again/,
    )
    expect(screen.getByRole('heading', { name: 'Templates' })).toBeVisible()
    expect(posted).toBe(1)
  },
)

it('retries only the detail read after a successful template POST', async () => {
  let posted = 0
  let reads = 0
  server.use(
    http.get(templates, () => HttpResponse.json(memoList)),
    http.post(templates + '/10/drafts', () => {
      posted++
      return HttpResponse.json({ id: 90 }, { status: 201 })
    }),
    http.get('/api/documents/90', () =>
      ++reads === 1
        ? new HttpResponse(null, { status: 503 })
        : HttpResponse.json(draft),
    ),
  )
  const user = userEvent.setup()
  await renderDocumentRoute('/templates', 'employee')
  await user.click(await screen.findByRole('button', { name: 'Use Memo' }))
  await user.click(
    await screen.findByRole('button', { name: 'Retry document' }),
  )
  expect(
    await screen.findByRole('dialog', { name: 'Edit draft' }),
  ).toBeVisible()
  expect([posted, reads]).toEqual([1, 2])
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(screen.getByRole('heading', { name: draft.summary })).toHaveFocus()
  const edit = screen.getByRole('button', { name: 'Edit draft' })
  await user.click(edit)
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(edit).toHaveFocus()
})

it('recovers from missing categories and focuses the first invalid template field', async () => {
  let missing = true
  server.use(
    http.get(templates, () => HttpResponse.json(memoList)),
    http.get('/api/categories/active', () =>
      HttpResponse.json(missing ? catalog.slice(0, 2) : catalog),
    ),
  )
  const user = userEvent.setup()
  await renderDocumentRoute('/templates')
  const retry = await screen.findByRole('button', { name: 'Retry categories' })
  expect(screen.getByRole('button', { name: 'New template' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Edit Memo' })).toBeDisabled()
  missing = false
  await user.click(retry)
  const edit = screen.getByRole('button', { name: 'Edit Memo' })
  await waitFor(() => expect(edit).toBeEnabled())
  await user.click(edit)
  const form = within(screen.getByRole('dialog'))
  const name = form.getByLabelText('Name')
  await user.clear(name)
  await user.type(name, '   ')
  await user.click(form.getByRole('button', { name: 'Save' }))
  expect(name).toHaveFocus()
  expect(form.getByRole('alert')).toHaveTextContent(/required/i)
  await user.click(form.getByRole('button', { name: 'Cancel' }))
  expect(edit).toHaveFocus()
})

it.each([
  [413, /10 MB/],
  [415, /unsupported file/i],
  [503, /template service/i],
] as const)(
  'retains the template and file when saving fails with %i',
  async (status, message) => {
    server.use(
      http.get(templates, () => HttpResponse.json(memoList)),
      http.put(templates + '/10', () => new HttpResponse(null, { status })),
    )
    const user = userEvent.setup()
    await renderDocumentRoute('/templates')
    await user.click(await screen.findByRole('button', { name: 'Edit Memo' }))
    const form = within(screen.getByRole('dialog'))
    await user.click(form.getByRole('button', { name: 'Save' }))
    expect(await form.findByRole('alert')).toHaveTextContent(message)
    expect(form.getByLabelText('Name')).toHaveValue('Memo')
    expect(form.getByText(/base.docx/)).toBeVisible()
  },
)

it.each([400, 409, 503])(
  'keeps the unsaved order after a failed flow PUT (%i)',
  async (status) => {
    server.use(
      http.get(path, () =>
        HttpResponse.json({
          docTypeId: 5,
          levels: [{ userId: 7 }, { departmentId: 3 }],
        }),
      ),
      http.put(path, () => new HttpResponse(null, { status })),
    )
    const user = userEvent.setup()
    await renderDocumentRoute('/admin/approval-flows')
    await user.selectOptions(await screen.findByLabelText('Document type'), '5')
    await user.click(
      await screen.findByRole('button', { name: 'Move level 1 down' }),
    )
    await user.click(screen.getByRole('button', { name: 'Save flow' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/approval flow/i)
    expect(screen.getByLabelText('Level 1')).toHaveDisplayValue(/Finance/)
    await user.click(screen.getByRole('button', { name: 'Discard changes' }))
    expect(screen.getByLabelText('Level 1')).toHaveDisplayValue(/mia/)
  },
)

it('applies a server error only to its matching approval level and clears it on edit', async () => {
  server.use(
    http.get(path, () =>
      HttpResponse.json({
        docTypeId: 5,
        levels: [{ userId: 7 }, { departmentId: 3 }],
      }),
    ),
    http.put(path, () =>
      HttpResponse.json(
        { message: 'userId 7 is not an active Manager or Admin' },
        { status: 400 },
      ),
    ),
  )
  const user = userEvent.setup()
  await renderDocumentRoute('/admin/approval-flows')
  await user.selectOptions(await screen.findByLabelText('Document type'), '5')
  await user.click(
    await screen.findByRole('button', { name: 'Move level 1 down' }),
  )
  await user.click(screen.getByRole('button', { name: 'Save flow' }))
  const target = screen.getByLabelText('Level 2')
  await waitFor(() => expect(target).toHaveFocus())
  expect(target).toHaveAttribute('aria-invalid', 'true')
  expect(screen.getByLabelText('Level 1')).toHaveAttribute(
    'aria-invalid',
    'false',
  )
  await user.selectOptions(target, 'user:8')
  expect(target).toHaveAttribute('aria-invalid', 'false')
})

it('uses the server turns through rejection, resubmission and automatic publication', async () => {
  const endpoint = '/api/documents/90'
  const first = {
    ...draft,
    status: 'PENDING_PUBLICATION',
    approvalStep: 1,
    currentApproverDepartmentId: 1,
  }
  const second = {
    ...draft,
    status: 'PENDING_PUBLICATION',
    approvalStep: 2,
    currentApproverId: 1,
  }
  const published = {
    ...draft,
    status: 'PUBLISHED',
    docNumber: '15/2026/TB',
    issueDate: '2026-12-15',
  }
  let current: typeof draft = draft
  const log: Array<[string, unknown]> = []
  const replies = [first, second, draft, first, second, published]
  server.use(
    http.get(templates, () => HttpResponse.json(memoList)),
    http.post(templates + '/10/drafts', () =>
      HttpResponse.json(draft, { status: 201 }),
    ),
    http.get(endpoint, () => HttpResponse.json(current)),
    http.get(path, () =>
      HttpResponse.json({
        docTypeId: 5,
        levels: [{ departmentId: 1 }, { userId: 1 }],
      }),
    ),
    http.post(endpoint + '/:action', async ({ params, request }) => {
      log.push([String(params.action), await request.json()])
      current = replies[log.length - 1]
      return HttpResponse.json(current)
    }),
  )
  const user = userEvent.setup()
  async function press(name: string) {
    await user.click(await screen.findByRole('button', { name }))
  }
  for (const attempt of [1, 2]) {
    const employee = await renderDocumentRoute(
      attempt === 1 ? '/templates' : '/documents/90',
      'employee',
    )
    if (attempt === 1) {
      await press('Use Memo')
      const edit = await screen.findByRole('dialog', { name: 'Edit draft' })
      await user.click(within(edit).getByRole('button', { name: 'Cancel' }))
    }
    await press('Submit for approval')
    const submit = within(screen.getByRole('dialog'))
    await submit.findByText(/will follow the approval flow/)
    await user.click(
      submit.getByRole('button', { name: 'Submit for approval' }),
    )
    await screen.findByText('Approval level 1')
    employee.unmount()
    const manager = await renderDocumentRoute('/documents/90', 'manager')
    await press('Approve')
    await screen.findByText('Approval level 2')
    expect(screen.getByText('User #1')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    manager.unmount()
    const admin = await renderDocumentRoute('/documents/90', 'admin')
    if (attempt === 1) {
      await press('Reject')
      await user.type(screen.getByLabelText('Reason'), 'Revise')
      await user.click(
        within(screen.getByRole('dialog')).getByRole('button', {
          name: 'Reject document',
        }),
      )
      await screen.findByText('Document rejected.')
      expect(screen.queryByText('Approval level 2')).toBeNull()
    } else {
      await press('Approve')
      expect(await screen.findByText(published.docNumber)).toBeVisible()
      expect(screen.getByText(published.issueDate)).toBeVisible()
      expect(
        screen.queryByRole('button', { name: 'Issue number and publish' }),
      ).toBeNull()
      expect(
        screen.getByRole('button', { name: 'Recall document' }),
      ).toBeEnabled()
    }
    admin.unmount()
  }
  expect(log).toEqual([
    ['submit', {}],
    ['approve', {}],
    ['reject', { reason: 'Revise' }],
    ['submit', {}],
    ['approve', {}],
    ['approve', {}],
  ])
})

it('keeps the recall acknowledgement if the non-owner cannot reload the draft', async () => {
  let calls = 0
  server.use(
    http.get('/api/documents/90', () =>
      calls
        ? new HttpResponse(null, { status: 404 })
        : HttpResponse.json({
            ...draft,
            status: 'PUBLISHED',
            docNumber: '1/2026/TB',
          }),
    ),
    http.post('/api/documents/90/revoke', () => {
      calls++
      return new HttpResponse(null, { status: 204 })
    }),
  )
  const user = userEvent.setup()
  await renderDocumentRoute('/documents/90', 'manager')
  await user.click(
    await screen.findByRole('button', { name: 'Recall document' }),
  )
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.getByLabelText('Reason')).toHaveAttribute('maxlength', '1000')
  await user.type(dialog.getByLabelText('Reason'), 'Withdraw')
  await user.dblClick(dialog.getByRole('button', { name: 'Recall document' }))
  expect(await screen.findByText('Document recalled.')).toBeVisible()
  expect(
    await screen.findByRole('button', { name: 'Retry document' }),
  ).toBeEnabled()
  expect(screen.queryByRole('button', { name: 'Recall document' })).toBeNull()
  expect(screen.getByRole('link', { name: 'Back to documents' })).toBeVisible()
  expect(calls).toBe(1)
})

it('keeps submission disabled until a failed flow lookup is retried', async () => {
  let attempts = 0
  server.use(
    http.get('/api/documents/90', () => HttpResponse.json(draft)),
    http.get(path, () =>
      ++attempts === 1
        ? new HttpResponse(null, { status: 503 })
        : HttpResponse.json({ docTypeId: 5, levels: [{ userId: 7 }] }),
    ),
  )
  const user = userEvent.setup()
  await renderDocumentRoute('/documents/90', 'employee')
  await user.click(
    await screen.findByRole('button', { name: 'Submit for approval' }),
  )
  const modal = within(screen.getByRole('dialog'))
  const retry = await modal.findByRole('button', {
    name: 'Retry approval flow',
  })
  expect(
    modal.getByRole('button', { name: 'Submit for approval' }),
  ).toBeDisabled()
  expect(modal.queryByRole('combobox')).toBeNull()
  await user.click(retry)
  await modal.findByText(/will follow the approval flow/)
  expect(
    modal.getByRole('button', { name: 'Submit for approval' }),
  ).toBeEnabled()
})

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
  await user.click(
    within(table).getByRole('button', { name: 'Remove level 1' }),
  )
  expect(within(table).getByText(/No levels selected/)).toBeVisible()
  expect(screen.getByText('0 levels')).toBeVisible()
})
