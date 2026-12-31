// An open item's row in the chat header's activity popover: its number, title, state and live mark.
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab } from '@/lib/bot-catalog'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import { formatBotItemNumber } from '../../../../shared/bots/bot-items'
import { botItemWaitLine, botItemWaitReason } from '../../../../shared/bots/bot-item-wait-reason'
import { formatAgentTypeLabel } from '../../../../shared/agent-status/presentation/agent-type-label'
import {
  chatTaskRunLineText,
  chatTaskRunShortText,
  chatTaskRunText,
  type ChatTaskRun
} from '../../../../shared/bots/bot-chat-task-run'
import { chatTaskStateText, type ChatTask } from '../../../../shared/bots/bot-chat-tasks'
import { ChatCounterpartFaces } from './BotChatActivityLine'
import { CHAT_TASK_ROW_CLASS } from './bot-chat-task-row'
import { BotChatTaskRunMark } from './BotChatTaskRunMark'
import { TASK_ITEM_STATUS } from './bot-task-item-status'
import { BOT_SIDEBAR_ROW_GAP_CLASS } from './bot-sidebar-row-layout'
import { BotItemStatusGlyph } from './items/BotItemStatusGlyph'
import { openBotItem } from './items/bot-item-open'
import { formatWaitTime } from './bot-wait-copy'

const FACES_SHOWN = 2

function openTask(bot: Bot, task: ChatTask): void {
  void openBotHomeTab(bot).then(() => openBotItem(bot, task.uid))
}

export function BotChatTaskRow({
  bot,
  task,
  run
}: {
  bot: Bot
  task: ChatTask
  run: ChatTaskRun
}): React.JSX.Element {
  const t = useTranslate()
  // Below 720px a 320px popover and 288px side tooltip cannot sit side-by-side without clipping.
  const narrowViewport = useMediaQuery('(max-width: 720px)')
  const everyone = task.state.kind === 'working' ? task.state.with : []
  // Workers get no face: its text counts them and the tooltip names their agents.
  const asked = everyone.filter((counterpart) => counterpart.kind !== 'worker')
  const faces = asked.slice(0, FACES_SHOWN)
  const ended = run.kind === 'failed' || run.kind === 'stopped' ? run : null
  // Activity rows give an error or usage limit its own line.
  const reasonLine =
    ended && (ended.kind === 'failed' || ended.reason.kind === 'usage-limit')
      ? chatTaskRunLineText(t, ended.reason)
      : null
  const waitReason =
    task.state.kind === 'waiting' ? botItemWaitReason(task.state.on, task.state.wakes) : null
  const waitLine = waitReason ? botItemWaitLine(waitReason, t, formatWaitTime) : null
  const fullWait = waitReason ? botItemWaitLine(waitReason, t, formatWaitTime, true) : null
  const state = reasonLine
    ? ''
    : ended
      ? chatTaskRunShortText(t, ended.reason)
      : waitLine
        ? ''
        : chatTaskStateText(t, task.state)
  const bots = asked.map((counterpart) => counterpart.name)
  const agents = new Set(
    everyone.flatMap((counterpart) =>
      counterpart.kind === 'worker' && counterpart.agent
        ? [formatAgentTypeLabel(counterpart.agent)]
        : []
    )
  )
  const detail = ended ? chatTaskRunText(t, ended.reason) : state
  const label = [task.title, detail, fullWait, ...bots, ...agents].filter(Boolean).join(' · ')
  return (
    <div className="flex flex-col">
      <div data-sidebar-interactive-row="" className={CHAT_TASK_ROW_CLASS}>
        <span aria-hidden className="w-4 shrink-0" />
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={label}
              className={cn(
                'flex min-w-0 flex-1 cursor-pointer items-center text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                BOT_SIDEBAR_ROW_GAP_CLASS
              )}
              onClick={() => openTask(bot, task)}
            >
              <span className="flex size-3.5 shrink-0 items-center justify-center">
                <BotItemStatusGlyph status={TASK_ITEM_STATUS[task.state.kind]} />
              </span>
              <span aria-hidden className="shrink-0 tabular-nums text-muted-foreground">
                {formatBotItemNumber(task.number)}
              </span>
              <span className="min-w-0 truncate text-foreground">{task.title}</span>
              <span className="min-w-0 flex-1 basis-0 truncate text-right text-2xs @max-[13rem]/tasks:hidden">
                {state}
              </span>
              <BotChatTaskRunMark run={run} />
              {faces.length > 0 ? (
                <span aria-hidden className="flex shrink-0 items-center gap-0.5">
                  <ChatCounterpartFaces counterparts={faces} hostId={bot.hostId} />
                  {everyone.length > faces.length ? (
                    <span className="text-3xs tabular-nums">+{everyone.length - faces.length}</span>
                  ) : null}
                </span>
              ) : null}
            </button>
          </TooltipTrigger>
          <TooltipContent
            side={narrowViewport ? 'bottom' : 'right'}
            sideOffset={6}
            collisionPadding={8}
            wrap="normal"
            className="max-w-[min(18rem,calc(100vw-1rem),var(--radix-tooltip-content-available-width,100vw))] [overflow-wrap:anywhere]"
          >
            <span className="line-clamp-4">{label}</span>
          </TooltipContent>
        </Tooltip>
      </div>
      {waitLine ? (
        <span className="truncate pr-2 pl-9 text-2xs leading-4 text-muted-foreground">
          {waitLine}
        </span>
      ) : null}
      {reasonLine ? (
        <span
          data-task-run-reason=""
          className={cn(
            'line-clamp-2 pr-2 pl-9 text-2xs leading-4',
            run.kind === 'failed' ? 'text-destructive' : 'text-muted-foreground'
          )}
        >
          {reasonLine}
        </span>
      ) : null}
    </div>
  )
}
