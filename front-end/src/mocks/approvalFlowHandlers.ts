import { http, HttpResponse } from 'msw'
import type { ApprovalLevel } from '@/features/documents/api/approvalFlowsApi.ts'
import type { MockAccount } from './handlers.ts'
import { documentStore } from './documents.ts'

const fail = (status: number, message: string) =>
  HttpResponse.json({ message }, { status })

// The admin editor checks eligibility in general. Submission must also exclude the owner.
export function eligibleApprover(
  level: ApprovalLevel,
  accounts: MockAccount[],
  owner?: number,
) {
  return accounts.some(
    (a) =>
      a.active &&
      a.id !== owner &&
      (level.userId != null
        ? a.id === level.userId && (a.role === 'ADMIN' || a.role === 'MANAGER')
        : a.departmentId === level.departmentId && a.role === 'MANAGER'),
  )
}
export function createApprovalFlowHandlers(
  base: string,
  getUser: (request: Request) => MockAccount | null,
  accounts: () => MockAccount[],
  activeType: (id: number) => boolean,
) {
  const path = base + '/documents/approval-flows/:type'
  const flows = documentStore.approvalFlows
  function authorize(request: Request) {
    const actor = getUser(request)
    if (!actor) return fail(401, 'Please log in again.')
    if (actor.role !== 'ADMIN')
      return fail(403, 'Only administrators can configure approval flows.')
  }
  return [
    http.get(path, ({ request, params }) => {
      if (!getUser(request)) return fail(401, 'Please log in again.')
      const docTypeId = Number(params.type)
      return HttpResponse.json({
        docTypeId,
        levels: flows.get(docTypeId) ?? [],
      })
    }),
    http.put(path, async ({ request, params }) => {
      const body = (await request.json().catch(() => null)) as {
        levels?: ApprovalLevel[]
      } | null
      const denied = authorize(request)
      if (denied) return denied
      const docTypeId = Number(params.type)
      if (!activeType(docTypeId))
        return fail(400, 'Choose an active document type.')
      const levels = body?.levels
      if (!Array.isArray(levels) || !levels.length || levels.length > 10)
        return fail(400, 'Choose 1 to 10 levels.')
      const invalid = levels.findIndex(
        (level) =>
          !level ||
          (level.userId == null) === (level.departmentId == null) ||
          !Number.isSafeInteger(level.userId ?? level.departmentId) ||
          Number(level.userId ?? level.departmentId) < 1,
      )
      if (invalid >= 0)
        return fail(
          400,
          `Level ${invalid + 1} needs an active reviewer or a department with an active manager.`,
        )
      for (const level of levels) {
        if (!eligibleApprover(level, accounts()))
          return fail(
            400,
            level.userId != null
              ? 'userId ' + level.userId + ' is not an active Manager or Admin'
              : 'departmentId ' + level.departmentId + ' has no active Manager',
          )
      }
      flows.set(docTypeId, levels)
      return HttpResponse.json({ docTypeId, levels })
    }),
    http.delete(path, ({ request, params }) => {
      const denied = authorize(request)
      if (denied) return denied
      flows.delete(Number(params.type))
      return new HttpResponse(null, { status: 204 })
    }),
  ]
}
