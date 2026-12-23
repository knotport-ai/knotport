import type {
  NativeChatMessage,
  NativeChatTextBlock
} from '../../../../../../shared/native-chat/native-chat-types'
import { journalItemProvider } from '../../../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { nativeChatNoticeBlock } from '../../../../../../shared/native-chat/transcript/notices/native-chat-notice'
import { readWholeAgentSessionFailureFact } from '../../../../../../shared/agent-session/failures/agent-session-failure'

/** Returns the sole usage-limit notice block when `message` is a pure usage-limit notice row
 *  (no other blocks); null for mixed-content rows or non-usage-limit notices. */
export function nativeChatUsageLimitNoticeBlock(
  message: NativeChatMessage
): NativeChatTextBlock | null {
  if (message.role !== 'system' || message.blocks.length !== 1) {
    return null
  }
  const block = nativeChatNoticeBlock(message.blocks)
  if (
    block === undefined ||
    block !== message.blocks[0] ||
    block.knotportStop !== undefined ||
    readWholeAgentSessionFailureFact(block.failure)?.kind !== 'usageLimitReached'
  ) {
    return null
  }
  return block
}

/** True unless `message` is a pure usage-limit notice suppressed by the dock card. */
export function drawsNonSuppressedUsageLimitRow(
  message: NativeChatMessage,
  usageLimitNoticeDraws?: (message: NativeChatMessage) => boolean
): boolean {
  return (
    nativeChatUsageLimitNoticeBlock(message) === null || usageLimitNoticeDraws?.(message) === true
  )
}

/** Which pure usage-limit notices still draw outside a subagent sheet: the transcript's turn's
 *  (`nativeChatTranscriptUsageLimitTurnItemId`), and any offering Antigravity sign-in recovery. */
export function nativeChatUsageLimitNoticeDraws(
  transcriptTurnItemId: string | null,
  offersAuthRecovery?: (block: NativeChatTextBlock) => boolean
): ((message: NativeChatMessage) => boolean) | undefined {
  if (transcriptTurnItemId === null && offersAuthRecovery === undefined) {
    return undefined
  }
  return (message) => {
    const block = nativeChatUsageLimitNoticeBlock(message)
    return (
      block !== null &&
      (block.usageLimitTurnItemId === transcriptTurnItemId || offersAuthRecovery?.(block) === true)
    )
  }
}

/** Turns whose usage-limit notice the dock stands in for, with the provider that ran out: the turn
 *  keeps its own cause after the chat moves to another provider. */
export function nativeChatTurnUsageLimits(
  messages: readonly NativeChatMessage[],
  turnKeys: readonly (string | undefined)[],
  usageLimitNoticeDraws?: (message: NativeChatMessage) => boolean
): Map<string, { usageLimitProvider: string; usageLimitTurnItemId: string }> {
  const limits = new Map<string, { usageLimitProvider: string; usageLimitTurnItemId: string }>()
  for (const [index, turnKey] of turnKeys.entries()) {
    const message = messages[index]
    if (turnKey === undefined || message?.role !== 'system') {
      continue
    }
    const id = nativeChatUsageLimitNoticeBlock(message)?.usageLimitTurnItemId
    const source = id && journalItemProvider(id)
    if (source && !usageLimitNoticeDraws?.(message)) {
      limits.set(turnKey, { usageLimitProvider: source, usageLimitTurnItemId: id })
    }
  }
  return limits
}
