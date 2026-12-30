// A long label shortened where it says least: the middle of a name, the folders of a path, the path of
// a web address, the domain of an email. It cuts between graphemes, so an emoji or an accented letter is
// never split.

/** Whether a candidate has room, as the caller measures it. */
type Fits = (candidate: string) => boolean

const ELLIPSIS = '…'
// One per UI locale: a handful at most.
const segmenters = new Map<string, Intl.Segmenter>()

function graphemes(text: string, locale: string | undefined): string[] {
  // Without Intl.Segmenter, cut between code points: never inside a surrogate pair, though a joined emoji may part.
  if (typeof Intl.Segmenter !== 'function') {
    return Array.from(text)
  }
  const key = locale ?? ''
  let segmenter = segmenters.get(key)
  if (!segmenter) {
    segmenter = new Intl.Segmenter(locale, { granularity: 'grapheme' })
    segmenters.set(key, segmenter)
  }
  return Array.from(segmenter.segment(text), (part) => part.segment)
}

/** The most, up to `count`, that has room, and 0 when nothing has. Keeping more only ever takes more room,
 *  so a few tries settle it however long the text is. */
function mostThatFits(count: number, hasRoom: (kept: number) => boolean): number {
  let low = 0
  let high = count
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (hasRoom(mid)) {
      low = mid
    } else {
      high = mid - 1
    }
  }
  return low
}

/** What `build` makes of the most that still fits; of nothing kept when not even that does. */
function longestThatFits(count: number, build: (kept: number) => string, fits: Fits): string {
  return build(mostThatFits(count, (kept) => fits(build(kept))))
}

// A cut beside a space would show a gap; beside a dot, or a "…" the text came with, a row of dots. The
// look back keeps a long run of them from being read again from each one in it.
const beforeCut = (text: string): string => text.replace(/(?<![\s.…])[\s.…]+$/u, '')
const start = (parts: readonly string[], kept: number): string =>
  beforeCut(parts.slice(0, kept).join(''))
const end = (parts: readonly string[], kept: number): string =>
  parts
    .slice(parts.length - kept)
    .join('')
    .replace(/^[\s.…]+/u, '')

/** `text`, or its start and end around "…", the longest that `fits`; the end gets the odd grapheme. One
 *  letter of the end says nothing, so the start gets that room. */
export function middleEllipsis(text: string, fits: Fits, locale?: string): string {
  if (fits(text)) {
    return text
  }
  const parts = graphemes(text, locale)
  return longestThatFits(
    Math.max(parts.length - 1, 0),
    (kept) => {
      const ending = Math.ceil(kept / 2)
      return ending < 2
        ? start(parts, kept) + ELLIPSIS
        : start(parts, kept - ending) + ELLIPSIS + end(parts, ending)
    },
    fits
  )
}

/** The last one or two letters of a word say nothing on their own. */
const SHORTEST_END = 3

/** `lead`, then "…" and as much of the end of `text` as fits after it. */
function endEllipsis(lead: string, text: string, fits: Fits, locale: string | undefined): string {
  const parts = graphemes(text, locale)
  return longestThatFits(
    Math.max(parts.length - 1, 0),
    (kept) => lead + ELLIPSIS + (kept < SHORTEST_END ? '' : end(parts, kept)),
    fits
  )
}

/** An email shortened so the name before "@" stays whole (it is what tells accounts on one domain
 *  apart) and the domain loses its middle; anything else, or a name too long to keep, is cut evenly. */
export function emailEllipsis(text: string, fits: Fits, locale?: string): string {
  if (fits(text)) {
    return text
  }
  const at = text.lastIndexOf('@')
  const name = text.slice(0, at + 1)
  if (at <= 0 || at === text.length - 1 || !fits(`${name}${ELLIPSIS}`)) {
    return middleEllipsis(text, fits, locale)
  }
  return name + middleEllipsis(text.slice(at + 1), (domain) => fits(name + domain), locale)
}

/** Where each part of a path starts, the root with the first. A "*" at the end, for everything in a
 *  folder, stays with the folder. */
function partStarts(path: string): number[] {
  const names = [...path.matchAll(/[^/\\]+/g)]
  const last = names.at(-1)
  if (names.length > 1 && last && /^\*+$/.test(path.slice(last.index))) {
    names.pop()
  }
  return names.map((name, index) => (index === 0 ? 0 : name.index))
}

/** A file extension, with the line it points at or without. */
const FILE_EXTENSION = /\.[a-z][a-z0-9]{0,9}(?::\d+)*$/i

/** A path or branch shortened so its last part, the file or what the branch is about, stays whole:
 *  the folders before it go first, and the ones it starts with stay while there is room. */
