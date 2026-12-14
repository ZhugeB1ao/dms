import { api } from '@/shared/api/http.ts'

export interface TemplateInput {
  name: string
  docTypeId: number
  direction: 'OUTGOING' | 'INTERNAL'
  summary: string
  urgencyId: number
  confidentialityId: number
}
export interface DocumentTemplate extends TemplateInput {
  id: number
  fileName: string | null
  active: boolean
}
interface TemplateGroup {
  docTypeId: number
  templates: DocumentTemplate[]
}
const path = '/documents/templates'

export const templatesApi = {
  async list(admin: boolean, signal: AbortSignal) {
    const { data } = await api.get<TemplateGroup[]>(path, {
      params: admin ? { includeInactive: true } : undefined,
      signal,
    })
    return data
      .map((group) => ({
        ...group,
        templates: group.templates.filter((item) => admin || item.active),
      }))
      .filter((group) => group.templates.length > 0)
  },
  async save(
    id: number | undefined,
    input: TemplateInput,
    file: File | undefined,
    signal: AbortSignal,
  ) {
    const form = new FormData()
    form.set('template', JSON.stringify(input))
    if (file) form.set('file', file)
    if (id === undefined) await api.post(path, form, { signal })
    else await api.put(`${path}/${id}`, form, { signal })
  },
  async setActive(id: number, active: boolean, signal: AbortSignal) {
    await api.patch(`${path}/${id}/status`, { active }, { signal })
  },
  async createDraft(id: number, signal: AbortSignal) {
    const { data } = await api.post<{ id: number }>(
      `${path}/${id}/drafts`,
      null,
      { signal },
    )
    if (!Number.isSafeInteger(data?.id) || data.id < 1)
      throw new Error('Invalid draft response')
    return data.id
  },
}
