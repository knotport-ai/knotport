// Small readers for what a source answered and for a probe's own watermark.
import type * as z from 'zod'

export function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A watermark this probe wrote. One it can't read stops the probe: starting over would bring back
 *  everything from before the goal. */
export function readWatermark<S extends z.ZodType>(schema: S, watermark: string): z.output<S> {
  return schema.parse(JSON.parse(watermark))
}

export function timeOf(value: string | null | undefined): number {
  const at = value ? Date.parse(value) : Number.NaN
  return Number.isFinite(at) ? at : 0
}
