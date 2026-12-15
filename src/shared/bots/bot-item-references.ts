// The link an agent writes to an item (`[words](item:<n>)`), and the number a link target names. What
// becomes of those links before text leaves (connector-contract item-links.ts) is decided in main.

const ITEM_TARGET = /^item:([1-9]\d{0,9})$/

/** The link an agent writes for an item: its title on one line as the words. */
export function botItemReference(title: string, number: number): string {
  const words = title
    .replace(/[[\]]/g, (bracket) => (bracket === '[' ? '(' : ')'))
    // A backslash would escape what follows it, even the link's closing bracket.
    .replace(/\\/g, '\\\\')
    .replace(/\s+/g, ' ')
    .trim()
  return `[${words || `#${number}`}](item:${number})`
}

/** The item number an `item:<number>` link target names, else null. */
export function botItemReferenceNumber(target: string | null | undefined): number | null {
  const match = ITEM_TARGET.exec(target ?? '')
  return match ? Number(match[1]) : null
}

const FENCED_CODE_BLOCK = /(^|\n)(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n\2[ \t]*(?=\n|$)|$)/g
const INLINE_CODE_SPAN = /(`+)[^`]*?\1/g
const INLINE_ITEM_LINK = /(?:^|[^!\\])\[[^\]\n]+\]\(<?item:([1-9]\d{0,9})>?\)/g

/** Deduplicated `item:<number>` targets referenced as Markdown links in `text` (outside code). */
export function extractBotItemReferenceNumbers(text: string): number[] {
  if (!text.includes('item:')) {
    return []
  }
  const stripped = text.replace(FENCED_CODE_BLOCK, '$1').replace(INLINE_CODE_SPAN, '')
  const found = new Set<number>()
  for (const match of stripped.matchAll(INLINE_ITEM_LINK)) {
    const num = Number(match[1])
    if (Number.isSafeInteger(num) && num > 0) {
      found.add(num)
    }
  }
  return [...found]
}
