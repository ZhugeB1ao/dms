import { eligibleApprover } from './approvalFlowHandlers.ts'
import type { ApprovalLevel } from '@/features/documents/api/approvalFlowsApi.ts'
import { http, HttpResponse } from 'msw'
import {
  canViewDocument,
  canRunWorkflowAction,
  hasWorkflowAuthority,
  workflowSourceStatus,
} from '@/features/documents/permissions.ts'
import { documentDirections } from '@/features/documents/types.ts'
import type {
  DocumentDetail,
  WorkflowCommand,
} from '@/features/documents/types.ts'
import type { MockAccount } from '@/mocks/handlers.ts'
import { documentStore } from '@/mocks/documents.ts'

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

export function withMockPublicationPermission(
  doc: DocumentDetail,
  actor: { id: number; departmentId: number | null },
) {
  return {
    ...doc,
    canPublish: actor.id === 2 && doc.departmentId === actor.departmentId,
  }
}

export function createDocumentWorkflowHandlers(
  base: string,
  getActor: (request: Request) => MockAccount | null,
  getAccounts: () => MockAccount[],
  typeSymbol: (id: number) => string | null | undefined,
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

  function setTurn(doc: DocumentDetail, level?: ApprovalLevel, step?: number) {
    doc.approvalStep = step
    doc.reviewerDepartmentId = level?.departmentId ?? undefined
    doc.reviewerId = level?.userId ?? undefined
    doc.reviewerName =
      level?.userId == null
        ? undefined
        : getAccounts().find((a) => a.id === level.userId)?.username
  }

  const reviewersFor = (doc: DocumentDetail) =>
    getAccounts().filter(
      (actor) =>
        actor.active &&
        actor.id !== doc.createdBy &&
        actor.role === 'MANAGER' &&
        actor.departmentId === doc.departmentId,
    )

  return [
    http.get(`${base}/documents/pending-approvals`, ({ request }) => {
      const actor = getActor(request)
      if (!actor) return failure(401, 'Please log in again.')
      if (actor.role !== 'MANAGER') return failure(403, 'Forbidden.')
      const params = new URL(request.url).searchParams
      const page = Number(params.get('page') ?? 0)
      const size = Number(params.get('size') ?? 10)
      const direction = params.get('direction')
      const type = params.get('documentTypeId')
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
          (a, b) =>
            (b.submittedAt ?? b.updatedAt).localeCompare(
              a.submittedAt ?? a.updatedAt,
            ) || b.id - a.id,
        )
      return HttpResponse.json({
        content: filtered.slice(page * size, (page + 1) * size).map((doc) => ({
          ...doc,
          submittedAt: doc.submittedAt ?? doc.updatedAt,
          submittedByName: doc.submittedByName ?? `User ${doc.createdBy}`,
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
        if (!canRunWorkflowAction(result.user, result.doc, 'submit'))
          return failure(403, 'Forbidden.')
        return HttpResponse.json(
          reviewersFor(result.doc).map(({ id, username }) => ({
            id,
            name: username,
          })),
        )
      },
    ),
    http.post(
      `${base}/documents/:id/workflow/transition`,
      async ({ request, params }) => {
        const body = (await request.json().catch(() => null)) as Record<
          string,
          unknown
        > | null
        const result = resolve(request, String(params.id))
        if (result instanceof Response) return result
        if (
          typeof body?.action !== 'string' ||
          !Object.hasOwn(workflowSourceStatus, body.action) ||
          !Number.isSafeInteger(body.version)
        )
          return failure(400, 'Invalid workflow request.')
        const action = body.action as WorkflowCommand['action']
        const { actor, user, doc } = result
        if (
          doc.direction === 'INCOMING' &&
          action !== 'reject' &&
          action !== 'recall'
        )
          return failure(409, 'Incoming documents do not go through approval.')
        if (doc.version !== body.version)
          return failure(409, 'The document changed. Reload before continuing.')
        if (
          !hasWorkflowAuthority(
            user,
            withMockPublicationPermission(doc, actor),
            action,
          )
        )
          return failure(403, 'Forbidden.')
        if (doc.status !== workflowSourceStatus[action])
          return failure(409, 'The document changed. Reload before continuing.')
        const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
        if (
          (action === 'reject' || action === 'recall') &&
          (!reason || reason.length > 1000)
        )
          return failure(422, 'Check the reason.', {
            reason: reason
              ? 'Enter at most 1,000 characters.'
              : 'Enter a reason.',
          })
        const now = new Date().toISOString()
        const history = documentStore.histories.get(doc.id) ?? []
        const snapshots = documentStore.approvalSnapshots
        function record(
          event: WorkflowCommand['action'],
          status: string,
          note?: string,
          docNumberSnapshot?: string,
        ) {
          history.push({
            id: (history.at(-1)?.id ?? 0) + 1,
            fromStatus: doc.status,
            toStatus: status,
            action: event,
            actorName: actor.username,
            occurredAt: now,
            note,
            docNumberSnapshot,
          })
          doc.status = status
        }

        if (action === 'submit') {
          const levels = documentStore.approvalFlows.get(doc.documentTypeId)
          if (levels?.length) {
            if (
              !levels.every((level) =>
                eligibleApprover(level, getAccounts(), doc.createdBy),
              )
            )
              return failure(
                400,
                'An approval level has no eligible approver. Ask an Admin to update the approval flow.',
              )
            snapshots.set(
              doc.id,
              levels.map((level) => ({ ...level })),
            )
            setTurn(doc, levels[0], 1)
          } else {
            const reviewer = reviewersFor(doc).find(
              (a) => a.id === body.reviewerId,
            )
            if (!reviewer) {
              if (body.reviewerId == null)
                return failure(
                  400,
                  'The approval flow has changed. Reload the document.',
                )
              return failure(422, 'Choose a reviewer.', {
                reviewerId: 'Choose an eligible reviewer.',
              })
            }
            setTurn(doc, { userId: reviewer.id })
          }
          doc.submittedByName = actor.username
          doc.submittedAt = now
          record(
            'submit',
            'PENDING_APPROVAL',
            doc.reviewerName
              ? 'Reviewer: ' + doc.reviewerName
              : 'Department #' + doc.reviewerDepartmentId,
          )
        } else if (action === 'reject') {
          const configured = doc.approvalStep != null
          snapshots.delete(doc.id)
          setTurn(doc)
          record(
            'reject',
            configured || doc.direction === 'INCOMING' ? 'DRAFT' : 'REJECTED',
            reason,
          )
        } else if (action === 'recall') {
          record('recall', 'DRAFT', reason, doc.documentNumber)
          doc.revoked = true
          doc.documentNumber = undefined
          doc.issueDate = undefined
        } else {
          const step = doc.approvalStep
          const snapshot = snapshots.get(doc.id)
          if (step != null && !snapshot?.[step - 1])
            return failure(409, 'The approval flow is unavailable.')
          const next = step == null ? undefined : snapshot?.[step]
          if (action === 'approve' && step == null) {
            setTurn(doc)
            record('approve', 'READY_TO_PUBLISH')
          } else if (action === 'approve' && next && step != null) {
            setTurn(doc, next, step + 1)
            record('approve', 'PENDING_APPROVAL')
          } else {
            const symbol = typeSymbol(doc.documentTypeId)
            if (!symbol)
              return failure(
                409,
                'Document type is inactive or no longer exists.',
              )
            if (action === 'approve') {
              record('approve', 'PENDING_APPROVAL')
              setTurn(doc)
              snapshots.delete(doc.id)
            }
            // Publishing is atomic with approval of the last configured level.
            const date = new Date(Date.parse(now) + 7 * 3600000)
              .toISOString()
              .slice(0, 10)
            doc.documentNumber = `${documentStore.nextDocumentNumber++}/${date.slice(0, 4)}/${symbol}`
            doc.issueDate = date
            doc.revoked = false
            record(
              'publish',
              'PUBLISHED',
              doc.documentNumber,
              doc.documentNumber,
            )
          }
        }
        documentStore.histories.set(doc.id, history)
        doc.version += 1
        doc.updatedAt = now
        return HttpResponse.json(withMockPublicationPermission(doc, actor))
      },
    ),
  ]
}
