// A group chat on this computer the bot is a member of, by its message sequence.
import { GoalProbeTargetSchemas } from '../../../../shared/bots/bot-goal-probes'
import type { BotGroupMessage } from '../../../../shared/bots/bot-group-schema'
import { PROBE_PAGE, type GoalProbeAdapter } from './probe-adapter'

/** The newest messages of a group; null when the bot is not in it. */
export type GroupMessageReader = (
  botId: string,
  groupId: string,
  limit: number
) =>
  | Pick<BotGroupMessage, 'id' | 'sequence' | 'author' | 'text' | 'createdAt' | 'threadId'>[]
  | null

export function groupChatProbe(read: GroupMessageReader): GoalProbeAdapter {
  const messagesOf = (target: Record<string, unknown>, botId: string, limit: number) => {
    const { groupId } = GoalProbeTargetSchemas.group_chat.parse(target)
    const messages = read(botId, groupId, limit)
    if (!messages) {
      throw new Error('This bot is not in that group.')
    }
    return { groupId, messages }
  }
  const newest = (messages: readonly { sequence: number }[], from: number): number =>
    Math.max(from, ...messages.map(({ sequence }) => sequence))
  return {
    minIntervalMs: 60 * 1000,
    head: async (target, { botId }) => String(newest(messagesOf(target, botId, 1).messages, 0)),
    poll: async (target, watermark, { botId }) => {
      const since = Number(watermark)
      if (!Number.isSafeInteger(since)) {
        throw new Error('unreadable group watermark')
      }
      const { groupId, messages } = messagesOf(target, botId, PROBE_PAGE)
      return {
        facts: messages
          // The bot's own lines are its own work, not news.
          .filter(
            ({ sequence, author }) =>
              sequence > since && !(author.kind === 'bot' && author.id === botId)
          )
          .map((message) => ({
            source: 'group' as const,
            key: message.id,
            event: 'message',
            summary: `${message.author.kind === 'bot' ? message.author.name : 'Owner'}: ${message.text.replace(/\s+/g, ' ')}`,
            occurredAt: message.createdAt,
            ...(message.threadId ? { anchor: `group:${groupId}:${message.threadId}` } : {}),
            fields: { place: groupId, from_owner: message.author.kind === 'owner' }
          })),
        watermark: String(newest(messages, since))
      }
    }
  }
}
