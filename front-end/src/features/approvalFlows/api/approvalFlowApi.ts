import { api } from '@/shared/api/http.ts'

/** Exactly one of the two: a named person, or any Manager of a department. */
export interface ApprovalLevel {
  userId?: number | null
  departmentId?: number | null
}

const path = (docTypeId: number) => `/documents/approval-flows/${docTypeId}`
type Flow = { docTypeId: number; levels: ApprovalLevel[] }

export const approvalFlowApi = {
  /** No levels means single-level approval: the author picks the reviewer. */
  get: (docTypeId: number, signal?: AbortSignal) =>
    api.get<Flow>(path(docTypeId), { signal }).then(({ data }) => data.levels),
  save: (docTypeId: number, levels: ApprovalLevel[]) =>
    api.put<Flow>(path(docTypeId), { levels }).then(({ data }) => data.levels),
  remove: async (docTypeId: number): Promise<void> => {
    await api.delete(path(docTypeId))
  },
}
