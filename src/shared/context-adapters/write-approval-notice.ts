const PREFIX = 'write-approval:'

/** One notice per request, so a phone that already shows it never stacks a second. */
export function writeApprovalNoticeId(requestId: string): string {
  return `${PREFIX}${requestId}`
}

/** The request a notice is for; null for any other notice. */
export function writeApprovalOfNotice(noticeId: string): string | null {
  return isWriteApprovalNoticeId(noticeId) ? noticeId.slice(PREFIX.length) : null
}

export function isWriteApprovalNoticeId(noticeId: string): boolean {
  return noticeId.startsWith(PREFIX)
}
