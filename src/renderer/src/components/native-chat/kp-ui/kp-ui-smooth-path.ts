import type { KpUiPoint2 } from '../../../../../shared/kp-ui/figures/kp-ui-plot'

/** A curve through every point that never rises or falls past the data between two of them. */
export function kpUiSmoothPath(points: readonly KpUiPoint2[]): string {
  const slopes = points.slice(1).map(([x, y], index) => {
    const [fromX, fromY] = points[index] ?? [x, y]
    return x === fromX ? 0 : (y - fromY) / (x - fromX)
  })
  const tangents = points.map((_, index) => {
    const before = slopes[index - 1] ?? slopes[index] ?? 0
    const after = slopes[index] ?? before
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after)
  })
  const print = (...values: number[]): string => values.map((value) => value.toFixed(2)).join(' ')
  return points
    .map(([x, y], index) => {
      const previous = points[index - 1]
      if (!previous) {
        return `M${print(x, y)}`
      }
      const [fromX, fromY] = previous
      const third = (x - fromX) / 3
      const leave = fromY + (tangents[index - 1] ?? 0) * third
      const arrive = y - (tangents[index] ?? 0) * third
      return `C${print(fromX + third, leave, x - third, arrive, x, y)}`
    })
    .join('')
}
