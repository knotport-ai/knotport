import {
  readClaudeModelFallbackFrame,
  claudeModelFallbackText
} from '../../native-chat/transcript/notices/claude-model-fallback'
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '../journal/agent-session-turn-notice'
import { readWholeAgentSessionFailureFact } from '../failures/agent-session-failure'
import { AGENT_SESSION_RESTART_CONTINUATION_PRESENTATION } from '../lifecycle/stopping/agent-session-restart-continuation'
import { RESTART_CONTINUATION_ROW_PREFIX } from '../lifecycle/stopping/agent-session-stop-row-identity'
import { parseAgentJournalItemKey } from '../journal/agent-session-journal-item-key'
import type { AgentJournalStatusItem } from '../journal/agent-session-journal-types'
import type { AgentJournalTurnScope } from '../journal/agent-session-journal-turn-scope'
import { readAgentSessionKnotportStop } from '../lifecycle/stopping/agent-session-knotport-stop'
import { automationResultNoteOf } from '../../bots/bot-automation-result-note'
import { botMemoryUpdatedNoteOf, tidyUpNoteOf } from '../../bot-memory/views'
import { botContextNoteOf } from '../../bots/bot-context-note'
import { workerReportNoteOf } from '../../bots/bot-worker-report-note'
import { lookAroundOffNoteOf, tidyUpOffNoteOf } from '../../bots/bot-look-around-off-note'
import { connectorOfferOf } from '../../bots/bot-connector-offer'
import { botCreateOfferOf } from '../../bots/bot-proposal'
import { botImportDoneOf, botImportPlanOf } from '../../bots/bot-import-cards'
import { goalCardsOf } from '../../bots/bot-goal-cards'
import { botRequestCardOf } from '../../bots/bot-request-card'
import { googleSetupCardOf } from '../../google/google-setup-card'
import { composioSetupCardOf } from '../../composio/composio-setup-card'
import type { NativeChatTextBlock } from '../../native-chat/native-chat-types'
import { SentSessionRequestSchema } from '../../native-chat/transcript/events/sent-session-request'
import {
  AGENT_SESSION_COMPACTION_SKIPPED_PRESENTATION,
  isAgentSessionLegacyCompactionResult
} from '../conversation-context/agent-session-compaction'

/** A restart note saved before notes named their presentation, known by who wrote it. */
function isLegacyRestartContinuationNote(itemId: string | undefined): boolean {
  const identity = itemId === undefined ? null : parseAgentJournalItemKey(itemId)
  return (
    identity?.provider === 'knotport' &&
    identity.clientMessageId.startsWith(RESTART_CONTINUATION_ROW_PREFIX)
  )
}

