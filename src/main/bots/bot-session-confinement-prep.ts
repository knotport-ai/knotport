import { agentChatPermissionModes } from '../../shared/agent-launch/permissions/agent-chat-permission-support'
import type { Bot } from '../../shared/bot-types'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { markSessionTainted } from '../security/taint-policy'
import type { BotSessionStart } from './bot-session-start'
import { applyBotSessionStartConfinement } from './shared-groups/non-owner-confinement-enforcement'
import { resolveNonOwnerExternalTurnPolicy } from './shared-groups/non-owner-external-turn-policy'

/** Applies non-owner confinement, handoff ceiling confinement, taint tracking, and OpenAI Dots confinement before session creation. */
export async function prepareBotSessionGuardrails(
  runtime: KnotportRuntimeService,
  effectiveBot: Bot,
  sessionId: string,
  input: BotSessionStart
): Promise<boolean> {
  // Failover can change the provider between reservation and creation.
  if (
    input.permissionCeiling &&
    !agentChatPermissionModes(effectiveBot.agent)?.modes.includes('ask')
  ) {
    throw new Error('This provider cannot enforce the requested Bot permission ceiling.')
  }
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
  const isConfined = await applyBotSessionStartConfinement(
    effectiveBot.agent,
    sessionId,
    confinementInput,
    runtime
  )
  if (input.tainted || input.permissionCeiling?.tainted) {
    const reasons = input.permissionCeiling?.taintReasons?.filter((reason) => reason.trim())
    for (const reason of reasons?.length ? reasons : ['bot_handoff']) {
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
