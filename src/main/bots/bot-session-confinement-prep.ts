import type { Bot } from '../../shared/bot-types'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { markSessionTainted } from '../security/taint-policy'
import type { BotSessionStart } from './bot-session-start'
import { applyBotSessionStartConfinement } from './shared-groups/non-owner-confinement-enforcement'
import { resolveNonOwnerExternalTurnPolicy } from './shared-groups/non-owner-external-turn-policy'

/** Applies non-owner confinement, handoff ceiling confinement, taint tracking, and OpenAI Dots confinement before session creation. */
export function prepareBotSessionGuardrails(
  runtime: KnotportRuntimeService,
  effectiveBot: Bot,
  sessionId: string,
  input: BotSessionStart
): boolean {
  const ceilingConfined = input.permissionCeiling?.confined === true
  const confinementInput =
    ceilingConfined && !input.turnPolicy
      ? {
          ...input,
          confined: true,
          turnPolicy: resolveNonOwnerExternalTurnPolicy({
            botId: effectiveBot.id,
            scopeId: `handoff_${effectiveBot.id}_${sessionId}`,
            requesterId: `handoff:${sessionId}`,
            actsFor: input.actsFor?.actsFor ?? [{ kind: 'unknown' }]
          })
        }
      : input
  const isConfined = applyBotSessionStartConfinement(
    effectiveBot.agent,
    sessionId,
    confinementInput,
    runtime
  )
  if (input.tainted || input.permissionCeiling?.tainted) {
    const reasons = input.permissionCeiling?.taintReasons ?? ['bot_handoff']
    for (const reason of reasons) {
      markSessionTainted(sessionId, reason)
    }
  }
  if (input.openAiDotsLaunch) {
    runtime.setOpenAiDotsSessionLaunchOptions?.(sessionId, input.openAiDotsLaunch)
  } else if (isConfined && effectiveBot.agent === 'openai-dots') {
    runtime.setOpenAiDotsSessionLaunchOptions?.(sessionId, {
      confined: true,
      attachKnotportMcp: false
    })
  }
  return isConfined
}
