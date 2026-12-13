import { recordCompletedSpan } from '../observability/tracer'

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function sanitizeTraceAttributes(value: unknown): Record<string, unknown> | undefined {
  if (!isRecord(value)) {
    return undefined
  }
  const out: Record<string, unknown> = {}
  let count = 0
  for (const [key, entry] of Object.entries(value)) {
    if (count >= 32) {
      break
    }
    if (
      typeof entry === 'string' ||
      typeof entry === 'boolean' ||
      entry === null ||
      (typeof entry === 'number' && Number.isFinite(entry))
    ) {
      out[key] = typeof entry === 'string' ? entry.slice(0, 256) : entry
      count += 1
    }
  }
  return out
}

export function handleRecordRendererTraceSpan(payload: unknown): void {
  if (!isRecord(payload)) {
    return
  }
  const name = payload.name
  if (typeof name !== 'string' || !/^[a-zA-Z0-9._-]{1,96}$/.test(name)) {
    return
  }
  const rawDuration = payload.durationMs
  const durationMs =
    typeof rawDuration === 'number' && Number.isFinite(rawDuration) && rawDuration >= 0
      ? Math.min(rawDuration, 3_600_000)
      : 0
  const rawEvents = Array.isArray(payload.events) ? payload.events.slice(0, 32) : []
  const events: { name: string; offsetMs?: number; attributes?: Record<string, unknown> }[] = []
  for (const entry of rawEvents) {
    if (!isRecord(entry) || typeof entry.name !== 'string') {
      continue
    }
    const rawOffset = entry.offsetMs
    const offsetMs =
      typeof rawOffset === 'number' && Number.isFinite(rawOffset) && rawOffset >= 0
        ? Math.min(rawOffset, 3_600_000)
        : 0
    events.push({
      name: entry.name.slice(0, 96),
      offsetMs,
      attributes: sanitizeTraceAttributes(entry.attributes)
    })
  }
  recordCompletedSpan({
    name,
    durationMs,
    kind: 'client',
    attributes: sanitizeTraceAttributes(payload.attributes),
    events
  })
}
