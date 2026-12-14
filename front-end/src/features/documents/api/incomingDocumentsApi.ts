import { api } from '@/shared/api/http.ts'
import { env } from '@/config/env.ts'
import {
  fromDocumentDetail,
  fromDocumentPage,
  type WireDocument,
  type WireDocumentPage,
} from './documentWire.ts'
import type {
  DocumentDetail,
  DocumentPage,
  DocumentQuery,
  IncomingCommand,
  RegisterIncomingInput,
} from '@/features/documents/types.ts'

export const incomingDocumentsApi = {
  async register(
    input: RegisterIncomingInput,
    file?: File,
    signal?: AbortSignal,
  ): Promise<DocumentDetail> {
    const form = new FormData()
    form.set('registration', JSON.stringify(input))
    if (file) form.set('file', file)
    const url = '/documents/incoming/register'
    if (env.mockEnabled)
      return (await api.post<DocumentDetail>(url, form, { signal })).data
    const { data } = await api.post<WireDocument>(url, form, { signal })
    return fromDocumentDetail(data, signal)
  },
  listAssignees(id: number, signal?: AbortSignal) {
    return api
      .get<{ id: number; name: string }[]>(
        `/documents/${id}/incoming/assignees`,
        { signal },
      )
      .then(({ data }) => data)
  },
  async listMyTasks(
    params: Pick<DocumentQuery, 'status' | 'page' | 'size'>,
    signal?: AbortSignal,
  ): Promise<DocumentPage> {
    const url = '/documents/incoming/my-tasks'
    if (env.mockEnabled)
      return (await api.get<DocumentPage>(url, { params, signal })).data
    const { data } = await api.get<WireDocumentPage>(url, { params, signal })
    return fromDocumentPage(data, signal)
  },
  async transition(
    id: number,
    input: IncomingCommand,
    signal?: AbortSignal,
  ): Promise<DocumentDetail | undefined> {
    const url = `/documents/${id}/incoming/transition`
    if (env.mockEnabled) {
      const response = await api.post<DocumentDetail>(url, input, { signal })
      return response.status === 204 ? undefined : response.data
    }
    const { action } = input
    const command =
      action === 'assign'
        ? {
            action,
            assigneeId: input.assigneeId,
            dueAt: input.dueAt,
            instructions: input.instructions,
          }
        : action === 'complete'
          ? { action, result: input.result }
          : { action }
    const response = await api.post<WireDocument>(url, command, { signal })
    return response.status === 204
      ? undefined
      : fromDocumentDetail(response.data, signal)
  },
}
