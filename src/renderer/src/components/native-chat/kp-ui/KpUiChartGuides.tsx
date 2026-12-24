const GUIDES = [100 / 3, 200 / 3, 100]
/** Room for a value printed above its mark, as a share of the shortest plot. */
const VALUE_ROOM = 18

function Line({ at, className }: { at: number; className: string }): React.JSX.Element {
  return (
    <div className={`absolute h-px bg-foreground/6 ${className}`} style={{ bottom: `${at}%` }} />
  )
}

/**
 * Faint lines behind a plot, and the firmer one its marks stand on. Up to `clearTo`, and through
 * the value above it, the lines leave the middle free so none crosses a bar or strikes out a number.
 */
export function KpUiChartGuides({
  baseline,
  clearTo,
  bare = false
}: {
  baseline: number
  clearTo?: number
  /** Only the line the marks stand on. */
  bare?: boolean
}): React.JSX.Element {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0">
      {(bare ? [] : GUIDES).map((guide) =>
        clearTo !== undefined && guide < clearTo + VALUE_ROOM ? (
          <div key={guide}>
            <Line at={guide} className="right-[calc(50%+2rem)] left-0" />
            <Line at={guide} className="right-0 left-[calc(50%+2rem)]" />
          </div>
        ) : (
          <Line key={guide} at={guide} className="inset-x-0" />
        )
      )}
      <div
        className="absolute inset-x-0 h-px translate-y-full bg-foreground/14"
        style={{ bottom: `${baseline}%` }}
      />
    </div>
  )
}
