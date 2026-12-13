import type { BotGroup } from './bot-group-schema'
import { getBotHomes, type BotHomeOwner, type BotPlacedAt } from './bot-homes'
import { formatPlainTextPreview } from '../text/markdown-preview'

type BotHomeWorkspace = Parameters<typeof getBotHomes>[1][number]

/** One sidebar row, a bot's in Bots or a group's in Groups, with its loaded home. */
export type BotSidebarEntry<B, G, W> =
  | { kind: 'bot'; id: string; bot: B; home: W }
  | { kind: 'group'; id: string; group: G; home: W }

/** Bots and groups in one saved order: the phone draws them mixed, desktop draws groups apart, above. */
export function getBotSidebarEntries<
  B extends BotHomeOwner & { id: string },
  G extends BotHomeOwner & { id: string },
  W extends BotHomeWorkspace
>(
  bots: readonly B[],
  groups: readonly G[],
  workspaces: readonly W[],
  placedAt?: BotPlacedAt<BotHomeOwner>
): BotSidebarEntry<B, G, W>[] {
  const owners = [
    ...bots.map((bot) => ({ ...bot, entry: { kind: 'bot' as const, bot } })),
    ...groups.map((group) => ({ ...group, entry: { kind: 'group' as const, group } }))
  ]
  return getBotHomes(owners, workspaces, placedAt).map(({ bot: { entry }, home }) =>
    entry.kind === 'bot'
      ? { kind: 'bot', id: entry.bot.id, bot: entry.bot, home }
      : { kind: 'group', id: entry.group.id, group: entry.group, home }
  )
}

/** A group's members' bots, as loaded, in the room's member order. */
export function botGroupMemberBots<B extends { id: string }>(
  group: Pick<BotGroup, 'members'>,
  bots: readonly B[] | ReadonlyMap<string, B>
): B[] {
  return group.members.flatMap(
    (member) =>
      ('get' in bots ? bots.get(member.botId) : bots.find((bot) => bot.id === member.botId)) ?? []
  )
}

/** A group row's second line: the room's newest post, else who is in it, as a new bot's row says hello. */
export function botGroupRowLine(
  group: Pick<BotGroup, 'latest'>,
  members: readonly { name: string }[],
  ownerName: string
): { text: string; at: number | null } {
  if (group.latest) {
    const preview = formatPlainTextPreview(group.latest.text)
    if (preview) {
      return { text: `${group.latest.authorName ?? ownerName}: ${preview}`, at: group.latest.at }
    }
  }
  return { text: members.map((bot) => bot.name).join(', '), at: null }
}
