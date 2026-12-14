export type DocumentDirection = 'INCOMING' | 'OUTGOING' | 'INTERNAL'
export type OcrStatus = 'PENDING' | 'DONE' | 'FAILED'
export const documentDirections: Record<DocumentDirection, string> = {
  INCOMING: 'Incoming',
  OUTGOING: 'Outgoing',
  INTERNAL: 'Internal',
}
export const documentStatuses: Record<string, string> = {
  DRAFT: 'Draft',
  PENDING_APPROVAL: 'Pending approval',
  PENDING_PUBLICATION: 'Pending publication',
  READY_TO_PUBLISH: 'Ready to publish',
  PUBLISHED: 'Published',
  REJECTED: 'Rejected',
  RECALLED: 'Recalled',
}
export const backendDocumentStatuses = {
  DRAFT: documentStatuses.DRAFT,
  PENDING_PUBLICATION: documentStatuses.PENDING_PUBLICATION,
  PUBLISHED: documentStatuses.PUBLISHED,
}
export interface Lookup {
  id: number
  name: string
  isActive: boolean
}
export const incomingStatuses = {
  NEW: 'New',
  ASSIGNED: 'Assigned',
  PROCESSING: 'Processing',
  COMPLETED: 'Completed',
}

export type IncomingAction = 'register' | 'assign' | 'accept' | 'complete'

export interface RegisterIncomingInput {
  originalNumber: string
  sendingOrganizationId: number
  receivedDate: string
  dueAt: string
  summary: string
  documentTypeId: number
  urgencyId: number
  confidentialityId: number
}

export interface IncomingProcessing {
  originalNumber: string
  receivedDate: string
  dueAt: string
  registeredBy: string
  assignment?: {
    employeeId: number
    employeeName: string
    assignedBy: string
    instructions: string
  }
  result?: string
}

export type IncomingCommand = { version?: number } & (
  | {
      action: 'assign'
      assigneeId: number
      instructions: string
      dueAt: string
    }
  | { action: 'accept' }
  | { action: 'complete'; result: string }
)

export interface DraftInput {
  direction: DocumentDirection
  summary: string
  documentTypeId: number
  urgencyId: number
  confidentialityId: number
  issuingOrganizationId?: number
  departmentId: number
  dossierId?: number | null
}
export interface DocumentSummary extends DraftInput {
  id: number
  createdBy: number
  assigneeIds: number[]
  status: string
  documentTypeName: string
  issuingOrganizationName: string
  departmentName: string
  createdAt: string
  updatedAt?: string
  incoming?: IncomingProcessing
  documentNumber?: string
  issueDate?: string
  revoked?: boolean
  incomingNumber?: string
  /** Excerpt around a keyword found only in OCR text. Mock only until BE-6. */
  ocrSnippet?: string
}
export interface DocumentDetail extends DocumentSummary {
  version?: number
  reviewerId?: number
  reviewerDepartmentId?: number
  approvalStep?: number
  createdByName?: string
  reviewerName?: string
  submittedAt?: string
  submittedByName?: string
  dossier?: {
    id: number
    code: string
    name: string
    year: number
    closed: boolean
  } | null
  lookups: Record<
    | 'documentType'
    | 'urgency'
    | 'confidentiality'
    | 'issuingOrganization'
    | 'department',
    Lookup
  >
}
export type DocumentExportFormat = 'xlsx' | 'pdf'
export type DocumentExportQuery = Omit<DocumentQuery, 'page' | 'size'>
export interface DocumentQuery {
  /** Omit to search every direction. */
  direction?: DocumentDirection
  status?: string
  documentTypeId?: number
  departmentId?: number
  overdueOnly?: true
  keyword?: string
  sort?: 'newest' | 'oldest'
  page: number
  size: 10 | 20 | 50
}
export interface DocumentPage {
  content: DocumentSummary[]
  totalElements: number
  totalPages: number
  page: number
  size: number
}
export interface StatusHistoryEntry {
  id: number
  fromStatus: string | null
  toStatus: string
  actorName: string
  occurredAt: string
  note?: string
  docNumberSnapshot?: string
  action?: WorkflowCommand['action']
  incomingAction?: IncomingAction
  assigneeName?: string
  dueAt?: string
}
export interface DocumentAttachment {
  id: number
  documentId: number
  fileGroupId: string
  fileName: string
  mimeType: string
  fileSize: number
  versionNo: number
  isCurrent: boolean
  uploadedBy: number
  uploadedAt: string
  ocrStatus?: OcrStatus | null
  ocrError?: string | null
  ocrUpdatedAt?: string | null
  hasOcrText?: boolean
}

export interface AttachmentImage {
  imageNo: number
  pageNo: number
  fileSize: number
  url: string
  downloadUrl: string
}

export interface AttachmentOcrResult {
  attachmentId: number
  documentId: number
  fileName: string
  mimeType: string
  fileSize: number
  ocrStatus: OcrStatus | null
  ocrText: string | null
  ocrError: string | null
  ocrUpdatedAt: string | null
  ocrQueuedAt: string | null
}

export interface OcrAttachmentSummary {
  attachmentId: number
  documentId: number
  documentSummary: string
  documentDirection: DocumentDirection
  documentStatus: string
  fileName: string
  mimeType: string
  fileSize: number
  versionNo: number
  ocrStatus: OcrStatus | null
  ocrError: string | null
  hasOcrText: boolean
  uploadedAt: string
  ocrUpdatedAt: string | null
}

export interface OcrAttachmentPage {
  content: OcrAttachmentSummary[]
  totalElements: number
  totalPages: number
  page: number
  size: number
}

export type OcrAttachmentStatusFilter = '' | 'NOT_RUN' | OcrStatus

export interface OcrAttachmentQuery {
  status?: Exclude<OcrAttachmentStatusFilter, ''>
  keyword?: string
  page: number
  size: 10 | 20 | 50
}

export type WorkflowCommand = { version?: number } & (
  | { action: 'submit'; reviewerId?: number }
  | { action: 'approve' | 'publish' }
  | { action: 'reject' | 'recall'; reason: string }
)

export interface Reviewer {
  id: number
  name: string
}

export type PendingQuery = Pick<
  DocumentQuery,
  'page' | 'size' | 'documentTypeId'
> & {
  direction?: DocumentDirection
}

export interface PendingApprovals extends Omit<DocumentPage, 'content'> {
  content: (DocumentSummary & {
    submittedByName: string
    submittedAt?: string
  })[]
  pendingCount: number
}
export interface AttachmentSignedUrl {
  url: string
  expiresAt: string
  expiresInSeconds: number
  disposition: 'inline' | 'attachment'
}

export type DispatchStatus = 'PENDING' | 'SENT'
export type RecipientKind = 'DEPARTMENT' | 'ORGANIZATION'

export interface DocumentRecipient {
  id: number
  documentId: number
  departmentId: number | null
  departmentName: string | null
  organizationId: number | null
  organizationName: string | null
  sendMethodId: number
  sendMethodName: string
  dispatchStatus: DispatchStatus
  sentDate: string | null
  createdAt: string
}

export interface RecipientInput {
  departmentId: number | null
  organizationId: number | null
  sendMethodId: number
}

export interface DocumentReplyLink {
  id: number
  sourceDocumentId: number
  targetDocumentId: number
  linkType: 'REPLY'
  createdAt: string
  relatedDocument: {
    id: number
    direction: DocumentDirection
    summary: string
    documentNumber?: string
    originalNumber?: string
    status: string
  }
}

export interface DocumentLinksResponse {
  repliedTo: DocumentReplyLink[]
  repliedBy: DocumentReplyLink[]
}
