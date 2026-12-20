import { useState } from 'react'
import { AttachedWorktreeCards } from '@/components/sidebar/AttachedWorktreeCards'
import { SidebarFoldBody, useSidebarFoldPresence } from '@/components/sidebar/SidebarFoldBody'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import {
  botSidebarWorkerPagingLabel,
  type BotSidebarChatView
} from '../../../../shared/bots/bot-sidebar-tree'
import type { Worktree } from '../../../../shared/worktree/types'
import { cn } from '@/lib/class-names'
import { BOT_TREE_STEP_CLASS, BotChatPaging } from './BotChatRowControls'
import { BOT_SIDEBAR_WORKTREE_ROWS_CLASS, BotSidebarWorkerRows } from './BotSidebarWorkerRows'

type Page = Pick<BotSidebarChatView<Worktree>, 'lines' | 'workers'>

export function BotSidebarChatWorkers({
  bot,
  view,
  lineageChildrenByParentIdentity,
  notes,
  onOpen,
  onStep
}: {
  bot: Bot
  view: BotSidebarChatView<Worktree>
  lineageChildrenByParentIdentity: ReadonlyMap<string, Worktree[]>
  notes: ReadonlyMap<string, string>
  onOpen: () => void
  onStep: (chatId: string, steps: number) => void
}): React.JSX.Element {
  const t = useTranslate()
  const { chat, steps, paging, firstPage } = view
  const expanded = steps > 0
  const present = useSidebarFoldPresence(expanded)
  // Retain just the departing page while the grid closes. A reversal uses the current rows again.
  const [closing, setClosing] = useState<Page | null>(null)
  if (closing && (!present || expanded)) {
    setClosing(null)
  }
  const extra = firstPage
    ? {
        lines: view.lines.filter((line) => !firstPage.lines.some((first) => first.id === line.id)),
        workers: view.workers.slice(firstPage.workers.length)
      }
    : closing
  const rows = ({ lines, workers }: Page) => (
    <>
      {lines.length > 0 ? (
        <div className={BOT_SIDEBAR_WORKTREE_ROWS_CLASS}>
          <AttachedWorktreeCards
            roots={lines}
            lineageChildrenByParentIdentity={lineageChildrenByParentIdentity}
            compactLine
            lineOwnerHostId={bot.hostId}
            lineNotes={notes}
            onOpen={onOpen}
          />
        </div>
      ) : null}
      <BotSidebarWorkerRows bot={bot} workers={workers} onOpen={onOpen} />
    </>
  )
  const fewer = () => {
    setClosing(extra)
    onStep(chat.chatId, 0)
  }
  return (
    <div className={cn('flex flex-col gap-0.5', BOT_TREE_STEP_CLASS)}>
      {rows(firstPage ?? view)}
      {paging || expanded ? (
        <div className="flex flex-col">
          <SidebarFoldBody open={expanded}>
            {present && extra ? <div className="flex flex-col gap-0.5">{rows(extra)}</div> : null}
          </SidebarFoldBody>
          <BotChatPaging
            fixed
            className="pr-2 pb-1 pl-5.5"
            more={
              paging
                ? [
                    {
                      label: botSidebarWorkerPagingLabel(t, paging),
                      onClick: () => onStep(chat.chatId, steps + 1)
                    }
                  ]
                : []
            }
            onFewer={expanded ? fewer : null}
          />
        </div>
      ) : null}
    </div>
  )
}
