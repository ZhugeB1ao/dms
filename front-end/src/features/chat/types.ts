export interface SourceCitation {
  id: string
  type: 'link' | 'document'
  title: string
  documentId?: number
  attachmentId?: number
  description?: string
  url?: string
  fileType?: string
  fileSize?: string
  pageCount?: number
  previewText?: string
  text?: string
  score?: number
}

export interface Message {
  id: string
  role: 'user' | 'assistant'
  content: string
  timestamp?: string
  sources?: SourceCitation[]
}
