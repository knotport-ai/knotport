// The little Markdown that text inside a block may carry: emphasis, code and links.
import type { KpUiExpression } from '../expression/kp-ui-expression'
import type { KpUiTextPart } from '../expression/kp-ui-text-parts'

export type KpUiInlineMark = 'strong' | 'em' | 'code' | 'strike'
export type KpUiInline =
  | string
  | { readonly $: KpUiExpression }
  | { readonly mark: KpUiInlineMark; readonly c: readonly KpUiInline[] }
  /** Always written out in the source. An expression can never be part of where a link goes. */
  | { readonly href: string; readonly c: readonly KpUiInline[] }

// Each expression stands in as one private-use character while the Markdown around it is read.
const FIRST_SLOT = 0xe000
const SLOTS = 0x1000
const SLOT = /[\uE000-\uEFFF]/
const ALL_SLOTS = /[\uE000-\uEFFF]/g

const INLINE =
  /`([^`\n]{1,2000})`|\*\*(?=\S)([^\n]{1,2000}?)\*\*|~~(?=\S)([^\n]{1,2000}?)~~|\*(?=[^\s*])([^*\n]{1,2000})\*|(?<!\w)_(?=[^\s_])([^_\n]{1,2000})_(?!\w)|\[([^\]\n]{1,400})\]\(((?:https?:\/\/|mailto:)[^\s()\uE000-\uEFFF]{1,2000})\)/gi

/** Only `**bold**`, for a formula, where `_` and `*` are symbols. */
const BOLD = /()\*\*(?=\S)([^\n]{1,2000}?)\*\*/g

export function parseKpUiInlineText(
  parts: readonly KpUiTextPart[],
  marks: 'all' | 'bold' = 'all'
): KpUiInline[] {
  const expressions: { readonly $: KpUiExpression }[] = []
  const source = parts
    .map((part) => {
      if (typeof part === 'string') {
        return part.replace(ALL_SLOTS, '')
      }
      if (expressions.length >= SLOTS) {
        return ''
      }
      expressions.push(part)
      return String.fromCharCode(FIRST_SLOT + expressions.length - 1)
    })
    .join('')

  function plain(text: string): KpUiInline[] {
    const pieces: KpUiInline[] = []
    let from = 0
    for (let at = text.search(SLOT); at !== -1;) {
      if (at > from) {
        pieces.push(text.slice(from, at))
      }
      const expression = expressions[text.charCodeAt(at) - FIRST_SLOT]
      if (expression) {
        pieces.push(expression)
      }
      from = at + 1
      const ahead = text.slice(from).search(SLOT)
      at = ahead === -1 ? -1 : from + ahead
    }
    return from < text.length ? [...pieces, text.slice(from)] : pieces
  }

  function read(text: string): KpUiInline[] {
    const pieces: KpUiInline[] = []
    let from = 0
    for (const match of text.matchAll(marks === 'bold' ? BOLD : INLINE)) {
      const [whole, code, strong, strike, star, underscore, label, href] = match
      pieces.push(...plain(text.slice(from, match.index)))
      from = match.index + whole.length
      if (code) {
        pieces.push({ mark: 'code', c: plain(code) })
      } else if (strong !== undefined) {
        pieces.push({ mark: 'strong', c: read(strong) })
      } else if (strike !== undefined) {
        pieces.push({ mark: 'strike', c: read(strike) })
      } else if (label !== undefined && href !== undefined) {
        pieces.push({ href, c: plain(label) })
      } else {
        pieces.push({ mark: 'em', c: read(star ?? underscore ?? '') })
      }
    }
    return [...pieces, ...plain(text.slice(from))]
  }

  return read(source)
}
