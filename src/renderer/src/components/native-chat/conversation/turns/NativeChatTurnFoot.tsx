import { useId, useRef } from 'react'
import { AgentSemanticLoader } from '@/components/agent/status/AgentSemanticLoader'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { handlePacedLoopStart } from '@/lib/window-activity/paced-loops'
import type { NativeChatLiveLine } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-live-line'
import { nativeChatReasoningDisclosureKey } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-reasoning-row'
import type { NativeChatLiveSteps } from '../../../../../../shared/native-chat/transcript/turns/native-chat-live-steps'
import { nativeChatLoaderState } from '../../../../../../shared/native-chat/transcript/turns/native-chat-loader-state'
import {
  describeNativeChatTurnFoot,
  type NativeChatAwaitedPrompt
} from '../../../../../../shared/native-chat/transcript/turns/native-chat-turn-foot-status'
import {
  formatNativeChatDuration,
  type NativeChatTurnStatus
} from '../../../../../../shared/native-chat/transcript/turns/native-chat-turn-status'
import {
  NativeChatHeldTextSessionContext,
  NativeChatReplyRevealsContext,
  NativeChatSaveFallbackContext,
  useNativeChatHeldReveals
} from '../../markdown/native-chat-reply-reveals'
import { useNativeChatDisclosure } from '../../messages/disclosure/native-chat-disclosure-store'
import {
  NativeChatReasoningBody,
  NativeChatReasoningChevron
} from '../../messages/reasoning/NativeChatReasoningDisclosure'
import { useRetryCountdownSeconds } from '../../messages/reasoning/use-retry-countdown-seconds'
import type { NativeChatTranscriptRowContext } from '../../messages/rows/NativeChatTranscriptRow'
import { useStreamingStepText } from '../../streaming-text/use-streaming-step-text'
import { NativeChatUsageLimitRetry } from '../../usage/NativeChatUsageLimitRetry'
import type { NativeChatFootTurnSlot } from '../slots/native-chat-transcript-slot-types'
import { nativeChatFootLabelText } from './native-chat-foot-label'
import { NativeChatWorkingStatus } from './NativeChatWorkingStatus'
import { useNativeChatFootFollow } from './use-native-chat-foot-follow'
import { useStepFailureFlash } from './use-step-failure-flash'
import { useStepSeconds } from './use-step-seconds'

export type NativeChatLiveFoot = {
  line: NativeChatLiveLine | null
  awaiting: NativeChatAwaitedPrompt | null
  steps: NativeChatLiveSteps
  turnStatus: Pick<NativeChatTurnStatus, 'startedAt'> | null
}

/** The turn's one status line, at its foot: the only loader, what the agent does now and for how long,
 *  then how the turn ended and how long it took. */
