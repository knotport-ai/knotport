// Builds before speaking modes saved and sent a group's `replyMode` (who answers a post that
// mentions no one). Groups and commands from those builds are read, and groups answered to them,
// here only; nothing else reads a reply mode.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { BotGroup } from './bot-group-record-schema'
import { DEFAULT_BOT_GROUP_SPEAKING, type BotGroupMemberSpeaking } from './bot-group-speaking'

export const LegacyBotGroupReplyMode = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('bot'), botId: z.string().min(1) }),
    z.object({ kind: z.literal('all') }),
    z.object({ kind: z.literal('mentions') })
  ])
)
export type LegacyBotGroupReplyMode = z.infer<typeof LegacyBotGroupReplyMode>

type Speaking = Pick<BotGroup, 'speaking' | 'memberSpeaking'>

/**
 * A reply mode as speaking: `mentions` is When mentioned, `all` is Can join in, and `bot` is When
 * mentioned with that bot joining in. It replaces the group's setting and its exceptions, except
 * Muted ones, so a choice made in an older client never wakes a bot muted elsewhere.
 */
export function speakingFromReplyMode(
  replyMode: LegacyBotGroupReplyMode,
  previous: BotGroupMemberSpeaking = {}
): Speaking {
  const muted = Object.entries(previous).filter(
    ([id, speaking]) => speaking === 'muted' && (replyMode.kind !== 'bot' || id !== replyMode.botId)
  )
  const exceptions = Object.fromEntries(
    replyMode.kind === 'bot' ? [...muted, [replyMode.botId, 'join_in'] as const] : muted
  )
  return {
    speaking: replyMode.kind === 'all' ? 'join_in' : 'when_mentioned',
    ...(Object.keys(exceptions).length > 0 ? { memberSpeaking: exceptions } : {})
  }
}

/** The reply mode an older client shows for a group: All bots while agents join in, the one bot
 *  here that joins in, else Only when mentioned. It only shows it: this host decides who wakes. */
export function replyModeForOlderReaders(
  group: Pick<BotGroup, 'speaking' | 'memberSpeaking' | 'members'>
): LegacyBotGroupReplyMode {
  if (group.speaking === 'join_in') {
    return { kind: 'all' }
  }
  const joining = Object.entries(group.memberSpeaking ?? {}).flatMap(([id, speaking]) =>
    speaking === 'join_in' ? [id] : []
  )
  const [only] = joining
  return group.speaking === 'when_mentioned' &&
    joining.length === 1 &&
    group.members.some((member) => member.botId === only)
    ? { kind: 'bot', botId: only }
    : { kind: 'mentions' }
}

/** A group as a host answers with it: with the reply mode an older client needs to read it. */
export function withReplyModeForOlderReaders<T extends BotGroup>(
  group: T
): T & { replyMode: LegacyBotGroupReplyMode } {
  return { ...group, replyMode: replyModeForOlderReaders(group) }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isMember(record: Record<string, unknown>, botId: string): boolean {
  return (
    Array.isArray(record.members) &&
    record.members.some((member) => isRecord(member) && member.botId === botId)
  )
}

/**
 * A group record from a build of any version, with `speaking` set: an older build's reply mode is
 * translated and dropped, and a record with neither reads as When mentioned. A record that has
 * `speaking` comes back as it is, so this is both the one-time rewrite of stored groups and the
 * reader of an older host's answers.
 */
export function withBotGroupSpeaking(record: unknown): unknown {
  if (!isRecord(record) || record.speaking !== undefined) {
    return record
  }
  const { replyMode: stored, ...rest } = record
  const replyMode = LegacyBotGroupReplyMode.safeParse(stored).data
  // A default that left the room reached no one.
  return {
    ...rest,
    ...(replyMode && (replyMode.kind !== 'bot' || isMember(record, replyMode.botId))
      ? speakingFromReplyMode(replyMode)
      : { speaking: DEFAULT_BOT_GROUP_SPEAKING })
  }
}
