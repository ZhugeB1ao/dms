import { createTemplateHandlers } from './templateHandlers.ts'
import { http, HttpResponse } from 'msw'
import type { Role } from '@/shared/types/domain.ts'
import type {
  AttachmentOcrResult,
  DocumentAttachment,
  DocumentDetail,
  DraftInput,
  Lookup,
  OcrAttachmentSummary,
} from '@/features/documents/types.ts'
import {
  isOcrSupportedMime,
  isPreviewableMime,
  MAX_ATTACHMENT_BYTES,
  resolveAttachmentMime,
} from '@/features/documents/api/attachmentsApi.ts'
import { documentStore, type MockDocument } from '@/mocks/documents.ts'
import {
  incomingDeadlineInput,
  isIncomingOverdue,
} from '@/features/documents/incomingDeadline.ts'
import { canViewDocument } from '@/features/documents/permissions.ts'
import { isProcessingDeadline } from '@/mocks/incomingDocumentHandlers.ts'
import { dossierStore } from '@/mocks/dossierHandlers.ts'

const SAMPLE_PDF_DATA_URL =
  'data:application/pdf;base64,JVBERi0xLjQKMSAwIG9iajw8Pj5lbmRvYmoKdHJhaWxlcjw8Pj4KJSVFT0Y='
const SAMPLE_IMAGE_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='

type UploadedFileLike = {
  name?: string
  size: number
  type?: string
  arrayBuffer: () => Promise<ArrayBuffer>
}

function bytesToDataUrl(buffer: ArrayBuffer, mimeType: string): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  }
  return `data:${mimeType};base64,${btoa(binary)}`
}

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
const visible = (u: Actor, d: DocumentDetail) =>
  canViewDocument(
    { id: String(u.id), departmentId: String(u.departmentId), roles: [u.role] },
    d,
  )
const editable = (u: Actor, d: DocumentDetail) =>
  visible(u, d) && (u.role !== 'EMPLOYEE' || u.id === d.createdBy)

function withDossier(doc: DocumentDetail): DocumentDetail {
  const dossier = doc.dossierId
    ? dossierStore.dossiers.find((d) => d.id === doc.dossierId)
    : undefined
  return {
    ...doc,
    dossierId: doc.dossierId ?? null,
    dossier: dossier
      ? {
          id: dossier.id,
          code: dossier.code,
          name: dossier.name,
          year: dossier.year,
          closed: dossier.closed,
        }
      : null,
  }
}