export function NativeChatTurnFoot({
  live,
  settled,
  expanded,
  isFollowingEnd,
  context
}: {
  /** Null once the turn has ended. */
  live: NativeChatLiveFoot | null
  settled: NativeChatFootTurnSlot | null
  /** The ended turn's steps are in view. */
  expanded: boolean
  isFollowingEnd: () => boolean
  context: Pick<
    NativeChatTranscriptRowContext,
    'heldTextSession' | 'savesAsRepliesGrow' | 'onToggleExpandedTurn'
  >
}): React.JSX.Element {
  const t = useTranslate()
  const rootRef = useRef<HTMLDivElement>(null)
  useNativeChatFootFollow(rootRef, isFollowingEnd)
  const described = live
    ? describeNativeChatTurnFoot({ ...live, turnStartedAt: live.turnStatus?.startedAt ?? null })
    : null
  const stepFailed = useStepFailureFlash(live?.steps.failed ?? 0) && described !== null
  const retry = described?.label.source === 'retry' ? described.label.retry : null
  const retrySeconds = useRetryCountdownSeconds(retry?.retryAt)
  // Until the host takes the turn's message its clock has no start: it reads zero and does not run.
  const opening = live?.awaiting === null && live.turnStatus?.startedAt === null
  const seconds = useStepSeconds(
    stepFailed ? null : (described?.stepStartedAt ?? null),
    opening && !stepFailed
  )
  const reasoning = (!stepFailed && live?.line?.reasoning) || null
  // The finished row reads this key too, so a block opened here lands open once it ends.
  const disclosureKey = reasoning
    ? nativeChatReasoningDisclosureKey(reasoning.message.id)
    : undefined
  const disclosure = useNativeChatDisclosure(disclosureKey, false)
  const open = reasoning !== null && disclosure.open
  const labelId = useId()
  // The body unmounts when collapsed; this line outlives it, so its reveal resumes on reopening.
  const heldReveals = useNativeChatHeldReveals(disclosureKey)

  const loader = stepFailed
    ? nativeChatLoaderState({ kind: 'step-failed' })
    : (described?.loader ??
      nativeChatLoaderState({ kind: 'settled', verdict: settled?.status.verdict }))
  const text = stepFailed
    ? t('components.native-chat.status.stepFailed', 'That step failed')
    : described
      ? nativeChatFootLabelText(described.label, retrySeconds, t)
      : null
  // A step's words decode as they arrive. A wait's do not, nor a countdown that changes every second.
  const decodes =
    described !== null &&
    !stepFailed &&
    loader === 'working' &&
    described.label.source !== 'compacting'
  const words = useStreamingStepText<HTMLSpanElement>({
    live: decodes,
    added: true,
    stepKey: `activity:${text}`
  })
  const shimmers = loader === 'thinking' || loader === 'working'
  const label =
    text === null ? null : (
      <span
        ref={words}
        data-native-chat-step-text=""
        onAnimationStart={handlePacedLoopStart}
        id={labelId}
        title={described?.label.source === 'tool' ? text : undefined}
        className={cn(
          'min-w-0 truncate',
          stepFailed
            ? 'text-destructive'
            : shimmers
              ? 'native-chat-foot-label shimmer shimmer-duration-2200 shimmer-color-chat-foreground-strong'
              : 'native-chat-foot-label',
          retry && 'tabular-nums'
        )}
      >
        {text}
      </span>
    )
  const settledTurnKey = settled?.turnFolds ? settled.turnKey : undefined
  return (
    <div ref={rootRef} className="min-w-0" data-native-chat-turn-foot={live ? 'live' : 'settled'}>
      <Collapsible open={open} onOpenChange={disclosure.setOpen}>
        {/* One live region across the turn, so each new label is read out; the ticking seconds and the
            reasoning it opens stay outside. */}
        <div
          className="group/reasoning relative flex min-h-6 items-center gap-1.5 text-sm leading-relaxed text-chat-foreground-faint"
          data-state={open ? 'open' : 'closed'}
        >
          <div
            role="status"
            aria-live="polite"
            aria-atomic="true"
            data-native-chat-turn-activity="true"
            className="flex min-w-0 items-center gap-1.5"
          >
            <AgentSemanticLoader
              state={loader}
              className={cn(
                'relative top-px text-chat-foreground',
                // A stopped turn writes no mark, so its place closes once the loader has faded.
                loader === 'stopped' && 'native-chat-foot-loader-leave'
              )}
            />
            {retry?.rawMessage ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    tabIndex={0}
                    className="inline-flex min-w-0 max-w-full rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {label}
                  </span>
                </TooltipTrigger>
                <TooltipContent side="right" sideOffset={8} className="max-w-sm break-words">
                  {retry.rawMessage}
                </TooltipContent>
              </Tooltip>
            ) : (
              label
            )}
            {!live && settled ? (
              <NativeChatWorkingStatus
                atFoot
                startedAt={settled.status.startedAt}
                workedSeconds={settled.status.workedSeconds}
                verdict={settled.status.verdict}
                usageLimitProvider={settled.usageLimitProvider}
                actions={
                  settled.usageLimitTurnItemId ? (
                    <NativeChatUsageLimitRetry turnItemId={settled.usageLimitTurnItemId} />
                  ) : undefined
                }
                expanded={expanded}
                onToggleExpanded={
                  settledTurnKey === undefined
                    ? undefined
                    : () => context.onToggleExpandedTurn(settledTurnKey)
                }
              />
            ) : null}
          </div>
          {seconds === null ? null : (
            <span
              data-native-chat-step-seconds
              className="shrink-0 text-xs tabular-nums text-chat-foreground-faint"
            >
              {formatNativeChatDuration(seconds)}
            </span>
          )}
          {reasoning ? (
            <>
              <NativeChatReasoningChevron />
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  aria-labelledby={labelId}
                  className="absolute inset-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                />
              </CollapsibleTrigger>
            </>
          ) : null}
        </div>
        {reasoning ? (
          <CollapsibleContent>
            <NativeChatReplyRevealsContext.Provider value={heldReveals}>
              <NativeChatHeldTextSessionContext.Provider value={context.heldTextSession}>
                <NativeChatSaveFallbackContext.Provider value={context.savesAsRepliesGrow ?? false}>
                  <NativeChatReasoningBody
                    rowKey={disclosureKey}
                    markdown={reasoning.markdown}
                    streaming
                    savedRevision={reasoning.message.journalRevision}
                  />
                </NativeChatSaveFallbackContext.Provider>
              </NativeChatHeldTextSessionContext.Provider>
            </NativeChatReplyRevealsContext.Provider>
          </CollapsibleContent>
        ) : null}
      </Collapsible>
    </div>
  )
}
