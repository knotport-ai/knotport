const wholeBytes = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : undefined

/**
 * The progress card's fields from electron-updater's progress event: a whole percent plus the
 * byte counts and speed, leaving out any that are malformed.
 */
export function downloadProgress(progress: {
  percent: number
  transferred?: unknown
  total?: unknown
  bytesPerSecond?: unknown
}): { percent: number; transferred?: number; total?: number; bytesPerSecond?: number } {
  const transferred = wholeBytes(progress.transferred)
  const total = wholeBytes(progress.total)
  const bytesPerSecond = wholeBytes(progress.bytesPerSecond)
  return {
    percent: Math.round(progress.percent),
    ...(transferred !== undefined && { transferred }),
    ...(total !== undefined && { total }),
    ...(bytesPerSecond !== undefined && { bytesPerSecond })
  }
}
