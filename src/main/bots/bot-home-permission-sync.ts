import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import { structuredAgentSessionPayloadFingerprint } from '../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import {
  AGENT_CHAT_PERMISSION_MODE_OPTION_ID,
  type NewChatPermissionSettings
} from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { isBotAgent, type Bot } from '../../shared/bot-types'
import { botHome } from '../../shared/bots/bot-home-of'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { isOrdinaryOwnerHome } from '../security/ordinary-owner-authority'
import { resolveBotSessionPermissionMode } from './bot-session-permission-mode'
import { requireStructuredHostUnlessShuttingDown } from './bot-structured-host'
import { isConfinedTurnPolicy } from './shared-groups/non-owner-tool-policy'

type Authority = Pick<KnotportRuntimeService, 'getSessionConfinementPolicy' | 'getOrchestrationDb'>
const queues = new Map<string, Promise<void>>()
const requests = new Map<string, number>()
// An unsuccessful explicit edit can retry on acquisition, unless a newer chat pick won.
const retry = new WeakMap<Authority, Map<string, string>>()

function ownerHome(runtime: Authority, bot: Bot, record: AgentSessionRecord) {
  const { sessionId, location } = record
  if (
    !isOrdinaryOwnerHome(bot) ||
    botHome(bot, 'owner') !== sessionId ||
    location.workspaceId !== folderWorkspaceKey(bot.folderWorkspaceId) ||
    location.executionHostId !== LOCAL_EXECUTION_HOST_ID ||
    location.wslDistro !== null ||
    sessionId.includes('-confined-') ||
    isConfinedTurnPolicy(runtime.getSessionConfinementPolicy(sessionId))
  ) {
    return false
  }
  const stamp = runtime.getOrchestrationDb().getBotConversationActsFor(sessionId)
  return (
    !stamp ||
    ((!stamp.listHolder || stamp.listHolder === 'owner') &&
      stamp.actsFor.length > 0 &&
      stamp.actsFor.every((asker) => asker.kind === 'owner'))
  )
}

export function followingHomePermission(
  runtime: Authority,
  bot: Bot,
  record: AgentSessionRecord,
  provider: string,
  settings: NewChatPermissionSettings
) {
  const pending = retry.get(runtime)
  if (pending && pending.get(record.sessionId) !== record.permissionPickId) {
    pending.delete(record.sessionId)
  }
  if (
    !isBotAgent(provider) ||
    !ownerHome(runtime, bot, record) ||
    (record.permissionPickId && pending?.get(record.sessionId) !== record.permissionPickId)
  ) {
    return null
  }
  return resolveBotSessionPermissionMode(provider, bot.permissionMode, { settings })
}

/** An explicit Bot edit supersedes even a legacy saved mode. Automatic passes respect chat picks. */
export async function syncBotHomePermission(
  runtime: KnotportRuntimeService,
  botId: string,
  followOnly: boolean
) {
  const request = (requests.get(botId) ?? 0) + 1
  requests.set(botId, request)
  try {
    await runKeyedSerializedOperation(queues, botId, async () => {
      const current = () => runtime.bots.list().find((bot) => bot.id === botId)
      const bot = current()
      if (!bot?.chatSessionId || !isOrdinaryOwnerHome(bot)) {
        return
      }
      const sessionId = bot.chatSessionId
      const host = await requireStructuredHostUnlessShuttingDown(runtime)
      const { store } = host.deps
      const record = store.getRecord(sessionId)
      if (
        !record ||
        store.deletedChats.hasSession(sessionId) ||
        store.isSessionUnreadable(sessionId) ||
        host.deps.toolFreeSession?.(sessionId) ||
        !isBotAgent(record.provider) ||
        !host.deps.agents.definition(record.provider) ||
        !ownerHome(runtime, bot, record) ||
        (followOnly && (requests.get(botId) !== request || record.permissionPickId))
      ) {
        return
      }
      const provider = record.provider
      const resolve = (saved: Bot) =>
        resolveBotSessionPermissionMode(provider, saved.permissionMode, {
          settings: runtime.requireStore().getSettings()
        })
      const value = resolve(bot)
      if (!value || (record.permissionMode === value && !record.permissionPickId)) {
        return
      }
      if (record.permissionPickId) {
        const pending = retry.get(runtime) ?? new Map()
        pending.set(sessionId, record.permissionPickId)
        retry.set(runtime, pending)
      }
      const fields = { key: AGENT_CHAT_PERMISSION_MODE_OPTION_ID, value }
      const result = await host.setOption(
        {
          callerKey: `bot:${bot.id}`,
          homePermissionCurrent: (latest) => {
            const saved = current()
            return (
              !!saved &&
              (!followOnly || requests.get(botId) === request) &&
              latest.provider === record.provider &&
              latest.permissionPickId === record.permissionPickId &&
              ownerHome(runtime, saved, latest) &&
              !host.deps.toolFreeSession?.(sessionId) &&
              resolve(saved) === value
            )
          }
        },
        {
          ...fields,
          envelope: {
            sessionId,
            expectedRuntimeFence: record.lease.runtimeFence,
            clientOperationId: mintAgentSessionOperationId(host.deps.now?.() ?? Date.now()),
            payloadFingerprint: structuredAgentSessionPayloadFingerprint({
              method: 'agentSession.setOption',
              sessionId,
              fields
            })
          }
        }
      )
      if (result.ok) {
        retry.get(runtime)?.delete(sessionId)
      } else {
        console.warn('[bots] Home permission sync deferred', result.refusal.code)
      }
    })
  } catch {
    console.warn('[bots] Could not sync the saved Bot permission to its Home.')
  } finally {
    if (requests.get(botId) === request) {
      requests.delete(botId)
    }
  }
}

export async function syncDefaultBotHomePermissions(runtime: KnotportRuntimeService) {
  await Promise.all(
    runtime.bots
      .list()
      .filter((bot) => bot.permissionMode == null && bot.chatSessionId)
      .map((bot) => syncBotHomePermission(runtime, bot.id, true))
  )
}
