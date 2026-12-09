import { setupWorker } from 'msw/browser'
import { browserHandlers } from '@/mocks/handlers.ts'
import { seedIncomingExamples } from '@/mocks/seedIncomingExamples.ts'

seedIncomingExamples()
export const worker = setupWorker(...browserHandlers)
