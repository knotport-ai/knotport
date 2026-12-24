import type { KpUiPoint } from '../../../../../shared/kp-ui/document/kp-ui-data-series'

export type KpUiPlotProps = {
  points: readonly KpUiPoint[]
  highlight: string | null
  print: (value: number) => string
  heightClass: string
}

/** Where a value sits between the lowest and highest drawn, as a percentage of the plot's height. */
export function kpUiVerticalScale(
  points: readonly KpUiPoint[],
  fromZero: boolean
): (value: number) => number {
  const values = points.map(({ value }) => value)
  const low = Math.min(...values, ...(fromZero ? [0] : []))
  const high = Math.max(...values, ...(fromZero ? [0] : []))
  const flat = fromZero ? 0 : 50
  return (value) => (high === low ? flat : ((value - low) / (high - low)) * 100)
}

type Spot = { readonly x: number; readonly y: number }

/**
 * A smooth path through evenly spaced spots. It is monotone between each pair (Fritsch and
 * Carlson), so the curve never rises above or dips below the values it joins.
 */
export function kpUiSmoothPath(spots: readonly Spot[]): string {
  const [first] = spots
  if (!first) {
    return ''
  }
  const slopes = spots.slice(1).map((spot, index) => spot.y - (spots[index]?.y ?? spot.y))
  const tangents = spots.map((_, index) => {
    const before = slopes[index - 1] ?? slopes[index] ?? 0
    const after = slopes[index] ?? before
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after)
  })
  return spots.slice(1).reduce((path, spot, index) => {
    const from = spots[index] ?? spot
    const third = (spot.x - from.x) / 3
    const leave = from.y + (tangents[index] ?? 0) / 3
    const arrive = spot.y - (tangents[index + 1] ?? 0) / 3
    return `${path} C${from.x + third},${leave} ${spot.x - third},${arrive} ${spot.x},${spot.y}`
  }, `M${first.x},${first.y}`)
}
