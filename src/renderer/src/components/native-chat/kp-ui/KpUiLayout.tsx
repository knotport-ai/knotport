import type { CSSProperties, ReactNode } from 'react'
import { cn } from '@/lib/class-names'
import {
  KP_UI_GAPS,
  KP_UI_GRID_COLUMNS,
  KP_UI_JUSTIFIES,
  KP_UI_ROW_ALIGNS,
  KP_UI_STACK_ALIGNS,
  KP_UI_SURFACES,
  KP_UI_TONES
} from '../../../../../shared/kp-ui/document/kp-ui-catalog'
import {
  isKpUiElement,
  kpUiChildren,
  type KpUiElementNode
} from '../../../../../shared/kp-ui/document/kp-ui-document'
import {
  readKpUiChoice,
  readKpUiFlag,
  readKpUiProp
} from '../../../../../shared/kp-ui/document/kp-ui-props'
import { isKpUiList, type KpUiValue } from '../../../../../shared/kp-ui/expression/kp-ui-expression'
import { useKpUiBlockScope } from './kp-ui-block-context'
import { useKpUiEntrance } from './use-kp-ui-entrance'

type LayoutProps = { node: KpUiElementNode; children: ReactNode }

const GAPS = { none: 'gap-0', sm: 'gap-1.5', md: 'gap-2.5', lg: 'gap-4' }
const STACK_ALIGNS = {
  stretch: 'items-stretch',
  start: 'items-start',
  center: 'items-center',
  end: 'items-end'
}
const ROW_ALIGNS = {
  center: 'items-center',
  start: 'items-start',
  end: 'items-end',
  baseline: 'items-baseline'
}
const JUSTIFIES = {
  start: 'justify-start',
  between: 'justify-between',
  center: 'justify-center',
  end: 'justify-end'
}
/** What a soft panel is tinted with. In the dark every tint but a status is neutral. */
const PANELS = {
  neutral: 'bg-(--kp-lift)',
  accent: 'bg-(--kp-wash)',
  success: 'bg-(--kp-success-wash)',
  warning: 'bg-(--kp-warning-wash)',
  danger: 'bg-(--kp-danger-wash)',
  info: 'bg-(--kp-lift)'
}
/** More than this in a row, or a list of unknown length, goes on to a second line. */
const ROW_ITEMS = 5

export function KpUiStack({ node, children }: LayoutProps): React.JSX.Element {
  const { scope } = useKpUiBlockScope()
  const entrance = useKpUiEntrance()
  return (
    <div
      data-kp-ui="Stack"
      className={cn(
        'flex min-w-0 flex-col',
        GAPS[readKpUiChoice(node, 'gap', KP_UI_GAPS, scope)],
        STACK_ALIGNS[readKpUiChoice(node, 'align', KP_UI_STACK_ALIGNS, scope)],
        readKpUiChoice(node, 'surface', KP_UI_SURFACES, scope) === 'tonal' && [
          'rounded-xl p-3.5',
          PANELS[readKpUiChoice(node, 'tone', KP_UI_TONES, scope)]
        ],
        entrance
      )}
    >
      {children}
    </div>
  )
}

export function KpUiRow({ node, children }: LayoutProps): React.JSX.Element {
  const { scope } = useKpUiBlockScope()
  const items = kpUiChildren(node).filter(isKpUiElement)
  const wraps =
    readKpUiFlag(node, 'wrap', scope) ||
    items.length > ROW_ITEMS ||
    items.some(({ t }) => t === 'Each' || t === '#group')
  const justify = readKpUiChoice(node, 'justify', KP_UI_JUSTIFIES, scope)
  return (
    <div
      data-kp-ui="Row"
      className={cn(
        'flex min-w-0 flex-wrap',
        !wraps && '@md:flex-nowrap',
        // Side by side, groups and figures share the width; pushed apart, they keep their own.
        justify === 'start' &&
          '[&>[data-kp-ui=Metric]]:flex-1 @md:[&>[data-kp-ui=Stack]]:flex-1 [&>[data-kp-ui=Meter]]:flex-1',
        GAPS[readKpUiChoice(node, 'gap', KP_UI_GAPS, scope)],
        ROW_ALIGNS[readKpUiChoice(node, 'align', KP_UI_ROW_ALIGNS, scope)],
        JUSTIFIES[justify]
      )}
    >
      {children}
    </div>
  )
}

/** `cols={3}` for equal columns, `cols={[2, 5]}` for shares of the width. */
function gridColumns(value: KpUiValue): { count: number; template: string } {
  if (value !== null && isKpUiList(value) && value.length > 0) {
    const shares = value.slice(0, 6).map((share) => Math.min(24, Math.max(0.5, Number(share) || 1)))
    return {
      count: shares.length,
      template: shares.map((share) => `minmax(0, ${share}fr)`).join(' ')
    }
  }
  const wanted = Number(value ?? KP_UI_GRID_COLUMNS.fallback)
  const { min, max, fallback } = KP_UI_GRID_COLUMNS
  const count = Number.isFinite(wanted)
    ? Math.round(Math.min(max, Math.max(min, wanted)))
    : fallback
  return { count, template: `repeat(${count}, minmax(0, 1fr))` }
}

export function KpUiGrid({ node, children }: LayoutProps): React.JSX.Element {
  const { scope } = useKpUiBlockScope()
  const { count, template } = gridColumns(readKpUiProp(node, 'cols', scope))
  const style: CSSProperties & Record<'--kp-cols', string> = { '--kp-cols': template }
  return (
    <div
      data-kp-ui="Grid"
      style={style}
      className={cn(
        'grid min-w-0 [&>*]:min-w-0',
        GAPS[readKpUiChoice(node, 'gap', KP_UI_GAPS, scope)],
        STACK_ALIGNS[readKpUiChoice(node, 'align', KP_UI_STACK_ALIGNS, scope)],
        // Columns fold as the chat column narrows, whatever the block asked for.
        count < 4 && 'grid-cols-1 @md:grid-cols-(--kp-cols)',
        count === 4 && 'grid-cols-2 @lg:grid-cols-(--kp-cols)',
        count > 4 && 'grid-cols-3 @lg:grid-cols-(--kp-cols)'
      )}
    >
      {children}
    </div>
  )
}
