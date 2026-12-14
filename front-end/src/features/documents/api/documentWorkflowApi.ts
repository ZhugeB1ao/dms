import { api } from '@/shared/api/http.ts'
import {
  toDetail,
  toPage,
  type BackendDocumentRaw,
} from '@/features/documents/api/documentsApi.ts'
import type {
  PendingApprovals,
  PendingQuery,
  Reviewer,
  WorkflowCommand,
} from '@/features/documents/types.ts'

export const documentWorkflowApi = {
  reviewers: (id: number, signal?: AbortSignal) =>
    api
      .get<Reviewer[]>(`/documents/${id}/workflow/reviewers`, { signal })
      .then((response) => response.data),
  pending: (
    { documentTypeId, ...params }: PendingQuery,
    signal?: AbortSignal,
  ) =>
    api
      .get<PendingApprovals>('/documents/pending-approvals', {
        params: { ...params, docTypeId: documentTypeId },
        signal,
      })
      .then(async ({ data }) => {
        if (!Number.isFinite(data?.pendingCount))
          throw new Error('Unexpected pending approvals response')
        return (await toPage(data, signal)) as PendingApprovals
      }),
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
