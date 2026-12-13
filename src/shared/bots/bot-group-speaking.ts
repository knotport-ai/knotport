import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { BotGroup } from './bot-group-record-schema'

/** When a group's agents speak: woken by a mention of them, by every post, or never. */
export const BOT_GROUP_SPEAKING = ['when_mentioned', 'join_in', 'muted'] as const
export type BotGroupSpeaking = (typeof BOT_GROUP_SPEAKING)[number]

export const DEFAULT_BOT_GROUP_SPEAKING: BotGroupSpeaking = 'when_mentioned'

/** The saved Settings default, read back: one this build doesn't know is When mentioned. */
export function normalizeBotGroupSpeaking(value: unknown): BotGroupSpeaking {
  return BOT_GROUP_SPEAKING.find((speaking) => speaking === value) ?? DEFAULT_BOT_GROUP_SPEAKING
}

/** As a command names it: a mode this build doesn't know is refused. */
export const BotGroupSpeakingSchema = lazyZodSchema(() => z.enum(BOT_GROUP_SPEAKING))

/** As a saved or listed group holds it: a newer build's mode reads as Muted, which wakes no one. */
export const StoredBotGroupSpeakingSchema = lazyZodSchema(() =>
  z.enum(BOT_GROUP_SPEAKING).catch('muted')
)

/** Members with their own speaking, keyed as mentions name them (a local bot by id, a remote one
 *  by `remoteMemberKey`). A member not listed uses the group's setting. */
export const BotGroupMemberSpeakingSchema = lazyZodSchema(() =>
  z.record(z.string().min(1), BotGroupSpeakingSchema)
)

export const StoredBotGroupMemberSpeakingSchema = lazyZodSchema(() =>
  z.record(z.string().min(1), StoredBotGroupSpeakingSchema)
)

export type BotGroupMemberSpeaking = z.infer<typeof BotGroupMemberSpeakingSchema>

type Speaking = Pick<BotGroup, 'speaking' | 'memberSpeaking'>

/** How one member speaks here: its own exception, else the group's setting. */
export function botGroupMemberSpeaking(group: Speaking, memberId: string): BotGroupSpeaking {
  return group.memberSpeaking?.[memberId] ?? group.speaking
}

/** The exceptions of members still in `memberIds`; undefined when none is left. */
export function memberSpeakingOf(
  memberSpeaking: BotGroupMemberSpeaking | undefined,
  memberIds: readonly string[]
): BotGroupMemberSpeaking | undefined {
  const kept = Object.entries(memberSpeaking ?? {}).filter(([id]) => memberIds.includes(id))
  return kept.length > 0 ? Object.fromEntries(kept) : undefined
}

export function sameBotGroupMemberSpeaking(
  a: BotGroupMemberSpeaking = {},
  b: BotGroupMemberSpeaking = {}
): boolean {
  const entries = Object.entries(a)
  return entries.length === Object.keys(b).length && entries.every(([id, mode]) => b[id] === mode)
}
