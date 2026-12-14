import { api } from '@/shared/api/http.ts'
import {
  adaptDetail,
  adaptSummaries,
  type BackendDocumentRaw,
} from '@/features/documents/api/documentsApi.ts'
import type {
  DocumentDetail,
  DocumentPage,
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
      .post<DocumentDetail>('/documents/incoming/register', form, { signal })
      .then(({ data }) => data)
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
      .get<DocumentPage>('/documents/incoming/my-tasks', { params, signal })
      .then(async ({ data }) => ({
        ...data,
        content: await adaptSummaries(
          data.content as unknown as BackendDocumentRaw[],
          signal,
        ),
      }))
  },
  transition(id: number, input: IncomingCommand, signal?: AbortSignal) {
    return api
      .post<BackendDocumentRaw>(`/documents/${id}/incoming/transition`, input, {
        signal,
      })
      .then(({ data, status }) =>
        status === 204 ? undefined : adaptDetail(data, signal),
      )
  },
}
