import type { BotChatIdentity } from '../../../bots/use-bot-chat-identity'
import { BotAvatarTile } from '../../../bots/BotAvatar'
import type { ChiefOfStaffAvatarState } from '../../../bots/chief-of-staff-avatar'
import { TomorrowAvatar } from '../../../bots/TomorrowAvatar'
import type { ReactNode } from 'react'
import { botProviderDisplayName } from '../../../../../../shared/bots/provider-failover'
import { sayAgentSessionFailureTranslated } from '../../messages/notices/agent-session-failure-words-text'
import { AgentSemanticLoader } from '@/components/agent/status/AgentSemanticLoader'
import type { AgentLoaderState } from '../../../../../../shared/native-chat/transcript/turns/native-chat-loader-state'
import { ChevronRight } from 'lucide-react'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  describeNativeChatTurnStatus,
  NATIVE_CHAT_TURN_STATUS_COPY
} from '../../../../../../shared/native-chat/transcript/turns/native-chat-turn-status'
import type { AgentTurnOutcome } from '../../../../../../shared/agent-status/lifecycle/agent-turn-outcome'
import { NativeChatStatusLabel } from './NativeChatStatusLabel'
import { useNativeChatElapsedSeconds } from './use-native-chat-elapsed-seconds'

/** 1.5x this line's 12px label. */
const LINE_LOADER_SIZE = 18

// Literal keys with literal fallbacks: a dynamic key registers no catalog reference.
export function turnStatusLabel(
  key: ReturnType<typeof describeNativeChatTurnStatus>['key'],
  duration: string,
  t: Translate = translate
): string {
  switch (key) {
    case 'workedFor':
      return t('components.native-chat.status.workedFor', NATIVE_CHAT_TURN_STATUS_COPY.workedFor, {
        value0: duration
      })
    case 'interruptedAfter':
      return t(
        'components.native-chat.status.interruptedAfter',
        NATIVE_CHAT_TURN_STATUS_COPY.interruptedAfter,
        { value0: duration }
      )
    case 'failedAfter':
      return t(
        'components.native-chat.status.failedAfter',
        NATIVE_CHAT_TURN_STATUS_COPY.failedAfter,
        { value0: duration }
      )
    case 'workingFor':
      return t(
        'components.native-chat.status.workingFor',
        NATIVE_CHAT_TURN_STATUS_COPY.workingFor,
        { value0: duration }
      )
  }
}

function normalizeStatusStep(value: string): string {
  return value
    .trim()
    .replace(/[.…\u2026]+$/g, '')
    .trim()
    .toLowerCase()
}

function resolveDisplayStepLabel(
  stepLabel: string | null | undefined,
  localizedWorking: string
): string | null {
  const trimmed = stepLabel?.trim()
  if (!trimmed) {
    return null
  }
  const normalized = normalizeStatusStep(trimmed)
  if (!normalized || normalized === 'working') {
    return null
  }
  const normalizedLocalized = normalizeStatusStep(localizedWorking)
  if (normalizedLocalized && normalized === normalizedLocalized) {
    return null
  }
  return trimmed
}

