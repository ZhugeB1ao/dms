import { approvalFlowsApi } from './approvalFlowsApi.ts'
import type { User } from '@/shared/types/domain.ts'
import {
  canLoadApprovalInbox,
  ApprovalInboxUnavailableError,
} from './approvalInbox.ts'
import { api } from '@/shared/api/http.ts'
import { env } from '@/config/env.ts'
import { fromDocumentDetail, type WireDocument } from './documentWire.ts'
import type {
  DocumentDetail,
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
  async submissionOptions(
    id: number,
    documentTypeId: number,
    signal?: AbortSignal,
  ) {
    const levels = await approvalFlowsApi.get(documentTypeId, signal)
    const configured = levels.length > 0
    return {
      configured,
      reviewers:
        !configured && env.mockEnabled
          ? await documentWorkflowApi.reviewers(id, signal)
          : [],
    }
  },
  async pendingCount(user: User, signal?: AbortSignal) {
    if (!canLoadApprovalInbox()) throw new ApprovalInboxUnavailableError()
    return (
      await documentWorkflowApi.pending({ page: 0, size: 10 }, user, signal)
    ).pendingCount
  },
  async pending(
    params: PendingQuery,
    user: User,
    signal?: AbortSignal,
  ): Promise<PendingApprovals> {
    if (!canLoadApprovalInbox()) throw new ApprovalInboxUnavailableError()
    if (!user.roles.includes('MANAGER'))
      throw new Error('Manager access required.')
    return api
      .get<PendingApprovals>('/documents/pending-approvals', { params, signal })
      .then(({ data }) => {
        if (
          !Array.isArray(data?.content) ||
          !Number.isFinite(data.pendingCount)
        )
          throw new Error('Unexpected pending approvals response')
        return data
      })
  },
  async transition(
    id: number,
    command: WorkflowCommand,
    signal?: AbortSignal,
  ): Promise<DocumentDetail | null> {
    if (env.mockEnabled) {
      const response = await api.post<DocumentDetail>(
        `/documents/${id}/workflow/transition`,
        command,
        { signal },
      )
      return response.status === 204 ? null : response.data
    }
    const { action } = command
    const endpoint = action === 'recall' ? 'revoke' : action
    const body =
      action === 'submit'
        ? { approverId: command.reviewerId }
        : action === 'reject' || action === 'recall'
          ? { reason: command.reason }
          : {}
    const response = await api.post<WireDocument>(
      `/documents/${id}/${endpoint}`,
      body,
      { signal },
    )
    return response.status === 204
      ? null
      : fromDocumentDetail(response.data, signal)
  },
}
