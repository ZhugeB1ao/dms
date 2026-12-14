import { api } from '@/shared/api/http.ts'
import { categoryApi } from '@/features/categories/api/categoryApi.ts'
import { departmentApi } from '@/features/departments/api/departmentApi.ts'
import { usersApi } from '@/features/users/api/usersApi.ts'
import { readAllPages } from './readAllPages.ts'

export type ApprovalLevel =
  | { userId: number; departmentId?: null }
  | { departmentId: number; userId?: null }
interface ApprovalFlow {
  docTypeId: number
  levels: ApprovalLevel[]
}
const path = (type: number) => `/documents/approval-flows/${type}`

function checkedLevels(data: ApprovalFlow, type: number) {
  if (
    data?.docTypeId !== type ||
    !Array.isArray(data.levels) ||
    data.levels.length > 10 ||
    data.levels.some(
      (level) =>
        !level ||
        (level.userId == null) === (level.departmentId == null) ||
        !Number.isSafeInteger(level.userId ?? level.departmentId) ||
        Number(level.userId ?? level.departmentId) < 1,
    )
  )
    throw new Error('Unexpected approval flow response')
  return data.levels
}

export const approvalFlowsApi = {
  async get(type: number, signal?: AbortSignal) {
    const { data } = await api.get<ApprovalFlow>(path(type), { signal })
    return checkedLevels(data, type)
  },
  async replace(type: number, levels: ApprovalLevel[], signal: AbortSignal) {
    const { data } = await api.put<ApprovalFlow>(
      path(type),
      { levels },
      { signal },
    )
    return checkedLevels(data, type)
  },
  async clear(type: number, signal: AbortSignal) {
    await api.delete(path(type), { signal })
  },
  async choices(signal: AbortSignal) {
    const accounts = (role: 'MANAGER' | 'ADMIN') =>
      readAllPages(
        (page) => usersApi.list({ page, size: 50, role, active: true }, signal),
        signal,
      )
    const [types, departments, managers, admins] = await Promise.all([
      categoryApi.listActive('DOC_TYPE', signal),
      departmentApi.listActive(signal),
      accounts('MANAGER'),
      accounts('ADMIN'),
    ])
    const activeManagers = managers.filter(
      (m) => m.active && m.role === 'MANAGER',
    )
    const managed = new Set(activeManagers.map((m) => m.departmentId))
    return {
      types,
      departments: departments.filter((d) => managed.has(d.id)),
      users: [
        ...activeManagers,
        ...admins.filter((a) => a.active && a.role === 'ADMIN'),
      ],
    }
  },
}
