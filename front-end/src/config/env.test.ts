import { afterEach, expect, it, vi } from 'vitest'
import { setupServer } from 'msw/node'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

it('keeps mock requests outside the Vite gateway proxy even without a worker', async () => {
  vi.stubEnv('VITE_ENABLE_MOCKS', 'true')
  vi.stubEnv('VITE_API_BASE_URL', 'https://gateway.invalid/api')
  const { api, authHttp } = await import('@/shared/api/http.ts')
  const { browserHandlers } = await import('@/mocks/handlers.ts')
  const base = api.defaults.baseURL
  expect(base).toBe('/__mock/api')
  expect(authHttp.defaults.baseURL).toBe(base)

  const server = setupServer(...browserHandlers)
  server.listen({ onUnhandledFrame: 'error' })
  try {
    await expect(
      api.get('/documents/templates', { skipRefresh: true }),
    ).rejects.toMatchObject({ response: { status: 401 } })
    await expect(api.get('/unsupported')).rejects.toMatchObject({
      response: { status: 501 },
    })
  } finally {
    server.close()
  }
})
