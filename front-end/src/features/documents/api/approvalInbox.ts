import { env } from '@/config/env.ts'

// Status alone also matches work assigned to others and drafts awaiting publication.
export const canLoadApprovalInbox = () => env.mockEnabled
export const inboxUnavailable = 'Pending approvals are not available yet.'

export class ApprovalInboxUnavailableError extends Error {
  constructor() {
    super(inboxUnavailable)
    this.name = 'ApprovalInboxUnavailableError'
  }
}
