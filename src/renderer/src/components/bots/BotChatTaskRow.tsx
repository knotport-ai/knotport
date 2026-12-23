import { useUnreadTaskMail } from './items/bot-task-mail-read'
import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { AttachedWorktreeCards } from '@/components/sidebar/AttachedWorktreeCards'
import { SidebarFoldBody, useSidebarFoldPresence } from '@/components/sidebar/SidebarFoldBody'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab } from '@/lib/bot-catalog'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import { formatBotItemNumber } from '../../../../shared/bots/bot-items'
import { botItemStatusName } from '../../../../shared/bots/bot-item-status-name'
import { botItemWaitLine, botItemWaitReason } from '../../../../shared/bots/bot-item-wait-reason'
import { formatAgentTypeLabel } from '../../../../shared/agent-status/presentation/agent-type-label'
import type { Worktree } from '../../../../shared/worktree/types'
import type { BotChatTreeChat, BotChatTreeWorker } from '../../../../shared/bots/bot-chat-tree'
import {
  chatTaskRunLineText,
  chatTaskRunShortText,
  chatTaskRunText,
  type ChatTaskRun
} from '../../../../shared/bots/bot-chat-task-run'
import { chatTaskStateText, type ChatTask } from '../../../../shared/bots/bot-chat-tasks'
import { ChatCounterpartFace, counterpartKey } from './BotChatActivityLine'
import { CHAT_TASK_ROW_CLASS } from './bot-chat-task-row'
import { BotTaskDestinationButton } from './BotTaskDestinationButton'
import { BotSidebarTaskActions } from './BotSidebarTaskActions'
import { BotChatTaskRunMark } from './BotChatTaskRunMark'
import { BotSidebarWorkerRows } from './BotSidebarWorkerRows'
import { BotTaskHandoffRows } from './BotTaskHandoffRows'
import { TASK_ITEM_STATUS } from './bot-task-item-status'
import { BOT_TREE_STEP_CLASS } from './BotChatRowControls'
import {
  BOT_SIDEBAR_ROW_GAP_CLASS,
  BOT_SIDEBAR_ROW_INSET_CLASS,
  BOT_SIDEBAR_STATUS_SLOT_CLASS
} from './bot-sidebar-row-layout'
import { BotItemStatusGlyph } from './items/BotItemStatusGlyph'
import { openBotItem } from './items/bot-item-open'
import { formatWaitTime } from './bot-wait-copy'

/** What a task row's workers need to list under it in the sidebar. */
export type TaskLinesContext = {
  lineageChildrenByParentIdentity: ReadonlyMap<string, Worktree[]>
  notes: ReadonlyMap<string, string>
  onOpen: () => void
}

const FACES_SHOWN = 2

function openTask(bot: Bot, task: ChatTask): void {
  void openBotHomeTab(bot).then(() => openBotItem(bot, task.uid))
}

