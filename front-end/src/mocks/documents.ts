import type { ApprovalLevel } from '@/features/documents/api/approvalFlowsApi.ts'
import type {
  DocumentAttachment,
  DocumentDetail,
  DocumentRecipient,
  StatusHistoryEntry,
} from '@/features/documents/types.ts'

export interface MockDocumentLink {
  id: number
  sourceDocumentId: number
  targetDocumentId: number
  linkType: 'REPLY'
  createdAt: string
}

const lookup = (id: number, name: string) => ({ id, name, isActive: true })
export type MockDocument = DocumentDetail &
  Required<Pick<DocumentDetail, 'version' | 'updatedAt'>>

function seed(): MockDocument[] {
  return Array.from({ length: 90 }, (_, i) => {
    const direction = (['INCOMING', 'OUTGOING', 'INTERNAL'] as const)[
      Math.floor(i / 30)
    ]
    const departmentId = i % 2 ? 2 : 1
    const departmentName =
      departmentId === 1
        ? 'Board of Directors'
        : 'General Administration Office'
    const id = i + 1
    return {
      id,
      direction,
      summary: `${direction[0] + direction.slice(1).toLowerCase()} document ${id}`,
      documentTypeId: 1,
      urgencyId: 4,
      confidentialityId: 7,
      issuingOrganizationId: 1,
      departmentId,
      dossierId: id === 7 ? 1 : id === 9 ? 2 : null,
      createdBy: i % 2 ? 1 : 3,
      assigneeIds: i % 4 === 0 ? [3] : [],
      status: ['DRAFT', 'READY_TO_PUBLISH', 'PUBLISHED'][i % 3],
      version: 1,
      documentTypeName: 'Decision',
      departmentName,
      issuingOrganizationName: 'Ministry of Education and Training',
      createdAt: '2026-11-12T02:00:00Z',
      updatedAt: '2026-11-14T02:00:00Z',
      lookups: {
        documentType: lookup(1, 'Decision'),
        urgency: lookup(4, 'Normal'),
        confidentiality: lookup(7, 'Normal'),
        issuingOrganization: lookup(1, 'Ministry of Education and Training'),
        department: lookup(departmentId, departmentName),
      },
    }
  })
}
export const documentStore = {
  documents: seed(),
  approvalFlows: new Map<number, ApprovalLevel[]>(),
  approvalSnapshots: new Map<number, ApprovalLevel[]>(),
  histories: new Map<number, StatusHistoryEntry[]>(),
  attachments: new Map<number, DocumentAttachment[]>(),
  attachmentDataUrls: new Map<number, string>(),
  ocrTexts: new Map<number, string>(),
  ocrTimers: new Set<ReturnType<typeof setTimeout>>(),
  recipients: new Map<number, DocumentRecipient[]>(),
  links: [] as MockDocumentLink[],
  nextId: 91,
  nextDocumentNumber: 1,
  nextAttachmentId: 91,
  nextRecipientId: 100,
  nextLinkId: 100,
}
export function resetDocuments() {
  for (const timer of documentStore.ocrTimers) {
    clearTimeout(timer)
  }
  documentStore.ocrTimers.clear()
  documentStore.documents = seed()
  documentStore.approvalFlows.clear()
  documentStore.approvalSnapshots.clear()
  documentStore.nextId = 91
  documentStore.nextDocumentNumber = 1
  documentStore.nextAttachmentId = 91
  documentStore.nextRecipientId = 100
  documentStore.nextLinkId = 100
  documentStore.recipients = new Map([
    [
      33,
      [
        {
          id: 1,
          documentId: 33,
          departmentId: 2,
          departmentName: 'General Administration Office',
          organizationId: null,
          organizationName: null,
          sendMethodId: 12,
          sendMethodName: 'In person',
          dispatchStatus: 'SENT',
          sentDate: '2026-11-15',
          createdAt: '2026-11-14T03:00:00Z',
        },
        {
          id: 2,
          documentId: 33,
          departmentId: null,
          departmentName: null,
          organizationId: 1,
          organizationName: 'Ministry of Education and Training',
          sendMethodId: 11,
          sendMethodName: 'Postal service',
          dispatchStatus: 'PENDING',
          sentDate: null,
          createdAt: '2026-11-14T04:00:00Z',
        },
      ],
    ],
  ])
  documentStore.links = [
    {
      id: 1,
      sourceDocumentId: 33,
      targetDocumentId: 5,
      linkType: 'REPLY',
      createdAt: '2026-11-14T05:00:00Z',
    },
    {
      id: 2,
      sourceDocumentId: 33,
      targetDocumentId: 9,
      linkType: 'REPLY',
      createdAt: '2026-11-14T05:10:00Z',
    },
  ]
  documentStore.attachmentDataUrls = new Map()
  documentStore.ocrTexts = new Map([
    [
      1,
      'Decision No. 101/QD-HSU regarding academic regulation update and scholarship review.',
    ],
  ])
  documentStore.attachments = new Map(
    documentStore.documents
      .filter((d) => d.id <= 90)
      .map((d) => [
        d.id,
        [
          {
            id: d.id,
            documentId: d.id,
            fileGroupId: 'seed-group-1',
            fileName: 'Sample document.pdf',
            mimeType: 'application/pdf',
            fileSize: 2048,
            versionNo: 1,
            isCurrent: true,
            uploadedBy: 1,
            uploadedAt: d.createdAt,
            ocrStatus: d.id === 1 ? 'DONE' : d.id === 5 ? 'FAILED' : null,
            ocrError: d.id === 5 ? 'Corrupted PDF page stream' : null,
            ocrUpdatedAt:
              d.id === 1 || d.id === 5 ? '2026-11-14T03:00:00Z' : null,
            hasOcrText: d.id === 1,
          },
        ],
      ]),
  )
  documentStore.histories = new Map(
    documentStore.documents.map((d) => [
      d.id,
      [
        {
          id: 1,
          fromStatus: null,
          toStatus: 'DRAFT',
          actorName: 'Demo author',
          occurredAt: d.createdAt,
        },
        ...(d.status === 'DRAFT'
          ? []
          : [
              {
                id: 2,
                fromStatus: 'DRAFT',
                toStatus: 'READY_TO_PUBLISH',
                actorName: 'Demo manager',
                occurredAt: '2026-11-13T02:00:00Z',
              },
            ]),
        ...(d.status !== 'PUBLISHED'
          ? []
          : [
              {
                id: 3,
                fromStatus: 'READY_TO_PUBLISH',
                toStatus: 'PUBLISHED',
                actorName: 'Demo manager',
                occurredAt: d.updatedAt,
              },
            ]),
      ],
    ]),
  )
}
resetDocuments()
