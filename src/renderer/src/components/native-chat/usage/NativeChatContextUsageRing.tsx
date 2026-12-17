import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  contextUsageRingReadout,
  formatContextTokenCount,
  type NativeChatContextUsageSummary
} from '../../../../../shared/native-chat/native-chat-context-usage-summary'

const RING_SIZE = 16
const RING_STROKE = 2
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS

/** A read-only composer hint. Keep the underlying counts in the accessible name. */
export function NativeChatContextUsageRing({
  usage
}: {
  usage: NativeChatContextUsageSummary
}): React.JSX.Element {
  const t = useTranslate()
  const { filled, critical, tokens } = contextUsageRingReadout(usage)
  const percent = String(usage.percentage)
  const { usedTokens, windowTokens } = usage
  // Use the original counts. Subtracting the rounded display values can lose hundreds of tokens.
  const hint =
    usedTokens !== null && windowTokens !== null
      ? t(
          'components.native-chat.contextUsage.remaining',
          'Context {{percent}}% used · {{remaining}} left',
          {
            percent,
            remaining: formatContextTokenCount(Math.max(0, windowTokens - usedTokens))
          }
        )
      : t('components.native-chat.contextUsage.percentLabel', 'Context {{percent}}% used', {
          percent
        })
  const label = tokens
    ? t(
        'components.native-chat.contextUsage.label',
        'Context {{used}} of {{window}} tokens, {{percent}}% used',
        { ...tokens, percent }
      )
    : hint
  return (
    <Tooltip delayDuration={150}>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-description={
            usage.estimated
              ? t(
                  'components.native-chat.contextUsage.estimated',
                  'Estimated from the last response.'
                )
              : undefined
          }
          data-native-chat-context-usage={usage.percentage}
          data-native-chat-context-usage-estimated={usage.estimated ? 'true' : undefined}
          className={cn(
            'flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-11',
            critical && 'text-destructive'
          )}
          // A read-only readout: clicking it must not pull focus out of the composer.
          onMouseDown={(event) => event.preventDefault()}
        >
          <svg
            width={RING_SIZE}
            height={RING_SIZE}
            viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
            aria-hidden="true"
            className="-rotate-90"
          >
            <circle
              cx={RING_SIZE / 2}
              cy={RING_SIZE / 2}
              r={RING_RADIUS}
              fill="none"
              stroke="currentColor"
              strokeWidth={RING_STROKE}
              className="opacity-25"
            />
            <circle
              cx={RING_SIZE / 2}
              cy={RING_SIZE / 2}
              r={RING_RADIUS}
              fill="none"
              stroke="currentColor"
              strokeWidth={RING_STROKE}
              strokeLinecap="round"
              strokeDasharray={RING_CIRCUMFERENCE}
              strokeDashoffset={RING_CIRCUMFERENCE * (1 - filled / 100)}
            />
          </svg>
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={5} showArrow={false}>
        {usage.estimated ? '≈ ' : null}
        {hint}
      </TooltipContent>
    </Tooltip>
  )
}
