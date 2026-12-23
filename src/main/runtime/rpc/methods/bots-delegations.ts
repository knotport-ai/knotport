// `bots.delegations`: what other bots and people sent the calling Bot in its shared DMs and Groups, and what
// it sent them. Only reads, and never takes a list it could not check for an empty one.
import {
  ConversationIdSchema,
  type ActiveAgentRunView,
  type ChatSnapshot,
  type ConversationId
} from '../../../../shared/conversations/chat-view'
import { OWNER_APPROVAL_STEP_LABEL } from '../../../../shared/conversations/agent-run-wire'
import { isOpenDelegationState } from '../../../../shared/conversations/delegation-state'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import {
  BotDelegationsParams,
  type BotDelegationsInput
} from '../../../../shared/rpc-contract/bots-delegate-params'
import type {
  BotDelegationEntry,
  BotDelegationsResult,
  BotDelegationProgress
} from '../../../../shared/bots/bot-delegations-list'
import {
  getActiveChatService,
  getActivePeopleService
} from '../../../people/chat/chat-service-slot'
import { defineMethod, InvalidArgumentError } from '../core'
import { resolveCallingBot } from './bots-peer-call-target'

/** The most the server lists for one chat. */
const READ_LIMIT = 200
const DEFAULT_SHOWN = 20
const READS_AT_ONCE = 4

type ReadyChat = Extract<ChatSnapshot, { status: 'ready' }>
type SharedChat = {
  id: ConversationId
  title: string
  botNames: ReadonlyMap<string, string>
}

function personNames(snapshot: ReadyChat): Map<string, string> {
  const names = new Map<string, string>()
  const people = getActivePeopleService()?.snapshot()
  for (const { person } of people?.status === 'ready' ? people.contacts : []) {
    names.set(person.id, person.name)
  }
  for (const { accountId, displayName } of (snapshot.groups ?? []).flatMap(
    (group) => group.members
  )) {
    if (!names.has(accountId)) {
      names.set(accountId, displayName)
    }
  }
  return names
}

/** The chats the bot is or was in: work sent before it left is still its own. */
function chatsOfBot(
  snapshot: ReadyChat,
  botId: string,
  people: ReadonlyMap<string, string>
): SharedChat[] {
  const direct = Object.values(snapshot.conversationsByPeer).flatMap((chat) =>
    chat
      ? [
          {
            id: chat.id,
            title: people.get(chat.peerAccountId) ?? chat.peerAccountId,
            botMembers: chat.botMembers ?? []
          }
        ]
      : []
  )
  return [...direct, ...(snapshot.groups ?? [])]
    .filter(({ botMembers }) => botMembers.some((member) => member.botId === botId))
    .map(({ id, title, botMembers }) => ({
      id,
      title,
      botNames: new Map(botMembers.map((member) => [member.botId, member.displayName]))
    }))
}

function progressOf(
  delegation: DelegationView,
  run: ActiveAgentRunView | undefined
): BotDelegationProgress | null {
  if (delegation.state !== 'requested' && delegation.state !== 'accepted') {
    return null
  }
  if (!run) {
    return delegation.state === 'requested' ? 'not-started' : 'working'
  }
  switch (run.state) {
    case 'queued':
      return 'not-started'
    case 'offline':
      return 'host-offline'
    case 'claimed':
    case 'working':
      return run.stepLabel === OWNER_APPROVAL_STEP_LABEL ? 'waiting-for-owner-approval' : 'working'
  }
}

function directionOf(delegation: DelegationView, botId: string): BotDelegationEntry['direction'] {
  return delegation.fromBotId === botId ? 'outgoing' : 'incoming'
}

function isWanted(delegation: DelegationView, botId: string, params: BotDelegationsInput): boolean {
  if (
    ![delegation.fromBotId, delegation.toBotId, delegation.passedFromBotId].some(
      (id) => id === botId
    )
  ) {
    return false
  }
  const { direction = 'all', state = 'all' } = params
  return (
    (direction === 'all' || direction === directionOf(delegation, botId)) &&
    (state === 'all' || (state === 'open') === isOpenDelegationState(delegation.state))
  )
}

export const BOT_DELEGATIONS_METHOD = defineMethod({
  name: 'bots.delegations',
  permission: 'workspace',
  share: 'not-shared',
  params: BotDelegationsParams,
  handler: async (params, context): Promise<BotDelegationsResult> => {
    const { bot, member } = resolveCallingBot(
      params,
      context,
      "This chat cannot read the bot's delegations."
    )
    const service = getActiveChatService()
    const snapshot = await service?.snapshotAsync()
    if (!service || snapshot?.status !== 'ready') {
      throw new InvalidArgumentError(
        'Knotport Cloud chat is not connected, so delegations cannot be read. This does not mean there are none.'
      )
    }
    // Someone else's chat reads the one conversation they are in, never the bot's others.
    const named = params.conversationId?.trim()
    if (member && named && named !== member.conversationId) {
      throw new InvalidArgumentError('This chat can only read delegations in its own conversation.')
    }
    const only = member?.conversationId ?? named
    if (only && !ConversationIdSchema.safeParse(only).success) {
      throw new InvalidArgumentError('Invalid conversation id.')
    }
    const people = personNames(snapshot)
    const all = chatsOfBot(snapshot, bot.id, people)
    const chats = only ? all.filter(({ id }) => id === only) : all
    if (only && chats.length === 0) {
      throw new InvalidArgumentError(`${bot.name} is not in that conversation.`)
    }

    const found: BotDelegationEntry[] = []
    const unchecked: string[] = []
    const pending = [...chats]
    const nameOf = (chat: SharedChat, accountId: string, botId: string | null): string =>
      botId
        ? (chat.botNames.get(botId) ?? botId)
        : accountId === snapshot.accountId
          ? 'your owner'
          : (people.get(accountId) ?? accountId)
    const readChats = async (): Promise<void> => {
      for (let chat = pending.shift(); chat; chat = pending.shift()) {
        const read = await service.delegations.listNow({
          conversationId: chat.id,
          limit: READ_LIMIT
        })
        if (!read.ok || !read.value.upToDate) {
          unchecked.push(chat.title)
        }
        const runs = service.agentRuns.snapshotActiveRunsForSession()[chat.id] ?? []
        for (const delegation of read.ok ? read.value.delegations : []) {
          if (isWanted(delegation, bot.id, params)) {
            found.push({
              delegation,
              direction: directionOf(delegation, bot.id),
              conversationTitle: chat.title,
              fromName: nameOf(chat, delegation.fromAccountId, delegation.fromBotId),
              toName: nameOf(chat, delegation.toAccountId, delegation.toBotId),
              progress: progressOf(
                delegation,
                runs.find((run) => run.delegationId === delegation.id)
              )
            })
          }
        }
      }
    }
    await Promise.all(Array.from({ length: READS_AT_ONCE }, readChats))

    found.sort(
      (a, b) =>
        Number(isOpenDelegationState(b.delegation.state)) -
          Number(isOpenDelegationState(a.delegation.state)) ||
        Date.parse(b.delegation.updatedAt) - Date.parse(a.delegation.updatedAt)
    )
    const entries = found.slice(0, params.limit ?? DEFAULT_SHOWN)
    return {
      botId: bot.id,
      botName: bot.name,
      chatCount: chats.length,
      entries,
      total: found.length,
      unchecked
    }
  }
})
