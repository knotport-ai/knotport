// Under a task its bot handed on: each item the owner's other bots hold for it, with that item's workers.
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab, useBots } from '@/lib/bot-catalog'
import { cn } from '@/lib/class-names'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { Bot } from '../../../../shared/bot-types'
import type { ChatTaskHandoff } from '../../../../shared/bots/bot-chat-task-handoff'
import { chatTaskStateText } from '../../../../shared/bots/bot-chat-tasks'
import { formatBotItemNumber } from '../../../../shared/bots/bot-items'
import { botItemStatusName } from '../../../../shared/bots/bot-item-status-name'
import { ChatCounterpartFace } from './BotChatActivityLine'
import { BOT_TREE_STEP_CLASS } from './BotChatRowControls'
import { BotSidebarWorkerRows } from './BotSidebarWorkerRows'
import {
  BOT_SIDEBAR_ROW_GAP_CLASS,
  BOT_SIDEBAR_ROW_INSET_CLASS,
  BOT_SIDEBAR_STATUS_SLOT_CLASS
} from './bot-sidebar-row-layout'
import { TASK_ITEM_STATUS } from './bot-task-item-status'
import { BotItemStatusGlyph } from './items/BotItemStatusGlyph'
import { openBotItem } from './items/bot-item-open'

function openHandoff(bot: Bot, uid: string): void {
  void openBotHomeTab(bot).then(() => openBotItem(bot, uid))
}

function HandoffRow({
  hostId,
  bot,
  handoff,
  onOpen
}: {
  hostId: ExecutionHostId
  /** The bot holding the item; null while the catalog doesn't list it, when nothing can open. */
  bot: Bot | null
  handoff: ChatTaskHandoff
  onOpen?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { task } = handoff
  const status = TASK_ITEM_STATUS[task.state.kind]
  const name = botItemStatusName(status, t)
  const detail = chatTaskStateText(t, task.state)
  const label = [
    `${formatBotItemNumber(task.number)} ${task.title}`,
    bot?.name ?? handoff.bot.name,
    name,
    detail === name ? null : detail
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <div className="flex flex-col gap-0.5">
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            disabled={!bot}
            data-bot-task-handoff={task.uid}
            data-bot-fold-key={`handoff:${hostId}:${handoff.bot.botId}:${task.uid}`}
            data-sidebar-interactive-row={bot ? '' : undefined}
            aria-label={label}
            className={cn(
              'flex h-5.5 min-w-0 items-center rounded-md pr-2 text-left text-xs leading-4 text-muted-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
              BOT_SIDEBAR_ROW_INSET_CLASS,
              BOT_SIDEBAR_ROW_GAP_CLASS,
              bot ? 'cursor-pointer' : 'cursor-default opacity-80'
            )}
            onClick={() => {
              if (bot) {
                openHandoff(bot, task.uid)
                onOpen?.()
              }
            }}
          >
            <span className={BOT_SIDEBAR_STATUS_SLOT_CLASS}>
              <BotItemStatusGlyph status={status} />
            </span>
            <span aria-hidden className="shrink-0 tabular-nums">
              {formatBotItemNumber(task.number)}
            </span>
            <span className="min-w-0 flex-1 truncate text-foreground/85">{task.title}</span>
            <ChatCounterpartFace counterpart={handoff.bot} hostId={hostId} />
          </button>
        </TooltipTrigger>
        <TooltipContent
          side="right"
          sideOffset={6}
          collisionPadding={8}
          wrap="normal"
          className="max-w-[min(18rem,calc(100vw-1rem),var(--radix-tooltip-content-available-width,100vw))] [overflow-wrap:anywhere]"
        >
          <span className="line-clamp-4">{label}</span>
        </TooltipContent>
      </Tooltip>
      {bot && handoff.workers.length > 0 ? (
        <div className={BOT_TREE_STEP_CLASS}>
          <BotSidebarWorkerRows bot={bot} workers={handoff.workers} onOpen={onOpen} />
        </div>
      ) : null}
    </div>
  )
}

export function BotTaskHandoffRows({
  hostId,
  handoffs,
  onOpen
}: {
  /** The host both bots run on. */
  hostId: ExecutionHostId
  handoffs: readonly ChatTaskHandoff[]
  onOpen?: () => void
}): React.JSX.Element | null {
  const bots = useBots()
  if (handoffs.length === 0) {
    return null
  }
  return (
    <div className="flex flex-col gap-0.5">
      {handoffs.map((handoff) => (
        <HandoffRow
          key={`${handoff.bot.botId}:${handoff.task.uid}`}
          hostId={hostId}
          bot={bots.find((bot) => bot.hostId === hostId && bot.id === handoff.bot.botId) ?? null}
          handoff={handoff}
          onOpen={onOpen}
        />
      ))}
    </div>
  )
}

/** Rows it draws, for a windowed list's geometry. */
export function botTaskHandoffRowCount(handoffs: readonly ChatTaskHandoff[]): number {
  return handoffs.reduce((sum, handoff) => sum + 1 + handoff.workers.length, 0)
}
