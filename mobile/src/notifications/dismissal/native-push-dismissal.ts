import type { KnotportPushPayload } from '../payload-identity/push-payload'

export type NativeDismissal = {
  rememberAll(payloads: readonly KnotportPushPayload[]): Promise<void>
  wasDismissed(payload: KnotportPushPayload): Promise<boolean>
}
// Android and web use JavaScript storage; iOS requires the native ledger.
export const nativePushDismissal: NativeDismissal | null = null