export function BotChatTaskRow({
  bot,
  chat,
  task,
  run,
  lines,
  workers,
  attention,
  sidebar
}: {
  bot: Bot
  chat: BotChatTreeChat
  task: ChatTask
  run: ChatTaskRun
  lines: readonly Worktree[]
  workers: readonly BotChatTreeWorker[]
  attention: boolean
  sidebar?: TaskLinesContext
}): React.JSX.Element {
  const t = useTranslate()
  // Below 720px a 320px popover and 288px side tooltip cannot sit side-by-side without clipping.
  const narrowViewport = useMediaQuery('(max-width: 720px)')
  // A task whose worker waits on the owner starts unfolded, so that worker keeps its line in sight.
  const [startedOpen] = useState(attention)
  const [manualOpen, setManualOpen] = useState<boolean | null>(null)
  // One handed to another bot shows that bot's item as soon as there is one.
  const handoffs = sidebar ? (task.handoffs ?? []) : []
  const open = manualOpen ?? (startedOpen || handoffs.length > 0)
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
  const status = sidebar ? botItemStatusName(TASK_ITEM_STATUS[task.state.kind], t) : null
  const detail = ended ? chatTaskRunText(t, ended.reason) : state
  const unseen = useUnreadTaskMail(bot, task.uid, sidebar ? task.ownerEvent : undefined)
  const update = unseen ? t('bots.activity.newUpdate', 'New update') : null
  const label = [
    update,
    task.title,
    status,
    detail === status ? null : detail,
    fullWait,
    ...bots,
    ...agents
  ]
    .filter(Boolean)
    .join(' · ')
  const ownWork = lines.length > 0 || workers.length > 0
  const foldable = sidebar !== undefined && (ownWork || handoffs.length > 0)
  const showWorkers = useSidebarFoldPresence(foldable && open)
  const buttonClassName = cn(
    'flex min-w-0 flex-1 cursor-pointer items-center text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
    BOT_SIDEBAR_ROW_GAP_CLASS,
    sidebar && BOT_SIDEBAR_ROW_INSET_CLASS
  )
  const tooltip = (
    <TooltipContent
      side={narrowViewport ? 'bottom' : 'right'}
      sideOffset={6}
      collisionPadding={8}
      wrap="normal"
      className="max-w-[min(18rem,calc(100vw-1rem),var(--radix-tooltip-content-available-width,100vw))] [overflow-wrap:anywhere]"
    >
      <span className="line-clamp-4">{label}</span>
    </TooltipContent>
  )
  const title = (
    <>
      <span aria-hidden className="shrink-0 tabular-nums text-muted-foreground">
        {formatBotItemNumber(task.number)}
      </span>
      <span className="min-w-0 truncate text-foreground">{task.title}</span>
    </>
  )
  const content = (
    <>
      <span
        className={
          sidebar
            ? BOT_SIDEBAR_STATUS_SLOT_CLASS
            : 'flex size-3.5 shrink-0 items-center justify-center'
        }
      >
        <BotItemStatusGlyph status={TASK_ITEM_STATUS[task.state.kind]} />
      </span>
      {sidebar ? (
        <span className={cn('flex min-w-0 items-center', BOT_SIDEBAR_ROW_GAP_CLASS)}>{title}</span>
      ) : (
        title
      )}
      {!sidebar ? (
        <span className="min-w-0 flex-1 basis-0 truncate text-right text-2xs in-data-home-chat-tasks:text-xs/4 @max-[13rem]/tasks:hidden">
          {state}
        </span>
      ) : null}
      <BotChatTaskRunMark run={run} />
      {faces.length > 0 ? (
        <span aria-hidden className="flex shrink-0 items-center gap-0.5">
          {faces.map((counterpart) => (
            <ChatCounterpartFace
              key={counterpartKey(counterpart)}
              counterpart={counterpart}
              hostId={bot.hostId}
            />
          ))}
          {everyone.length > faces.length ? (
            <span className="text-3xs tabular-nums in-data-home-chat-tasks:text-2xs/3.5">
              +{everyone.length - faces.length}
            </span>
          ) : null}
        </span>
      ) : null}
      {update ? (
        <span
          title={update}
          aria-label={update}
          className="size-1.5 shrink-0 rounded-full ml-auto bg-blue-500"
        />
      ) : null}
    </>
  )
  return (
    <div className="flex flex-col">
      <div
        data-sidebar-interactive-row=""
        data-bot-fold-key={sidebar ? `item:${bot.hostId}:${bot.id}:${task.uid}` : undefined}
        className={cn(CHAT_TASK_ROW_CLASS, 'group/task in-data-home-chat-tasks:text-xs/4')}
      >
        {!sidebar ? <span aria-hidden className="w-4 shrink-0" /> : null}
        {sidebar ? (
          <BotSidebarTaskActions
            bot={bot}
            chat={chat}
            uid={task.uid}
            label={label}
            className={buttonClassName}
            tooltip={tooltip}
            openHistoryFirst={
              unseen || (task.mailEvent !== undefined && task.state.kind === 'needs-you')
            }
            onOpenDetails={() => openTask(bot, task)}
          >
            {content}
          </BotSidebarTaskActions>
        ) : (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={label}
                className={buttonClassName}
                onClick={() => openTask(bot, task)}
              >
                {content}
              </button>
            </TooltipTrigger>
            {tooltip}
          </Tooltip>
        )}
        {sidebar && ownWork && chat.origin === 'home' && chat.formerHomeAt === undefined ? (
          <BotTaskDestinationButton
            bot={bot}
            taskTitle={task.title}
            lines={lines}
            workers={workers}
            onOpen={sidebar.onOpen}
          />
        ) : null}
        {foldable ? (
          <button
            type="button"
            aria-expanded={open}
            aria-label={
              open
                ? t('bots.chats.fold', 'Fold {{name}}', { name: task.title })
                : t('bots.chats.unfold', 'Unfold {{name}}', { name: task.title })
            }
            className="flex size-4 shrink-0 items-center justify-center rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            onClick={() => setManualOpen(!open)}
          >
            <ChevronRight className={cn('size-3', open && 'rotate-90')} />
          </button>
        ) : null}
      </div>
      {!sidebar && waitLine ? (
        <span className="truncate pr-2 pl-9 text-2xs leading-4 text-muted-foreground in-data-home-chat-tasks:text-xs/4">
          {waitLine}
        </span>
      ) : null}
      {!sidebar && reasonLine ? (
        <span
          data-task-run-reason=""
          className={cn(
            'line-clamp-2 pr-2 pl-9 text-2xs leading-4 in-data-home-chat-tasks:text-xs/4',
            run.kind === 'failed' ? 'text-destructive' : 'text-muted-foreground'
          )}
        >
          {reasonLine}
        </span>
      ) : null}
      {foldable || showWorkers ? (
        <SidebarFoldBody open={foldable && open}>
          {showWorkers && sidebar ? (
            <div className={cn('flex flex-col gap-0.5 pt-0.5', BOT_TREE_STEP_CLASS)}>
              {lines.length > 0 ? (
                <div data-bot-chat-worktrees="" className="flex flex-col">
                  <AttachedWorktreeCards
                    roots={[...lines]}
                    lineageChildrenByParentIdentity={sidebar.lineageChildrenByParentIdentity}
                    compactLine
                    lineOwnerHostId={bot.hostId}
                    lineNotes={sidebar.notes}
                    onOpen={sidebar.onOpen}
                  />
                </div>
              ) : null}
              <BotSidebarWorkerRows bot={bot} workers={workers} onOpen={sidebar.onOpen} />
              <BotTaskHandoffRows hostId={bot.hostId} handoffs={handoffs} onOpen={sidebar.onOpen} />
            </div>
          ) : null}
        </SidebarFoldBody>
      ) : null}
    </div>
  )
}
