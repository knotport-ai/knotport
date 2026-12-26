import { cn } from '@/lib/class-names'
import { EmptyState } from '@/components/ui/EmptyState'
import { useTranslate } from '@/i18n/use-translate'
import {
  KP_UI_CHART_TYPES,
  KP_UI_SIZES,
  type KpUiChartType
} from '../../../../../shared/kp-ui/document/kp-ui-catalog'
import {
  kpUiChartLabel,
  readKpUiSeries
} from '../../../../../shared/kp-ui/document/kp-ui-data-series'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import { readKpUiChoice, readKpUiText } from '../../../../../shared/kp-ui/document/kp-ui-props'
import { formatKpUiNumber } from '../../../../../shared/kp-ui/expression/kp-ui-number-format'
import { useKpUiBlockScope } from './kp-ui-block-context'
import type { KpUiPlotProps } from './kp-ui-chart-geometry'
import { KpUiBarChart } from './KpUiBarChart'
import { KpUiDonutChart } from './KpUiDonutChart'
import { KpUiLineChart } from './KpUiLineChart'
import { useKpUiEntrance } from './use-kp-ui-entrance'

const HEIGHTS = { sm: 'h-32.5', md: 'h-36', lg: 'h-40' }

function Plot({ type, ...props }: KpUiPlotProps & { type: KpUiChartType }): React.JSX.Element {
  switch (type) {
    case 'bar':
      return <KpUiBarChart {...props} />
    case 'donut':
      return <KpUiDonutChart {...props} />
    case 'line':
    case 'area':
      return <KpUiLineChart {...props} filled={type === 'area'} bare={false} />
    case 'sparkline':
      return <KpUiLineChart {...props} heightClass="h-8" filled={false} bare />
  }
}

export function KpUiChart({ node }: { node: KpUiElementNode }): React.JSX.Element {
  const t = useTranslate()
  const { scope, words, arriving } = useKpUiBlockScope()
  const entrance = useKpUiEntrance()
  const title = readKpUiText(node, 'title', scope, words)
  const chartType = readKpUiChoice(node, 'type', KP_UI_CHART_TYPES, scope)
  const heightClass =
    chartType === 'sparkline' ? 'h-8' : HEIGHTS[readKpUiChoice(node, 'height', KP_UI_SIZES, scope)]
  const points = readKpUiSeries(node, scope).map(({ label, value }) => ({
    label: kpUiChartLabel(label),
    value
  }))
  if (points.length === 0) {
    if (arriving) {
      return (
        <figure
          data-kp-ui="Chart"
          data-kp-ui-arriving=""
          className={cn(
            'm-0 flex min-w-0 grow flex-col gap-2.5 rounded-xl bg-foreground/4 p-3.5',
            entrance
          )}
        >
          {title ? (
            <figcaption className="font-medium text-chat-foreground [overflow-wrap:anywhere]">
              {title}
            </figcaption>
          ) : null}
          <div className={cn('w-full', heightClass)} aria-hidden="true" />
        </figure>
      )
    }
    return (
      <figure
        data-kp-ui="Chart"
        className={cn(
          'm-0 flex min-w-0 grow flex-col gap-1.5 rounded-xl bg-foreground/4 p-3.5',
          entrance
        )}
      >
        {title ? (
          <figcaption className="font-medium text-chat-foreground [overflow-wrap:anywhere]">
            {title}
          </figcaption>
        ) : null}
        <EmptyState
          size="row"
          kind="first-use"
          title={t('emptyState.kpUi.noChartData', 'No data for this chart')}
          animate={false}
          className="-mx-3 min-h-8"
        />
      </figure>
    )
  }
  const format = readKpUiText(node, 'format', scope) ?? undefined
  const print = (value: number): string => formatKpUiNumber(value, format)
  const spoken = points.map(({ label, value }) => `${label} ${print(value)}`).join(', ')
  return (
    <figure
      data-kp-ui="Chart"
      className={cn(
        'm-0 flex min-w-0 grow flex-col gap-2.5 rounded-xl bg-foreground/4 p-3.5',
        entrance
      )}
    >
      {title ? (
        <figcaption className="font-medium text-chat-foreground [overflow-wrap:anywhere]">
          {title}
        </figcaption>
      ) : null}
      <div
        role="img"
        aria-label={title ? `${title}: ${spoken}` : spoken}
        className="flex min-w-0 flex-1 flex-col justify-center"
      >
        <Plot
          type={chartType}
          points={points}
          highlight={readKpUiText(node, 'highlight', scope)}
          print={print}
          heightClass={heightClass}
        />
      </div>
    </figure>
  )
}
