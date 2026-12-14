import type {
  DocumentDetail,
  StatusHistoryEntry,
} from '@/features/documents/types.ts'
import { documentStore } from '@/mocks/documents.ts'

export function seedIncomingExamples() {
  const template = documentStore.documents[0]
  const now = Date.now()
  const receivedDate = new Date(now - 3 * 86400000).toISOString().slice(0, 10)
  const recordedAt = new Date(`${receivedDate}T09:00:00+07:00`).toISOString()
  const examples = [
    ['NEW', 'Academic calendar update', '201/SGDĐT-VP', 3],
    ['ASSIGNED', 'December enrolment figures', '202/SGDĐT-VP', 2],
    ['PROCESSING', 'Tuition reporting guidance', '203/SGDĐT-VP', -1],
    ['COMPLETED', 'Annual staffing declaration', '204/SGDĐT-VP', 1],
  ] as const
  for (const [status, summary, originalNumber, dueInDays] of examples) {
    const id = documentStore.nextId++
    const dueAt = new Date(now + dueInDays * 86400000).toISOString()
    const assignment =
      status !== 'NEW'
        ? {
            employeeId: 3,
            employeeName: 'employee',
            assignedBy: 'manager',
            instructions: 'Review the source document and record the result.',
          }
        : undefined
    const result =
      status === 'COMPLETED'
        ? 'The staffing declaration was recorded.'
        : undefined
    const history: StatusHistoryEntry[] = [
      {
        id: 1,
        fromStatus: null,
        toStatus: 'NEW',
        incomingAction: 'register',
        actorName: 'manager',
        occurredAt: recordedAt,
        dueAt,
      },
    ]
    if (assignment)
      history.push({
        id: 2,
        fromStatus: 'NEW',
        toStatus: 'ASSIGNED',
        incomingAction: 'assign',
        actorName: 'manager',
        occurredAt: recordedAt,
        assigneeName: assignment.employeeName,
        dueAt,
        note: assignment.instructions,
      })
    if (status === 'PROCESSING' || status === 'COMPLETED')
      history.push({
        id: 3,
        fromStatus: 'ASSIGNED',
        toStatus: 'PROCESSING',
        incomingAction: 'accept',
        actorName: 'employee',
        occurredAt: recordedAt,
      })
    if (result)
      history.push({
        id: 4,
        fromStatus: 'PROCESSING',
        toStatus: 'COMPLETED',
        incomingAction: 'complete',
        actorName: 'employee',
        occurredAt: recordedAt,
        note: result,
      })
    const document: DocumentDetail = {
      ...template,
      id,
      summary,
      status,
      version: history.length,
      createdBy: 2,
      assigneeIds: assignment ? [3] : [],
      createdAt: recordedAt,
      updatedAt: recordedAt,
      dossierId: null,
      incoming: {
        originalNumber,
        receivedDate,
        dueAt,
        registeredBy: 'manager',
        assignment,
        result,
      },
    }
    documentStore.histories.set(id, history)
    documentStore.documents.push(document)
  }
}
