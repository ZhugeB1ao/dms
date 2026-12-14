import { http, HttpResponse } from 'msw'
import type { ApprovalLevel } from '@/features/approvalFlows/api/approvalFlowApi.ts'
import type { Role } from '@/shared/types/domain.ts'

type Account = {
  id: number
  role: Role
  active: boolean
  departmentId: number | null
}

/** Levels per document type id, like document-service's configuration. */
export const approvalFlows = new Map<number, ApprovalLevel[]>()

const failure = (status: number, message: string) =>
  HttpResponse.json({ message }, { status })

export function createApprovalFlowHandlers(
  base: string,
  getUser: (request: Request) => Account | null,
  getAccounts: () => Account[],
) {
  const path = `${base}/documents/approval-flows/:docTypeId`

  function requireAdmin(request: Request) {
    const user = getUser(request)
    if (!user) return failure(401, 'Please log in again.')
    if (user.role !== 'ADMIN')
      return failure(403, 'Only an Admin can configure approval flows')
  }

  function problem({ userId, departmentId }: ApprovalLevel) {
    if (!userId === !departmentId)
      return 'Each level needs exactly one of userId or departmentId'
    const active = getAccounts().filter((a) => a.active)
    if (userId)
      return active.some((a) => a.id === userId && a.role !== 'EMPLOYEE')
        ? undefined
        : `userId ${userId} is not an active Manager or Admin`
    return active.some(
      (a) => a.departmentId === departmentId && a.role === 'MANAGER',
    )
      ? undefined
      : `departmentId ${departmentId} has no active Manager`
  }

  return [
    http.get(path, ({ request, params }) => {
      if (!getUser(request)) return failure(401, 'Please log in again.')
      const docTypeId = Number(params.docTypeId)
      return HttpResponse.json({
        docTypeId,
        levels: approvalFlows.get(docTypeId) ?? [],
      })
    }),
    http.put(path, async ({ request, params }) => {
      const denied = requireAdmin(request)
      if (denied) return denied
      const { levels } = (await request.json()) as { levels: ApprovalLevel[] }
      if (!levels.length || levels.length > 10)
        return failure(400, 'Configure between 1 and 10 levels')
      const message = levels.map(problem).find(Boolean)
      if (message) return failure(400, message)
      const docTypeId = Number(params.docTypeId)
      approvalFlows.set(docTypeId, levels)
      return HttpResponse.json({ docTypeId, levels })
    }),
    http.delete(path, ({ request, params }) => {
      const denied = requireAdmin(request)
      if (denied) return denied
      approvalFlows.delete(Number(params.docTypeId))
      return new HttpResponse(null, { status: 204 })
    }),
  ]
}
