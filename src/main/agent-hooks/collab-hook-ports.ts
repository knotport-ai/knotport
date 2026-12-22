// What shared Project work needs from agent hooks. It registers here, so the hook layer never
// imports it and an unregistered host behaves exactly as before.
export type CollabHookPorts = {
  /** The pane's agent exited, so what it said it was doing no longer holds. */
  paneEnded: (paneKey: string) => void
  /** Why the pane may not make this write now, or null to let it through. Never rejects. */
  checkWrite: (write: {
    paneKey: string
    worktreeId: string | null
    toolInput: unknown
  }) => Promise<string | null>
  /** The pane a session Knotport runs itself speaks as, the same one its signals carry. */
  paneOfSession?: (sessionId: string) => { paneKey: string; worktreeId: string } | null
}

let ports: CollabHookPorts | null = null

export function setCollabHookPorts(next: CollabHookPorts | null): void {
  ports = next
}

export function notifyCollabPaneEnded(paneKey: string): void {
  ports?.paneEnded(paneKey)
}

export async function collabWriteRefusal(
  write: Parameters<CollabHookPorts['checkWrite']>[0]
): Promise<string | null> {
  return ports && write.paneKey ? ports.checkWrite(write) : null
}

export async function collabSessionWriteRefusal(write: {
  sessionId: string
  toolInput: unknown
}): Promise<string | null> {
  const pane = ports?.paneOfSession?.(write.sessionId)
  return pane ? collabWriteRefusal({ ...pane, toolInput: write.toolInput }) : null
}
