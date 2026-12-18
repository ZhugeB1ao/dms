import { templatesApi } from '../api/templatesApi.ts'
import { approvalFlowsApi } from '../api/approvalFlowsApi.ts'
import { expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { documentServer, renderDocumentRoute } from '@/test/documentFeature.tsx'
import { documentStore } from '@/mocks/documents.ts'

function seedPending() {
  const draft = documentStore.documents.find((doc) => doc.id === 31)!
  Object.assign(draft, {
    status: 'PENDING_APPROVAL',
    reviewerId: 2,
    reviewerName: 'manager',
    submittedAt: '2026-11-23T02:00:00Z',
    submittedByName: 'employee',
  })
}

it('submits a draft for a selected reviewer and locks editing', async () => {
  await renderDocumentRoute('/documents/31', 'employee')
  const user = userEvent.setup()
  const submit = await screen.findByRole('button', {
    name: 'Submit for approval',
  })
  await user.click(submit)
  const dialog = screen.getByRole('dialog', { name: 'Submit for approval' })
  await within(dialog).findByRole('option', { name: 'manager' })
  const reviewer = within(dialog).getByRole('combobox', { name: /reviewer/i })
  await user.click(
    within(dialog).getByRole('button', { name: 'Submit for approval' }),
  )
  expect(reviewer).toHaveFocus()
  await user.selectOptions(reviewer, '2')
  await user.click(
    within(dialog).getByRole('button', { name: 'Submit for approval' }),
  )
  await screen.findByText('Pending approval')
  expect(screen.queryByRole('button', { name: 'Edit draft' })).toBeNull()
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('opens a pending document from its row and returns to the filtered inbox', async () => {
  seedPending()
  await renderDocumentRoute(
    '/documents/pending-approvals?direction=OUTGOING&size=20',
    'manager',
  )
  const user = userEvent.setup()
  const row = await screen.findByRole('row', { name: /Outgoing document 31/ })
  await user.click(within(row).getByRole('cell', { name: 'employee' }))

  expect(
    await screen.findByRole('heading', { name: 'Outgoing document 31' }),
  ).toBeVisible()
  expect(screen.getByText('Pending approval')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled()

  await user.click(
    screen.getByRole('link', { name: 'Back to pending approvals' }),
  )
  expect(
    await screen.findByRole('row', { name: /Outgoing document 31/ }),
  ).toBeVisible()
  expect(
    screen.getByRole('combobox', { name: 'Filter by direction' }),
  ).toHaveValue('OUTGOING')
  expect(screen.getByRole('combobox', { name: 'Rows per page' })).toHaveValue(
    '20',
  )
})

it('returns to filtered inbox after rejecting a document with a reason', async () => {
  seedPending()
  await renderDocumentRoute(
    '/documents/pending-approvals?direction=OUTGOING',
    'manager',
  )
  const user = userEvent.setup()
  await user.click(
    await screen.findByRole('link', { name: 'Review Outgoing document 31' }),
  )
  await user.click(await screen.findByRole('tab', { name: 'Attachments' }))
  await screen.findByText('Sample document.pdf')
  await user.click(await screen.findByRole('button', { name: 'Reject' }))
  const dialog = screen.getByRole('dialog', { name: 'Reject document' })
  const reason = within(dialog).getByRole('textbox', { name: /reason/i })
  await user.type(reason, '   ')
  await user.click(
    within(dialog).getByRole('button', { name: 'Reject document' }),
  )
  expect(reason).toHaveFocus()
  await user.clear(reason)
  await user.type(reason, 'Wrong recipient')
  await user.click(
    within(dialog).getByRole('button', { name: 'Reject document' }),
  )
  await screen.findByText('Rejected')
  await user.click(screen.getByRole('tab', { name: 'Status history' }))
  await screen.findByText('Wrong recipient')
  await user.click(
    screen.getByRole('link', { name: 'Back to pending approvals' }),
  )
  await screen.findByText('No pending approvals match your filters.')
  expect(
    screen.getByRole('combobox', { name: 'Filter by direction' }),
  ).toHaveValue('OUTGOING')
})

it('requires an explicit reload after a stale decision', async () => {
  seedPending()
  await renderDocumentRoute('/documents/31', 'manager')
  const user = userEvent.setup()
  const approve = await screen.findByRole('button', { name: 'Approve' })
  const draft = documentStore.documents.find((doc) => doc.id === 31)!
  Object.assign(draft, { status: 'READY_TO_PUBLISH', version: 2 })
  await user.click(approve)
  await screen.findByRole('alert', { name: '' })
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Reload document' }))
  await screen.findByText('Ready to publish')
  expect(
    screen.getByRole('button', { name: 'Issue number and publish' }),
  ).toBeEnabled()
})

it('retries only the read when the acknowledged decision returns 204', async () => {
  seedPending()
  let writes = 0
  let reads = 0
  documentServer.use(
    http.post('/api/documents/31/approve', () => {
      writes += 1
      return new HttpResponse(null, { status: 204 })
    }),
    http.get('/api/documents/31', () => {
      reads += 1
      const draft = documentStore.documents.find((doc) => doc.id === 31)!
      if (reads === 2) return new HttpResponse(null, { status: 500 })
      return HttpResponse.json(
        reads === 1
          ? draft
          : { ...draft, status: 'READY_TO_PUBLISH', version: 2 },
      )
    }),
  )
  await renderDocumentRoute('/documents/31', 'manager')
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Approve' }))
  await screen.findByText('Document approved.')
  const retry = await screen.findByRole('button', { name: 'Reload document' })
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
  await user.click(retry)
  await screen.findByText('Ready to publish')
  await waitFor(() => expect(writes).toBe(1))
})

it('keeps the acknowledgement if the reviewer loses read access after deciding', async () => {
  seedPending()
  let reads = 0
  documentServer.use(
    http.post(
      '/api/documents/31/approve',
      () => new HttpResponse(null, { status: 204 }),
    ),
    http.get('/api/documents/31', () => {
      reads += 1
      return reads === 1
        ? HttpResponse.json(
            documentStore.documents.find((doc) => doc.id === 31),
          )
        : new HttpResponse(null, { status: 403 })
    }),
  )
  await renderDocumentRoute('/documents/31', 'manager')
  await userEvent.click(await screen.findByRole('button', { name: 'Approve' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/permission/)
  expect(screen.getByText('Document approved.')).toBeVisible()
  expect(screen.queryByRole('tab')).toBeNull()
  expect(reads).toBe(2)
})

it('submits a configured mock draft without choosing a reviewer and displays its current level', async () => {
  documentStore.approvalFlows.set(1, [{ departmentId: 1 }, { userId: 11 }])
  const user = userEvent.setup()
  await renderDocumentRoute('/documents/31', 'employee')
  await user.click(
    await screen.findByRole('button', { name: 'Submit for approval' }),
  )
  const dialog = within(screen.getByRole('dialog'))
  await dialog.findByText(/will follow the approval flow/)
  expect(dialog.queryByRole('combobox')).toBeNull()
  await user.click(dialog.getByRole('button', { name: 'Submit for approval' }))
  expect(await screen.findByText('Approval level 1')).toBeVisible()
  expect(documentStore.documents[30].version).toBe(2)
})

it('edits a template draft, passes it between two managers, and preserves its number in recall history', async () => {
  const user = userEvent.setup()
  const signal = new AbortController().signal
  const admin = await renderDocumentRoute('/templates')
  await screen.findByText('No templates available.')
  await approvalFlowsApi.replace(
    3,
    [{ departmentId: 1 }, { userId: 11 }],
    signal,
  )
  await templatesApi.save(
    undefined,
    {
      name: 'Holiday notice',
      summary: 'Holiday dates',
      direction: 'INTERNAL',
      docTypeId: 3,
      urgencyId: 4,
      confidentialityId: 7,
    },
    new File(['%PDF-1.4 sample'], 'holiday.pdf', { type: 'application/pdf' }),
    signal,
  )
  admin.unmount()

  const employee = await renderDocumentRoute('/templates', 'employee')
  await user.click(
    await screen.findByRole('button', { name: 'Use Holiday notice' }),
  )
  const editor = within(
    await screen.findByRole('dialog', { name: 'Edit draft' }),
  )
  const summary = await editor.findByDisplayValue('Holiday dates')
  await user.clear(summary)
  await user.type(summary, 'Revised holidays')
  await user.click(editor.getByRole('button', { name: 'Save' }))
  await screen.findByRole('heading', { name: 'Revised holidays' })
  await user.click(screen.getByRole('tab', { name: 'Attachments' }))
  expect(await screen.findByText('holiday.pdf')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Submit for approval' }))
  const submit = within(screen.getByRole('dialog'))
  await submit.findByText(/will follow the approval flow/)
  await user.click(submit.getByRole('button', { name: 'Submit for approval' }))
  await screen.findByText('Document submitted for approval.')
  employee.unmount()

  for (const [account, step] of [
    ['manager', 1],
    ['staff07', 2],
  ] as const) {
    const manager = await renderDocumentRoute('/approvals', account)
    await user.click(
      await screen.findByRole('link', { name: 'Review Revised holidays' }),
    )
    expect(await screen.findByText('Approval level ' + step)).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Approve' }))
    await screen.findByText('Document approved.')
    if (step === 1) expect(screen.getByText('Approval level 2')).toBeVisible()
    else {
      expect(screen.getByText('Published')).toBeVisible()
      expect(
        screen.queryByRole('button', { name: 'Recall document' }),
      ).toBeNull()
    }
    await user.click(
      screen.getByRole('link', { name: 'Back to pending approvals' }),
    )
    await screen.findByText('No pending approvals.')
    manager.unmount()
  }
  const published = documentStore.documents.find(
    (doc) => doc.summary === 'Revised holidays',
  )!
  const number = published.documentNumber
  expect(number).toMatch(/\/TB$/)
  await renderDocumentRoute('/documents/' + published.id, 'admin')
  await user.click(
    await screen.findByRole('button', { name: 'Recall document' }),
  )
  const recall = within(screen.getByRole('dialog'))
  await user.type(recall.getByLabelText('Reason'), 'Date correction')
  await user.click(recall.getByRole('button', { name: 'Recall document' }))
  await screen.findByText('Document recalled.')
  expect(screen.getByText('Recalled')).toBeVisible()
  expect(screen.queryByText(number!)).toBeNull()
  await user.click(screen.getByRole('tab', { name: 'Status history' }))
  expect(await screen.findByText('Date correction')).toBeVisible()
  expect(screen.getByText('Recalled number: ' + number)).toBeVisible()
})

it('tells a reviewer that a rejected draft went back to its author', async () => {
  seedPending()
  documentServer.use(
    http.post('/api/documents/31/reject', () =>
      // document-service returns it as a DRAFT, visible to its author only
      HttpResponse.json({
        ...documentStore.documents.find((doc) => doc.id === 31),
        status: 'DRAFT',
      }),
    ),
  )
  await renderDocumentRoute('/documents/31', 'manager')
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Reject' }))
  const dialog = screen.getByRole('dialog', { name: 'Reject document' })
  await user.type(within(dialog).getByRole('textbox'), 'Wrong recipient')
  await user.click(
    within(dialog).getByRole('button', { name: 'Reject document' }),
  )
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /back to its author/,
  )
  expect(screen.queryByRole('button', { name: 'Retry document' })).toBeNull()
  expect(screen.queryByRole('tab')).toBeNull()
})
