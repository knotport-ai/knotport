// History's archived groups: each group as one folder row with its Restore, unfolding to the archived
// and inactive chats it holds. Restore brings the group back to the sidebar with its archived chats.
import { useState } from 'react'
import { ArchiveRestore, ChevronRight, Folder, FolderOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { ChatTopic } from '../../../../shared/bots/bot-chat-topics'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { restoreBotChatGroup } from './bot-chat-group-archive-actions'

export type BotHistoryArchivedGroup = { group: ChatTopic; hits: { chat: BotChatTreeChat }[] }

function ArchivedGroupRow({
  bot,
  group,
  hits,
  open,
  onToggle,
  renderChat
}: BotHistoryArchivedGroup & {
  bot: Bot
  open: boolean
  onToggle: () => void
  renderChat: (chat: BotChatTreeChat) => React.JSX.Element
}): React.JSX.Element {
  const t = useTranslate()
  const restoreLabel = t('bots.topics.restoreGroup', 'Restore group')
  const foldable = hits.length > 0
  const Icon = open && foldable ? FolderOpen : Folder
  const restore = (): void => void restoreBotChatGroup(bot, group)
  return (
    <div className="flex flex-col" data-bot-history-archived-group={group.id}>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div className="group/bot-history-group relative flex w-full min-w-0 items-center gap-1 rounded-md py-1.5 pr-2 pl-2 hover:bg-accent">
            <button
              type="button"
              aria-expanded={foldable ? open : undefined}
              aria-label={`${group.name} · ${hits.length}`}
              className="absolute inset-0 rounded-md focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
              onClick={(event) => {
                if (foldable && event.detail <= 1) {
                  onToggle()
                }
              }}
            />
            <span className="relative flex h-5 w-4 shrink-0 items-center justify-center text-muted-foreground">
              <Icon aria-hidden="true" className="size-3.5" />
            </span>
            <span className="pointer-events-none flex min-w-0 flex-1 items-center gap-1.5 pl-1">
              <span className="min-w-0 truncate text-[13px] leading-5 font-medium">
                {group.name}
              </span>
              <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                {hits.length}
              </span>
              <span className="flex-1" />
            </span>
            <Button
              type="button"
              variant="ghost-on-accent"
              size="xs-compact"
              aria-label={restoreLabel}
              title={restoreLabel}
              data-bot-group-restore=""
              className="relative shrink-0"
              onClick={restore}
            >
              <ArchiveRestore aria-hidden="true" className="size-3.5" />
              {t('bots.topics.restore', 'Restore')}
            </Button>
            {foldable ? (
              <ChevronRight
                aria-hidden="true"
                className={cn(
                  'pointer-events-none relative size-3.5 shrink-0 text-muted-foreground',
                  open && 'rotate-90'
                )}
              />
            ) : (
              <span aria-hidden="true" className="size-3.5 shrink-0" />
            )}
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent density="sidebar" className="max-w-64">
          <ContextMenuItem onSelect={restore}>
            <ArchiveRestore className="size-3.5" />
            {restoreLabel}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      {foldable && open ? (
        // Panel group rows use `pl-2` + `w-4` icon + `gap-1` + `pl-1` (32px label start), while
        // child `BotChatTreeGroup` rows start their icon at `pl-2` (8px), so `pl-6` (24px) aligns them.
        <div role="group" aria-label={group.name} className="min-w-0 pl-6">
          {hits.map(({ chat }) => renderChat(chat))}
        </div>
      ) : null}
    </div>
  )
}

/** The archived groups section; nothing while no group is archived. */
export function BotHistoryArchivedGroups({
  bot,
  groups,
  headingClassName,
  renderChat
}: {
  bot: Bot
  groups: readonly BotHistoryArchivedGroup[]
  headingClassName: string
  renderChat: (chat: BotChatTreeChat) => React.JSX.Element
}): React.JSX.Element | null {
  const t = useTranslate()
  // Every group starts folded, as History's chats do.
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set())
  if (groups.length === 0) {
    return null
  }
  const toggle = (id: string): void =>
    setOpen((current) => {
      const next = new Set(current)
      if (!next.delete(id)) {
        next.add(id)
      }
      return next
    })
  return (
    <section className="mb-3" data-bot-history-archived-groups="">
      <h3 className={headingClassName}>{t('bots.topics.archivedGroups', 'Archived groups')}</h3>
      {groups.map((entry) => (
        <ArchivedGroupRow
          key={entry.group.id}
          bot={bot}
          {...entry}
          open={open.has(entry.group.id)}
          onToggle={() => toggle(entry.group.id)}
          renderChat={renderChat}
        />
      ))}
    </section>
  )
}
