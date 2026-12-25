// What only the source shows: a `{…}` in text that is no expression. The compiler draws it as a
// dash and goes on, so a checker has to find it in the text itself.
import { findKpUiTagEnd } from '../compiler/kp-ui-tag-source'
import { resolveKpUiTag } from '../document/kp-ui-catalog'
import { parseKpUiExpression } from '../expression/kp-ui-expression-parser'
import { findKpUiBraceEnd } from '../expression/kp-ui-text-parts'

const TAG_NAME = /^<([A-Za-z][A-Za-z0-9]*)/
const COMMENT_START = '<!--'
const COMMENT_END = '-->'

/** Where the body of a tag whose text is never read ends, such as a Diff's. */
function skipLiteralBody(source: string, at: number, name: string): number {
  const close = source.indexOf(`</${name}`, at)
  return close === -1 ? source.length : close
}

/** The bodies of the `{…}` written in text, outside tags and comments, that do not parse. */
export function findKpUiBrokenTextExpressions(source: string): string[] {
  const broken: string[] = []
  let at = 0
  while (at < source.length) {
    if (source.startsWith(COMMENT_START, at)) {
      const end = source.indexOf(COMMENT_END, at + COMMENT_START.length)
      at = end === -1 ? source.length : end + COMMENT_END.length
      continue
    }
    const char = source[at]
    if (char === '\\' && (source[at + 1] === '{' || source[at + 1] === '<')) {
      at += 2
      continue
    }
    if (char === '<' && /[A-Za-z/]/.test(source[at + 1] ?? '')) {
      const end = findKpUiTagEnd(source, at)
      if (typeof end === 'object') {
        const tag = source.slice(at, end.end + 1)
        const name = TAG_NAME.exec(tag)?.[1]
        at = end.next
        if (name && resolveKpUiTag(name)?.[0] === 'Diff' && !tag.endsWith('/>')) {
          at = skipLiteralBody(source, at, name)
        }
        continue
      }
    }
    if (char === '{') {
      const end = findKpUiBraceEnd(source, at)
      if (typeof end === 'number') {
        const body = source.slice(at + 1, end)
        if (!/^\s*\/\*/.test(body) && !parseKpUiExpression(body)) {
          broken.push(body.trim())
        }
        at = end + 1
        continue
      }
    }
    at += 1
  }
  return broken
}
