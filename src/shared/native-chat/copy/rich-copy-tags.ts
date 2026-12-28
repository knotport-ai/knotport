import type { RichCopyMark } from './rich-copy-document'

type PlainMarkTag = Exclude<RichCopyMark['tag'], 'a' | 'span'>

const MARK_TAGS: Readonly<Record<string, PlainMarkTag>> = {
  strong: 'strong',
  b: 'strong',
  em: 'em',
  i: 'em',
  del: 'del',
  s: 'del',
  strike: 'del',
  code: 'code',
  sub: 'sub',
  sup: 'sup',
  kbd: 'kbd'
}

/** The words a kp-ui block marks are plain spans that say which mark they stand for. */
export const KP_UI_MARKS: Readonly<Record<string, PlainMarkTag>> = {
  strong: 'strong',
  em: 'em',
  strike: 'del',
  code: 'code'
}

/** The mark a tag stands for, whatever case its name is in; null for any tag that is only a frame. */
export function richCopyMarkTag(tagName: string): PlainMarkTag | null {
  const tag = tagName.toLowerCase()
  return Object.hasOwn(MARK_TAGS, tag) ? MARK_TAGS[tag] : null
}

const HEADING = /^h([1-6])$/i
const HEADING_LEVELS = [1, 2, 3, 4, 5, 6] as const

export function richCopyHeadingLevel(tagName: string): (typeof HEADING_LEVELS)[number] | null {
  const level = HEADING.exec(tagName)?.[1]
  return level ? HEADING_LEVELS[Number(level) - 1] : null
}
