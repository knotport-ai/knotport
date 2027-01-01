// Whether a chat message is what the owner waits for: they asked, not long ago, and this answers it. Such
// a one reaches them at any hour. Somebody else who only names the owner asks something new instead, and
// follows what the owner chose for messages from people. One rule, for what comes now and for what came
// before alerts were counted.
import type { MessageSenderKindView } from '../conversations/chat-view'
import { extractDiscussionId, extractMessageThreadId } from '../conversations/message-thread'

const WAITED_FOR_MS = 60 * 60_000

/** One chat message, as far as it takes to tell what it answers: who, when and where, not a word of it. */
export type ChatTurn = {
  clientId: string
  serverId: string | null
  conversationId: string
  /** The thread it is in, or null in the chat itself. */
  threadId: string | null
  /** Its place in the chat. */
  sequence: number
  at: number
  senderKind: MessageSenderKindView
  /** The person who wrote it, or whose bot did. */
  accountId: string
  botId: string | null
  /** The bots it names. */
  asks: readonly string[]
  /** The message it replies to or quotes. */
  answers: string | null
}

/** The thread or discussion a message is in. */
export const threadOf = (metadata: Record<string, unknown> | null | undefined): string | null =>
  extractMessageThreadId(metadata) ?? extractDiscussionId(metadata)

/** The messages an answer may be to: the owner's own, and whoever asked a bot for something. */
export class RecentAsks {
  private readonly asks = new Map<string, ChatTurn>()

  constructor(private readonly ownerId: string) {}

  note(turns: readonly ChatTurn[]): void {
    for (const turn of turns) {
      const mayAsk = turn.accountId === this.ownerId || turn.asks.length > 0
      if (turn.senderKind === 'person' && mayAsk) {
        this.asks.set(turn.clientId, turn)
      }
    }
    const last = Math.max(...[...this.asks.values()].map(({ at }) => at))
    for (const { clientId, at } of this.asks.values()) {
      if (last - at > WAITED_FOR_MS) {
        this.asks.delete(clientId)
      }
    }
  }

  /** A reply to what the owner wrote, or a bot's word on what the owner asked of it. */
  answers(turn: ChatTurn): boolean {
    const before = [...this.asks.values()].filter(
      (ask) =>
        ask.conversationId === turn.conversationId &&
        ask.sequence < turn.sequence &&
        turn.at - ask.at <= WAITED_FOR_MS
    )
    const asked =
      turn.answers === null
        ? this.lastAskOf(turn, before)
        : before.find(({ serverId, clientId }) => [serverId, clientId].includes(turn.answers))
    return asked?.accountId === this.ownerId
  }

  /** What a bot answers without saying so: whoever named it last where it speaks now. */
  private lastAskOf({ botId, threadId }: ChatTurn, before: readonly ChatTurn[]) {
    return before
      .filter((ask) => botId !== null && ask.threadId === threadId && ask.asks.includes(botId))
      .toSorted((a, b) => a.sequence - b.sequence)
      .at(-1)
  }
}
