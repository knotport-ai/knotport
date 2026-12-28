// Scans of one host, in the order they started. A scan that started before another may not replace
// that one's answer on screen, so a slow earlier scan can't undo a newer one.
const turns = new Map<string, number>()
let lastTurn = 0

/** Starts a scan of `scanKey`; the returned check says whether it is still the latest one started. */
export function startWorkspacePortScanTurn(scanKey: string): () => boolean {
  const turn = ++lastTurn
  turns.set(scanKey, turn)
  return () => turns.get(scanKey) === turn
}
