import React, { useId } from 'react'
import { ChevronDown, Cloud, Server } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import StatusIndicator from '@/components/sidebar/workspace-card/surface/StatusIndicator'
import { useTranslate } from '@/i18n/use-translate'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { getWorktreeStatusLabel } from '@/lib/workspace/activity/worktree-status'
import {
  botFoldLiveStatus,
  type BotWorkspaceLiveCounts
} from '../../../../shared/bots/bot-sidebar-workspaces'
import { FOLD_TOGGLE_CLASS } from './BotChatRowControls'

/** A row's fold: a bot's chats and workspaces, or a group's rooms. */
export type BotRowFold = {
  folded: boolean
  total: number
  counts: BotWorkspaceLiveCounts
  onToggle: (control: HTMLElement) => void
}

/** Subtle cloud badge for cloud-backed bots (e.g. OpenAI Dots). */
export function BotRowCloudBadge(): React.JSX.Element {
  const t = useTranslate()
  return (
    <Badge variant="compactSubtle" className="h-4" data-slot="bot-cloud-badge">
      <Cloud className="size-2.5 shrink-0" aria-hidden="true" />
      {t('bots.cloudBadge', 'Cloud')}
    </Badge>
  )
}

/** A paired server's bot: a glyph on its second line, the server's name in its tooltip, so the
 *  line keeps its width for what the bot is doing. */
export function BotRowHostIcon({ label }: { label: string }): React.JSX.Element {
  const t = useTranslate()
  const tip = t('bots.row.runsOn', 'Runs on {{host}}', { host: label })
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span role="img" aria-label={tip} className="flex shrink-0 items-center">
          <Server className="size-3" aria-hidden="true" />
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom">{tip}</TooltipContent>
    </Tooltip>
  )
}

/** The fold strip at a fold row's right edge, a bot's or a group's. */
export function BotRowFoldToggle({
  organize,
  botName,
  fold,
  working,
  priority
}: {
  organize?: React.ReactNode
  botName: string
  fold: BotRowFold
  /** The bot itself is working: the row's working mark sits here, on the strip. */
  working: boolean
  /** A supplied slot owns the row status, even when idle. */
  priority?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const statusId = useId()
  const { folded, counts } = fold
  const live = folded ? botFoldLiveStatus(counts) : null
  // One mark: a folded workspace's ask outranks the bot's own work, which outranks the rest.
  const mark =
    priority === undefined ? (live === 'permission' ? live : working ? 'working' : live) : null
  const label = folded
    ? t('bots.chats.unfold', 'Unfold {{name}}', { name: botName })
    : t('bots.chats.fold', 'Fold {{name}}', { name: botName })
  return (
    <div className="flex shrink-0 items-center gap-[5px]">
      {mark ? (
        <span className="flex items-center">
          <StatusIndicator status={mark} showTooltip={false} quiet />
        </span>
      ) : null}
      {organize ? (
        // A narrow sidebar gives the name this room: the organize menu comes back while the row is
        // under the pointer, holds focus, or has its menu open.
        <span
          data-bot-row-organize-slot=""
          className="flex @max-[227px]/bot-row:hidden @max-[227px]/bot-row:group-hover/bot-row:flex @max-[227px]/bot-row:group-focus-within/bot-row:flex @max-[227px]/bot-row:has-[[data-state=open]]:flex"
        >
          {organize}
        </span>
      ) : null}
      {priority}
      <button
        type="button"
        className={cn(FOLD_TOGGLE_CLASS, 'size-[22px] rounded-md hover:bg-foreground/10')}
        aria-label={label}
        aria-describedby={mark === 'working' ? statusId : undefined}
        aria-expanded={!folded}
        onClick={(event) => {
          event.stopPropagation()
          fold.onToggle(event.currentTarget)
        }}
        onKeyDown={(event) => event.stopPropagation()}
      >
        {/* Folded, only its most urgent live workspace's status: a bare count of every workspace it
          ever made said nothing at a glance. Folded or not, the bot's own work shows here too. */}
        {mark === 'working' ? (
          <span id={statusId} className="sr-only">
            {getWorktreeStatusLabel(mark)}
          </span>
        ) : null}
        <span className="flex size-4 items-center justify-center">
          <ChevronDown
            className={cn(
              'size-3.5 transition-transform duration-150 ease-out motion-reduce:transition-none',
              folded && '-rotate-90'
            )}
          />
        </span>
      </button>
    </div>
  )
}
