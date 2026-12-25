// Photos a chat's SearchImage tags have asked for, kept in memory so a reply drawn again, or the same
// place in another card, shows at once and asks the service nothing.
import type {
  KpUiImageQuery,
  KpUiImageResult
} from '../../../../../shared/kp-ui/kp-ui-image-search'

type Entry = {
  readonly at: number
  /** Null while the answer is on its way. */
  readonly result: KpUiImageResult | null
}

const entries = new Map<string, Entry>()
const listeners = new Set<() => void>()

const MOST_ENTRIES = 200
const FOUND_MS = 60 * 60_000
/** As long as the service keeps a search that matched nothing. */
const NO_MATCH_MS = 5 * 60_000
/** A failure, or offline or signed out: a later open of the reply asks again, never a loop. */
const FAILED_MS = 30_000

export function kpUiImageKey({ query, aspect }: KpUiImageQuery): string {
  return `${query.toLowerCase()}\u0000${aspect ?? ''}`
}

function lifetime(result: KpUiImageResult): number {
  if (result.found) {
    return FOUND_MS
  }
  switch (result.reason) {
    case 'no_match':
      return NO_MATCH_MS
    // Search switched off, or a query the service refuses, stays so for this session.
    case 'disabled':
    case 'invalid_query':
      return Number.POSITIVE_INFINITY
    case 'rate_limited':
      return (result.retryAfterSeconds ?? 60) * 1000
    default:
      return FAILED_MS
  }
}

function store(key: string, entry: Entry): void {
  entries.delete(key)
  entries.set(key, entry)
  for (const old of entries.keys()) {
    if (entries.size <= MOST_ENTRIES) {
      break
    }
    entries.delete(old)
  }
  listeners.forEach((listener) => listener())
}

export function subscribeKpUiImages(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function readKpUiImage(key: string): KpUiImageResult | null | undefined {
  return entries.get(key)?.result
}

async function ask(query: KpUiImageQuery): Promise<KpUiImageResult> {
  const search = window.api?.people?.searchImage
  if (!search) {
    return { found: false, reason: 'unavailable' }
  }
  try {
    const answer = await search(query)
    return answer.ok ? answer.value : { found: false, reason: 'unavailable' }
  } catch {
    return { found: false, reason: 'offline' }
  }
}

/** Asks once for what is not known yet or no longer fresh; a request on its way is shared. */
export function requestKpUiImage(query: KpUiImageQuery, now = Date.now()): void {
  const key = kpUiImageKey(query)
  const known = entries.get(key)
  if (known && (known.result === null || now - known.at < lifetime(known.result))) {
    return
  }
  store(key, { at: now, result: known?.result ?? null })
  void ask(query).then((result) => store(key, { at: Date.now(), result }))
}

/** For tests: forget every photo. */
export function clearKpUiImages(): void {
  entries.clear()
}
