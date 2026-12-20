import {
  Archive,
  ArrowDown,
  ArrowUp,
  LayoutList,
  MessageSquarePlus,
  Pencil,
  Trash2
} from 'lucide-react'
import { ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { ChatTopic } from '../../../../shared/bots/bot-chat-topics'
import { editTopics } from './use-chat-topics'
import { openBotChats } from './open-bot-chats'

/** Where a sidebar group sits among the groups the sidebar shows (archived ones left out). */
export type TopicPosition = { index: number; count: number }

/** A sidebar group's menu, right-click and ⋯ alike. Archive group takes a named group itself, empty
 *  or not; Ungrouped only archives its chats. */
export function TopicGroupMenuItems({
  bot,
  group,
  position,
  kind,
  canArchive,
  offline,
  onNewChat,
  onArchive,
  onRename,
  onMove
}: {
  bot: Bot
  group?: ChatTopic
  position: TopicPosition
  kind: 'context' | 'dropdown'
  /** Null: the host keeps no archive, so no Archive group at all. */
  canArchive: boolean | null
  offline: boolean
  onNewChat: (() => void) | null
  onArchive: () => void
  onRename: () => void
  onMove: (delta: -1 | 1) => void
}) {
  const t = useTranslate()
  const Item = kind === 'context' ? ContextMenuItem : DropdownMenuItem
  const Separator = kind === 'context' ? ContextMenuSeparator : DropdownMenuSeparator
  return (
    <>
      <Item disabled={!onNewChat} onSelect={onNewChat ?? undefined}>
        <MessageSquarePlus className="size-3.5" />
        {t('bots.newChat.action', 'New chat')}
      </Item>
      {group ? (
        <Item onSelect={() => openBotChats(bot, group.id)}>
          <LayoutList className="size-3.5" />
          {t('bots.topics.overview', 'Topic overview')}
        </Item>
      ) : null}
      {group || canArchive !== null ? <Separator /> : null}
      {canArchive !== null ? (
        <Item disabled={offline || !canArchive} onSelect={onArchive}>
          <Archive className="size-3.5" />
          {t('bots.topics.archiveGroup', 'Archive group')}
        </Item>
      ) : null}
      {group ? (
        <>
          <Item disabled={offline} onSelect={onRename}>
            <Pencil className="size-3.5" />
            {t('bots.topics.rename', 'Rename group')}
          </Item>
          <Item disabled={offline || position.index === 0} onSelect={() => onMove(-1)}>
            <ArrowUp className="size-3.5" />
            {t('bots.topics.up', 'Move up')}
          </Item>
          <Item
            disabled={offline || position.index >= position.count - 1}
            onSelect={() => onMove(1)}
          >
            <ArrowDown className="size-3.5" />
            {t('bots.topics.down', 'Move down')}
          </Item>
          <Separator />
          <Item
            variant="destructive"
            disabled={offline}
            onSelect={() => void editTopics(bot, { action: 'delete', id: group.id })}
          >
            <Trash2 className="size-3.5" />
            {t('bots.topics.delete', 'Delete group and keep chats')}
          </Item>
        </>
      ) : null}
    </>
  )
}