export function createDocumentHandlers(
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
  function authorizeAttachmentWrite(request: Request, id: string) {
    const checked = authorize(request, id)
    if (checked instanceof Response) return checked
    if (!editable(checked.user, checked.doc))
      return failure(403, 'You do not have permission to manage attachments.')
    if (checked.doc.status !== 'DRAFT')
      return failure(
        409,
        'Attachments can only be changed while the document is in DRAFT status.',
      )
    return checked
  }
  function findAttachment(docId: number, rawAttachmentId: string) {
    const list = documentStore.attachments.get(docId) ?? []
    const attachmentId = Number(rawAttachmentId)
    const target = Number.isSafeInteger(attachmentId)
      ? list.find((item) => item.id === attachmentId)
      : undefined
    return { list, target }
  }
  function validate(
    body: Record<string, unknown>,
    user: Actor,
    old?: DocumentDetail,
  ) {
    const errors: Record<string, string> = {}
    if (
      !['INCOMING', 'OUTGOING', 'INTERNAL'].includes(String(body.direction)) ||
      (old && body.direction !== old.direction)
    )
      errors.direction = 'Choose a valid direction.'
    const summary = typeof body.summary === 'string' ? body.summary.trim() : ''
    const summaryLimit = body.direction === 'INCOMING' ? 1000 : 2000
    if (!summary || summary.length > summaryLimit)
      errors.summary = `Enter a summary of 1–${summaryLimit} characters.`
    const c = catalogs()
    const fields = [
      [
        'documentTypeId',
        'documentType',
        c.categories.filter((x) => x.type === 'DOC_TYPE'),
      ],
      [
        'urgencyId',
        'urgency',
        c.categories.filter((x) => x.type === 'URGENCY'),
      ],
      [
        'confidentialityId',
        'confidentiality',
        c.categories.filter((x) => x.type === 'CONFIDENTIALITY'),
      ],
      ['issuingOrganizationId', 'issuingOrganization', c.organizations],
      ['departmentId', 'department', c.departments],
    ] as const
    const lookups = {} as DocumentDetail['lookups']
    for (const [field, key, options] of fields) {
      const option = options.find((x) => x.id === body[field])
      if (!option || (!option.isActive && old?.[field] !== option.id))
        errors[field] = 'Choose an active option.'
      else
        lookups[key] = {
          id: option.id,
          name: option.name,
          isActive: option.isActive,
        }
    }
    if (Object.keys(errors).length)
      return failure(422, 'Check the fields below.', errors)
    if (
      user.role !== 'ADMIN' &&
      body.departmentId !== (old?.departmentId ?? user.departmentId)
    )
      return failure(403, 'You cannot change the responsible department.')
    const rawDossierId = body.dossierId
    if (
      rawDossierId !== undefined &&
      rawDossierId !== null &&
      (typeof rawDossierId !== 'number' ||
        !Number.isSafeInteger(rawDossierId) ||
        rawDossierId <= 0)
    )
      return failure(400, 'Selected record is invalid.')
    const nextDossierId =
      rawDossierId === undefined || rawDossierId === null ? null : rawDossierId
    const prevDossierId = old?.dossierId ?? null
    if (nextDossierId !== prevDossierId && prevDossierId !== null) {
      const prevDossier = dossierStore.dossiers.find(
        (d) => d.id === prevDossierId,
      )
      if (prevDossier?.closed)
        return failure(
          409,
          'Cannot move or detach a document from a closed record.',
        )
    }
    if (nextDossierId !== null) {
      const nextDossier = dossierStore.dossiers.find(
        (d) => d.id === nextDossierId,
      )
      if (!nextDossier) return failure(400, 'Selected record does not exist.')
      if (nextDossier.departmentId !== lookups.department.id)
        return failure(
          403,
          'Selected record belongs to a different department.',
        )
      if (nextDossierId !== prevDossierId && nextDossier.closed)
        return failure(409, 'Cannot attach document to a closed record.')
    }
    return {
      direction: body.direction as DraftInput['direction'],
      summary,
      documentTypeId: lookups.documentType.id,
      urgencyId: lookups.urgency.id,
      confidentialityId: lookups.confidentiality.id,
      issuingOrganizationId: lookups.issuingOrganization.id,
      departmentId: lookups.department.id,
      dossierId: nextDossierId,
      documentTypeName: lookups.documentType.name,
      issuingOrganizationName: lookups.issuingOrganization.name,
      departmentName: lookups.department.name,
      lookups,
    }
  }
  function createDraft(body: Record<string, unknown>, user: Actor) {
    const fields = validate(body, user)
    if (fields instanceof Response) return fields
    const now = new Date().toISOString()
    const doc: MockDocument = {
      ...fields,
      id: documentStore.nextId++,
      createdBy: user.id,
      assigneeIds: [],
      status: 'DRAFT',
      version: 1,
      createdAt: now,
      updatedAt: now,
    }
    documentStore.documents.push(doc)
    documentStore.histories.set(doc.id, [
      {
        id: 1,
        fromStatus: null,
        toStatus: 'DRAFT',
        actorName: `User ${user.id}`,
        occurredAt: now,
      },
    ])
    return doc
  }
  function filterDocuments(user: Actor, q: URLSearchParams) {
    const typeId = q.get('docTypeId')
    if (typeId !== null) q.set('documentTypeId', typeId)
    const direction = q.get('direction'),
      sort = q.get('sort') ?? 'newest',
      keyword = q.get('keyword')?.trim().toLowerCase() ?? ''
    if (
      (direction !== null &&
        !['INCOMING', 'OUTGOING', 'INTERNAL'].includes(direction)) ||
      !['newest', 'oldest'].includes(sort) ||
      ['departmentId', 'documentTypeId'].some(
        (k) =>
          q.has(k) &&
          (!Number.isSafeInteger(Number(q.get(k))) || Number(q.get(k)) <= 0),
      )
    )
      return { error: failure(400, 'Invalid document query.') }
    const matchesFields = (d: DocumentDetail) =>
      [d.summary, d.documentNumber, d.incoming?.originalNumber].some((value) =>
        value?.toLowerCase().includes(keyword),
      )
    const ocrMatch = (d: DocumentDetail) =>
      (documentStore.attachments.get(d.id) ?? [])
        .filter((att) => att.isCurrent && att.ocrStatus === 'DONE')
        .map((att) => documentStore.ocrTexts.get(att.id) ?? '')
        .find((text) => text.toLowerCase().includes(keyword))
    const order = sort === 'oldest' ? 1 : -1
    const rows = documentStore.documents
      .filter(
        (d) =>
          visible(user, d) &&
          (!direction || d.direction === direction) &&
          (!q.get('status') ||
            d.status === q.get('status') ||
            (q.get('status') === 'PENDING_PUBLICATION' &&
              ['PENDING_APPROVAL', 'READY_TO_PUBLISH'].includes(d.status))) &&
          (direction !== 'INCOMING' ||
            q.get('overdueOnly') !== 'true' ||
            isIncomingOverdue(d)) &&
          (!q.get('departmentId') ||
            d.departmentId === Number(q.get('departmentId'))) &&
          (!q.get('documentTypeId') ||
            d.documentTypeId === Number(q.get('documentTypeId'))) &&
          (!keyword || matchesFields(d) || ocrMatch(d) !== undefined),
      )
      .sort(
        (a, b) =>
          order *
          (Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id - b.id),
      )
    return { rows, keyword, matchesFields, ocrMatch }
  }
  return [
    ...createTemplateHandlers(
      base,
      getUser,
      () => catalogs().categories,
      readTemplateParts,
      createDraft,
    ),
    http.get(`${base}/documents`, ({ request }) => {
      const user = getUser(request)
      if (!user) return failure(401, 'Please log in again.')
      const q = new URL(request.url).searchParams
      const page = Number(q.get('page') ?? 0)
      const size = Number(q.get('size') ?? 10)
      if (
        !Number.isSafeInteger(page) ||
        page < 0 ||
        ![10, 20, 50].includes(size)
      )
        return failure(400, 'Invalid document query.')
      const filtered = filterDocuments(user, q)
      if ('error' in filtered) return filtered.error
      const { rows, keyword, matchesFields, ocrMatch } = filtered
      return HttpResponse.json({
        content: rows.slice(page * size, (page + 1) * size).map((d) => {
          if (!keyword || matchesFields(d)) return d
          const text = ocrMatch(d)!
          const at = text.toLowerCase().indexOf(keyword)
          return {
            ...d,
            ocrSnippet: text.slice(
              Math.max(0, at - 40),
              at + keyword.length + 40,
            ),
          }
        }),
        totalElements: rows.length,
        totalPages: Math.ceil(rows.length / size),
        page,
        size,
      })
    }),
    http.get(`${base}/documents/export`, ({ request }) => {
      const user = getUser(request)
      if (!user) return failure(401, 'Please log in again.')
      const q = new URL(request.url).searchParams
      const format = q.get('format')?.trim().toLowerCase()
      if (format !== 'xlsx' && format !== 'pdf') {
        return failure(400, 'Unsupported export format. Allowed: xlsx, pdf')
      }
      const filtered = filterDocuments(user, q)
      if ('error' in filtered) return filtered.error
      if (filtered.rows.length > 5000) {
        return failure(
          400,
          'Export exceeds the 5,000-row limit. Please narrow your filters and try again.',
        )
      }
      const bytes =
        format === 'xlsx'
          ? new Uint8Array([0x50, 0x4b, 0x03, 0x04])
          : new TextEncoder().encode('%PDF-1.4\n%%EOF')
      const contentType =
        format === 'xlsx'
          ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          : 'application/pdf'
      return new HttpResponse(bytes, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Content-Disposition': `attachment; filename="danh-sach-van-ban.${format}"`,
        },
      })
    }),
    http.get(`${base}/documents/ocr-attachments`, ({ request }) => {
      const user = getUser(request)
      if (!user) return failure(401, 'Please log in again.')
      const q = new URL(request.url).searchParams
      const rawStatus = q.get('status')?.trim() || ''
      if (
        rawStatus &&
        !['NOT_RUN', 'PENDING', 'DONE', 'FAILED'].includes(rawStatus)
      ) {
        return failure(400, 'Invalid OCR status filter.')
      }
      const page = Number(q.get('page') ?? 0)
      const size = Number(q.get('size') ?? 20)
      if (
        !Number.isSafeInteger(page) ||
        page < 0 ||
        !Number.isSafeInteger(size) ||
        size < 1 ||
        size > 100
      ) {
        return failure(400, 'Invalid pagination.')
      }
      const keyword = q.get('keyword')?.trim().toLowerCase() ?? ''
      const rows: OcrAttachmentSummary[] = []
      for (const doc of documentStore.documents) {
        if (!visible(user, doc)) continue
        for (const att of documentStore.attachments.get(doc.id) ?? []) {
          if (!att.isCurrent || !isOcrSupportedMime(att.mimeType)) continue
          const ocrStatus = att.ocrStatus ?? null
          if (rawStatus === 'NOT_RUN' && ocrStatus !== null) continue
          if (rawStatus && rawStatus !== 'NOT_RUN' && ocrStatus !== rawStatus)
            continue
          const ocrText = documentStore.ocrTexts.get(att.id) ?? ''
          if (keyword) {
            const match =
              att.fileName.toLowerCase().includes(keyword) ||
              ocrText.toLowerCase().includes(keyword) ||
              doc.summary.toLowerCase().includes(keyword) ||
              (doc.documentNumber ?? '').toLowerCase().includes(keyword) ||
              (doc.incoming?.originalNumber ?? '')
                .toLowerCase()
                .includes(keyword)
            if (!match) continue
          }
          rows.push({
            attachmentId: att.id,
            documentId: doc.id,
            documentSummary: doc.summary,
            documentDirection: doc.direction,
            documentStatus: doc.status,
            fileName: att.fileName,
            mimeType: att.mimeType,
            fileSize: att.fileSize,
            versionNo: att.versionNo,
            ocrStatus,
            ocrError: att.ocrError ?? null,
            hasOcrText: Boolean(ocrText.trim()),
            uploadedAt: att.uploadedAt,
            ocrUpdatedAt: att.ocrUpdatedAt ?? null,
          })
        }
      }
      rows.sort((a, b) => b.attachmentId - a.attachmentId)
      return HttpResponse.json({
        content: rows.slice(page * size, (page + 1) * size),
        totalElements: rows.length,
        totalPages: Math.ceil(rows.length / size),
        page,
        size,
      })
    }),
    http.get(`${base}/documents/:id`, ({ request, params }) => {
      const checked = authorize(request, String(params.id))
      if (checked instanceof Response) return checked
      const c = catalogs()
      const lookups = { ...checked.doc.lookups }
      for (const key of Object.keys(
        lookups,
      ) as (keyof DocumentDetail['lookups'])[]) {
        const options =
          key === 'department'
            ? c.departments
            : key === 'issuingOrganization'
              ? c.organizations
              : c.categories
        const current = options.find((option) => option.id === lookups[key].id)
        lookups[key] = current
          ? { id: current.id, name: current.name, isActive: current.isActive }
          : { ...lookups[key], isActive: false }
      }
      return HttpResponse.json(withDossier({ ...checked.doc, lookups }))
    }),
    http.get(`${base}/documents/:id/participants`, () => HttpResponse.json([])),
    http.post(`${base}/documents/incoming/register`, async ({ request }) => {
      const user = getUser(request)
      if (!user) return failure(401, 'Please log in again.')
      if (user.role !== 'MANAGER' || !user.departmentId)
        return failure(
          403,
          'Only the responsible department Manager can register incoming documents.',
        )

      const form = await request
        .clone()
        .formData()
        .catch(() => null)
      const rawRegistration = form?.get('registration')
      const fallback = form
        ? null
        : await parseMultipartFile(request.clone(), 'registration')
      let registration: Record<string, unknown>
      try {
        const value: unknown = JSON.parse(
          typeof rawRegistration === 'string'
            ? rawRegistration
            : fallback
              ? new TextDecoder().decode(await fallback.arrayBuffer())
              : '',
        )
        if (!value || typeof value !== 'object' || Array.isArray(value))
          return failure(400, 'Invalid registration.')
        registration = value as Record<string, unknown>
      } catch {
        return failure(400, 'Invalid registration.')
      }
      const originalNumber =
        typeof registration.originalNumber === 'string'
          ? registration.originalNumber.trim()
          : ''
      const receivedDate = String(registration.receivedDate ?? '')
      const dueAt = registration.dueAt
      const errors: Record<string, string> = {}
      if (!originalNumber || originalNumber.length > 120)
        errors.originalNumber = 'Enter an original document number.'
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(receivedDate) ||
        !Number.isFinite(Date.parse(receivedDate)) ||
        new Date(receivedDate).toISOString().slice(0, 10) !== receivedDate
      )
        errors.receivedDate = 'Enter a valid received date.'
      if (
        !isProcessingDeadline(dueAt) ||
        incomingDeadlineInput(dueAt).slice(0, 10) < receivedDate
      )
        errors.dueAt = 'Choose a valid deadline on or after receipt.'
      if (Object.keys(errors).length || typeof dueAt !== 'string')
        return failure(422, 'Check the fields below.', errors)

      const fields = validate(
        {
          direction: 'INCOMING',
          departmentId: user.departmentId,
          summary: registration.summary,
          documentTypeId: registration.documentTypeId,
          urgencyId: registration.urgencyId,
          confidentialityId: registration.confidentialityId,
          issuingOrganizationId: registration.sendingOrganizationId,
        },
        user,
      )
      if (fields instanceof Response) return fields
      const file =
        form?.get('file') ?? (await parseMultipartFile(request.clone()))
      const uploaded =
        file && typeof file !== 'string'
          ? await readUploadedAttachment(request, file)
          : null
      if (uploaded instanceof Response) return uploaded
      const now = new Date().toISOString()
      const doc: MockDocument = {
        ...fields,
        id: documentStore.nextId++,
        createdBy: user.id,
        assigneeIds: [],
        status: 'NEW',
        version: 1,
        createdAt: now,
        updatedAt: now,
        incoming: {
          originalNumber,
          receivedDate,
          dueAt,
          registeredBy: user.username,
        },
      }
      if (uploaded) {
        const id = documentStore.nextAttachmentId++
        documentStore.attachments.set(doc.id, [
          {
            id,
            documentId: doc.id,
            fileGroupId: `group-${id}`,
            fileName: uploaded.fileName,
            mimeType: uploaded.mimeType,
            fileSize: uploaded.fileSize,
            versionNo: 1,
            isCurrent: true,
            uploadedBy: user.id,
            uploadedAt: now,
            ocrStatus: null,
            ocrError: null,
            ocrUpdatedAt: null,
            hasOcrText: false,
          },
        ])
        documentStore.attachmentDataUrls.set(id, uploaded.dataUrl)
      }
      documentStore.documents.push(doc)
      documentStore.histories.set(doc.id, [
        {
          id: 1,
          fromStatus: null,
          toStatus: 'NEW',
          actorName: user.username,
          occurredAt: now,
          incomingAction: 'register',
          dueAt,
        },
      ])
      return HttpResponse.json(doc, { status: 201 })
    }),
    http.post(`${base}/documents`, async ({ request }) => {
      const user = getUser(request)
      if (!user) return failure(401, 'Please log in again.')
      if (!['ADMIN', 'MANAGER', 'EMPLOYEE'].includes(user.role))
        return failure(403, 'Forbidden.')
      const body = await request.json().catch(() => null)
      if (!body || typeof body !== 'object' || Array.isArray(body))
        return failure(400, 'Invalid request.')
      const doc = createDraft(body as Record<string, unknown>, user)
      if (doc instanceof Response) return doc
      return HttpResponse.json(withDossier(doc), { status: 201 })
    }),
    http.put(`${base}/documents/:id`, async ({ request, params }) => {
      const checked = authorize(request, String(params.id))
      if (checked instanceof Response) return checked
      const { user, doc } = checked
      if (!editable(user, doc))
        return failure(403, 'You cannot edit this document.')
      const body = (await request.json().catch(() => null)) as Record<
        string,
        unknown
      > | null
      if (!body || typeof body !== 'object' || Array.isArray(body))
        return failure(400, 'Invalid request.')
      if (doc.status !== 'DRAFT' || body.version !== doc.version)
        return failure(409, 'The document changed. Reload before continuing.')
      const fields = validate(body, user, doc)
      if (fields instanceof Response) return fields
      Object.assign(doc, fields, {
        version: doc.version + 1,
        updatedAt: new Date().toISOString(),
      })
      return HttpResponse.json(withDossier(doc))
    }),
    http.delete(`${base}/documents/:id`, ({ request, params }) => {
      const checked = authorize(request, String(params.id))
      if (checked instanceof Response) return checked
      const { user, doc } = checked
      if (!editable(user, doc))
        return failure(403, 'You cannot delete this document.')
      if (
        doc.status !== 'DRAFT' ||
        Number(new URL(request.url).searchParams.get('version')) !== doc.version
      )
        return failure(409, 'The document changed. Reload before continuing.')
      documentStore.documents = documentStore.documents.filter(
        (d) => d.id !== doc.id,
      )
      documentStore.histories.delete(doc.id)
      documentStore.attachments.delete(doc.id)
      return new HttpResponse(null, { status: 204 })
    }),
    http.get(`${base}/documents/:id/history`, ({ request, params }) => {
      const checked = authorize(request, String(params.id))
      return checked instanceof Response
        ? checked
        : HttpResponse.json(documentStore.histories.get(checked.doc.id) ?? [])
    }),
    http.get(`${base}/documents/:id/attachments`, ({ request, params }) => {
      const checked = authorize(request, String(params.id))
      if (checked instanceof Response) return checked
      const current = (
        documentStore.attachments.get(checked.doc.id) ?? []
      ).filter((item) => item.isCurrent)
      return HttpResponse.json(current)
    }),
    http.get(
      `${base}/documents/:id/attachments/:attachmentId/versions`,
      ({ request, params }) => {
        const checked = authorize(request, String(params.id))
        if (checked instanceof Response) return checked
        const { list, target } = findAttachment(
          checked.doc.id,
          String(params.attachmentId),
        )
        if (!target) return failure(404, 'Attachment not found.')
        return HttpResponse.json(
          list
            .filter((item) => item.fileGroupId === target.fileGroupId)
            .sort((a, b) => b.versionNo - a.versionNo),
        )
      },
    ),
    http.post(
      `${base}/documents/:id/attachments`,
      async ({ request, params }) => {
        const checked = authorizeAttachmentWrite(request, String(params.id))
        if (checked instanceof Response) return checked
        const uploaded = await readUploadedAttachment(request)
        if (uploaded instanceof Response) return uploaded
        const id = documentStore.nextAttachmentId++
        const created: DocumentAttachment = {
          id,
          documentId: checked.doc.id,
          fileGroupId: `group-${id}`,
          fileName: uploaded.fileName,
          mimeType: uploaded.mimeType,
          fileSize: uploaded.fileSize,
          versionNo: 1,
          isCurrent: true,
          uploadedBy: checked.user.id,
          uploadedAt: new Date().toISOString(),
          ocrStatus: null,
          ocrError: null,
          ocrUpdatedAt: null,
          hasOcrText: false,
        }
        const list = documentStore.attachments.get(checked.doc.id) ?? []
        list.push(created)
        documentStore.attachments.set(checked.doc.id, list)
        documentStore.attachmentDataUrls.set(id, uploaded.dataUrl)
        return HttpResponse.json(created, { status: 201 })
      },
    ),
    http.post(
      `${base}/documents/:id/attachments/:attachmentId/replace`,
      async ({ request, params }) => {
        const checked = authorizeAttachmentWrite(request, String(params.id))
        if (checked instanceof Response) return checked
        const { list, target } = findAttachment(
          checked.doc.id,
          String(params.attachmentId),
        )
        if (!target) return failure(404, 'Attachment not found.')
        const uploaded = await readUploadedAttachment(request)
        if (uploaded instanceof Response) return uploaded
        let maxVersion = 0
        for (const item of list) {
          if (item.fileGroupId === target.fileGroupId) {
            maxVersion = Math.max(maxVersion, item.versionNo)
            item.isCurrent = false
          }
        }
        const id = documentStore.nextAttachmentId++
        const created: DocumentAttachment = {
          id,
          documentId: checked.doc.id,
          fileGroupId: target.fileGroupId,
          fileName: uploaded.fileName,
          mimeType: uploaded.mimeType,
          fileSize: uploaded.fileSize,
          versionNo: maxVersion + 1,
          isCurrent: true,
          uploadedBy: checked.user.id,
          uploadedAt: new Date().toISOString(),
          ocrStatus: null,
          ocrError: null,
          ocrUpdatedAt: null,
          hasOcrText: false,
        }
        list.push(created)
        documentStore.attachments.set(checked.doc.id, list)
        documentStore.attachmentDataUrls.set(id, uploaded.dataUrl)
        return HttpResponse.json(created, { status: 201 })
      },
    ),
    http.delete(
      `${base}/documents/:id/attachments/:attachmentId`,
      ({ request, params }) => {
        const checked = authorizeAttachmentWrite(request, String(params.id))
        if (checked instanceof Response) return checked
        const { list, target } = findAttachment(
          checked.doc.id,
          String(params.attachmentId),
        )
        if (!target) return failure(404, 'Attachment not found.')
        documentStore.attachments.set(
          checked.doc.id,
          list.filter((item) => {
            if (item.fileGroupId === target.fileGroupId) {
              documentStore.attachmentDataUrls.delete(item.id)
              return false
            }
            return true
          }),
        )
        return new HttpResponse(null, { status: 204 })
      },
    ),
    http.get(
      `${base}/documents/:id/attachments/:attachmentId/url`,
      ({ request, params }) => {
        const checked = authorize(request, String(params.id))
        if (checked instanceof Response) return checked
        const { target } = findAttachment(
          checked.doc.id,
          String(params.attachmentId),
        )
        if (!target) return failure(404, 'Attachment not found.')
        const rawDisposition =
          new URL(request.url).searchParams.get('disposition') ?? 'inline'
        if (rawDisposition !== 'inline' && rawDisposition !== 'attachment') {
          return failure(400, 'Invalid disposition.')
        }
        const disposition =
          rawDisposition === 'inline' && !isPreviewableMime(target.mimeType)
            ? 'attachment'
            : rawDisposition
        const url =
          documentStore.attachmentDataUrls.get(target.id) ??
          (target.mimeType === 'application/pdf'
            ? SAMPLE_PDF_DATA_URL
            : target.mimeType.startsWith('image/')
              ? SAMPLE_IMAGE_DATA_URL
              : `data:${target.mimeType};charset=utf-8,attachment-${target.id}`)
        const expiresInSeconds = 300
        return HttpResponse.json({
          url,
          expiresAt: new Date(
            Date.now() + expiresInSeconds * 1000,
          ).toISOString(),
          expiresInSeconds,
          disposition,
        })
      },
    ),
    http.post(
      `${base}/documents/:id/attachments/:attachmentId/ocr`,
      ({ request, params }) => {
        const checked = authorize(request, String(params.id))
        if (checked instanceof Response) return checked
        const { target } = findAttachment(
          checked.doc.id,
          String(params.attachmentId),
        )
        if (!target) return failure(404, 'Attachment not found.')
        if (!target.isCurrent)
          return failure(
            409,
            'OCR can only be run on the current attachment version.',
          )
        if (!isOcrSupportedMime(target.mimeType))
          return failure(
            415,
            'OCR is only supported for PDF, PNG, JPEG, and WEBP attachments.',
          )
        if (target.fileSize > MAX_ATTACHMENT_BYTES)
          return failure(413, 'File exceeds maximum OCR size limit.')
        if (target.ocrStatus === 'PENDING')
          return failure(409, 'OCR is already running for this attachment.')

        const now = new Date().toISOString()
        target.ocrStatus = 'PENDING'
        target.ocrError = null
        target.ocrUpdatedAt = now

        const timer = setTimeout(() => {
          documentStore.ocrTimers.delete(timer)
          if (target.ocrStatus !== 'PENDING' || target.ocrUpdatedAt !== now)
            return
          const doneAt = new Date().toISOString()
          if (/corrupt|fail/i.test(target.fileName)) {
            target.ocrStatus = 'FAILED'
            target.ocrError = 'Failed to extract text from corrupted scan.'
            target.ocrUpdatedAt = doneAt
          } else {
            const text = `Extracted OCR text from ${target.fileName} (${checked.doc.summary}).`
            documentStore.ocrTexts.set(target.id, text)
            target.ocrStatus = 'DONE'
            target.ocrError = null
            target.ocrUpdatedAt = doneAt
            target.hasOcrText = true
          }
        }, 120)
        documentStore.ocrTimers.add(timer)

        const payload: AttachmentOcrResult = {
          attachmentId: target.id,
          documentId: checked.doc.id,
          fileName: target.fileName,
          mimeType: target.mimeType,
          fileSize: target.fileSize,
          ocrStatus: target.ocrStatus,
          ocrText: documentStore.ocrTexts.get(target.id) ?? null,
          ocrError: target.ocrError ?? null,
          ocrUpdatedAt: target.ocrUpdatedAt ?? null,
          ocrQueuedAt: now,
        }
        return HttpResponse.json(payload, { status: 202 })
      },
    ),
    http.get(`${base}/documents/:id/attachments/:attachmentId/images`, () =>
      HttpResponse.json([]),
    ),
    http.get(
      `${base}/documents/:id/attachments/:attachmentId/ocr`,
      ({ request, params }) => {
        const checked = authorize(request, String(params.id))
        if (checked instanceof Response) return checked
        const { target } = findAttachment(
          checked.doc.id,
          String(params.attachmentId),
        )
        if (!target) return failure(404, 'Attachment not found.')
        const payload: AttachmentOcrResult = {
          attachmentId: target.id,
          documentId: checked.doc.id,
          fileName: target.fileName,
          mimeType: target.mimeType,
          fileSize: target.fileSize,
          ocrStatus: target.ocrStatus ?? null,
          ocrText: documentStore.ocrTexts.get(target.id) ?? null,
          ocrError: target.ocrError ?? null,
          ocrUpdatedAt: target.ocrUpdatedAt ?? null,
          ocrQueuedAt: target.ocrUpdatedAt ?? null,
        }
        return HttpResponse.json(payload)
      },
    ),
  ]
}