/** Run the clock beneath the prompt; after settlement its duration toggles turn details. */
export function NativeChatWorkingStatus({
  bot,
  pendingLabel,
  stepLabel,
  startedAt,
  opening = false,
  workedSeconds,
  verdict,
  usageLimitProvider,
  expanded = false,
  onToggleExpanded,
  actions,
  beforeStep,
  joinsBelow = false,
  compact = false,
  atFoot = false,
  loader
}: {
  bot?: BotChatIdentity | null
  pendingLabel?: string
  /** Sanitized live step label from `agent_run.progress`, shown as `Working for Ns · <stepLabel>`. */
  stepLabel?: string | null
  startedAt: number | null
  /** The host has not taken the turn's message yet: the clock reads zero and does not run. */
  opening?: boolean
  workedSeconds?: number | null
  verdict?: AgentTurnOutcome
  usageLimitProvider?: string
  expanded?: boolean
  onToggleExpanded?: () => void
  /** Controls at the line's end. */
  actions?: ReactNode
  /** Controls that keep their place while the step after them changes. */
  beforeStep?: ReactNode
  /** A work or compaction row sits right below, so the line draws it the small gap under it
   *  (`-mb-2`; the slot estimate agrees). */
  joinsBelow?: boolean
  /** Compact 12px density for Group chat & 1:1 People DM working rows. */
  compact?: boolean
  /** The ended turn's line at its foot, in the live line's own size. */
  atFoot?: boolean
  /** Leads the line, where no other line of the same turn carries the loader. */
  loader?: AgentLoaderState
}): React.JSX.Element {
  const t = useTranslate()
  const elapsedSeconds = useNativeChatElapsedSeconds(
    startedAt,
    workedSeconds == null && !pendingLabel && !opening
  )

  const { key, duration } = describeNativeChatTurnStatus({
    workedSeconds,
    elapsedSeconds,
    verdict
  })
  const label =
    pendingLabel ??
    (key === 'failedAfter' && usageLimitProvider
      ? sayAgentSessionFailureTranslated('usageLimitReached', {
          agent: botProviderDisplayName(usageLimitProvider)
        })
      : turnStatusLabel(key, duration, t))
  const detailsLabel = t(
    'components.native-chat.status.toggleDetails',
    NATIVE_CHAT_TURN_STATUS_COPY.toggleDetails
  )
  const active = workedSeconds == null && !pendingLabel
  const dawnPuffState: ChiefOfStaffAvatarState =
    bot?.reactiveState ??
    (active
      ? 'working'
      : verdict === 'interruption' || verdict === 'failure'
        ? 'needs-you'
        : 'idle')
  const identity = bot ? (
    <span role="img" aria-label={bot.name} className="mr-1 shrink-0">
      {bot.dawnPuff ? (
        <TomorrowAvatar state={dawnPuffState} className="size-4.5 text-2xs" />
      ) : (
        <BotAvatarTile src={bot.src} fallback={bot.fallback} className="size-4.5 text-2xs" />
      )}
    </span>
  ) : null
  // `tabular-nums`: the live clock reflows its own label every second otherwise.
  const className = cn(
    'flex items-center gap-1 text-chat-foreground-faint tabular-nums',
    atFoot ? 'text-sm leading-relaxed' : 'text-xs leading-[1.42]',
    atFoot && key === 'failedAfter' && 'text-destructive',
    compact ? 'min-h-5' : 'min-h-6',
    !actions && joinsBelow && '-mb-2'
  )
  const caret =
    workedSeconds != null && onToggleExpanded ? (
      <ChevronRight
        className={cn(
          'size-3.5 transition-transform motion-reduce:transition-none',
          expanded && 'rotate-90'
        )}
        aria-hidden="true"
      />
    ) : null
  const localizedWorking = t(
    'components.native-chat.status.working',
    NATIVE_CHAT_TURN_STATUS_COPY.working
  )
  const trimmedStep = active ? resolveDisplayStepLabel(stepLabel, localizedWorking) : null
  const content = (
    <>
      {loader ? (
        <AgentSemanticLoader
          state={loader}
          size={LINE_LOADER_SIZE}
          className="relative top-px mr-0.5 text-chat-foreground"
        />
      ) : null}
      {identity}
      {bot?.showName ? <span className="mr-1 text-chat-foreground">{bot.name}</span> : null}
      <span className={cn(compact && 'shrink-0 whitespace-nowrap')}>
        <NativeChatStatusLabel label={label} duration={duration} settled={!active} />
      </span>
      {beforeStep}
      {trimmedStep ? (
        <>
          <span aria-hidden className="text-chat-foreground-faint">
            ·
          </span>
          <span data-native-chat-step-label="" className="truncate">
            {trimmedStep}
          </span>
        </>
      ) : null}
      {caret}
    </>
  )
  // Built inline, not in a nested function, so the React Compiler memoizes this component.
  const line =
    workedSeconds != null && onToggleExpanded ? (
      <button
        type="button"
        data-native-chat-turn-status="settled"
        className={cn(
          className,
          'w-full text-left hover:text-chat-foreground-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
        )}
        aria-label={bot ? `${bot.name}, ${label}, ${detailsLabel}` : detailsLabel}
        aria-expanded={expanded}
        onClick={onToggleExpanded}
      >
        {content}
      </button>
    ) : (
      <div
        className={className}
        data-native-chat-turn-status={active ? 'active' : 'settled'}
        // Once settled, screen readers read the visible "Worked for…" text instead.
        aria-label={
          active
            ? [
                bot?.name,
                t(
                  'components.native-chat.status.responding',
                  NATIVE_CHAT_TURN_STATUS_COPY.responding
                )
              ]
                .filter(Boolean)
                .join(', ')
            : undefined
        }
      >
        {content}
      </div>
    )
  return actions ? (
    <div
      className={cn(
        'flex min-h-6 items-center gap-x-2',
        usageLimitProvider && 'flex-wrap',
        joinsBelow && '-mb-2'
      )}
    >
      <div className={cn('min-w-0', !usageLimitProvider && 'flex-1')}>{line}</div>
      {actions}
    </div>
  ) : (
    line
  )
}
