import { http, HttpResponse } from 'msw'
import type { Lookup } from '@/features/documents/types.ts'
import type {
  DocumentTemplate,
  TemplateInput,
} from '@/features/templates/api/templatesApi.ts'
import { documentStore } from '@/mocks/documents.ts'
import { parseMultipartFile } from '@/mocks/documentHandlers.ts'
import type { Role } from '@/shared/types/domain.ts'

type Actor = { id: number; role: Role; departmentId: number | null }
type Catalogs = { categories: Lookup[]; departments: Lookup[] }

function seed(): DocumentTemplate[] {
  const template = (
    id: number,
    name: string,
    docTypeId: number,
    summary: string,
    rest: Partial<DocumentTemplate> = {},
  ): DocumentTemplate => ({
    id,
    name,
    docTypeId,
    direction: 'OUTGOING',
    summary,
    urgencyId: 4,
    confidentialityId: 7,
    fileName: null,
    fileSize: null,
    active: true,
    updatedAt: '2026-12-01T02:00:00Z',
    ...rest,
  })
  return [
    template(1, 'Appointment decision', 1, 'Appoint a staff member'),
    template(2, 'Reply letter', 2, 'Reply to your correspondence'),
    template(3, 'Retired notice', 3, 'Old notice', {
      direction: 'INTERNAL',
      active: false,
    }),
  ]
}

let templates = seed()
let nextId = 4

export function resetTemplates() {
  templates = seed()
  nextId = 4
}

const failure = (status: number, message: string) =>
  HttpResponse.json({ message }, { status })

export function createTemplateHandlers(
  base: string,
  getUser: (request: Request) => Actor | null,
  catalogs: () => Catalogs,
) {
  const path = `${base}/documents/templates`
  const find = (id: unknown) => templates.find((t) => String(t.id) === id)

  function requireAdmin(request: Request) {
    const user = getUser(request)
    if (!user) return failure(401, 'Please log in again.')
    if (user.role !== 'ADMIN')
      return failure(403, 'Only an Admin can manage templates')
  }

  async function save(request: Request, old?: DocumentTemplate) {
    const denied = requireAdmin(request)
    if (denied) return denied
    const form = await request
      .clone()
      .formData()
      .catch(() => null)
    const raw =
      form?.get('template') ??
      (await parseMultipartFile(request.clone(), 'template'))
    const text =
      typeof raw === 'string'
        ? raw
        : new TextDecoder().decode(await raw?.arrayBuffer())
    const input = JSON.parse(text) as TemplateInput
    const file =
      form?.get('file') ?? (await parseMultipartFile(request.clone()))
    const uploaded = file && typeof file !== 'string' ? file : null
    const saved: DocumentTemplate = {
      ...input,
      id: old?.id ?? nextId++,
      active: old?.active ?? true,
      fileName: uploaded?.name ?? old?.fileName ?? null,
      fileSize: uploaded?.size ?? old?.fileSize ?? null,
      updatedAt: new Date().toISOString(),
    }
    templates = old
      ? templates.map((t) => (t.id === old.id ? saved : t))
      : [...templates, saved]
    return HttpResponse.json(saved, { status: old ? 200 : 201 })
  }

  return [
    http.get(path, ({ request }) => {
      const user = getUser(request)
      if (!user) return failure(401, 'Please log in again.')
      const all =
        user.role === 'ADMIN' &&
        new URL(request.url).searchParams.get('includeInactive') === 'true'
      const groups = new Map<number, DocumentTemplate[]>()
      for (const t of templates)
        if (all || t.active)
          groups.set(t.docTypeId, [...(groups.get(t.docTypeId) ?? []), t])
      return HttpResponse.json(
        [...groups].map(([docTypeId, list]) => ({
          docTypeId,
          templates: list,
        })),
      )
    }),
    http.post(path, ({ request }) => save(request)),
    http.put(`${path}/:id`, ({ request, params }) => {
      const old = find(params.id)
      return old ? save(request, old) : failure(404, 'Template not found')
    }),
    http.patch(`${path}/:id/status`, async ({ request, params }) => {
      const denied = requireAdmin(request)
      if (denied) return denied
      const template = find(params.id)
      if (!template) return failure(404, 'Template not found')
      template.active = ((await request.json()) as { active: boolean }).active
      return HttpResponse.json({ ...template })
    }),
    http.post(`${path}/:id/drafts`, ({ request, params }) => {
      const user = getUser(request)
      if (!user) return failure(401, 'Please log in again.')
      const template = find(params.id)
      if (!template) return failure(404, 'Template not found')
      if (!template.active) return failure(409, 'Template is no longer in use')
      const { categories, departments } = catalogs()
      const lookup = (list: Lookup[], id: number | null) =>
        list.find((item) => item.id === id) ?? {
          id: 0,
          name: '—',
          isActive: true,
        }
      const department = lookup(departments, user.departmentId)
      const now = new Date().toISOString()
      const id = documentStore.nextId++
      documentStore.documents.push({
        id,
        direction: template.direction,
        summary: template.summary,
        documentTypeId: template.docTypeId,
        urgencyId: template.urgencyId,
        confidentialityId: template.confidentialityId,
        issuingOrganizationId: 0,
        departmentId: department.id,
        dossierId: null,
        createdBy: user.id,
        assigneeIds: [],
        status: 'DRAFT',
        version: 1,
        documentTypeName: lookup(categories, template.docTypeId).name,
        departmentName: department.name,
        issuingOrganizationName: '—',
        createdAt: now,
        updatedAt: now,
        lookups: {
          documentType: lookup(categories, template.docTypeId),
          urgency: lookup(categories, template.urgencyId),
          confidentiality: lookup(categories, template.confidentialityId),
          issuingOrganization: { id: 0, name: '—', isActive: true },
          department,
        },
      })
      return HttpResponse.json({ id }, { status: 201 })
    }),
  ]
}