async function parseMultipartFile(
  request: Request,
  fieldName = 'file',
): Promise<UploadedFileLike | null> {
  const contentType = request.headers.get('content-type') ?? ''
  const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType)
  if (!match) return null
  const boundary = match[1] || match[2]
  const bytes = new Uint8Array(await request.arrayBuffer())
  const raw = new TextDecoder('latin1').decode(bytes)
  const marker = `--${boundary}`
  let pos = raw.indexOf(marker)
  while (pos !== -1) {
    pos += marker.length
    if (raw.startsWith('--', pos)) break
    if (raw.startsWith('\r\n', pos)) pos += 2
    const headerEnd = raw.indexOf('\r\n\r\n', pos)
    if (headerEnd === -1) break
    const headerText = new TextDecoder('utf-8').decode(
      bytes.subarray(pos, headerEnd),
    )
    const bodyStart = headerEnd + 4
    const nextBoundary = raw.indexOf(`\r\n${marker}`, bodyStart)
    if (nextBoundary === -1) break
    const nameMatch = /\bname="([^"]+)"/i.exec(headerText)
    if (nameMatch?.[1] === fieldName) {
      const fileMatch = /\bfilename="([^"]*)"/i.exec(headerText)
      const typeMatch = /^content-type:\s*([^\r\n;]+)/im.exec(headerText)
      const slice = bytes.slice(bodyStart, nextBoundary)
      return {
        name: fileMatch?.[1] ?? 'attachment',
        size: slice.byteLength,
        type: typeMatch?.[1]?.trim() ?? '',
        arrayBuffer: async () => slice.buffer,
      }
    }
    pos = nextBoundary + 2
  }
  return null
}

