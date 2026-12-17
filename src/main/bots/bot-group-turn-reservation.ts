import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  botGroupContext,
  type BotGroup,
  type BotGroupMessage,
  type BotGroupTurn
} from '../../shared/bots/bot-group'
import type { Bot } from '../../shared/bot-types'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { completedGroupReplies } from './bot-group-completed-replies'
import type { BotGroupRuntime } from './bot-group-runtime'
import { collectRemoteAnswers } from './bot-group-remote-answers'

/** One turn per bot in `botIds` that is a member, each with the room history its session has not
 *  seen (remote members' answers included), owed until native admission; and that history. */
export async function reserveGroupTurns(
  groups: BotGroupRuntime,
  group: BotGroup,
  threadId: string | undefined,
  bots: readonly Bot[],
  botIds: readonly string[],
  /** A turn's own operation id, such as an automation run's derived message id. */
  operationIdOf: (botId: string) => string | undefined = () => undefined,
  ownerTargets?: OwnerTargets
): Promise<{
  turns: BotGroupTurn[]
  contexts: Map<string, string>
  history: BotGroupMessage[]
  completed: Awaited<ReturnType<typeof completedGroupReplies>>
}> {
  const page = groups.store.roomMessages(group.id, threadId, 40)
  const completed = await completedGroupReplies(groups, page)
  // Remote answers are merged after that read, so one that arrived during it is in this context.
  const history = collectRemoteAnswers(groups, page)
  const contexts = new Map<string, string>()
  const turns = botIds.flatMap((botId) => {
    const bot = bots.find((bot) => bot.id === botId)
    const member = group.members.find((member) => member.botId === botId)
    if (!bot || !member) {
      return []
    }
    const operationId = operationIdOf(botId) ?? mintAgentSessionOperationId(Date.now())
    contexts.set(operationId, botGroupContext(history, completed, member))
    const { name: botName, avatar, agent } = bot
    return [
      {
        operationId,
        ...(ownerTargets
          ? { ownerPost: true as const, ...ownerTargets.get(member.sessionId) }
          : {}),
        botId,
        botName,
        avatar,
        agent,
        sessionId: member.sessionId
      }
    ]
  })
  return { turns, contexts, history, completed }
}

type OwnerTargets = Map<string, Pick<BotGroupTurn, 'botTurnEpoch' | 'steerIntoTurnItemId'>>

/** Read before taking the room lane. A replay uses the reservation already on the post. */
export async function observeGroupOwnerTurns(group: BotGroup): Promise<OwnerTargets> {
  const host = getStructuredAgentSessionHost()
  const targets: OwnerTargets = new Map()
  await Promise.all(
    group.members.map(async ({ sessionId }) => {
      const work = await host?.currentWork(sessionId).catch(() => null)
      const turn = work?.activeTurn()
      if (work && turn) {
        targets.set(sessionId, {
          botTurnEpoch: work.cursor.epoch,
          steerIntoTurnItemId: turn.item.itemId
        })
      }
    })
  )
  return targets
}
