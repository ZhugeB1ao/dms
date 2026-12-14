import { api } from '@/shared/api/http.ts'
import {
  adaptDetail,
  adaptSummaries,
  type BackendDocumentRaw,
} from '@/features/documents/api/documentsApi.ts'
import type {
  PendingApprovals,
  PendingQuery,
  Reviewer,
  WorkflowCommand,
} from '@/features/documents/types.ts'

const paths: Record<WorkflowCommand['action'], string> = {
  submit: 'submit',
  approve: 'approve',
  reject: 'reject',
  publish: 'publish',
  recall: 'revoke',
}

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
        if (
          !Array.isArray(data?.content) ||
          !Number.isFinite(data.pendingCount)
        )
          throw new Error('Unexpected pending approvals response')
        const rows = data.content as unknown as BackendDocumentRaw[]
        return {
          ...data,
          content: (await adaptSummaries(
            rows,
            signal,
          )) as unknown as PendingApprovals['content'],
        }
      }),
  transition: (id: number, command: WorkflowCommand, signal?: AbortSignal) => {
    // The backend ignores `version`; the mocks use it to detect stale screens.
    const { action, ...rest } = command
    const body =
      command.action === 'submit'
        ? { version: command.version, approverId: command.reviewerId }
        : rest
    return api
      .post<BackendDocumentRaw>(`/documents/${id}/${paths[action]}`, body, {
        signal,
      })
      .then((response) =>
        response.status === 204 ? null : adaptDetail(response.data, signal),
      )
  },
}
