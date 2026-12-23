import type { ReactNode } from 'react'
import { cn } from '@/lib/class-names'
import {
  KP_UI_GAPS,
  KP_UI_GRID_COLUMNS,
  KP_UI_JUSTIFIES,
  KP_UI_ROW_ALIGNS,
  KP_UI_STACK_ALIGNS,
  KP_UI_SURFACES
} from '../../../../../shared/kp-ui/document/kp-ui-catalog'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import { readKpUiChoice, readKpUiNumber } from '../../../../../shared/kp-ui/document/kp-ui-props'
import { useKpUiBlockScope } from './kp-ui-block-context'
import { useKpUiEntrance } from './use-kp-ui-entrance'

type LayoutProps = { node: KpUiElementNode; children: ReactNode }

const GAPS = { none: 'gap-0', sm: 'gap-1.5', md: 'gap-3', lg: 'gap-5' }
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
const JUSTIFIES = { start: 'justify-start', between: 'justify-between', end: 'justify-end' }
// Columns fold as the chat column narrows, whatever the block asked for.
const COLUMNS = [
  'grid-cols-1',
  'grid-cols-1',
  'grid-cols-1 @sm:grid-cols-2',
  'grid-cols-1 @sm:grid-cols-3',
  'grid-cols-2 @lg:grid-cols-4'
]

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
        readKpUiChoice(node, 'surface', KP_UI_SURFACES, scope) === 'tonal' &&
          'rounded-xl bg-foreground/4 p-3.5',
        entrance
      )}
    >
      {children}
    </div>
  )
}

export function KpUiRow({ node, children }: LayoutProps): React.JSX.Element {
  const { scope } = useKpUiBlockScope()
  return (
    <div
      data-kp-ui="Row"
      className={cn(
        'flex min-w-0 flex-wrap',
        GAPS[readKpUiChoice(node, 'gap', KP_UI_GAPS, scope)],
        ROW_ALIGNS[readKpUiChoice(node, 'align', KP_UI_ROW_ALIGNS, scope)],
        JUSTIFIES[readKpUiChoice(node, 'justify', KP_UI_JUSTIFIES, scope)]
      )}
    >
      {children}
    </div>
  )
}

export function KpUiGrid({ node, children }: LayoutProps): React.JSX.Element {
  const { scope } = useKpUiBlockScope()
  const columns = Math.round(readKpUiNumber(node, 'cols', KP_UI_GRID_COLUMNS, scope))
  return (
    <div
      data-kp-ui="Grid"
      className={cn(
        'grid min-w-0 [&>*]:min-w-0',
        GAPS[readKpUiChoice(node, 'gap', KP_UI_GAPS, scope)],
        COLUMNS[columns]
      )}
    >
      {children}
    </div>
  )
}
