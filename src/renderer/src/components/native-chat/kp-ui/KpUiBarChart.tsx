import { cn } from '@/lib/class-names'
import { isKpUiHighlighted } from '../../../../../shared/kp-ui/document/kp-ui-data-series'
import { kpUiVerticalScale, type KpUiPlotProps } from './kp-ui-chart-geometry'
import { KpUiChartGuides } from './KpUiChartGuides'

/** Past this many, bars are too narrow to carry a value and a name each. */
const LABELLED_BARS = 12
/** Up to this many stand together in the middle instead of spreading across the message. */
const GROUPED_BARS = 5

export function KpUiBarChart({
  points,
  highlight,
  print,
  heightClass
}: KpUiPlotProps): React.JSX.Element {
  const at = kpUiVerticalScale(points, true)
  const baseline = at(0)
  const emphasized = points.some(({ label }) => isKpUiHighlighted(label, highlight))
  const labelled = points.length <= LABELLED_BARS
  const dips = points.some(({ value }) => value < 0)
  const grouped = points.length <= GROUPED_BARS
  const column = cn('min-w-0', grouped ? 'w-40 shrink' : 'flex-1')
  // The guides run on to the edges of the card on either side of a group.
  const margin = grouped ? (
    <div className="relative min-w-0 flex-1">
      <KpUiChartGuides baseline={baseline} bare={dips} />
    </div>
  ) : null
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div
        className={cn(
          'relative flex min-w-0',
          heightClass,
          labelled ? 'mt-5' : points.length > 40 ? 'gap-px' : 'gap-1',
          labelled && dips && 'mb-5'
        )}
      >
        {margin}
        {/* Between many labelled bars only crumbs of the guides would show, so they get none. */}
        {grouped ? null : <KpUiChartGuides baseline={baseline} bare={labelled} />}
        {points.map(({ label, value }, index) => {
          const lit = !emphasized || isKpUiHighlighted(label, highlight)
          const end = `${at(value)}%`
          return (
            <div
              key={index}
              title={`${label}: ${print(value)}`}
              data-highlighted={(emphasized && lit) || undefined}
              className={cn('relative', column)}
            >
              {grouped ? (
                <KpUiChartGuides
                  baseline={baseline}
                  clearTo={Math.max(baseline, at(value))}
                  bare={dips}
                />
              ) : null}
              <div
                data-kp-ui-bar
                className={cn(
                  'absolute inset-x-0 mx-auto min-h-0.5 transition-[bottom,height,background-color] duration-200 motion-reduce:transition-none',
                  labelled ? 'w-3/5 max-w-11' : 'w-full rounded-t-xs',
                  labelled &&
                    (value < 0 ? 'rounded-t-xs rounded-b-md' : 'rounded-t-md rounded-b-xs'),
                  lit ? 'bg-theme-accent-fill' : 'bg-foreground/16'
                )}
                style={{
                  bottom: `${Math.min(baseline, at(value))}%`,
                  height: `${Math.abs(at(value) - baseline)}%`
                }}
              />
              {labelled ? (
                <span
                  data-kp-ui-bar-value
                  className={cn(
                    'absolute inset-x-0 truncate text-center text-2xs leading-none tabular-nums transition-[bottom] duration-200 motion-reduce:transition-none',
                    value < 0 ? 'translate-y-full pt-1.5' : 'pb-1.5',
                    emphasized && lit
                      ? 'font-semibold text-chat-foreground-strong'
                      : 'font-medium text-chat-foreground-faint'
                  )}
                  style={{ bottom: end }}
                >
                  {print(value)}
                </span>
              ) : null}
            </div>
          )
        })}
        {margin}
      </div>
      <div
        className={cn(
          'flex min-w-0 text-2xs text-chat-foreground-faint',
          labelled ? 'justify-center text-center' : 'justify-between gap-3'
        )}
      >
        {(labelled ? points : [points[0], points.at(-1)]).map((point, index) => (
          <span
            key={index}
            className={cn(
              'truncate',
              labelled && column,
              emphasized &&
                isKpUiHighlighted(point?.label ?? '', highlight) &&
                'font-medium text-chat-foreground-strong'
            )}
          >
            {point?.label}
          </span>
        ))}
      </div>
    </div>
  )
}
