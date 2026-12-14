import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

it('always talks to the real API, even with a leftover mock flag', async () => {
  vi.stubEnv('VITE_ENABLE_MOCKS', 'true')
  const { env } = await import('@/config/env.ts')
  expect(env.mockEnabled).toBe(false)
  expect(env.apiBaseUrl).not.toContain('__mock')
})
