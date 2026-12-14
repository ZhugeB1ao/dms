import { http, HttpResponse } from 'msw'
import type {
  DocumentTemplate,
  TemplateInput,
} from '@/features/documents/api/templatesApi.ts'
import type { MockAccount } from './handlers.ts'
import type { MockDocument } from './documents.ts'
import { documentStore } from './documents.ts'

type AttachmentCopy = {
  fileName: string
  fileSize: number
  mimeType: string
  dataUrl: string
}
type StoredTemplate = { item: DocumentTemplate; file?: AttachmentCopy }
const templates = new Map<number, StoredTemplate>()
export function resetTemplates() {
  templates.clear()
}

const fail = (status: number, message: string) =>
  HttpResponse.json({ message }, { status })
const missing = () => fail(404, 'Template not found.')
const unauthorized = () => fail(401, 'Please log in again.')

export function createTemplateHandlers(
  base: string,
  getUser: (
    request: Request,
  ) => Pick<MockAccount, 'id' | 'username' | 'role' | 'departmentId'> | null,
  categories: () => { id: number; type: string; isActive: boolean }[],
  readParts: (request: Request) => Promise<{
    json: FormDataEntryValue | null | undefined
    upload?: AttachmentCopy | Response
  }>,
  createDraft: (
    fields: Record<string, unknown>,
    user: Pick<MockAccount, 'id' | 'username' | 'role' | 'departmentId'>,
  ) => MockDocument | Response,
) {
  const path = base + '/documents/templates'
  function valid(input: TemplateInput) {
    const active = (id: number, type: string) =>
      categories().some((c) => c.id === id && c.type === type && c.isActive)
    return (
      input &&
      typeof input.name === 'string' &&
      input.name.trim() &&
      input.name.length <= 255 &&
      typeof input.summary === 'string' &&
      input.summary.trim() &&
      input.summary.length <= 2000 &&
      (input.direction === 'INTERNAL' || input.direction === 'OUTGOING') &&
      active(input.docTypeId, 'DOC_TYPE') &&
      active(input.urgencyId, 'URGENCY') &&
      active(input.confidentialityId, 'CONFIDENTIALITY')
    )
  }
  async function save(request: Request, id?: number) {
    const user = getUser(request)
    if (!user) return unauthorized()
    if (user.role !== 'ADMIN')
      return fail(403, 'Only administrators can manage templates.')
    const previous = id === undefined ? undefined : templates.get(id)
    if (id !== undefined && !previous) return missing()
    const parts = await readParts(request).catch(() => null)
    if (!parts) return fail(503, 'Unable to read the template file.')
    if (parts.upload instanceof Response) return parts.upload
    let input: TemplateInput
    try {
      input = JSON.parse(String(parts.json))
    } catch {
      return fail(400, 'Invalid template.')
    }
    if (!valid(input))
      return fail(400, 'Check the template fields and active categories.')
    const stored = parts.upload ?? previous?.file
    if (request.signal.aborted || getUser(request)?.id !== user.id)
      return unauthorized()
    if (id !== undefined && templates.get(id) !== previous)
      return fail(409, 'The template changed. Reload and try again.')
    const item: DocumentTemplate = {
      id: id ?? templates.size + 1,
      active: previous?.item.active ?? true,
      name: input.name.trim(),
      summary: input.summary.trim(),
      direction: input.direction,
      docTypeId: input.docTypeId,
      urgencyId: input.urgencyId,
      confidentialityId: input.confidentialityId,
      fileName: stored?.fileName ?? null,
    }
    templates.set(item.id, { item, file: stored })
    return HttpResponse.json(item, { status: previous ? 200 : 201 })
  }
  return [
    http.get(path, ({ request }) => {
      const user = getUser(request)
      if (!user) return unauthorized()
      const all =
        user.role === 'ADMIN' &&
        new URL(request.url).searchParams.get('includeInactive') === 'true'
      const groups = new Map<number, DocumentTemplate[]>()
      for (const { item } of [...templates.values()].sort(
        (a, b) =>
          a.item.docTypeId - b.item.docTypeId ||
          a.item.name.localeCompare(b.item.name),
      )) {
        if (!all && !item.active) continue
        const group = groups.get(item.docTypeId) ?? []
        group.push(item)
        groups.set(item.docTypeId, group)
      }
      return HttpResponse.json(
        Array.from(groups, ([docTypeId, templates]) => ({
          docTypeId,
          templates,
        })),
      )
    }),
    http.post(path, ({ request }) => save(request)),
    http.put(path + '/:id', ({ request, params }) =>
      save(request, Number(params.id)),
    ),
    http.patch(path + '/:id/status', async ({ request, params }) => {
      const input = (await request.json().catch(() => null)) as {
        active?: boolean
      } | null
      const user = getUser(request)
      if (!user) return unauthorized()
      if (user.role !== 'ADMIN')
        return fail(403, 'Only administrators can manage templates.')
      const current = templates.get(Number(params.id))
      if (!current) return missing()
      if (typeof input?.active !== 'boolean')
        return fail(400, 'Invalid status.')
      const item = { ...current.item, active: input.active }
      templates.set(item.id, { ...current, item })
      return HttpResponse.json(item)
    }),
    http.post(path + '/:id/drafts', ({ request, params }) => {
      const user = getUser(request)
      if (!user) return unauthorized()
      const stored = templates.get(Number(params.id))
      if (!stored) return missing()
      const { item, file } = stored
      if (!item.active) return fail(409, 'Template is no longer in use.')
      const doc = createDraft(
        {
          ...item,
          documentTypeId: item.docTypeId,
          departmentId: user.departmentId,
          issuingOrganizationId: 1,
        },
        user,
      )
      if (doc instanceof Response) return doc
      if (file) {
        const id = documentStore.nextAttachmentId++
        documentStore.attachments.set(doc.id, [
          {
            id,
            documentId: doc.id,
            fileGroupId: 'group-' + id,
            fileName: file.fileName,
            mimeType: file.mimeType,
            fileSize: file.fileSize,
            versionNo: 1,
            isCurrent: true,
            uploadedBy: user.id,
            uploadedAt: doc.createdAt,
            ocrStatus: null,
            hasOcrText: false,
          },
        ])
        documentStore.attachmentDataUrls.set(id, file.dataUrl)
      }
      return HttpResponse.json(doc, { status: 201 })
    }),
  ]
}
