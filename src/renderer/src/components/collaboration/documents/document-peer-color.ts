const PEER_COLORS = 4

/** Sets `--document-peer-color`, the same for one person in every doc and on every device. */
export function documentPeerColorClass(accountId: string): string {
  let hue = 0
  for (const char of accountId) {
    hue = (hue * 31 + char.charCodeAt(0)) % PEER_COLORS
  }
  return `document-peer-${hue}`
}
