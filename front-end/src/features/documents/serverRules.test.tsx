// Rules the real server applies, checked against stubbed API responses.
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { setupServer } from 'msw/node'
import { http, HttpResponse } from 'msw'
import DocumentAttachmentsTab from '@/features/documents/components/attachments/DocumentAttachmentsTab.tsx'
import {
  fromDocumentHistory,
  toDraftRequest,
} from '@/features/documents/api/documentWire.ts'
import {
  canAddIncomingScan,
  canRunWorkflowAction,
  isReceivedOnly,
} from '@/features/documents/permissions.ts'
import type { DocumentDetail } from '@/features/documents/types.ts'
import type { User } from '@/shared/types/domain.ts'

const server = setupServer(
  http.get('/api/documents/1/attachments', () =>
    HttpResponse.json([
      {
        id: 7,
        documentId: 1,
        fileGroupId: 'g',
        fileName: 'scan.pdf',
        mimeType: 'application/pdf',
        fileSize: 2048,
        versionNo: 1,
        isCurrent: true,
        uploadedBy: 3,
        uploadedAt: '2026-12-14T07:00:00Z',
        ocrStatus: 'DONE',
      },
    ]),
  ),
  http.get('/api/documents/1/attachments/7/ocr', () =>
    HttpResponse.json({ ocrStatus: 'DONE', ocrText: 'Extracted words' }),
  ),
  http.get('/api/documents/1/attachments/7/images', () =>
    HttpResponse.json([
      {
        imageNo: 1,
        pageNo: 2,
        fileSize: 1024,
        url: 'https://files.test/view.png',
        downloadUrl: 'https://files.test/download.png',
      },
    ]),
  ),
)
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const owner: User = { id: '3', departmentId: '1', roles: ['EMPLOYEE'] }
const colleague: User = { id: '4', departmentId: '1', roles: ['EMPLOYEE'] }
const manager: User = { id: '5', departmentId: '1', roles: ['MANAGER'] }
const outsider: User = { id: '9', departmentId: '2', roles: ['MANAGER'] }
const doc = {
  id: 1,
  direction: 'OUTGOING',
  departmentId: 1,
  createdBy: 3,
  assigneeIds: [],
  status: 'PUBLISHED',
} as unknown as DocumentDetail

it('lets an approved, unpublished document be returned but not approved again', () => {
  const approved = { ...doc, status: 'READY_TO_PUBLISH' }
  expect(canRunWorkflowAction(manager, approved, 'reject')).toBe(true)
  expect(canRunWorkflowAction(manager, approved, 'approve')).toBe(false)
  expect(canRunWorkflowAction(owner, approved, 'reject')).toBe(false)
  expect(canRunWorkflowAction(outsider, approved, 'reject')).toBe(false)
  expect(canRunWorkflowAction(manager, doc, 'reject')).toBe(false)
})

it('treats only another department as a read-only recipient', () => {
  expect(isReceivedOnly(outsider, doc)).toBe(true)
  expect(isReceivedOnly(colleague, doc)).toBe(false)
  expect(isReceivedOnly(owner, { ...doc, departmentId: 2 })).toBe(false)
  expect(isReceivedOnly(outsider, { ...doc, status: 'DRAFT' })).toBe(false)
})

it('lets only the registrar add scans, until the work is completed', () => {
  const incoming = {
    ...doc,
    status: 'PROCESSING',
    incoming: {} as DocumentDetail['incoming'],
  }
  expect(canAddIncomingScan(owner, incoming)).toBe(true)
  expect(canAddIncomingScan(colleague, incoming)).toBe(false)
  expect(canAddIncomingScan(owner, { ...incoming, status: 'COMPLETED' })).toBe(
    false,
  )
  expect(canAddIncomingScan(owner, doc)).toBe(false)
})

it('maps who received an assignment and when it is due', () => {
  const [assigned, other] = fromDocumentHistory(
    [
      {
        id: 1,
        action: 'ASSIGN',
        fromStatus: 'NEW',
        toStatus: 'ASSIGNED',
        actorId: 5,
        createdAt: '2026-12-14T07:00:00Z',
        comment: null,
        docNumberSnapshot: null,
        assigneeId: 4,
        dueAt: '2026-12-18T10:00:00Z',
      },
      {
        id: 2,
        action: 'ACCEPT',
        fromStatus: 'ASSIGNED',
        toStatus: 'PROCESSING',
        actorId: 4,
        createdAt: '2026-12-14T08:00:00Z',
        comment: null,
        docNumberSnapshot: null,
        assigneeId: null,
        dueAt: null,
      },
    ],
    new Map([[4, 'employee2']]),
  )
  expect(assigned).toMatchObject({
    assigneeName: 'employee2',
    dueAt: '2026-12-18T10:00:00Z',
  })
  expect(other.assigneeName).toBeUndefined()
  expect(other.dueAt).toBeUndefined()
})

it('sends the chosen department with a draft', () => {
  expect(
    toDraftRequest({
      direction: 'OUTGOING',
      summary: 's',
      documentTypeId: 1,
      urgencyId: 2,
      confidentialityId: 3,
      departmentId: 8,
    }),
  ).toMatchObject({ departmentId: 8 })
})

it('gives a recipient the text and pictures but no OCR runs or old versions', async () => {
  const user = userEvent.setup()
  render(
    <DocumentAttachmentsTab documentId={1} canManage={false} receivedOnly />,
  )
  await user.click(await screen.findByRole('button', { name: 'View OCR' }))
  const dialog = within(await screen.findByRole('dialog'))
  expect(
    await dialog.findByRole('img', { name: 'Picture 1 from page 2' }),
  ).toHaveAttribute('src', 'https://files.test/view.png')
  expect(dialog.getByRole('link', { name: 'Download' })).toHaveAttribute(
    'href',
    'https://files.test/download.png',
  )
  expect(screen.queryByRole('button', { name: 'Re-run OCR' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Versions' })).toBeNull()
  expect(screen.getByText('This document is read-only.')).toBeVisible()
})

it('gives the registrar an upload box without replace or delete', async () => {
  render(<DocumentAttachmentsTab documentId={1} canManage={false} canAdd />)
  await screen.findByText('scan.pdf')
  expect(screen.getByLabelText('Upload attachment')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Re-run OCR' })).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Replace' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
})