export function pathEllipsis(text: string, fits: Fits, locale?: string): string {
  if (fits(text)) {
    return text
  }
  const starts = partStarts(text)
  const lastStart = starts.at(-1)
  if (lastStart === undefined || starts.length < 2) {
    return middleEllipsis(text, fits, locale)
  }
  const last = text.slice(lastStart)
  const separator = text[lastStart - 1]
  const withoutFolders = (kept: number): string =>
    text.slice(0, starts[kept]) + ELLIPSIS + separator + last
  const shortened = longestThatFits(starts.length - 2, withoutFolders, fits)
  if (fits(shortened)) {
    return shortened
  }
  // A long file name says more than the folders it is in. A long branch name keeps the kind and owner
  // it starts with, while its own end gets at least as much room.
  if (!FILE_EXTENSION.test(last)) {
    const lastParts = graphemes(last, locale)
    // How many graphemes start before each part.
    const leadLengths: number[] = []
    let offset = 0
    for (const [count, grapheme] of graphemes(text, locale).entries()) {
      if (starts[leadLengths.length] <= offset) {
        leadLengths.push(count)
      }
      offset += grapheme.length
    }
    const kept = mostThatFits(
      starts.length - 1,
      (count) =>
        leadLengths[count] < lastParts.length &&
        fits(text.slice(0, starts[count]) + ELLIPSIS + end(lastParts, leadLengths[count]))
    )
    if (kept > 0) {
      return endEllipsis(text.slice(0, starts[kept]), last, fits, locale)
    }
  }
  return middleEllipsis(last, fits, locale)
}

/** A host may end in a port, but `name://` is another kind of address. */
const WEB_ADDRESS = /^(https?:\/\/)?(?![^/?#]*:\/\/)([^/?#\\\s]+)([/?#]\S*)?$/i
/** What comes before the number of a pull request, an issue or a discussion. */
const NUMBERED = /^(?:pull|pull-requests|merge_requests|issues|discussions)$/i

/** A web address in its parts, or null for any other text. */
function readWebAddress(text: string): { scheme: string; host: string; rest: string } | null {
  const [, scheme = '', authority, rest = ''] = WEB_ADDRESS.exec(text) ?? []
  if (authority === undefined) {
    return null
  }
  let host: string
  try {
    host = new URL(`${scheme || 'https://'}${authority}${rest}`).host
  } catch {
    return null
  }
  return {
    // Every secure address starts the same. An insecure one says so while there is room.
    scheme: scheme.toLowerCase() === 'http://' ? scheme : '',
    // Where a browser would go: `known.example@other.example` only looks like the first of the two.
    host: host === authority.toLowerCase() ? authority : host,
    rest
  }
}

/** A web address shortened so the site and what it points at stay: the last part of its path, or the
 *  number of a pull request or issue, which is never cut to another number while it fits at all. It is
 *  for reading only: a link or a copy needs the whole text. */
export function urlEllipsis(text: string, fits: Fits, locale?: string): string {
  if (fits(text)) {
    return text
  }
  const address = readWebAddress(text)
  if (!address) {
    return pathEllipsis(text, fits, locale)
  }
  const { scheme, host, rest } = address
  const site = scheme + host
  if (fits(site + rest)) {
    return site + rest
  }
  const [, path = '', query = ''] = /^([^?#]*)(.*)$/.exec(rest) ?? []
  const parts = path.split('/').filter(Boolean)
  const numbered = parts.findIndex(
    (part, index) => NUMBERED.test(part) && /^\d+$/.test(parts[index + 1] ?? '')
  )
  const isNumbered = numbered !== -1
  const from = isNumbered ? numbered : Math.max(parts.length - 1, 0)
  const target = parts.slice(from, isNumbered ? from + 2 : undefined).join('/')
  const siteWith = (kept: number): string => [site, ...parts.slice(0, kept)].join('/')
  // What follows the target goes before the target does.
  for (const tail of new Set([parts.slice(from).join('/') + query, target])) {
    if (!tail) {
      continue
    }
    const withoutEnd = `${siteWith(from)}/${beforeCut(tail)}${ELLIPSIS}`
    if (fits(withoutEnd)) {
      return withoutEnd
    }
    const withoutFolders = (kept: number): string => `${siteWith(kept)}/${ELLIPSIS}/${tail}`
    const shortened = longestThatFits(from - 1, withoutFolders, fits)
    if (fits(shortened)) {
      return shortened
    }
  }
  if (isNumbered) {
    const number = parts[from + 1]
    for (const lead of [`${site}/`, `${host}/`, '']) {
      for (const tail of [target, number]) {
        const shortened = `${lead}${ELLIPSIS}/${tail}`
        if (fits(shortened)) {
          return shortened
        }
      }
    }
  }
  for (const lead of [`${site}/`, `${host}/`]) {
    if (fits(lead + ELLIPSIS)) {
      return endEllipsis(lead, target, fits, locale)
    }
  }
  // The end of a host says whose site it is.
  return endEllipsis('', host, fits, locale)
}

export type SmartEllipsisMode = 'middle' | 'path' | 'email' | 'url'

const SHORTEN: Record<SmartEllipsisMode, typeof middleEllipsis> = {
  middle: middleEllipsis,
  path: pathEllipsis,
  email: emailEllipsis,
  url: urlEllipsis
}

/** `text` whole, or shortened the way its kind reads best. */
export function smartEllipsis(
  text: string,
  mode: SmartEllipsisMode,
  fits: Fits,
  locale?: string
): string {
  return SHORTEN[mode](text, fits, locale)
}
