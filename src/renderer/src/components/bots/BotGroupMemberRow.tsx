import { useId } from 'react'
import { Check } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { getTranslatedExecutionHostLabel } from '@/runtime/hosts/display/execution-host-label'
import type { Bot } from '../../../../shared/bot-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { BotAvatar } from './BotAvatar'
import { useBotHostLabel } from './use-bot-host-label'

export function BotGroupMemberRow({
  bot,
  purpose,
  on,
  disabled,
  showHost,
  hostLabel,
  describedBy,
  speaking,
  onToggle
}: {
  bot: Bot
  purpose: string | null
  on: boolean
  pop?: boolean
  disabled: boolean
  /** Bots span more than one computer: say which one this is. */
  showHost: boolean
  hostLabel?: string
  compact?: boolean
  /** Why it can't be picked. */
  describedBy?: string
  /** Its own speaking control, inline inside the same single-surface row. */
  speaking?: React.ReactNode
  onToggle: () => void
}): React.JSX.Element {
  return (
    <div
      className={cn(
        'flex min-h-9 items-center gap-1 rounded-lg px-2 py-1 transition-colors',
        on ? 'bg-muted/65 dark:bg-muted/40' : 'hover:bg-muted/40',
        disabled && 'opacity-50'
      )}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={on}
        aria-label={
          hostLabel ? [bot.name, purpose, hostLabel].filter(Boolean).join(' ') : undefined
        }
        disabled={disabled}
        aria-describedby={describedBy}
        onMouseDown={(event) => event.preventDefault()}
        onClick={onToggle}
        className="flex min-w-0 flex-1 items-center gap-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <BotAvatar bot={bot} className="size-6 shrink-0 rounded-[17%] text-xs" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium leading-tight text-foreground">
            {bot.name}
          </span>
          {purpose ? (
            <span className="block truncate text-xs leading-tight text-muted-foreground">
              {purpose}
            </span>
          ) : null}
        </span>
        {showHost ? <MemberHost hostId={bot.hostId} /> : null}
      </button>
      {speaking ? <div className="shrink-0">{speaking}</div> : null}
      <button
        type="button"
        tabIndex={-1}
        aria-hidden
        disabled={disabled}
        onMouseDown={(event) => event.preventDefault()}
        onClick={onToggle}
        className="flex size-5 shrink-0 items-center justify-center rounded-full"
      >
        {on ? (
          <Check className="size-3.5 text-foreground" />
        ) : (
          <span className="size-3.5 rounded-full border border-border/80" />
        )}
      </button>
    </div>
  )
}

function useMemberHost(hostId: ExecutionHostId): string {
  const t = useTranslate()
  const remote = useBotHostLabel(hostId)
  return hostId === LOCAL_EXECUTION_HOST_ID
    ? t('bots.groups.thisComputer', 'This computer')
    : (remote ?? getTranslatedExecutionHostLabel(hostId, t))
}

function MemberHost({ hostId }: { hostId: ExecutionHostId }): React.JSX.Element {
  const host = useMemberHost(hostId)
  return (
    <span className="max-w-28 shrink-0 truncate text-[11px] text-muted-foreground">{host}</span>
  )
}

export function BotGroupMemberHostGroup({
  hostId,
  showLabel,
  renderMembers
}: {
  hostId: ExecutionHostId
  showLabel: boolean
  renderMembers: (hostLabel?: string) => React.ReactNode
}): React.JSX.Element {
  const host = useMemberHost(hostId)
  const labelId = useId()
  return (
    <div
      role={showLabel ? 'group' : undefined}
      aria-labelledby={showLabel ? labelId : undefined}
      className="flex shrink-0 flex-col gap-1"
    >
      {showLabel ? (
        <div
          id={labelId}
          className="truncate px-2 pt-1 pb-0.5 text-[11px] font-medium text-muted-foreground"
        >
          {host}
        </div>
      ) : null}
      {renderMembers(showLabel ? host : undefined)}
    </div>
  )
}