async function readUploadedAttachment(
  request: Request,
  entry?: UploadedFileLike,
) {
  let file = entry ?? null
  try {
    if (!file) {
      const formData = await request.clone().formData()
      const entry = formData.get('file')
      if (entry && typeof entry !== 'string') file = entry
    }
  } catch {
    file = await parseMultipartFile(request, 'file')
  }
  if (!file) {
    return failure(400, 'File is required.')
  }
  if (file.size <= 0) {
    return failure(400, 'File must not be empty.')
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return failure(413, 'File exceeds the 10 MB limit.')
  }
  const fileName = file.name || 'attachment'
  const mimeType = resolveAttachmentMime(fileName, file.type ?? '')
  if (!mimeType) {
    return failure(
      415,
      'Unsupported file type. Allowed: PDF, PNG, JPG, WEBP, DOCX, XLSX.',
    )
  }
  const buffer = await file.arrayBuffer()
  return {
    fileName,
    mimeType,
    fileSize: file.size,
    dataUrl: bytesToDataUrl(buffer, mimeType),
  }
}

async function readTemplateParts(request: Request) {
  const data = await request
    .clone()
    .formData()
    .catch(() => null)
  const part = data
    ? null
    : await parseMultipartFile(request.clone(), 'template')
  const json = part
    ? new TextDecoder().decode(await part.arrayBuffer())
    : data?.get('template')
  const file = data
    ? data.get('file')
    : await parseMultipartFile(request.clone())
  const upload =
    typeof file === 'string'
      ? failure(400, 'Invalid attachment.')
      : file
        ? await readUploadedAttachment(request, file)
        : undefined
  return { json, upload }
}
