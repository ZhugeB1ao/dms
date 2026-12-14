import { api } from '@/shared/api/http.ts'
import type { DocumentDirection } from '@/features/documents/types.ts'

/** Mirrors document-service `TemplateResponse`. */
export interface DocumentTemplate {
  id: number
  name: string
  docTypeId: number
  direction: DocumentDirection
  summary: string
  urgencyId: number
  confidentialityId: number
  fileName: string | null
  fileSize: number | null
  active: boolean
  updatedAt: string
}

export type TemplateInput = Pick<
  DocumentTemplate,
  | 'name'
  | 'docTypeId'
  | 'direction'
  | 'summary'
  | 'urgencyId'
  | 'confidentialityId'
>

const base = '/documents/templates'
const upload = { timeout: 60_000 }

/** Without a file, an update keeps the template's current one. */
function multipart(input: TemplateInput, file?: File) {
  const form = new FormData()
  form.set('template', JSON.stringify(input))
  if (file) form.set('file', file)
  return form
}

export const templatesApi = {
  list: (includeInactive: boolean, signal?: AbortSignal) =>
    api
      .get<{ docTypeId: number; templates: DocumentTemplate[] }[]>(base, {
        params: { includeInactive },
        signal,
      })
      .then(({ data }) => data.flatMap((group) => group.templates)),
  create: (input: TemplateInput, file?: File, signal?: AbortSignal) =>
    api
      .post<DocumentTemplate>(base, multipart(input, file), {
        ...upload,
        signal,
      })
      .then(({ data }) => data),
  update: (
    id: number,
    input: TemplateInput,
    file?: File,
    signal?: AbortSignal,
  ) =>
    api
      .put<DocumentTemplate>(`${base}/${id}`, multipart(input, file), {
        ...upload,
        signal,
      })
      .then(({ data }) => data),
  setStatus: (id: number, active: boolean, signal?: AbortSignal) =>
    api
      .patch<DocumentTemplate>(`${base}/${id}/status`, { active }, { signal })
      .then(({ data }) => data),
  /** The draft gets its own copy of the template's attributes and file. */
  createDraft: (id: number) =>
    api
      .post<{ id: number }>(`${base}/${id}/drafts`, undefined, upload)
      .then(({ data }) => data),
}
