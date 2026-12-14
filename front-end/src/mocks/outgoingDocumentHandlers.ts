import { http, HttpResponse } from 'msw'
import type { Role } from '@/shared/types/domain.ts'
import type {
  DocumentDetail,
  DocumentRecipient,
  DocumentReplyLink,
  Lookup,
} from '@/features/documents/types.ts'
import {
  canManageOutgoingRecipients,
  canViewDocument,
} from '@/features/documents/permissions.ts'
import { documentStore, type MockDocumentLink } from '@/mocks/documents.ts'

type Actor = {
  id: number
  role: Role
  departmentId: number | null
  username: string
}

type Catalogs = {
  categories: (Lookup & { type: string })[]
  departments: Lookup[]
  organizations: Lookup[]
}

const failure = (
  status: number,
  message: string,
  fieldErrors?: Record<string, string>,
) => HttpResponse.json({ message, fieldErrors }, { status })

const asUser = (u: Actor) => ({
  id: String(u.id),
  departmentId: u.departmentId === null ? null : String(u.departmentId),
  roles: [u.role],
})

const visible = (u: Actor, d: DocumentDetail) => canViewDocument(asUser(u), d)

const hasOutgoingScope = (u: Actor, d: DocumentDetail) =>
  u.role === 'ADMIN' ||
  (u.role === 'MANAGER' && d.departmentId === u.departmentId) ||
  (u.role === 'EMPLOYEE' && d.createdBy === u.id)

function toPositiveId(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? value
    : null
}

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  )
}