/** A status row as the line a chat paints: named fields only, so a host-only key never leaks. */
export function structuredAgentSessionStatusBlock(
  body: AgentJournalStatusItem,
  turnScope?: AgentJournalTurnScope,
  itemId?: string
): NativeChatTextBlock {
  const failure = readWholeAgentSessionFailureFact(body.failure)
  const knotportStop = readAgentSessionKnotportStop(body.knotportStop)
  const automationResult = automationResultNoteOf(body)
  const workerReport = workerReportNoteOf(body)
  const botContext = botContextNoteOf(body)
  const botMemoryUpdated = botMemoryUpdatedNoteOf(body)
  const tidyUp = tidyUpNoteOf(body)
  const lookAroundOff = lookAroundOffNoteOf(body)
  const tidyUpOff = tidyUpOffNoteOf(body)
  const connectorOffer = connectorOfferOf(body)
  const botCreateOffer = botCreateOfferOf(body)
  const botImportPlan = botImportPlanOf(body)
  const botImportDone = botImportDoneOf(body)
  const botRequest = botRequestCardOf(body)
  const sentSessionRequest =
    'sentSessionRequest' in body
      ? SentSessionRequestSchema.safeParse(body.sentSessionRequest)
      : null
  const modelFallback =
    !failure && !knotportStop && body.presentation === undefined && body.tone === undefined
      ? readClaudeModelFallbackFrame(body.providerFrame)
      : null
  const googleSetup = googleSetupCardOf(body)
  const composioSetup = composioSetupCardOf(body)
  const presentation =
    body.presentation ??
    (modelFallback ? AGENT_SESSION_TURN_NOTICE_PRESENTATION : undefined) ??
    (body.tone === 'warning' && itemId !== undefined && isAgentSessionLegacyCompactionResult(itemId)
      ? AGENT_SESSION_COMPACTION_SKIPPED_PRESENTATION
      : isLegacyRestartContinuationNote(itemId)
        ? AGENT_SESSION_RESTART_CONTINUATION_PRESENTATION
        : undefined)
  return {
    type: 'text',
    text: modelFallback ? claudeModelFallbackText(modelFallback) : body.text,
    ...(presentation !== undefined ? { presentation } : {}),
    ...(body.contextClear !== undefined ? { contextClear: body.contextClear } : {}),
    ...(body.tone !== undefined ? { tone: body.tone } : modelFallback ? { tone: 'notice' } : {}),
    ...(body.providerFrame ? { providerFrame: body.providerFrame } : {}),
    ...(failure ? { failure } : {}),
    ...(body.liveRetryShown === true ? { liveRetryShown: true as const } : {}),
    ...(automationResult ? { automationResult } : {}),
    ...(workerReport ? { workerReport } : {}),
    ...(botContext ? { botContext } : {}),
    ...(botMemoryUpdated ? { botMemoryUpdated } : {}),
    ...(tidyUp ? { tidyUp } : {}),
    ...(lookAroundOff ? { lookAroundOff } : {}),
    ...(tidyUpOff ? { tidyUpOff } : {}),
    ...(connectorOffer ? { connectorOffer } : {}),
    ...(botCreateOffer ? { botCreateOffer } : {}),
    ...(botImportPlan ? { botImportPlan } : {}),
    ...(botImportDone ? { botImportDone } : {}),
    ...(botRequest ? { botRequest } : {}),
    ...(sentSessionRequest?.success ? { sentSessionRequest: sentSessionRequest.data } : {}),
    ...(googleSetup ? { googleSetup } : {}),
    ...(composioSetup ? { composioSetup } : {}),
    ...goalCardsOf(body),
    ...(body.forkedFrom
      ? {
          forkedFrom: {
            sessionId: body.forkedFrom.sessionId,
            ...(body.forkedFrom.sourceForked ? { sourceForked: true as const } : {}),
            ...(body.forkedFrom.sourceMissing ? { sourceMissing: true as const } : {})
          }
        }
      : {}),
    ...(body.harnessSwitch
      ? {
          harnessSwitch: {
            fromAgent: body.harnessSwitch.fromAgent,
            toAgent: body.harnessSwitch.toAgent,
            ...(body.harnessSwitch.toModel ? { toModel: body.harnessSwitch.toModel } : {})
          }
        }
      : {}),
    ...(body.compaction && presentation === 'compaction'
      ? {
          compaction: {
            ...(body.compaction.tokensBefore ? { tokensBefore: body.compaction.tokensBefore } : {}),
            ...(body.compaction.tokensAfter ? { tokensAfter: body.compaction.tokensAfter } : {}),
            ...(body.compaction.idle ? { idle: true as const } : {})
          }
        }
      : {}),
    ...(failure?.kind === 'usageLimitReached' && turnScope?.kind === 'turn'
      ? { usageLimitTurnItemId: turnScope.turnItemId }
      : {}),
    ...(knotportStop
      ? {
          knotportStop: {
            ...knotportStop,
            ...(turnScope?.kind === 'turn' ? { turnItemId: turnScope.turnItemId } : {})
          }
        }
      : {})
  }
}
