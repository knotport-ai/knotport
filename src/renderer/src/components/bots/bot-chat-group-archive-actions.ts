// Archive group and Restore group: the group itself and the chats in it change in one write on the
// bot's host, whose answer names exactly the chats that write changed, so the toast's Undo restores
// the group with those chats alone and leaves chats archived before untouched.
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type { Bot } from '../../../../shared/bot-types'
import type { ChatGroupArchiveResult, ChatTopic } from '../../../../shared/bots/bot-chat-topics'
import type { BotChatGroupArchivePlan } from '../../../../shared/bots/bot-chat-group-archive'
import { BOT_CHAT_ARCHIVE_GROUP_MAX } from '../../../../shared/rpc-contract/bot-chat-topic-params'
import { editTopics, editTopicsResult } from './use-chat-topics'

export type BotChatGroupArchiveOutcome = { archived: number; kept: number; group: boolean }

function undoAction(bot: Bot, id: string | null, chatIds: readonly string[]) {
  return {
    label: translate('bots.chats.archiveUndo', 'Undo'),
    onClick: () => void editTopics(bot, { action: 'unarchiveGroup', id, chatIds: [...chatIds] })
  }
}

function toastNamedGroupArchived(
  bot: Bot,
  group: ChatTopic,
  result: ChatGroupArchiveResult
): number {
  const kept = result.groups.find((g) => g.id === group.id)?.archiveKept?.length ?? 0
  const count = result.chatIds.length
  const message =
    count > 0
      ? translate(
          'bots.topics.groupArchived',
          'Moved {{name}} and {{count}} chats to History › Archived.',
          {
            name: group.name,
            count,
            defaultValue_one: 'Moved {{name}} and {{count}} chat to History › Archived.'
          }
        )
      : translate('bots.topics.groupArchivedEmpty', 'Moved {{name}} to History › Archived.', {
          name: group.name
        })
  toast(message, {
    id: `bot-group-archived:${bot.hostId}:${bot.id}:${group.id}`,
    ...(kept > 0
      ? {
          description: translate(
            'bots.topics.groupArchiveKept',
            '{{count}} pinned or active chats stay in the sidebar.',
            {
              count: kept,
              defaultValue_one: '{{count}} pinned or active chat stays in the sidebar.'
            }
          )
        }
      : {}),
    action: undoAction(bot, group.id, result.chatIds)
  })
  return kept
}

function toastChatsArchived(
  bot: Bot,
  title: string,
  count: number,
  skipped: number,
  undo: { label: string; onClick: () => void }
): void {
  const message =
    skipped > 0
      ? translate(
          'bots.topics.archiveGroupPartial',
          'Moved {{count}} chats to History › Archived ({{skipped}} pinned or active kept).',
          {
            count,
            skipped,
            defaultValue_one:
              'Moved {{count}} chat to History › Archived ({{skipped}} pinned or active kept).'
          }
        )
      : translate('bots.topics.archiveGroupDone', 'Moved {{count}} chats to History › Archived.', {
          count,
          defaultValue_one: 'Moved {{count}} chat to History › Archived.'
        })
  toast(message, { id: `bot-group-archived:${bot.hostId}:${bot.id}:${title}`, action: undo })
}

/** An older host archives no group: its chats alone, in batches, with their exact Undo. */
async function archiveChatsOnly(bot: Bot, chatIds: readonly string[]): Promise<boolean> {
  for (let offset = 0; offset < chatIds.length; offset += BOT_CHAT_ARCHIVE_GROUP_MAX) {
    const batch = chatIds.slice(offset, offset + BOT_CHAT_ARCHIVE_GROUP_MAX)
    if (!(await editTopics(bot, { action: 'archiveMany', chatIds: batch }))) {
      return false
    }
  }
  return true
}

