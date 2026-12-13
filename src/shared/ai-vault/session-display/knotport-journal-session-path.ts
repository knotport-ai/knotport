const KNOTPORT_JOURNAL_SESSION_MARKER = '#knotport-journal:'

export function buildKnotportJournalSessionPath(dbPath: string, knotportSessionId: string): string {
  return `${dbPath}${KNOTPORT_JOURNAL_SESSION_MARKER}${knotportSessionId}`
}

export function splitKnotportJournalSessionPath(
  filePath: string
): { dbPath: string; knotportSessionId: string } | null {
  const index = filePath.lastIndexOf(KNOTPORT_JOURNAL_SESSION_MARKER)
  if (index <= 0) {
    return null
  }
  const dbPath = filePath.slice(0, index)
  const knotportSessionId = filePath.slice(index + KNOTPORT_JOURNAL_SESSION_MARKER.length)
  if (
    !knotportSessionId ||
    knotportSessionId.includes('/') ||
    knotportSessionId.includes('\\') ||
    knotportSessionId.includes('#')
  ) {
    return null
  }
  return { dbPath, knotportSessionId }
}

export function isKnotportJournalSessionPath(filePath: string): boolean {
  return splitKnotportJournalSessionPath(filePath) !== null
}
