import { api } from '@/shared/api/http.ts'
import {
  toDetail,
  toPage,
  type BackendDocumentRaw,
} from '@/features/documents/api/documentsApi.ts'
import type {
  DocumentQuery,
  IncomingCommand,
  RegisterIncomingInput,
} from '@/features/documents/types.ts'

export const incomingDocumentsApi = {
  register(input: RegisterIncomingInput, file?: File, signal?: AbortSignal) {
    const form = new FormData()
    form.set('registration', JSON.stringify(input))
    if (file) form.set('file', file)
    return api
      .post<BackendDocumentRaw>('/documents/incoming/register', form, {
        signal,
      })
      .then(({ data }) => toDetail(data, signal))
  },
  listAssignees(id: number, signal?: AbortSignal) {
    return api
      .get<{ id: number; name: string }[]>(
        `/documents/${id}/incoming/assignees`,
        { signal },
      )
      .then(({ data }) => data)
  },
  listMyTasks(
    params: Pick<DocumentQuery, 'status' | 'page' | 'size'>,
    signal?: AbortSignal,
  ) {
    return api
      .get('/documents/incoming/my-tasks', { params, signal })
      .then(({ data }) => toPage(data, signal))
  },
  transition(id: number, input: IncomingCommand, signal?: AbortSignal) {
    return api
      .post<BackendDocumentRaw>(`/documents/${id}/incoming/transition`, input, {
        signal,
      })
      .then(({ data, status }) =>
        status === 204 ? undefined : toDetail(data, signal),
      )
  },
}