function restoreChatsOnly(bot: Bot, chatIds: readonly string[]): void {
  void (async () => {
    for (let offset = 0; offset < chatIds.length; offset += BOT_CHAT_ARCHIVE_GROUP_MAX) {
      const batch = chatIds.slice(offset, offset + BOT_CHAT_ARCHIVE_GROUP_MAX)
      if (!(await editTopics(bot, { action: 'unarchiveMany', chatIds: batch }))) {
        return
      }
    }
  })()
}

/** Archives a sidebar group: a named group itself (empty or not) with its archivable chats, or
 *  Ungrouped's archivable chats (Ungrouped is no group of its own). One toast offers the exact Undo. */
export async function archiveBotChatGroup(input: {
  bot: Bot
  /** Undefined: Ungrouped. */
  group: ChatTopic | undefined
  title: string
  plan: BotChatGroupArchivePlan
  /** Whether the host archives groups themselves (`ChatTopics.groupArchive`). */
  groupArchive: boolean
}): Promise<BotChatGroupArchiveOutcome> {
  const { bot, group, title, plan, groupArchive } = input
  const skipped = plan.keep.length
  if (group && groupArchive) {
    const result = await editTopicsResult<ChatGroupArchiveResult>(bot, {
      action: 'archiveGroup',
      id: group.id,
      chatIds: plan.chatIds,
      keep: plan.keep
    })
    if (!result) {
      return { archived: 0, kept: skipped, group: false }
    }
    const kept = toastNamedGroupArchived(bot, group, result)
    return { archived: result.chatIds.length, kept, group: true }
  }
  if (plan.chatIds.length === 0) {
    toast(
      translate(
        'bots.topics.archiveGroupNone',
        'No archivable chats in {{name}}. Pinned or active chats stay in the sidebar.',
        { name: title }
      ),
      { id: `bot-group-archive-none:${bot.hostId}:${bot.id}:${title}` }
    )
    return { archived: 0, kept: skipped, group: false }
  }
  if (groupArchive) {
    const result = await editTopicsResult<ChatGroupArchiveResult>(bot, {
      action: 'archiveGroup',
      id: null,
      chatIds: plan.chatIds,
      keep: []
    })
    if (!result) {
      return { archived: 0, kept: skipped, group: false }
    }
    if (result.chatIds.length > 0) {
      toastChatsArchived(
        bot,
        title,
        result.chatIds.length,
        skipped,
        undoAction(bot, null, result.chatIds)
      )
    }
    return { archived: result.chatIds.length, kept: skipped, group: false }
  }
  if (!(await archiveChatsOnly(bot, plan.chatIds))) {
    return { archived: 0, kept: skipped, group: false }
  }
  toastChatsArchived(bot, title, plan.chatIds.length, skipped, {
    label: translate('bots.chats.archiveUndo', 'Undo'),
    onClick: () => restoreChatsOnly(bot, plan.chatIds)
  })
  return { archived: plan.chatIds.length, kept: skipped, group: false }
}

/** History's Restore group: the group back in the sidebar with every archived chat in it. */
export async function restoreBotChatGroup(bot: Bot, group: ChatTopic): Promise<boolean> {
  const result = await editTopicsResult<ChatGroupArchiveResult>(bot, {
    action: 'unarchiveGroup',
    id: group.id
  })
  if (result) {
    toast(
      translate('bots.topics.groupRestored', 'Restored {{name}} to the sidebar.', {
        name: group.name
      }),
      { id: `bot-group-restored:${bot.hostId}:${bot.id}:${group.id}` }
    )
  }
  return result !== null
}

/** Writes down a group one of its chats brought back to the sidebar (`botChatGroupArchiveView`), so
 *  it stays back once that chat goes quiet again. Quiet: the sidebar already shows it either way. */
export function persistRevivedBotChatGroup(bot: Bot, id: string): Promise<unknown> {
  return editTopicsResult(bot, { action: 'unarchiveGroup', id, chatIds: [] }, { quiet: true })
}
