import { opensHostTab } from '../../shared/bots/bot-acts-for'
import { actsForTabPerson } from './team-share/teammate-rules'
import type { BotSessionStart } from './bot-session-start'
import { randomUUID } from 'node:crypto'
import {
  ordinaryOwnerToolMode,
  recordOrdinaryOwnerSend
} from '../security/ordinary-owner-execution'
import { structuredAgentSessionImmediatePermission } from '../native-chat/agent-session-wire/options/structured-agent-session-launch-permission'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { AGENT_CHAT_PERMISSION_MODE_OPTION_ID } from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import type { Bot, BotAgent } from '../../shared/bot-types'
import { resolveBotSessionPermissionMode } from './bot-session-permission-mode'
import { botOnSetup } from '../../shared/bots/bot-agent-setup'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { botStructuredHost } from './bot-structured-host'
import { botMessageBody } from './bot-chat-delivery'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { createStructuredAgentSessionForWorktree } from '../runtime/rpc/methods/structured-sessions/creation/structured-agent-session-create'
import { createBackgroundStructuredAgentSession } from '../runtime/rpc/methods/structured-agent-session-create-background'
import { closeStructuredAgentSessionChild } from '../runtime/agent-session/lifecycle/structured-agent-session-close'
import { botStartOptions } from './bot-start-options'
import { BotSessionRefusedError } from './bot-session-refused-error'
import { supportedStructuredSeedOptions } from '../runtime/agent-session/installation/structured-agent-runtime-metadata'
import { resolveAndApplyBotProviderFailover } from './bot-provider-failover'
import { prepareBotSessionGuardrails } from './bot-session-confinement-prep'

/** The selector native chat resolves a bot's home folder workspace by. */
export function botWorkspaceSelector(bot: Pick<Bot, 'folderWorkspaceId'>): string {
  return `id:${folderWorkspaceKey(bot.folderWorkspaceId)}`
}

/** A new native chat in the bot's home, through native chat's own create, on the bot's agent (and its
 *  model, options and permission override, if any); the launch adds the preamble. With `message`, that message starts it,
 *  under the caller's id so its turn can be found. A `background` one (a thread's or a run's) gets no
 *  tab; it waits in the bot's Activity. Nor does one a teammate started (`opensHostTab`). */
export async function startBotSession(
  runtime: KnotportRuntimeService,
  bot: Bot,
  input: BotSessionStart
): Promise<string> {
  const failover = await resolveAndApplyBotProviderFailover(runtime, {
    bot,
    currentAgent: bot.agent
  }).catch(() => null)
  const effectiveBot = failover ? failover.bot : bot
  const sessionId = input.sessionId ?? randomUUID()
  const isConfined = prepareBotSessionGuardrails(runtime, effectiveBot, sessionId, input)
  if (input.actsFor) {
    runtime.getOrchestrationDb().recordBotConversationActsFor(sessionId, input.actsFor)
  }
  // A model the agent no longer lists still goes through: the agent's own failure names it, as for any chat.
  const settings = () => runtime.requireStore().getSettings()
  const permissionMode = resolveBotSessionPermissionMode(
    effectiveBot.agent,
    effectiveBot.permissionMode,
    {
      confined: isConfined,
      settings: settings(),
      permissionCeiling: input.permissionCeiling
    }
  )
  const saved = botStartOptions(settings, effectiveBot, input.background === true)
  const launch = supportedStructuredSeedOptions(effectiveBot.agent, saved)
  const dropped = Object.keys(saved).filter((key) => !(key in launch))
  if (dropped.length) {
    console.warn(
      `[bots] ${effectiveBot.agent} no longer offers ${dropped.join(', ')}; starting without them`
    )
  }
  const options = {
    ...launch,
    ...(permissionMode ? { [AGENT_CHAT_PERMISSION_MODE_OPTION_ID]: permissionMode } : {})
  }
  const host = botStructuredHost(runtime, input.refuseDuringShutdown)
  const ordinaryOwner = input.message?.run?.ordinaryOwnerCurrent
  const firstOwnerMessageId = input.message?.clientMessageId
  const beforeFirstMessage =
    ordinaryOwner &&
    firstOwnerMessageId &&
    !isConfined &&
    !input.permissionCeiling &&
    !input.tainted
      ? async () => {
          await input.beforeFirstMessage?.()
          const sessionHost = await host()
          const provider = effectiveBot.agent
          const current = () => {
            const record = sessionHost.deps.store.getRecord(sessionId)
            return Boolean(
              ordinaryOwner() &&
              record &&
              record.provider === provider &&
              record.location.workspaceId === folderWorkspaceKey(effectiveBot.folderWorkspaceId) &&
              record.location.executionHostId === LOCAL_EXECUTION_HOST_ID &&
              record.location.wslDistro === null &&
              ordinaryOwnerToolMode(
                provider,
                record.permissionMode,
                structuredAgentSessionImmediatePermission(sessionHost.deps, record)
              )
            )
          }
          recordOrdinaryOwnerSend(sessionId, firstOwnerMessageId, current)
        }
      : input.beforeFirstMessage
  // A chat the owner made in a teammate's workspace is listed there, as theirs are: no host tab.
  const create =
    input.background ||
    input.actsFor?.listHolder !== undefined ||
    !opensHostTab(input.actsFor?.actsFor)
      ? createBackgroundStructuredAgentSession
      : createStructuredAgentSessionForWorktree
  const created = await create({
    runtime,
    ensureHost: host,
    caller: { callerKey: `bot:${effectiveBot.id}` },
    envelope: {
      sessionId,
      clientOperationId: mintAgentSessionOperationId(Date.now()),
      expectedRuntimeFence: null,
      payloadFingerprint: ''
    },
    worktree: botWorkspaceSelector(effectiveBot),
    agent: effectiveBot.agent,
    // Whom it acts for names its tab's person; background work has none.
    person: input.background ? 'no-one' : actsForTabPerson(effectiveBot, input.actsFor.actsFor),
    // A picked model replaces the default selection, so a default effort for another model never rides along.
    // Background work always replaces it: the chat defaults hold the owner's last pick in any chat.
    ...(launch.model || input.background
      ? { optionsMode: 'replace-model-selection' as const }
      : {}),
    ...(Object.keys(options).length || input.background ? { options } : {}),
    ...(input.message
      ? {
          firstMessage: {
            clientMessageId: input.message.clientMessageId,
            body: botMessageBody(input.message.text, input.message.run)
          }
        }
      : {}),
    userConversationName: input.userConversationName,
    beforeFirstMessage,
    beforeDelivery: input.beforeDelivery,
    atRest: true,
    activate: false
  })
  // An at-rest chat whose tab was unconfirmed still exists, and showing it publishes the tab again;
  // a first message would stay undelivered, so that start fails.
  if (!created.ok && (input.message || !(await host()).deps.store.getConversation(sessionId))) {
    throw new BotSessionRefusedError(effectiveBot.agent, created.refusal)
  }
  return sessionId
}

/** Stops a bot's conversation and removes its tab; its history stays. */
export const closeBotSession = (runtime: KnotportRuntimeService, sessionId: string) =>
  closeStructuredAgentSessionChild(sessionId, { runtime })

/** The bot as a chat on `agent` runs it: another agent starts on its own defaults, since the bot's
 *  launch belongs to its agent. */
export function botOnAgent(bot: Bot, agent: BotAgent | undefined): Bot {
  return agent && agent !== bot.agent ? botOnSetup(bot, { agent }) : bot
}
