// Archive and Restore for one bot chat: the row menu's, and History's one-click Restore. Both write
// the viewer's archive on the bot's host, whose notice re-reads the sidebar and History at once.
import { Archive, ArchiveRestore } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ContextMenuItem } from '@/components/ui/context-menu'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { isBotChatPinned } from '@/components/sidebar/sidebar-pin-sorting'
import type { Bot } from '../../../../shared/bot-types'
import { chatIsGoing, type BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { botChatArchivable } from '../../../../shared/bots/bot-chat-archive'
import { BOT_CHAT_ARCHIVE_GROUP_MAX } from '../../../../shared/rpc-contract/bot-chat-topic-params'
import { editTopics, useBotChatArchives } from './use-chat-topics'

export async function restoreBotChat(bot: Bot, chat: BotChatTreeChat): Promise<boolean> {
  return editTopics(bot, { action: 'unarchive', chatId: chat.chatId })
}

/** Whether a chat inside a sidebar group can be archived by "Archive group": ordinary, unarchived,
 *  unpinned, and idle (Home, pinned, and running chats stay in the sidebar). */
export function botChatEligibleForGroupArchive(chat: BotChatTreeChat, pinned: boolean): boolean {
  return (
    botChatArchivable(chat) &&
    !pinned &&
    chat.archivedAt === undefined &&
    !chatIsGoing(chat) &&
    chat.running.length === 0
  )
}

async function editArchiveBatches(
  bot: Bot,
  action: 'archiveMany' | 'unarchiveMany',
  chatIds: readonly string[]
): Promise<boolean> {
  for (let offset = 0; offset < chatIds.length; offset += BOT_CHAT_ARCHIVE_GROUP_MAX) {
    const batch = chatIds.slice(offset, offset + BOT_CHAT_ARCHIVE_GROUP_MAX)
    const ok = await editTopics(bot, { action, chatIds: batch })
    if (!ok) {
      return false
    }
  }
  return true
}

/** Archives all eligible active chats in a sidebar group into History › Archived, skipping pinned,
 *  Home, and running chats, with a single Undo toast to restore them. */
export async function archiveBotChatGroup(
  bot: Bot,
  groupTitle: string,
  chats: readonly BotChatTreeChat[],
  pinnedChatIds: readonly string[]
): Promise<{ archived: number; skipped: number }> {
  const eligible: BotChatTreeChat[] = []
  let skipped = 0
  for (const chat of chats) {
    if (botChatEligibleForGroupArchive(chat, isBotChatPinned(pinnedChatIds, chat))) {
      eligible.push(chat)
    } else {
      skipped += 1
    }
  }
  if (eligible.length === 0) {
    toast(
      translate(
        'bots.topics.archiveGroupNone',
        'No archivable chats in {{name}}. Pinned or active chats stay in the sidebar.',
        { name: groupTitle }
      ),
      { id: `bot-group-archive-none:${bot.hostId}:${bot.id}:${groupTitle}` }
    )
    return { archived: 0, skipped }
  }
  const chatIds = eligible.map((chat) => chat.chatId)
  const archived = await editArchiveBatches(bot, 'archiveMany', chatIds)
  if (!archived) {
    return { archived: 0, skipped }
  }
  const message =
    skipped > 0
      ? translate(
          'bots.topics.archiveGroupPartial',
          'Moved {{count}} chats to History › Archived ({{skipped}} pinned or active kept).',
          {
            count: chatIds.length,
            skipped,
            defaultValue_one:
              'Moved {{count}} chat to History › Archived ({{skipped}} pinned or active kept).'
          }
        )
      : translate('bots.topics.archiveGroupDone', 'Moved {{count}} chats to History › Archived.', {
          count: chatIds.length,
          defaultValue_one: 'Moved {{count}} chat to History › Archived.'
        })
  toast(message, {
    id: `bot-group-archived:${bot.hostId}:${bot.id}:${groupTitle}`,
    action: {
      label: translate('bots.chats.archiveUndo', 'Undo'),
      onClick: () => void editArchiveBatches(bot, 'unarchiveMany', chatIds)
    }
  })
  return { archived: chatIds.length, skipped }
}

/** Archive one chat; its toast offers Undo, a restore. */
export async function archiveBotChat(bot: Bot, chat: BotChatTreeChat): Promise<boolean> {
  const archived = await editTopics(bot, { action: 'archive', chatId: chat.chatId })
  if (archived) {
    toast(translate('bots.chats.archived', 'Moved to History › Archived.'), {
      id: `bot-chat-archived:${bot.hostId}:${bot.id}:${chat.chatId}`,
      action: {
        label: translate('bots.chats.archiveUndo', 'Undo'),
        onClick: () => void restoreBotChat(bot, chat)
      }
    })
  }
  return archived
}

/** Whether a row's menu offers Archive or Restore: an archived chat, or an ordinary side chat that
 *  isn't pinned. Only those rows mount `BotChatArchiveMenuItem`, so no other row reads the archive. */
export function botChatOffersArchive(chat: BotChatTreeChat, pinned: boolean): boolean {
  return chat.archivedAt !== undefined || (botChatArchivable(chat) && !pinned)
}

/** The row menu's Restore on an archived chat, else Archive; nothing on a host that keeps no archive. */
export function BotChatArchiveMenuItem({
  bot,
  chat,
  kind,
  offline
}: {
  bot: Bot
  chat: BotChatTreeChat
  kind: 'dropdown' | 'context'
  offline: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const supported = useBotChatArchives(bot) !== null
  if (!supported) {
    return null
  }
  const Item = kind === 'context' ? ContextMenuItem : DropdownMenuItem
  return chat.archivedAt !== undefined ? (
    <Item disabled={offline} onSelect={() => void restoreBotChat(bot, chat)}>
      <ArchiveRestore className="size-3.5" />
      {t('bots.chats.restore', 'Restore to sidebar')}
    </Item>
  ) : (
    <Item disabled={offline} onSelect={() => void archiveBotChat(bot, chat)}>
      <Archive className="size-3.5" />
      {t('bots.chats.archive', 'Archive')}
    </Item>
  )
}

/** An archived chat's Restore in History: back to the sidebar in one press. */
export function BotChatRestoreButton({
  bot,
  chat
}: {
  bot: Bot
  chat: BotChatTreeChat
}): React.JSX.Element | null {
  const t = useTranslate()
  if (chat.archivedAt === undefined) {
    return null
  }
  const label = t('bots.chats.restore', 'Restore to sidebar')
  return (
    <span
      className={cn(
        'relative inline-flex shrink-0',
        'pointer-events-none opacity-0 group-hover/bot-chat:pointer-events-auto group-hover/bot-chat:opacity-100 group-focus-within/bot-chat:pointer-events-auto group-focus-within/bot-chat:opacity-100'
      )}
    >
      <Button
        type="button"
        variant="ghost-on-accent"
        size="icon-xs"
        aria-label={label}
        title={label}
        data-bot-chat-restore=""
        onClick={(event) => {
          event.stopPropagation()
          void restoreBotChat(bot, chat)
        }}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <ArchiveRestore aria-hidden="true" className="size-3.5" />
      </Button>
    </span>
  )
}
