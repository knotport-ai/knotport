import type { DesktopMobileE2EEV2Session } from './mobile-e2ee-v2-desktop-session'
import { MAX_E2EE_CONTROL_BYTES, mobileE2EELaneForPayload } from './mobile-e2ee-lane-policy'

export function handleDesktopMobileE2EEV2Inbound(args: {
  session: DesktopMobileE2EEV2Session
  raw: string | Uint8Array<ArrayBufferLike>
  awaitingAuth: boolean
  onDecryptFailure: () => void
  onDecryptSuccess: () => void
  onAuth: (plaintext: string) => void
  onBinary: (plaintext: Uint8Array<ArrayBufferLike>) => void
  onText: (plaintext: string) => void
  onProtocolError: (reason: string) => void
}): void {
  const opened =
    typeof args.raw === 'string'
      ? args.session.openText(args.raw)
      : args.session.openBinary(args.raw)
  if (opened === null) {
    args.onDecryptFailure()
    return
  }
  const { payload: plaintext, lane } = opened
  if (
    (lane === 0 &&
      mobileE2EELaneForPayload(
        args.awaitingAuth ? 'control' : inboundMethod(plaintext),
        plaintext
      ) !== 0) ||
    (args.awaitingAuth && lane !== undefined && lane !== 0)
  ) {
    args.onProtocolError('Invalid E2EE payload or lane')
    return
  }
  args.onDecryptSuccess()
  if (args.awaitingAuth) {
    if (typeof plaintext !== 'string') {
      args.onProtocolError('Invalid binary message before authentication')
      return
    }
    args.onAuth(plaintext)
  } else if (typeof plaintext === 'string') {
    args.onText(plaintext)
  } else {
    args.onBinary(plaintext)
  }
}

function inboundMethod(plaintext: string | Uint8Array): string {
  if (typeof plaintext !== 'string' || Buffer.byteLength(plaintext) > MAX_E2EE_CONTROL_BYTES) {
    return 'other'
  }
  // Read the same top-level method as RPC dispatch, including JSON escapes and duplicate keys.
  try {
    const envelope: unknown = JSON.parse(plaintext)
    return envelope &&
      typeof envelope === 'object' &&
      'method' in envelope &&
      typeof envelope.method === 'string' &&
      envelope.method !== 'control'
      ? envelope.method
      : 'other'
  } catch {
    return 'other'
  }
}
