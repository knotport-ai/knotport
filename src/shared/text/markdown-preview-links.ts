const MARKDOWN_IMAGE = /!\[([^[\]\n]*)\](?:\([^()\n]*(?:\([^()\n]*\)[^()\n]*)*\)|\[[^[\]\n]*\])/g
const MARKDOWN_LINK = /\[([^[\]\n]+)\](?:\([^()\n]*(?:\([^()\n]*\)[^()\n]*)*\)|\[[^[\]\n]*\])/g
const WIKI_LINK = /\[\[(?:[^|[\]\n]+\|)?([^[\]\n]+)\]\]/g
const UNCLOSED_LINK_BOUNDARY = /[\s(["'\u2014\u2013:\u00b7-]/

function hasBalancedClosingParen(tail: string): boolean {
  let depth = 1
  for (let i = 0; i < tail.length; i++) {
    const ch = tail[i]
    if (ch === '(') {
      depth++
    } else if (ch === ')') {
      depth--
      if (depth === 0) {
        return true
      }
    }
  }
  return false
}

// O(N) tail check for `[label](url...` or `[label][ref...` clipped mid-destination before its closing delimiter.
function stripTruncatedLinkTarget(line: string): string {
  const lastClose = line.lastIndexOf(']')
  if (lastClose <= 0) {
    return line
  }
  const afterClose = line[lastClose + 1]
  if (afterClose !== '(' && afterClose !== '[') {
    return line
  }
  const openBracket = line.lastIndexOf('[', lastClose - 1)
  const prevClose = line.lastIndexOf(']', lastClose - 1)
  if (openBracket === -1 || openBracket < prevClose) {
    return line
  }
  const isImage = openBracket > 0 && line[openBracket - 1] === '!'
  const label = line.slice(openBracket + 1, lastClose)
  if (!isImage && !label) {
    return line
  }
  const tail = line.slice(lastClose + 2)
  const isUnclosed = afterClose === '[' ? !tail.includes(']') : !hasBalancedClosingParen(tail)
  if (!isUnclosed) {
    return line
  }
  const start = isImage ? openBracket - 1 : openBracket
  return `${line.slice(0, start)}${label}`
}

/** Strips complete Markdown/wiki links and images, plus trailing links clipped mid-destination. */
export function stripMarkdownLinksAndImages(line: string): string {
  if (!line.includes(']')) {
    return line
  }
  return stripTruncatedLinkTarget(
    line.replace(MARKDOWN_IMAGE, '$1').replace(MARKDOWN_LINK, '$1').replace(WIKI_LINK, '$1')
  )
}

/** O(N) check for an unclosed `[` / `![` / `[[` with no closing `]` after it; preserves closed tags like `[WIP]` and `items[0]`. */
export function stripUnclosedLeadingBracket(line: string): string {
  const lastClose = line.lastIndexOf(']')
  const openBracket = line.indexOf('[', lastClose + 1)
  if (openBracket === -1) {
    return line
  }
  const isImage = openBracket > 0 && line[openBracket - 1] === '!'
  const start = isImage ? openBracket - 1 : openBracket
  if (start > 0 && !UNCLOSED_LINK_BOUNDARY.test(line[start - 1]!)) {
    return line
  }
  const bracketCount = !isImage && line[openBracket + 1] === '[' ? 2 : 1
  const nextChar = line[openBracket + bracketCount]
  if (!nextChar || /\s/.test(nextChar) || nextChar === '[') {
    return line
  }
  return `${line.slice(0, start)}${line.slice(openBracket + bracketCount)}`
}
