import { afterEach, beforeEach } from 'vitest'
import { env } from '@/config/env.ts'

export function enableMockDocumentContract() {
  const mockEnabled = env.mockEnabled
  beforeEach(() => {
    env.mockEnabled = true
  })
  afterEach(() => {
    env.mockEnabled = mockEnabled
  })
}
