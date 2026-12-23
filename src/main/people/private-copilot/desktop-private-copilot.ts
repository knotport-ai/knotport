// Desktop wiring for Group/People Private Copilot.
// Connects `GroupPrivateCopilotService` to per-account private Bot Items stores
// (`bot-items-people-<hash>.sqlite`) and the shared native Delegate launcher.
import type { Bot } from '../../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import type { ChatSnapshot, ConversationId } from '../../../shared/conversations/chat-view'
import { projectBurstGroups } from '../../../shared/conversations/burst-group'
import type { AccountId } from '../../../shared/conversations/people'
import type { PrivateCopilotChangedEvent } from '../../../shared/conversations/private-copilot'
import { closeBotSession } from '../../bots/bot-chat-session'
import { dispatchDelegatedPrivateTask } from '../../bots/native-task-delegation'
import {
  ensureAccountConversationScope,
  readConversationScopeMemory
} from '../../conversations/conversation-scope'
import { getProfileUserDataPath } from '../../knotport-profiles/profile-storage-paths'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type { ChatService } from '../chat/chat-service'
import type { PeopleService } from '../people-service'
import { createDefaultPrivateCopilotEvaluator } from './private-copilot-evaluator'
import { readSuperagentOwnerMemory } from './private-copilot-superagent'
import {
  GroupPrivateCopilotService,
  type PrivateCopilotDelegatePort,
  type PrivateCopilotPrivateItemsPort
} from './private-copilot-service'

/** A run of short messages from one person is one turn, so read enough of them to fill the turns. */
const RECENT_MESSAGE_PAGE = 40
const RECENT_TURNS = 10

function createRuntimePrivateItemsPort(
  getRuntime: () => KnotportRuntimeService | null
): PrivateCopilotPrivateItemsPort {
  return {
    add: async (scope, input, actor) => {
      const host = getRuntime()?.botItems
      if (!host) {
        throw new Error('Knotport runtime unavailable')
      }
      const outcome = await host.people.store(scope).add(input, actor)
      host.people.changed(scope, [{ uid: outcome.uid, ownerBotId: actor.botId }])
      return outcome
    },
    cancel: async (scope, uid, reason, actor) => {
      const host = getRuntime()?.botItems
      if (!host) {
        return
      }
      await host.people
        .store(scope)
        .close(uid, 'canceled', reason, actor, [...OWNER_ACTS_FOR], Date.now())
      host.people.changed(scope, [{ uid, ownerBotId: actor.botId }])
    }
  }
}

function createRuntimeDelegatePort(
  getRuntime: () => KnotportRuntimeService | null
): PrivateCopilotDelegatePort {
  return {
    delegate: async (args) => {
      const runtime = getRuntime()
      if (!runtime) {
        throw new Error('Knotport runtime unavailable')
      }
      const launched = await dispatchDelegatedPrivateTask(runtime, args)
      return {
        sessionId: launched.sessionId,
        providerAgent: launched.providerAgent,
        providerModel: launched.providerModel
      }
    },
    cancelSession: async (sessionId) => {
      const runtime = getRuntime()
      if (runtime) {
        await closeBotSession(runtime, sessionId)
      }
    }
  }
}

export function createDesktopPrivateCopilot(deps: {
  prepareStore: (account: AccountId, path: string) => Promise<void>
  people: PeopleService
  getChat: () => ChatService | null
  listBots: () => readonly Bot[]
  getRuntime: () => KnotportRuntimeService | null
  onChanged: (event: PrivateCopilotChangedEvent) => void
}): GroupPrivateCopilotService {
  const resolveContactName = (accountId: AccountId): string | null => {
    const snap = deps.people.snapshot()
    if (snap.status !== 'ready') {
      return null
    }
    return snap.contacts.find((entry) => entry.person.id === accountId)?.person.name ?? null
  }

  return new GroupPrivateCopilotService({
    account: () => deps.people.currentAccount(),
    profilePath: getProfileUserDataPath,
    prepareStore: deps.prepareStore,
    chatSnapshot: (): ChatSnapshot => deps.getChat()?.snapshot() ?? { status: 'off' },
    listLocalBots: deps.listBots,
    evaluator: createDefaultPrivateCopilotEvaluator({
      getRuntime: deps.getRuntime,
      getSettings: () => {
        try {
          return deps.getRuntime()?.requireStore().getSettings() ?? null
        } catch {
          return null
        }
      },
      listLocalBots: deps.listBots
    }),
    privateItems: createRuntimePrivateItemsPort(deps.getRuntime),
    delegatePort: createRuntimeDelegatePort(deps.getRuntime),
    readRecentMessages: async (conversationId: ConversationId) => {
      const chat = deps.getChat()
      if (!chat) {
        return []
      }
      const page = await chat.history(conversationId, { limit: RECENT_MESSAGE_PAGE })
      if (!page.ok) {
        return []
      }
      return projectBurstGroups(
        page.value.messages.filter((msg) => !msg.deletedAt && msg.body.trim().length > 0)
      )
        .slice(-RECENT_TURNS)
        .map((item) => {
          const [first, body] =
            item.kind === 'burst'
              ? [item.burst.parts[0]!, item.burst.text]
              : [item.message, item.message.body]
          return {
            senderName: resolveContactName(first.senderId) ?? first.senderId,
            body,
            createdAt: first.createdAt
          }
        })
    },
    readConversationMemory: async (accountId, conversationId, kind) => {
      const scope = await ensureAccountConversationScope(accountId, {
        kind: kind === 'direct' ? 'people' : 'group',
        scopeId: conversationId
      })
      return readConversationScopeMemory(scope.memoryFilePath, 2_000)
    },
    readOwnerMemory: () =>
      readSuperagentOwnerMemory({ runtime: deps.getRuntime(), bots: deps.listBots() }),
    resolveContactName,
    onChanged: deps.onChanged
  })
}
