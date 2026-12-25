// What a SearchImage asks the account service for, and the only answers it accepts. A block names
// what a photo shows; the service finds one, and an address is used only when it is plain HTTPS.
import { KP_UI_IMAGE_ASPECTS, type KpUiImageAspect } from './document/kp-ui-place-catalog'

export const KP_UI_IMAGE_SEARCH_PATH = '/v1/cloud/visuals/search-image'

export type KpUiImageQuery = { readonly query: string; readonly aspect: KpUiImageAspect | null }

export type KpUiImageFound = {
  readonly found: true
  readonly url: string
  readonly thumbnailUrl: string | null
  readonly width: number | null
  readonly height: number | null
  readonly alt: string | null
  /** The credit line to show with the photo, and the photo's page to open from it. */
  readonly credit: string | null
  readonly creditUrl: string | null
  readonly source: string | null
  readonly cached: boolean
}

/**
 * Why no photo shows. The service says `no_match`, `upstream_unavailable` or `disabled`; this side
 * adds `invalid_query`, `rate_limited`, `unavailable` (no route, or not signed in) and `offline`.
 */
export type KpUiImageMissing = {
  readonly found: false
  readonly reason: string
  /** After `rate_limited`, how long to wait before asking again. */
  readonly retryAfterSeconds?: number
}

export type KpUiImageResult = KpUiImageFound | KpUiImageMissing

const SHORTEST = 2
const LONGEST = 120
const CONTROL =
  // oxlint-disable-next-line no-control-regex -- control and invisible characters are what this refuses
  /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/
const SCHEME = /(?:^|\s)(?:https?|javascript|vbscript|data|file|blob|mailto|tel|sms|ftp|wss?):/i
const LINK = /:\/\/|(?:^|\s)(?:www\.|\/\/)|\\\\|\b[\w-]+\.[a-z]{2,}\/\S/i
const NETWORK =
  /\b\d{1,3}(?:\.\d{1,3}){3}\b|\[[0-9a-f:.]+\]|(?:^|\s)[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7}(?:\s|$)/i

/** The words to search for: trimmed, one space between them, and never a link or an address. */
export function normalizeKpUiImageQuery(query: unknown): string | null {
  if (typeof query !== 'string' || CONTROL.test(query)) {
    return null
  }
  const words = query.trim().replace(/\s+/g, ' ')
  const length = [...words].length
  const safe = !SCHEME.test(words) && !LINK.test(words) && !NETWORK.test(words)
  return length >= SHORTEST && length <= LONGEST && safe ? words : null
}

export function readKpUiImageAspect(value: unknown): KpUiImageAspect | null {
  return KP_UI_IMAGE_ASPECTS.find((aspect) => aspect === value) ?? null
}

/** An address the app may load or open: HTTPS to a named host, without credentials. */
export function isKpUiImageAddress(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048) {
    return false
  }
  try {
    const url = new URL(value)
    return (
      url.protocol === 'https:' &&
      url.username === '' &&
      url.password === '' &&
      !/^\[|^\d+(?:\.\d+){3}$|^localhost$/i.test(url.hostname)
    )
  } catch {
    return false
  }
}

function text(value: unknown, limit: number): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, limit) : null
}

function size(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 20_000
    ? value
    : null
}

function fieldsOf(value: unknown): Map<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? new Map(Object.entries(value))
    : new Map()
}

/** The service's answer, read leniently for new fields and strictly for addresses. */
export function parseKpUiImageResult(raw: unknown): KpUiImageResult {
  const body = fieldsOf(raw)
  if (body.get('found') !== true) {
    return { found: false, reason: text(body.get('reason'), 64) ?? 'upstream_unavailable' }
  }
  const url = body.get('url')
  if (!isKpUiImageAddress(url)) {
    return { found: false, reason: 'no_match' }
  }
  const thumbnail = body.get('thumbnail_url') ?? body.get('thumbnailUrl')
  const credit = body.get('attribution')
  const credits = fieldsOf(credit)
  const page = credits.get('source_url') ?? credits.get('sourceUrl')
  return {
    found: true,
    url,
    thumbnailUrl: isKpUiImageAddress(thumbnail) ? thumbnail : null,
    width: size(body.get('width')),
    height: size(body.get('height')),
    alt: text(body.get('alt'), 300),
    credit: text(typeof credit === 'string' ? credit : credits.get('text'), 300),
    creditUrl: isKpUiImageAddress(page) ? page : null,
    source: text(body.get('source'), 64),
    cached: body.get('cached') === true
  }
}