async function readJsonBody(
  request: Request,
): Promise<Record<string, unknown>> {
  try {
    const raw: unknown = await request.json()
    return raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

function toReplyLinkDto(
  link: MockDocumentLink,
  related: DocumentDetail,
): DocumentReplyLink {
  return {
    id: link.id,
    sourceDocumentId: link.sourceDocumentId,
    targetDocumentId: link.targetDocumentId,
    linkType: link.linkType,
    createdAt: link.createdAt,
    relatedDocument: {
      id: related.id,
      direction: related.direction,
      summary: related.summary,
      ...(related.documentNumber
        ? { documentNumber: related.documentNumber }
        : {}),
      ...(related.incoming?.originalNumber
        ? { originalNumber: related.incoming.originalNumber }
        : {}),
      status: related.status,
    },
  }
}

export function createOutgoingDocumentHandlers(
  base: string,
  getUser: (request: Request) => Actor | null,
  catalogs: () => Catalogs,
) {
  function authorize(request: Request, id: string) {
    const user = getUser(request)
    if (!user) return failure(401, 'Please log in again.')
    const doc = documentStore.documents.find((d) => String(d.id) === id)
    if (!doc) return failure(404, 'Document not found.')
    if (!visible(user, doc))
      return failure(403, 'You do not have permission to view this document.')
    return { user, doc }
  }

  function authorizeOutgoingRead(request: Request, id: string) {
    const checked = authorize(request, id)
    if (checked instanceof Response) return checked
    if (checked.doc.direction !== 'OUTGOING') {
      return failure(
        400,
        'Recipients are only available for outgoing documents.',
      )
    }
    return checked
  }

  function authorizeOutgoingWrite(request: Request, id: string) {
    const checked = authorizeOutgoingRead(request, id)
    if (checked instanceof Response) return checked
    if (!hasOutgoingScope(checked.user, checked.doc)) {
      return failure(
        403,
        'You do not have permission to update this outgoing document.',
      )
    }
    if (!canManageOutgoingRecipients(asUser(checked.user), checked.doc)) {
      return failure(
        409,
        'Changes are not allowed for documents in this status.',
      )
    }
    return checked
  }

  function validateRecipientInput(
    docId: number,
    body: Record<string, unknown>,
    existing?: DocumentRecipient,
  ) {
    const rawDept = body.departmentId
    const rawOrg = body.organizationId
    const hasDept = rawDept !== null && rawDept !== undefined && rawDept !== ''
    const hasOrg = rawOrg !== null && rawOrg !== undefined && rawOrg !== ''

    if ((hasDept && hasOrg) || (!hasDept && !hasOrg)) {
      const msg =
        'Choose either an internal department or an external organization.'
      return failure(400, msg, { departmentId: msg, organizationId: msg })
    }

    const { categories, departments, organizations } = catalogs()
    const fieldErrors: Record<string, string> = {}

    let departmentId: number | null = null
    let departmentName: string | null = null
    let organizationId: number | null = null
    let organizationName: string | null = null

    if (hasDept) {
      departmentId = toPositiveId(rawDept)
      const dept =
        departmentId !== null
          ? departments.find((d) => d.id === departmentId)
          : undefined
      const unchanged = existing && existing.departmentId === departmentId
      if (!dept || (!unchanged && !dept.isActive)) {
        fieldErrors.departmentId = 'Select an active department.'
      } else {
        departmentName = dept.name
      }
    }

    if (hasOrg) {
      organizationId = toPositiveId(rawOrg)
      const org =
        organizationId !== null
          ? organizations.find((o) => o.id === organizationId)
          : undefined
      const unchanged = existing && existing.organizationId === organizationId
      if (!org || (!unchanged && !org.isActive)) {
        fieldErrors.organizationId = 'Select an active external organization.'
      } else {
        organizationName = org.name
      }
    }

    const sendMethodId = toPositiveId(body.sendMethodId)
    const method =
      sendMethodId !== null
        ? categories.find(
            (c) => c.id === sendMethodId && c.type === 'SEND_METHOD',
          )
        : undefined
    const methodUnchanged = existing && existing.sendMethodId === sendMethodId
    if (!method || (!methodUnchanged && !method.isActive)) {
      fieldErrors.sendMethodId = 'Select an active delivery method.'
    }

    if (Object.keys(fieldErrors).length > 0) {
      return failure(400, 'Check the recipient details.', fieldErrors)
    }

    const currentList = documentStore.recipients.get(docId) ?? []
    if (
      departmentId !== null &&
      currentList.some(
        (r) => r.id !== existing?.id && r.departmentId === departmentId,
      )
    ) {
      return failure(409, 'This department is already listed as a recipient.', {
        departmentId: 'This department is already listed as a recipient.',
      })
    }
    if (
      organizationId !== null &&
      currentList.some(
        (r) => r.id !== existing?.id && r.organizationId === organizationId,
      )
    ) {
      return failure(
        409,
        'This organization is already listed as a recipient.',
        {
          organizationId: 'This organization is already listed as a recipient.',
        },
      )
    }

    return {
      departmentId,
      departmentName,
      organizationId,
      organizationName,
      sendMethodId: sendMethodId!,
      sendMethodName: method!.name,
    }
  }

  return [
    http.get(`${base}/documents/:id/recipients`, ({ request, params }) => {
      const checked = authorizeOutgoingRead(request, String(params.id))
      if (checked instanceof Response) return checked
      return HttpResponse.json(
        documentStore.recipients.get(checked.doc.id) ?? [],
      )
    }),

    http.post(
      `${base}/documents/:id/recipients`,
      async ({ request, params }) => {
        const checked = authorizeOutgoingWrite(request, String(params.id))
        if (checked instanceof Response) return checked
        const body = await readJsonBody(request)
        const validated = validateRecipientInput(checked.doc.id, body)
        if (validated instanceof Response) return validated

        const created: DocumentRecipient = {
          id: documentStore.nextRecipientId++,
          documentId: checked.doc.id,
          ...validated,
          dispatchStatus: 'PENDING',
          sentDate: null,
          createdAt: new Date().toISOString(),
        }
        const list = documentStore.recipients.get(checked.doc.id) ?? []
        documentStore.recipients.set(checked.doc.id, [...list, created])
        return HttpResponse.json(created, { status: 201 })
      },
    ),

    http.put(
      `${base}/documents/:id/recipients/:recipientId`,
      async ({ request, params }) => {
        const checked = authorizeOutgoingWrite(request, String(params.id))
        if (checked instanceof Response) return checked
        const list = documentStore.recipients.get(checked.doc.id) ?? []
        const existing = list.find(
          (r) => String(r.id) === String(params.recipientId),
        )
        if (!existing) return failure(404, 'Recipient not found.')
        if (existing.dispatchStatus === 'SENT') {
          return failure(409, 'Sent recipients cannot be modified or deleted.')
        }

        const body = await readJsonBody(request)
        const validated = validateRecipientInput(checked.doc.id, body, existing)
        if (validated instanceof Response) return validated

        const updated: DocumentRecipient = {
          ...existing,
          ...validated,
        }
        documentStore.recipients.set(
          checked.doc.id,
          list.map((r) => (r.id === existing.id ? updated : r)),
        )
        return HttpResponse.json(updated)
      },
    ),

    http.delete(
      `${base}/documents/:id/recipients/:recipientId`,
      ({ request, params }) => {
        const checked = authorizeOutgoingWrite(request, String(params.id))
        if (checked instanceof Response) return checked
        const list = documentStore.recipients.get(checked.doc.id) ?? []
        const existing = list.find(
          (r) => String(r.id) === String(params.recipientId),
        )
        if (!existing) return failure(404, 'Recipient not found.')
        if (existing.dispatchStatus === 'SENT') {
          return failure(409, 'Sent recipients cannot be modified or deleted.')
        }
        documentStore.recipients.set(
          checked.doc.id,
          list.filter((r) => r.id !== existing.id),
        )
        return new HttpResponse(null, { status: 204 })
      },
    ),

    http.patch(
      `${base}/documents/:id/recipients/:recipientId/sent`,
      async ({ request, params }) => {
        const checked = authorizeOutgoingWrite(request, String(params.id))
        if (checked instanceof Response) return checked
        if (checked.doc.status !== 'PUBLISHED') {
          return failure(
            409,
            'Only published outgoing documents can be marked as sent.',
          )
        }
        const list = documentStore.recipients.get(checked.doc.id) ?? []
        const existing = list.find(
          (r) => String(r.id) === String(params.recipientId),
        )
        if (!existing) return failure(404, 'Recipient not found.')
        if (existing.dispatchStatus === 'SENT') {
          return failure(409, 'Recipient has already been marked as sent.')
        }

        const body = await readJsonBody(request)
        const rawDate = body.sentDate
        const sentDate =
          rawDate === undefined || rawDate === null || rawDate === ''
            ? new Date().toISOString().slice(0, 10)
            : typeof rawDate === 'string'
              ? rawDate.trim()
              : ''
        if (!isValidIsoDate(sentDate)) {
          return failure(400, 'Enter a valid sent date.', {
            sentDate: 'Enter a valid sent date (YYYY-MM-DD).',
          })
        }

        const updated: DocumentRecipient = {
          ...existing,
          dispatchStatus: 'SENT',
          sentDate,
        }
        documentStore.recipients.set(
          checked.doc.id,
          list.map((r) => (r.id === existing.id ? updated : r)),
        )
        return HttpResponse.json(updated)
      },
    ),

    http.get(`${base}/documents/:id/links`, ({ request, params }) => {
      const checked = authorize(request, String(params.id))
      if (checked instanceof Response) return checked
      const docsById = new Map(documentStore.documents.map((d) => [d.id, d]))
      const repliedTo: DocumentReplyLink[] = []
      const repliedBy: DocumentReplyLink[] = []
      for (const link of documentStore.links) {
        if (link.sourceDocumentId === checked.doc.id) {
          const target = docsById.get(link.targetDocumentId)
          if (target && visible(checked.user, target)) {
            repliedTo.push(toReplyLinkDto(link, target))
          }
        }
        if (link.targetDocumentId === checked.doc.id) {
          const source = docsById.get(link.sourceDocumentId)
          if (source && visible(checked.user, source)) {
            repliedBy.push(toReplyLinkDto(link, source))
          }
        }
      }
      return HttpResponse.json({ repliedTo, repliedBy })
    }),

    http.post(`${base}/documents/:id/links`, async ({ request, params }) => {
      const checked = authorizeOutgoingWrite(request, String(params.id))
      if (checked instanceof Response) return checked
      const body = await readJsonBody(request)
      if (body.linkType !== 'REPLY') {
        return failure(400, 'Only REPLY links are supported.')
      }
      const targetId = toPositiveId(body.targetDocumentId)
      if (targetId === null) {
        return failure(400, 'Select an incoming document.', {
          targetDocumentId: 'Select an incoming document.',
        })
      }
      if (targetId === checked.doc.id) {
        return failure(400, 'A document cannot reply to itself.', {
          targetDocumentId: 'A document cannot reply to itself.',
        })
      }
      const target = documentStore.documents.find((d) => d.id === targetId)
      if (!target) return failure(404, 'Target document not found.')
      if (!visible(checked.user, target)) {
        return failure(403, 'You do not have permission to link this document.')
      }
      if (target.direction !== 'INCOMING') {
        return failure(
          400,
          'Outgoing documents can only reply to incoming documents.',
          {
            targetDocumentId:
              'Outgoing documents can only reply to incoming documents.',
          },
        )
      }
      if (
        documentStore.links.some(
          (l) =>
            l.sourceDocumentId === checked.doc.id &&
            l.targetDocumentId === targetId &&
            l.linkType === 'REPLY',
        )
      ) {
        return failure(409, 'This incoming document is already linked.', {
          targetDocumentId: 'This incoming document is already linked.',
        })
      }

      const created: MockDocumentLink = {
        id: documentStore.nextLinkId++,
        sourceDocumentId: checked.doc.id,
        targetDocumentId: targetId,
        linkType: 'REPLY',
        createdAt: new Date().toISOString(),
      }
      documentStore.links.push(created)
      return HttpResponse.json(toReplyLinkDto(created, target), { status: 201 })
    }),

    http.delete(
      `${base}/documents/:id/links/:linkId`,
      ({ request, params }) => {
        const checked = authorizeOutgoingWrite(request, String(params.id))
        if (checked instanceof Response) return checked
        const linkId = Number(params.linkId)
        const existing = documentStore.links.find(
          (l) => l.id === linkId && l.sourceDocumentId === checked.doc.id,
        )
        if (!existing) return failure(404, 'Reply link not found.')
        documentStore.links = documentStore.links.filter(
          (l) => l.id !== existing.id,
        )
        return new HttpResponse(null, { status: 204 })
      },
    ),
  ]
}
