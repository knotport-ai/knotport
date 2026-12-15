import { useLayoutEffect, useRef } from 'react'
import {
  ArrowUpRight,
  CalendarClock,
  ChevronDown,
  GitBranch,
  Layers2,
  MessageSquare
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeWorker } from '../../../../shared/bots/bot-chat-tree'
import type { Worktree } from '../../../../shared/worktree/types'
import { taskDestinations, type TaskDestination } from './bot-task-destinations'
import { useBotHostLabels } from './use-bot-host-label'

const ICON = { worktree: GitBranch, worker: MessageSquare, automation: CalendarClock }
const BUTTON =
  'flex h-5 shrink-0 cursor-pointer items-center justify-center gap-0.5 rounded-sm px-1 text-2xs tabular-nums text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=open]:bg-accent'

function openLabel(t: Translate, target: TaskDestination, host?: string): string {
  const name = [target.label, target.detail, host].filter(Boolean).join(' · ')
  switch (target.kind) {
    case 'worktree':
      return t('bots.chats.taskDestination.openWorktree', 'Open worktree {{name}}', { name })
    case 'worker':
      return t('bots.chats.taskDestination.openWorker', 'Open worker {{name}}', { name })
    case 'automation':
      return t('bots.chats.taskDestination.openAutomation', 'Open automation {{name}}', { name })
  }
}

function DestinationControl({
  taskTitle,
  targets
}: {
  taskTitle: string
  targets: TaskDestination[]
}): React.JSX.Element {
  const t = useTranslate()
  const labels = useBotHostLabels(
    targets.flatMap((target) => (target.hostId ? [target.hostId] : []))
  )
  const trigger = useRef<HTMLButtonElement>(null)
  const menuOpen = useRef(false)
  const selected = useRef(false)
  // If a refresh removes a target, retire this menu rather than reusing its selected index.
  useLayoutEffect(() => {
    const button = trigger.current
    return () => {
      if (!selected.current && (menuOpen.current || document.activeElement === button)) {
        const title = button?.parentElement?.querySelector<HTMLElement>('[data-sidebar-task]')
        // Let the retiring menu release its focus trap first.
        queueMicrotask(() => {
          if (
            title?.isConnected &&
            (document.activeElement === document.body || document.activeElement === button)
          ) {
            title.focus({ preventScroll: true })
          }
        })
      }
    }
  }, [])
  const labelFor = (target: TaskDestination) =>
    openLabel(t, target, target.hostId ? labels.get(target.hostId) : undefined)
  if (targets.length === 1) {
    const target = targets[0]!
    const Icon = ICON[target.kind]
    const label = labelFor(target)
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            ref={trigger}
            aria-label={label}
            className={BUTTON}
            onClick={target.open}
          >
            <Icon className="size-3" aria-hidden />
            <ArrowUpRight className="size-2.5" aria-hidden />
          </button>
        </TooltipTrigger>
        <TooltipContent
          side="right"
          collisionPadding={8}
          wrap="normal"
          className="max-w-72 [overflow-wrap:anywhere]"
        >
          {label}
        </TooltipContent>
      </Tooltip>
    )
  }
  const total = targets.length
  const label = t(
    'bots.chats.taskDestination.choose',
    'Choose a destination for {{name}} ({{total}})',
    { name: taskTitle, total }
  )
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        menuOpen.current = open
        if (open) {
          selected.current = false
        }
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button ref={trigger} type="button" aria-label={label} className={BUTTON}>
              <Layers2 className="size-3" aria-hidden />
              {total}
              <ChevronDown className="size-2.5" aria-hidden />
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent
          side="right"
          wrap="normal"
          collisionPadding={8}
          className="max-w-72 [overflow-wrap:anywhere]"
        >
          {label}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        aria-label={label}
        side="right"
        align="start"
        density="sidebar"
        collisionPadding={8}
        className="max-h-[min(20rem,var(--radix-dropdown-menu-content-available-height))] max-w-[min(20rem,calc(100vw-1rem))]"
        onCloseAutoFocus={(event) => {
          if (selected.current) {
            event.preventDefault()
          }
        }}
      >
        {targets.map((target) => {
          const Icon = ICON[target.kind]
          const name = labelFor(target)
          return (
            <DropdownMenuItem
              key={target.key}
              textValue={target.label}
              onSelect={() => {
                selected.current = true
                target.open()
              }}
            >
              <Icon aria-hidden />
              <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">{name}</span>
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function BotTaskDestinationButton({
  bot,
  taskTitle,
  lines,
  workers,
  onOpen
}: {
  bot: Bot
  taskTitle: string
  lines: readonly Worktree[]
  workers: readonly BotChatTreeWorker[]
  onOpen: () => void
}): React.JSX.Element | null {
  const repos = useAppStore((state) => state.repos)
  const deleteStateByWorktreeId = useAppStore((state) => state.deleteStateByWorktreeId)
  const targets = taskDestinations(bot, lines, workers, onOpen, { repos, deleteStateByWorktreeId })
  return targets.length ? (
    <DestinationControl
      key={JSON.stringify(targets.map((target) => target.key))}
      taskTitle={taskTitle}
      targets={targets}
    />
  ) : null
}
