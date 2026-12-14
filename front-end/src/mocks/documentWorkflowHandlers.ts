import { http, HttpResponse } from 'msw'
import {
  canRunWorkflowAction,
  canViewDocument,
  isAwaitingApproval,
} from '@/features/documents/permissions.ts'
import { documentDirections } from '@/features/documents/types.ts'
import type {
  DocumentDetail,
  WorkflowCommand,
} from '@/features/documents/types.ts'
import type { MockAccount } from '@/mocks/handlers.ts'
import { documentStore } from '@/mocks/documents.ts'

// Same routes and status changes as document-service WorkflowController.
type Action = WorkflowCommand['action']
const actions: Action[] = ['submit', 'approve', 'reject', 'publish', 'revoke']

const failure = (
  status: number,
  message: string,
  fieldErrors?: Record<string, string>,
) => HttpResponse.json({ message, fieldErrors }, { status })

const asUser = (actor: MockAccount) => ({
  id: String(actor.id),
  roles: [actor.role],
  departmentId: actor.departmentId === null ? null : String(actor.departmentId),
})

function inState(doc: DocumentDetail, action: Action) {
  if (doc.direction === 'INCOMING') return false
  switch (action) {
    case 'submit':
      return doc.status === 'DRAFT'
    case 'approve':
      return isAwaitingApproval(doc)
    case 'reject':
      return doc.status === 'PENDING_PUBLICATION'
    case 'publish':
      return doc.status === 'PENDING_PUBLICATION' && !isAwaitingApproval(doc)
    case 'revoke':
      return doc.status === 'PUBLISHED'
  }
}

export function createDocumentWorkflowHandlers(
  base: string,
  getActor: (request: Request) => MockAccount | null,
  getAccounts: () => MockAccount[],
) {
  function resolve(request: Request, id: string) {
    const actor = getActor(request)
    if (!actor) return failure(401, 'Please log in again.')
    const doc = documentStore.documents.find((row) => String(row.id) === id)
    if (!doc) return failure(404, 'Document not found.')
    const user = asUser(actor)
    if (!canViewDocument(user, doc)) return failure(403, 'Forbidden.')
    return { actor, user, doc }
  }

  const reviewersFor = (doc: DocumentDetail) =>
    getAccounts().filter(
      (actor) =>
        actor.active &&
        (actor.role === 'MANAGER' || actor.role === 'ADMIN') &&
        actor.departmentId === doc.departmentId &&
        actor.id !== doc.createdBy,
    )

  return [
    http.get(`${base}/documents/pending-approvals`, ({ request }) => {
      const actor = getActor(request)
      if (!actor) return failure(401, 'Please log in again.')
      if (actor.role !== 'MANAGER' && actor.role !== 'ADMIN')
        return failure(403, 'Forbidden.')
      const params = new URL(request.url).searchParams
      const page = Number(params.get('page') ?? 0)
      const size = Number(params.get('size') ?? 10)
      const direction = params.get('direction')
      const type = params.get('docTypeId')
      if (
        !Number.isSafeInteger(page) ||
        page < 0 ||
        ![10, 20, 50].includes(size) ||
        (direction !== null && !Object.hasOwn(documentDirections, direction)) ||
        (type !== null &&
          (!Number.isSafeInteger(Number(type)) || Number(type) < 1))
      )
        return failure(400, 'Invalid approval query.')
      const user = asUser(actor)
      const submittedAt = (doc: DocumentDetail) =>
        documentStore.histories
          .get(doc.id)
          ?.filter((entry) => entry.action === 'SUBMIT')
          .at(-1)?.createdAt ?? doc.createdAt
      const pending = documentStore.documents.filter((doc) =>
        canRunWorkflowAction(user, doc, 'approve'),
      )
      const filtered = pending
        .filter(
          (doc) =>
            (!direction || doc.direction === direction) &&
            (!type || doc.documentTypeId === Number(type)),
        )
        .sort(
          (a, b) => submittedAt(b).localeCompare(submittedAt(a)) || b.id - a.id,
        )
      return HttpResponse.json({
        content: filtered.slice(page * size, (page + 1) * size).map((doc) => ({
          ...doc,
          submittedAt: submittedAt(doc),
          submittedByName:
            getAccounts().find((account) => account.id === doc.createdBy)
              ?.username ?? `User #${doc.createdBy}`,
        })),
        totalElements: filtered.length,
        totalPages: Math.ceil(filtered.length / size),
        pendingCount: pending.length,
        page,
        size,
      })
    }),
    http.get(
      `${base}/documents/:id/workflow/reviewers`,
      ({ request, params }) => {
        const result = resolve(request, String(params.id))
        if (result instanceof Response) return result
        const { actor, doc } = result
        if (doc.createdBy !== actor.id)
          return failure(403, 'Only the owner can submit this document.')
        if (!inState(doc, 'submit'))
          return failure(409, 'The document is not a draft.')
        // Department Admins are offered only when there is no other Manager.
        const eligible = reviewersFor(doc)
        const managers = eligible.filter(
          (account) => account.role === 'MANAGER',
        )
        return HttpResponse.json(
          (managers.length ? managers : eligible).map(({ id, username }) => ({
            id,
            name: username,
          })),
        )
      },
    ),
    ...actions.map((action) =>
      http.post(
        `${base}/documents/:id/${action}`,
        async ({ request, params }) => {
          const body = (await request.json().catch(() => null)) as {
            approverId?: number
            reason?: string
          } | null
          const reason = body?.reason?.trim() ?? ''
          if ((action === 'reject' || action === 'revoke') && !reason)
            return failure(400, 'Enter a reason.', {
              reason: 'Enter a reason.',
            })
          const result = resolve(request, String(params.id))
          if (result instanceof Response) return result
          const { actor, user, doc } = result
          if (!inState(doc, action))
            return failure(
              409,
              'The document changed. Reload before continuing.',
            )
          if (!canRunWorkflowAction(user, doc, action))
            return failure(403, 'Forbidden.')
          const from = doc.status
          const now = new Date().toISOString()
          if (action === 'submit') {
            const reviewer = reviewersFor(doc).find(
              (candidate) => candidate.id === body?.approverId,
            )
            if (!reviewer) return failure(400, 'Choose an eligible reviewer.')
            doc.status = 'PENDING_PUBLICATION'
            doc.currentApproverId = reviewer.id
          } else if (action === 'approve') {
            doc.currentApproverId = null
          } else if (action === 'publish') {
            doc.status = 'PUBLISHED'
            doc.documentNumber = `${documentStore.nextDocumentNumber++}/${now.slice(0, 4)}/CV`
          } else {
            doc.status = 'DRAFT'
            doc.currentApproverId = null
            if (action === 'revoke') {
              delete doc.documentNumber
              documentStore.recipients.get(doc.id)?.forEach((recipient) => {
                recipient.dispatchStatus = 'PENDING'
                recipient.sentDate = null
              })
            }
          }
          const history = documentStore.histories.get(doc.id) ?? []
          documentStore.histories.set(doc.id, [
            ...history,
            {
              id: (history.at(-1)?.id ?? 0) + 1,
              action: action.toUpperCase(),
              fromStatus: from,
              toStatus: doc.status,
              actorId: actor.id,
              comment: reason || null,
              createdAt: now,
            },
          ])
          doc.version += 1
          doc.updatedAt = now
          return HttpResponse.json(doc)
        },
      ),
    ),
  ]
}
