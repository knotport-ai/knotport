// Outbox helper for flushing offline-created `pending_create` unified groups ahead of messages.
import type { ChatOutboxPorts } from './chat-outbox'
import type { StoredGroupCreateOutboxRow } from './chat-store-schema'
import { ChatRequestError } from './chat-sync-client'

const RETRY_MAX_MS = 30_000

function parsePayloadObject(raw: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid group_create_outbox payload')
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: validated non-null plain object above.
  return parsed as Record<string, unknown>
}

export async function flushPendingGroupCreateRow(
  pending: StoredGroupCreateOutboxRow,
  ports: ChatOutboxPorts,
  now: () => number,
  random: () => number,
  retryDelay: (attempts: number, retryAfterSeconds: number | null, rnd: () => number) => number,
  isStopped: () => boolean
): Promise<void> {
  try {
    if (isStopped()) {
      return
    }
    const payload = parsePayloadObject(pending.payloadJson)
    const result = await ports.withAuth((auth) =>
      ports.client.createGroupConversationRaw(auth, payload)
    )
    if (isStopped()) {
      return
    }
    if (result.status === 'off') {
      await ports.store.recordGroupCreateRetry(
        pending.convId,
        pending.attempts,
        now() + RETRY_MAX_MS,
        'signed_out'
      )
      return
    }
    ports.onReachable(true)
    await ports.store.completePendingGroupCreate(pending.convId, result.value)
    if (!isStopped()) {
      ports.onTouched([pending.convId, result.value.id])
    }
  } catch (error) {
    if (isStopped()) {
      return
    }
    ports.onReachable(error instanceof ChatRequestError)
    const attempts = pending.attempts + 1
    const retryAfter = error instanceof ChatRequestError ? error.retryAfterSeconds : null
    const delay = retryDelay(attempts, retryAfter, random)
    await ports.store
      .recordGroupCreateRetry(
        pending.convId,
        attempts,
        now() + delay,
        error instanceof Error ? error.message : 'group_create_failed'
      )
      .catch(() => null)
  }
}
