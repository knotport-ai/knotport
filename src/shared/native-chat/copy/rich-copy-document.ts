// What a chat copy holds, whatever it was read from: the page's DOM or an author's Markdown. The two
// printers beside this file are the only code that turns it into clipboard formats.

export type RichCopyDirection = 'ltr' | 'rtl'

export type RichCopyMark =
  | { tag: 'strong' | 'em' | 'del' | 'code' | 'sub' | 'sup' | 'kbd' }
  | { tag: 'a'; href: string }
  | { tag: 'span'; dir: RichCopyDirection }

export type RichCopyImageRun = {
  type: 'image'
  /** Null for an image only this computer or session can open; its `alt` stands in. */
  src: string | null
  alt: string
  marks: readonly RichCopyMark[]
}

export type RichCopyRun =
  /** `generated`: words the reader never saw as such, like a formula's TeX or a task's `[x]`. */
  | { type: 'text'; text: string; marks: readonly RichCopyMark[]; generated?: true }
  | { type: 'break'; marks: readonly RichCopyMark[] }
  | RichCopyImageRun

export type RichCopyListItem = {
  /** The number shown beside it; null in a bulleted list. */
  number: number | null
  blocks: readonly RichCopyBlock[]
}

export type RichCopyTableCell = {
  header: boolean
  blocks: readonly RichCopyBlock[]
  colSpan: number
  rowSpan: number
  align: 'center' | 'right' | null
  dir: RichCopyDirection | undefined
}

export type RichCopyTableRow = { head: boolean; cells: readonly RichCopyTableCell[] }

export type RichCopyBlock =
  | {
      type: 'paragraph'
      runs: readonly RichCopyRun[]
      dir: RichCopyDirection | undefined
      /** Drawn right under the block before it, as a line rather than a paragraph of its own. */
      tight?: true
    }
  | {
      type: 'heading'
      level: 1 | 2 | 3 | 4 | 5 | 6
      runs: readonly RichCopyRun[]
      dir: RichCopyDirection | undefined
    }
  | { type: 'code'; text: string }
  | { type: 'rule' }
  | {
      type: 'list'
      ordered: boolean
      items: readonly RichCopyListItem[]
      dir: RichCopyDirection | undefined
    }
  | { type: 'quote'; blocks: readonly RichCopyBlock[]; dir: RichCopyDirection | undefined }
  | { type: 'table'; rows: readonly RichCopyTableRow[]; dir: RichCopyDirection | undefined }

export type RichCopyDocument = {
  blocks: readonly RichCopyBlock[]
  /** The words of one block: neither format gets a block, a list number or an edge line break. */
  inline: boolean
}

/** Both clipboard formats of one copy. */
export type RichCopyContent = { text: string; html: string }

/** The contents of a block that is only a frame around everything there is, else null. */
function soleFrameContents(blocks: readonly RichCopyBlock[]): readonly RichCopyBlock[] | null {
  const [block, ...others] = blocks
  if (!block || others.length > 0) {
    return null
  }
  if (block.type === 'quote') {
    return block.blocks
  }
  if (block.type === 'list') {
    return block.items.length === 1 ? block.items[0].blocks : null
  }
  return block.type === 'table' && block.rows.length === 1 && block.rows[0].cells.length === 1
    ? block.rows[0].cells[0].blocks
    : null
}

/**
 * A selection made inside one quote, list item or table cell is that thing's words, so the frame and
 * its number stay behind; one inside a single paragraph is only words.
 */
export function selectedRichCopyDocument(source: readonly RichCopyBlock[]): RichCopyDocument {
  let blocks = withoutEdgeRules(source)
  for (let inner = soleFrameContents(blocks); inner; inner = soleFrameContents(blocks)) {
    blocks = withoutEdgeRules(inner)
  }
  const [only] = blocks
  return {
    blocks,
    inline:
      blocks.length === 1 &&
      (only.type === 'paragraph' ||
        only.type === 'heading' ||
        (only.type === 'code' && !/\n| {2}|\t|^ | $/.test(only.text)))
  }
}

function withoutEdgeRules(blocks: readonly RichCopyBlock[]): readonly RichCopyBlock[] {
  const first = blocks.findIndex((block) => block.type !== 'rule')
  const last = blocks.findLastIndex((block) => block.type !== 'rule')
  return first === -1 ? [] : blocks.slice(first, last + 1)
}

export type RichCopyWords =
  /** What was read as text, so it must be part of the selection. */
  | { type: 'selected'; text: string }
  /** Written for something the reader saw drawn. */
  | { type: 'generated'; text: string }
  /** The name that stands in for a picture which cannot travel. */
  | { type: 'picture'; text: string; run: RichCopyImageRun }

function* runWords(runs: readonly RichCopyRun[]): Generator<RichCopyWords> {
  for (const run of runs) {
    if (run.type === 'text') {
      yield { type: run.generated ? 'generated' : 'selected', text: run.text }
    } else if (run.type === 'image' && run.src === null) {
      yield { type: 'picture', text: run.alt, run }
    }
  }
}

/** Every word the blocks would write as text, in reading order. */
export function* richCopyWords(blocks: readonly RichCopyBlock[]): Generator<RichCopyWords> {
  for (const block of blocks) {
    if (block.type === 'code') {
      // By line, because a diff draws numbers between them that are never copied.
      for (const text of block.text.split('\n')) {
        yield { type: 'selected', text }
      }
    } else if (block.type === 'paragraph' || block.type === 'heading') {
      yield* runWords(block.runs)
    } else if (block.type === 'quote') {
      yield* richCopyWords(block.blocks)
    } else if (block.type === 'list') {
      for (const item of block.items) {
        yield* richCopyWords(item.blocks)
      }
    } else if (block.type === 'table') {
      for (const row of block.rows) {
        for (const cell of row.cells) {
          yield* richCopyWords(cell.blocks)
        }
      }
    }
  }
}

/** The same blocks with each of their runs replaced. */
export function mapRichCopyRuns(
  blocks: readonly RichCopyBlock[],
  change: (run: RichCopyRun) => RichCopyRun
): RichCopyBlock[] {
  const inside = <T extends { blocks: readonly RichCopyBlock[] }>(holder: T): T => ({
    ...holder,
    blocks: mapRichCopyRuns(holder.blocks, change)
  })
  return blocks.map((block) => {
    switch (block.type) {
      case 'paragraph':
      case 'heading':
        return { ...block, runs: block.runs.map(change) }
      case 'quote':
        return inside(block)
      case 'list':
        return { ...block, items: block.items.map(inside) }
      case 'table':
        return {
          ...block,
          rows: block.rows.map((row) => ({ ...row, cells: row.cells.map(inside) }))
        }
      case 'code':
      case 'rule':
        return block
    }
  })
}
