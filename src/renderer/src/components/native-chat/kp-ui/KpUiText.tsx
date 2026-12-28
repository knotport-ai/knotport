import type { ReactNode } from 'react'
import { CircleCheck, Info, OctagonAlert, TriangleAlert } from 'lucide-react'
import { StatusBadge, statusInk } from '@/components/ui/status-badge'
import { cn } from '@/lib/class-names'
import {
  KP_UI_CALLOUT_TONES,
  KP_UI_HEADING_LEVEL,
  KP_UI_SIZES,
  KP_UI_TEXT_TONES,
  KP_UI_TONES,
  KP_UI_WEIGHTS
} from '../../../../../shared/kp-ui/document/kp-ui-catalog'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import { kpUiPlainText } from '../../../../../shared/kp-ui/document/kp-ui-markdown'
import {
  readKpUiChoice,
  readKpUiNumber,
  readKpUiText
} from '../../../../../shared/kp-ui/document/kp-ui-props'
import { useKpUiBlockScope } from './kp-ui-block-context'
import { kpUiTextWidth } from './kp-ui-canvas-space'
import { useKpUiEntrance } from './use-kp-ui-entrance'

type TextProps = { node: KpUiElementNode; children: ReactNode }

const TONE_INK = {
  default: 'text-chat-foreground',
  muted: 'text-chat-foreground-faint',
  neutral: 'text-chat-foreground',
  accent: 'text-theme-accent-ink',
  success: statusInk.success,
  warning: statusInk.warning,
  danger: statusInk.error,
  info: statusInk.info,
  blue: 'text-(--kp-blue)',
  green: 'text-(--kp-green)',
  amber: 'text-(--kp-amber)',
  violet: 'text-(--kp-violet)',
  pink: 'text-(--kp-pink)'
}
const TITLE = 'text-(length:--kp-text-title) leading-[1.35] tracking-[-0.015em]'
/** A short level 1 is a result and stands at the size of a figure; a sentence there is a title. */
const HEADING_SIZES = [
  '',
  'text-(length:--kp-text-result) leading-[1.22] tracking-[-0.02em]',
  TITLE,
  'text-sm leading-snug'
]
const HEADING_WIDTH = 500
const TEXT_SIZES = { sm: 'text-xs', md: 'text-sm', lg: 'text-(length:--kp-text-lead) leading-snug' }
const WEIGHTS = { regular: 'font-normal', medium: 'font-medium', semibold: 'font-semibold' }
const CALLOUT_ICONS = {
  neutral: Info,
  info: Info,
  accent: Info,
  success: CircleCheck,
  warning: TriangleAlert,
  danger: OctagonAlert
}

export function KpUiHeading({ node, children }: TextProps): React.JSX.Element {
  const { scope, words } = useKpUiBlockScope()
  const level = Math.round(readKpUiNumber(node, 'level', KP_UI_HEADING_LEVEL, scope))
  const tone = readKpUiChoice(node, 'tone', KP_UI_TEXT_TONES, scope)
  const long = level === 1 && kpUiTextWidth(kpUiPlainText(node, scope, words), 32) > HEADING_WIDTH
  return (
    <div
      data-kp-ui="Heading"
      role="heading"
      aria-level={level + 1}
      className={cn(
        'min-w-0 font-semibold tabular-nums [overflow-wrap:anywhere]',
        tone === 'default' ? 'text-chat-foreground-strong' : TONE_INK[tone],
        long ? TITLE : HEADING_SIZES[level]
      )}
    >
      {children}
    </div>
  )
}

/** A block of words. One written inside another flows on as part of its line. */
export function KpUiText({ node, children }: TextProps): React.JSX.Element {
  const { scope } = useKpUiBlockScope()
  return (
    <div
      data-kp-ui="Text"
      className={cn(
        'min-w-0 whitespace-pre-line [overflow-wrap:anywhere] [&_[data-kp-ui=Text]]:inline',
        TONE_INK[readKpUiChoice(node, 'tone', KP_UI_TEXT_TONES, scope)],
        TEXT_SIZES[readKpUiChoice(node, 'size', KP_UI_SIZES, scope)],
        WEIGHTS[readKpUiChoice(node, 'weight', KP_UI_WEIGHTS, scope)]
      )}
    >
      {children}
    </div>
  )
}

export function KpUiBadge({ node, children }: TextProps): React.JSX.Element {
  const { scope } = useKpUiBlockScope()
  const tone = readKpUiChoice(node, 'tone', KP_UI_TONES, scope)
  if (tone === 'accent') {
    return (
      <span
        data-kp-ui="Badge"
        className="inline-flex w-fit shrink-0 items-center rounded-[7px] bg-theme-accent/14 px-1.5 py-px text-2xs leading-4 font-medium text-theme-accent-ink"
      >
        {children}
      </span>
    )
  }
  return (
    <StatusBadge data-kp-ui="Badge" variant="wash" tone={tone === 'danger' ? 'error' : tone}>
      {children}
    </StatusBadge>
  )
}

export function KpUiCallout({ node, children }: TextProps): React.JSX.Element {
  const { scope, words } = useKpUiBlockScope()
  const entrance = useKpUiEntrance()
  const tone = readKpUiChoice(node, 'tone', KP_UI_CALLOUT_TONES, scope)
  const title = readKpUiText(node, 'title', scope, words)
  const Icon = CALLOUT_ICONS[tone]
  return (
    <div
      data-kp-ui="Callout"
      data-tone={tone}
      role="note"
      className={cn(
        'flex min-w-0 gap-2.5 rounded-xl bg-status-wash px-3.5 py-3',
        TONE_INK[tone],
        entrance
      )}
    >
      <Icon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {title ? (
          <div data-kp-ui-mark="strong" className="font-medium [overflow-wrap:anywhere]">
            {title}
          </div>
        ) : null}
        <div className="flex min-w-0 flex-col gap-1.5 text-chat-foreground empty:hidden">
          {children}
        </div>
      </div>
    </div>
  )
}

export function KpUiMetric({ node }: { node: KpUiElementNode }): React.JSX.Element {
  const { scope, words } = useKpUiBlockScope()
  const entrance = useKpUiEntrance()
  const read = (name: string): string | null => readKpUiText(node, name, scope, words)
  const tone = readKpUiChoice(node, 'tone', KP_UI_TONES, scope)
  const delta = read('delta')
  const hint = read('hint')
  const unit = read('unit')
  return (
    <div data-kp-ui="Metric" className={cn('flex min-w-20 flex-col gap-0.5', entrance)}>
      <div className="truncate text-2xs text-chat-foreground-faint">{read('label')}</div>
      <div
        className={cn(
          'text-(length:--kp-text-result) leading-[1.22] font-bold tracking-[-0.02em] tabular-nums [overflow-wrap:anywhere]',
          delta === null && tone !== 'neutral' ? TONE_INK[tone] : 'text-chat-foreground-strong'
        )}
      >
        {read('value') ?? '—'}
        {unit ? (
          <span className="ml-1 text-(length:--kp-text-unit) font-normal tracking-normal text-chat-foreground-faint">
            {unit}
          </span>
        ) : null}
      </div>
      {delta || hint ? (
        <div className="flex flex-wrap gap-x-1.5 text-2xs text-chat-foreground-faint">
          {delta ? (
            <span className={cn('tabular-nums', tone !== 'neutral' && TONE_INK[tone])}>
              {delta}
            </span>
          ) : null}
          {hint ? <span>{hint}</span> : null}
        </div>
      ) : null}
    </div>
  )
}
