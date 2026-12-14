import { approvalFlowsApi } from './approvalFlowsApi.ts'
import type { User } from '@/shared/types/domain.ts'
import { canUseApprovalInbox } from '../permissions.ts'
import { api } from '@/shared/api/http.ts'
import { env } from '@/config/env.ts'
import {
  fromDocumentDetail,
  fromDocumentPage,
  type WireDocument,
} from './documentWire.ts'
import type {
  DocumentDetail,
  PendingApprovals,
  PendingQuery,
  Reviewer,
  WorkflowCommand,
} from '@/features/documents/types.ts'

type WireInbox = Omit<PendingApprovals, 'content'> & {
  content: (WireDocument & { submittedByName: string; submittedAt?: string })[]
}

async function readInbox(
  { documentTypeId, ...params }: PendingQuery,
  user: User,
  signal?: AbortSignal,
) {
  if (!canUseApprovalInbox(user)) throw new Error('Reviewer access required.')
  const { data } = await api.get<WireInbox | PendingApprovals>(
    '/documents/pending-approvals',
    {
      params: { ...params, docTypeId: documentTypeId },
      signal,
    },
  )
  if (!Array.isArray(data?.content) || !Number.isFinite(data.pendingCount))
    throw new Error('Unexpected pending approvals response')
  return data
}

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
      reviewers: !configured
        ? await documentWorkflowApi.reviewers(id, signal)
        : [],
    }
  },
  async pendingCount(user: User, signal?: AbortSignal) {
    return (await readInbox({ page: 0, size: 10 }, user, signal)).pendingCount
  },
  async pending(
    params: PendingQuery,
    user: User,
    signal?: AbortSignal,
  ): Promise<PendingApprovals> {
    const data = await readInbox(params, user, signal)
    if (env.mockEnabled) return data as PendingApprovals
    const page = await fromDocumentPage(data as WireInbox, signal)
    return {
      ...page,
      pendingCount: data.pendingCount,
      content: page.content.map((doc, i) => ({
        ...doc,
        submittedAt: data.content[i].submittedAt,
        submittedByName: data.content[i].submittedByName,
      })),
    }
  },
  async transition(
    id: number,
    command: WorkflowCommand,
    signal?: AbortSignal,
  ): Promise<DocumentDetail | null> {
    const { action } = command
    const endpoint = action === 'recall' ? 'revoke' : action
    const body =
      action === 'submit'
        ? { approverId: command.reviewerId }
        : action === 'reject' || action === 'recall'
          ? { reason: command.reason }
          : {}
    if (env.mockEnabled) {
      const response = await api.post<DocumentDetail>(
        `/documents/${id}/${endpoint}`,
        { ...body, version: command.version },
        { signal },
      )
      return response.status === 204 ? null : response.data
    }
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
