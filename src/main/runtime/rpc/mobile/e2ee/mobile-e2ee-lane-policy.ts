import {
  MOBILE_E2EE_V3_FRAME_OVERHEAD_BYTES,
  type MobileE2EELane
} from '../../../../../shared/remote-runtime/e2ee/node/mobile-e2ee-v3-node-session'

const CONTROL_METHODS = new Set([
  'control',
  'gateway.probe',
  'gateway.submit',
  'gateway.submitCommand',
  'gateway.events',
  'status.get',
  'chat.send',
  'agent.send',
  'agentSession.cancel',
  'agentSession.queuedMessageDelete',
  'agentSession.send',
  'agentSession.sendRecorded'
])
const BULK_METHODS = new Set([
  'files.readChunk',
  'files.saveChunk',
  'files.readTerminalArtifact',
  'files.readTerminalArtifactChunk',
  'files.writeTerminalArtifact',
  'terminal.read',
  'terminal.scrollback',
  'sessionTerminal.scrollback'
])
// Relay applies the limit to the complete encrypted frame.
export const MAX_E2EE_CONTROL_BYTES = 16 * 1024 - MOBILE_E2EE_V3_FRAME_OVERHEAD_BYTES
const ATTACHMENT_FIELDS =
  /^(?:attachments?|attachmentIds|attachmentPaths|images|files|ciphertext)$/i

export function mobileE2EELaneForPayload(
  method: string,
  plaintext: string | Uint8Array
): MobileE2EELane {
  if (BULK_METHODS.has(method) || /(?:attachment|scrollback)/i.test(method)) {
    return 2
  }
  if (
    typeof plaintext === 'string' &&
    CONTROL_METHODS.has(method) &&
    Buffer.byteLength(plaintext, 'utf8') <= MAX_E2EE_CONTROL_BYTES &&
    isLightweightEnvelope(plaintext)
  ) {
    return 0
  }
  return 1
}

function isLightweightEnvelope(plaintext: string): boolean {
  let parsed: unknown
  try {
    parsed = JSON.parse(plaintext)
  } catch {
    return false
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return false
  }
  const pending: unknown[] = [parsed]
  for (const value of pending) {
    if (typeof value !== 'object' || value === null) {
      continue
    }
    for (const [key, child] of Object.entries(value)) {
      if (
        ATTACHMENT_FIELDS.test(key) &&
        child !== null &&
        !(Array.isArray(child) && child.length === 0)
      ) {
        return false
      }
      if (typeof child === 'object' && child !== null) {
        pending.push(child)
      }
    }
  }
  return true
}
