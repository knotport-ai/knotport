// Collects words into blocks the way a page lays them out: spaces collapse, and a block's edge ends
// the line. Both readers write through it, so the same text gives the same document from either.
import type {
  RichCopyBlock,
  RichCopyDirection,
  RichCopyMark,
  RichCopyRun
} from './rich-copy-document'

export type RichCopyWhitespace =
  /** Runs of spaces and line breaks read as one space. */
  | 'collapse'
  /** Spaces collapse, line breaks stay. */
  | 'lines'
  | 'keep'

type ParagraphShape = {
  dir: RichCopyDirection | undefined
  heading?: 1 | 2 | 3 | 4 | 5 | 6
  /** A drawn line: it follows another line without a blank one between them. */
  line?: boolean
}

export type RichCopyFlow = {
  blocks: RichCopyBlock[]
  runs: RichCopyRun[]
  /** The last run ends in a space that a line's end would swallow. */
  hangingSpace: boolean
  /** The last block was a line, and nothing since has set the next one apart. */
  afterLine: boolean
}

export function createRichCopyFlow(): RichCopyFlow {
  return { blocks: [], runs: [], hangingSpace: false, afterLine: false }
}

function pushText(
  flow: RichCopyFlow,
  text: string,
  marks: readonly RichCopyMark[],
  generated: boolean
): void {
  const last = flow.runs.at(-1)
  if (last?.type === 'text' && last.marks === marks && (last.generated === true) === generated) {
    last.text += text
  } else {
    flow.runs.push({ type: 'text', text, marks, ...(generated ? { generated: true } : {}) })
  }
}

function dropHangingSpace(flow: RichCopyFlow): void {
  const last = flow.runs.at(-1)
  if (flow.hangingSpace && last?.type === 'text') {
    last.text = last.text.slice(0, -1)
    if (last.text === '') {
      flow.runs.pop()
    }
  }
  flow.hangingSpace = false
}

function appendCollapsed(
  flow: RichCopyFlow,
  text: string,
  marks: readonly RichCopyMark[],
  generated: boolean
): void {
  let words = text.replace(/[\t\n\f\r ]+/g, ' ')
  const last = flow.runs.at(-1)
  if (words.startsWith(' ') && (flow.hangingSpace || !last || last.type === 'break')) {
    words = words.slice(1)
  }
  if (words) {
    pushText(flow, words, marks, generated)
    flow.hangingSpace = words.endsWith(' ')
  }
}

export function appendRichCopyText(
  flow: RichCopyFlow,
  text: string,
  marks: readonly RichCopyMark[],
  whitespace: RichCopyWhitespace = 'collapse',
  generated = false
): void {
  if (whitespace === 'collapse') {
    appendCollapsed(flow, text, marks, generated)
    return
  }
  text.split(/\r\n?|\n/).forEach((line, index) => {
    if (index > 0) {
      appendRichCopyBreak(flow, marks)
    }
    if (whitespace === 'lines') {
      appendCollapsed(flow, line, marks, generated)
    } else if (line) {
      pushText(flow, line, marks, generated)
      flow.hangingSpace = false
    }
  })
}

export function appendRichCopyBreak(flow: RichCopyFlow, marks: readonly RichCopyMark[]): void {
  dropHangingSpace(flow)
  flow.runs.push({ type: 'break', marks })
}

export function appendRichCopyImage(
  flow: RichCopyFlow,
  image: { src: string | null; alt: string },
  marks: readonly RichCopyMark[]
): void {
  flow.runs.push({ type: 'image', ...image, marks })
  flow.hangingSpace = false
}

/** Ends the paragraph being written, if any words are in it. */
export function endRichCopyParagraph(flow: RichCopyFlow, shape: ParagraphShape): void {
  dropHangingSpace(flow)
  const first = flow.runs.findIndex((run) => run.type !== 'break')
  const runs = first === -1 ? [] : flow.runs.slice(first)
  flow.runs = []
  if (runs.length === 0) {
    return
  }
  const line = shape.line === true
  flow.blocks.push(
    shape.heading
      ? { type: 'heading', level: shape.heading, runs, dir: shape.dir }
      : {
          type: 'paragraph',
          runs,
          dir: shape.dir,
          ...(line && flow.afterLine ? { tight: true as const } : {})
        }
  )
  flow.afterLine = line
}

/** Adds a finished block; whatever comes next stands apart from it. */
export function pushRichCopyBlock(flow: RichCopyFlow, block: RichCopyBlock): void {
  flow.blocks.push(block)
  flow.afterLine = false
}
