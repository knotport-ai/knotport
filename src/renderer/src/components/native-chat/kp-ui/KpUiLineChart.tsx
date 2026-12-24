import { useId } from 'react'
import { cn } from '@/lib/class-names'
import { kpUiSmoothPath, kpUiVerticalScale, type KpUiPlotProps } from './kp-ui-chart-geometry'
import { KpUiChartGuides } from './KpUiChartGuides'

/** Past this many, only the first and last points are named. */
const LABELLED_POINTS = 8

export function KpUiLineChart({
  points,
  print,
  heightClass,
  filled,
  bare
}: KpUiPlotProps & { filled: boolean; bare: boolean }): React.JSX.Element {
  const fade = useId()
  const at = kpUiVerticalScale(points, filled)
  const spots = points.map(({ value }, index) => ({
    x: points.length === 1 ? 50 : (index / (points.length - 1)) * 100,
    y: 100 - at(value)
  }))
  const curve = kpUiSmoothPath(spots)
  const last = points.length - 1
  const named = (index: number): boolean =>
    points.length <= LABELLED_POINTS || index === 0 || index === last
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className={cn('relative mx-1 my-1', heightClass)}>
        {bare ? null : <KpUiChartGuides baseline={filled ? at(0) : 0} />}
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden
          className="absolute inset-0 size-full overflow-visible text-theme-accent-fill"
        >
          {filled ? (
            <>
              <linearGradient id={fade} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="currentColor" stopOpacity={0.24} />
                <stop offset="1" stopColor="currentColor" stopOpacity={0.03} />
              </linearGradient>
              <path
                d={`${curve} L${spots.at(-1)?.x},${100 - at(0)} L${spots[0]?.x},${100 - at(0)} Z`}
                fill={`url(#${fade})`}
              />
            </>
          ) : null}
          <path
            d={curve}
            vectorEffect="non-scaling-stroke"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="fill-none stroke-current"
          />
        </svg>
        {spots.map(({ x, y }, index) =>
          index === last || (!bare && points.length <= LABELLED_POINTS) ? (
            <span
              key={index}
              className={cn(
                'absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-theme-accent-fill',
                index === last ? 'size-2' : 'size-1.5'
              )}
              style={{ left: `${x}%`, top: `${y}%` }}
            />
          ) : null
        )}
        <div className="absolute inset-0 flex">
          {points.map(({ label, value }, index) => (
            <span key={index} title={`${label}: ${print(value)}`} className="flex-1" />
          ))}
        </div>
      </div>
      {bare ? null : (
        <div className="relative mx-1 h-8 text-2xs leading-tight">
          {points.map(({ label, value }, index) =>
            named(index) ? (
              <span
                key={index}
                className={cn(
                  'absolute flex max-w-1/5 flex-col gap-0.5',
                  index === 0
                    ? 'items-start'
                    : index === last
                      ? '-translate-x-full items-end'
                      : '-translate-x-1/2 items-center'
                )}
                style={{ left: `${index === 0 ? 0 : (spots[index]?.x ?? 0)}%` }}
              >
                <span className="max-w-full truncate text-chat-foreground-faint">{label}</span>
                <span
                  className={cn(
                    'max-w-full truncate tabular-nums text-chat-foreground-strong',
                    index === last ? 'font-semibold' : 'font-medium'
                  )}
                >
                  {print(value)}
                </span>
              </span>
            ) : null
          )}
        </div>
      )}
    </div>
  )
}
