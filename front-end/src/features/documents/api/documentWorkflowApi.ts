import { api } from '@/shared/api/http.ts'
import {
  toDetail,
  toPage,
  type BackendDocumentRaw,
} from '@/features/documents/api/documentsApi.ts'
import type {
  PendingQuery,
  Reviewers,
  WorkflowCommand,
} from '@/features/documents/types.ts'

export const documentWorkflowApi = {
  reviewers: (id: number, signal?: AbortSignal) =>
    api
      .get<Reviewers>(`/documents/${id}/reviewers`, { signal })
      .then((response) => response.data),
  pending: (
    { documentTypeId, ...params }: PendingQuery,
    signal?: AbortSignal,
  ) =>
    api
      .get('/documents', {
        params: {
          ...params,
          docTypeId: documentTypeId,
          awaitingMyApproval: true,
        },
        signal,
      })
      .then(({ data }) => toPage(data, signal)),
  transition: (id: number, command: WorkflowCommand, signal?: AbortSignal) => {
    const body =
      command.action === 'submit'
        ? { approverId: command.reviewerId }
        : 'reason' in command
          ? { reason: command.reason }
          : undefined
    return api
      .post<BackendDocumentRaw>(`/documents/${id}/${command.action}`, body, {
        signal,
      })
      .then((response) =>
        response.status === 204 ? null : toDetail(response.data, signal),
      )
  },
}
