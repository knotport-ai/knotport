const PREFIX = 'write-approval:'

/** One notice per request, so a phone that already shows it never stacks a second. */
export function writeApprovalNoticeId(requestId: string): string {
  return `${PREFIX}${requestId}`
}

export function isWriteApprovalNoticeId(noticeId: string): boolean {
  return noticeId.startsWith(PREFIX)
}
