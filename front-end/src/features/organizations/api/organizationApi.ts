import { api } from '@/shared/api/http.ts'

export interface OrganizationItem {
  id: number
  name: string
  address?: string | null
  email?: string | null
  isActive: boolean
}

export const organizationApi = {
  list: (signal?: AbortSignal) =>
    api
      .get<OrganizationItem[]>('/organizations', { signal })
      .then((r) => r.data),

  listActive: (signal?: AbortSignal) =>
    api
      .get<OrganizationItem[]>('/organizations/active', { signal })
      .then((r) => r.data),

  create: (values: Record<string, unknown>, signal?: AbortSignal) =>
    api
      .post<OrganizationItem>('/organizations', values, { signal })
      .then((r) => r.data),

  update: (id: number, values: Record<string, unknown>, signal?: AbortSignal) =>
    api
      .put<OrganizationItem>(`/organizations/${id}`, values, { signal })
      .then((r) => r.data),

  deactivate: (id: number, signal?: AbortSignal) =>
    api
      .patch<OrganizationItem>(`/organizations/${id}/deactivate`, null, {
        signal,
      })
      .then((r) => r.data),

  reactivate: (id: number, signal?: AbortSignal) =>
    api
      .patch<OrganizationItem>(`/organizations/${id}/reactivate`, null, {
        signal,
      })
      .then((r) => r.data),
}
