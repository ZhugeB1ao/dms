import { http, HttpResponse } from 'msw'
import {
  hasIncomingAuthority,
  incomingSourceStatus,
} from '@/features/documents/permissions.ts'
import { incomingStatuses } from '@/features/documents/types.ts'
import type { DocumentDetail } from '@/features/documents/types.ts'
import { incomingDeadlineInput } from '@/features/documents/incomingDeadline.ts'
import type { MockAccount } from '@/mocks/handlers.ts'
import { documentStore } from '@/mocks/documents.ts'

const resultingStatus = {
  assign: 'ASSIGNED',
  accept: 'PROCESSING',
  complete: 'COMPLETED',
} as const

export function isProcessingDeadline(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(
      value,
    ) &&
    Number.isFinite(Date.parse(value))
  )
}

// The store keeps demo usernames; document-service only knows account ids.
const demoIds: Record<string, number> = {
  admin: 1,
  manager: 2,
  employee: 3,
  other: 4,
}

/** A stored document in the shape document-service sends: flat `incoming` with ids. */
export function toWire(doc: DocumentDetail) {
  if (!doc.incoming) return doc
  const { assignment, registeredBy, receivedDate, ...rest } = doc.incoming
  return {
    ...doc,
    receivedDate,
    incoming: {
      ...rest,
      registeredBy: demoIds[registeredBy] ?? 0,
      assigneeId: assignment?.employeeId ?? null,
      assignedBy: assignment ? (demoIds[assignment.assignedBy] ?? 0) : null,
      instructions: assignment?.instructions ?? null,
    },
  }
}

const failure = (
  status: number,
  message: string,
  fieldErrors?: Record<string, string>,
) => HttpResponse.json({ message, fieldErrors }, { status })

type Command = {
  action?: string
  version?: number
  assigneeId?: number
  instructions?: string
  dueAt?: string
  result?: string
}
type Action = keyof typeof resultingStatus

export function createIncomingDocumentHandlers(
  base: string,
  getUser: (request: Request) => MockAccount | null,
  accounts: () => MockAccount[],
) {
  const available = (departmentId: number) =>
    accounts().filter(
      (employee) =>
        employee.role === 'EMPLOYEE' &&
        employee.active &&
        employee.departmentId === departmentId,
    )

  function authorize(request: Request, id: string, action: Action) {
    const actor = getUser(request)
    if (!actor) return failure(401, 'Please log in again.')
    const doc = documentStore.documents.find((item) => item.id === Number(id))
    if (!doc || !doc.incoming)
      return failure(404, 'Incoming document not found.')
    const user = {
      id: String(actor.id),
      departmentId: String(actor.departmentId),
      roles: [actor.role],
    }
    if (!hasIncomingAuthority(user, doc, action))
      return failure(403, 'You do not have permission to perform this action.')
    return { actor, doc, incoming: doc.incoming }
  }

  return [
    http.get(`${base}/documents/incoming/my-tasks`, ({ request }) => {
      const actor = getUser(request)
      if (!actor) return failure(401, 'Please log in again.')
      if (actor.role !== 'EMPLOYEE')
        return failure(403, 'My tasks is available to employees.')
      const query = new URL(request.url).searchParams
      const page = Number(query.get('page') ?? 0)
      const size = Number(query.get('size') ?? 10)
      const status = query.get('status')
      if (
        !Number.isSafeInteger(page) ||
        page < 0 ||
        ![10, 20, 50].includes(size) ||
        (status &&
          (status === 'NEW' || !Object.hasOwn(incomingStatuses, status)))
      ) {
        return failure(400, 'Invalid task query.')
      }
      const rows = documentStore.documents
        .filter(
          (doc) =>
            doc.direction === 'INCOMING' &&
            doc.incoming?.assignment?.employeeId === actor.id &&
            (!status || doc.status === status),
        )
        .sort((a, b) => b.id - a.id)
      return HttpResponse.json({
        content: rows.slice(page * size, (page + 1) * size).map(toWire),
        totalElements: rows.length,
        totalPages: Math.ceil(rows.length / size),
        page,
        size,
      })
    }),

    http.get(
      `${base}/documents/:id/incoming/assignees`,
      ({ request, params }) => {
        const checked = authorize(request, String(params.id), 'assign')
        if (checked instanceof Response) return checked
        if (checked.doc.status !== incomingSourceStatus.assign)
          return failure(409, 'The document changed. Reload before continuing.')
        return HttpResponse.json(
          available(checked.doc.departmentId).map(({ id, username }) => ({
            id,
            name: username,
          })),
        )
      },
    ),

    http.post(
      `${base}/documents/:id/incoming/transition`,
      async ({ request, params }) => {
        const input = (await request.json().catch(() => null)) as Command | null
        if (!input?.action || !Object.hasOwn(resultingStatus, input.action))
          return failure(400, 'Invalid processing action.')
        const action = input.action as Action
        const checked = authorize(request, String(params.id), action)
        if (checked instanceof Response) return checked
        const { actor, doc, incoming } = checked
        if (
          doc.version !== input.version ||
          doc.status !== incomingSourceStatus[action]
        )
          return failure(409, 'The document changed. Reload before continuing.')
        const history = documentStore.histories.get(doc.id) ?? []
        const nextStatus = resultingStatus[action]
        const now = new Date().toISOString()
        const event = {
          id: (history.at(-1)?.id ?? 0) + 1,
          fromStatus: doc.status,
          toStatus: nextStatus,
          action: action.toUpperCase(),
          actorId: actor.id,
          createdAt: now,
        }
        if (action === 'assign') {
          const employee = available(doc.departmentId).find(
            ({ id }) => id === input.assigneeId,
          )
          const instructions =
            typeof input.instructions === 'string'
              ? input.instructions.trim()
              : ''
          const dueAt = input.dueAt
          const fieldErrors: Record<string, string> = {}
          if (!employee)
            fieldErrors.assigneeId =
              'Choose an active employee in this department.'
          if (!instructions)
            fieldErrors.instructions = 'Enter processing instructions.'
          if (
            !isProcessingDeadline(dueAt) ||
            incomingDeadlineInput(dueAt).slice(0, 10) < incoming.receivedDate
          )
            fieldErrors.dueAt = 'Choose a valid deadline on or after receipt.'
          if (Object.keys(fieldErrors).length || !employee || !dueAt)
            return failure(422, 'Check the fields below.', fieldErrors)
          doc.assigneeIds = [employee.id]
          incoming.assignment = {
            employeeId: employee.id,
            employeeName: employee.username,
            assignedBy: actor.username,
            instructions,
          }
          incoming.dueAt = dueAt
          history.push({
            ...event,
            comment: instructions,
            assigneeId: employee.id,
            dueAt,
          })
        } else if (action === 'complete') {
          const result =
            typeof input.result === 'string' ? input.result.trim() : ''
          if (!result)
            return failure(422, 'Enter a processing result.', {
              result: 'Enter a processing result.',
            })
          incoming.result = result
          history.push({ ...event, comment: result })
        } else {
          history.push(event)
        }
        doc.status = nextStatus
        doc.version += 1
        doc.updatedAt = now
        documentStore.histories.set(doc.id, history)
        return HttpResponse.json(toWire(doc))
      },
    ),
  ]
}
