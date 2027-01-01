import { useRef } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { NativeChatLiveLine } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-live-line'
import {
  describeNativeChatTurnFoot,
  nativeChatFootThought,
  type NativeChatAwaitedPrompt
} from '../../../../../../shared/native-chat/transcript/turns/native-chat-turn-foot-status'
import { useRetryCountdownSeconds } from '../../messages/reasoning/use-retry-countdown-seconds'
import { nativeChatFootLabelText } from './native-chat-foot-label'
import { NativeChatFootThought, NativeChatFootThoughtTrigger } from './NativeChatFootThought'
import { NativeChatThinkingFor } from './NativeChatThinkingFor'
import { NativeChatRingSpinner } from './NativeChatRingSpinner'
import { useNativeChatFootFollow } from './use-native-chat-foot-follow'

type FootLineProps = {
  line: NativeChatLiveLine | null
  awaiting: NativeChatAwaitedPrompt | null
  /** The transcript ends on this turn's steps or time bar, which the line sits close under. */
  joinsAbove: boolean
  /** When the thought the agent is on began, on this client's clock; null counts from its first sight. */
  thinkingStartedAt?: number | null
  isFollowingEnd: () => boolean
}

/** The live turn's line at the transcript's foot: a ring and that the agent works, how long it has been
 *  thinking, or what it waits for. The turn's time runs in the bar above it, and its steps name what it
 *  does. */
export function NativeChatTurnFoot(props: FootLineProps): React.JSX.Element | null {
  return props.line || props.awaiting ? <FootLine {...props} /> : null
}

function FootLine({
  line,
  awaiting,
  joinsAbove,
  thinkingStartedAt = null,
  isFollowingEnd
}: FootLineProps): React.JSX.Element {
  const t = useTranslate()
  const rootRef = useRef<HTMLDivElement>(null)
  useNativeChatFootFollow(rootRef, isFollowingEnd)
  const label = describeNativeChatTurnFoot({ line, awaiting })
  const retry = label.source === 'retry' ? label.retry : null
  const retrySeconds = useRetryCountdownSeconds(retry?.retryAt)
  const thinking = label.source === 'thinking'
  const thought = nativeChatFootThought({ line, awaiting })
  const words = thinking ? (
    // Each thought counts anew.
    <NativeChatThinkingFor
      key={thought?.message.id ?? thinkingStartedAt}
      startedAt={thinkingStartedAt}
    />
  ) : (
    <span className={cn('min-w-0 truncate', retry && 'tabular-nums')}>
      {nativeChatFootLabelText(label, retrySeconds, t)}
    </span>
  )
  return (
    <div
      ref={rootRef}
      className={cn('min-w-0', joinsAbove && '-mt-2')}
      data-native-chat-turn-foot="live"
    >
      <NativeChatFootThought thought={thought}>
        {/* One live region across the turn, so each new label is read out. */}
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          data-native-chat-turn-activity="true"
          className="flex min-h-6 min-w-0 items-center gap-1.5 text-sm leading-relaxed text-chat-process"
        >
          <NativeChatRingSpinner />
          {retry?.rawMessage ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  tabIndex={0}
                  className="inline-flex min-w-0 max-w-full rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {words}
                </span>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={8} className="max-w-sm break-words">
                {retry.rawMessage}
              </TooltipContent>
            </Tooltip>
          ) : (
            <NativeChatFootThoughtTrigger thought={thought}>{words}</NativeChatFootThoughtTrigger>
          )}
        </div>
      </NativeChatFootThought>
    </div>
  )
}
