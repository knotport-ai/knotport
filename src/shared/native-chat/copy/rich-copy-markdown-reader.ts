// Reads an author's Markdown into the same document a drag over its drawn form gives. A draft's Copy
// button uses it, so what lands in a mail never depends on how or whether the draft is on screen.
import type { Element, Nodes } from 'hast'
import type { Nodes as MarkdownNodes, Root as MarkdownRoot } from 'mdast'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize from 'rehype-sanitize'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { unified } from 'unified'
import { chatMarkdownRemarkPlugins } from '../../markdown/chat-markdown-pipeline'
import { commentMarkdownSanitizeSchema } from '../../markdown/comment-markdown-sanitize-schema'
import { boundUnclosedHtmlComments } from '../../markdown/markdown-html-comment-guard'
import { markdownNodeDirection } from '../../markdown/markdown-text-direction'
import { remarkTypedListItemNumbers } from '../../markdown/remark-typed-list-item-numbers'
import {
  classifyRemoteChatImageUrl,
  isApprovedRemoteChatImageUrl
} from '../media/remote-chat-image-url'
import type {
  RichCopyBlock,
  RichCopyContent,
  RichCopyDirection,
  RichCopyListItem,
  RichCopyMark,
  RichCopyTableCell,
  RichCopyTableRow
} from './rich-copy-document'
import {
  appendRichCopyBreak,
  appendRichCopyImage,
  appendRichCopyText,
  createRichCopyFlow,
  endRichCopyParagraph,
  pushRichCopyBlock,
  type RichCopyFlow
} from './rich-copy-flow'
import { portableLinkHref } from './rich-copy-links'
import { printRichCopy } from './rich-copy-print'
import { richCopyHeadingLevel, richCopyMarkTag } from './rich-copy-tags'

const FORMULA = 'dataRichCopyFormula'

/** A formula copies as the TeX its author typed, so it stays text all the way through. */
function remarkFormulaSource(): (tree: MarkdownRoot) => void {
  const visit = (node: MarkdownNodes): void => {
    if (node.type === 'inlineMath' || (node.type === 'code' && node.lang === 'math')) {
      const source = String(node.data?.mathSource ?? node.value)
      const display = node.type === 'code' || node.data?.mathDisplay === true
      node.data = {
        hName: 'span',
        hProperties: { [FORMULA]: display ? 'display' : 'inline' },
        hChildren: [{ type: 'text', value: source }]
      }
    } else if ('children' in node) {
      node.children.forEach(visit)
    }
  }
  return visit
}

const attributes = commentMarkdownSanitizeSchema.attributes ?? {}
const SCHEMA = {
  ...commentMarkdownSanitizeSchema,
  attributes: {
    ...attributes,
    li: [...(attributes.li ?? []), 'value'],
    span: [...(attributes.span ?? []), FORMULA]
  }
}

function createProcessor() {
  return unified()
    .use(remarkParse)
    .use(chatMarkdownRemarkPlugins)
    .use(remarkTypedListItemNumbers)
    .use(remarkFormulaSource)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw)
    .use(rehypeSanitize, SCHEMA)
}
let processor: ReturnType<typeof createProcessor> | null = null

type Context = { marks: readonly RichCopyMark[]; dir: RichCopyDirection | undefined }

const BLOCK_TAGS = new Set([
  'p',
  'div',
  'section',
  'details',
  'summary',
  'dl',
  'dt',
  'dd',
  'caption',
  'figure'
])
const DROPPED_TAGS = new Set(['script', 'style', 'template', 'noscript', 'svg', 'button', 'input'])

function textOf(node: Nodes): string {
  return node.type === 'text'
    ? node.value
    : 'children' in node
      ? node.children.map(textOf).join('')
      : ''
}

function blocksOf(element: Element, context: Context): RichCopyBlock[] {
  const flow = createRichCopyFlow()
  readChildren(element, flow, context)
  endRichCopyParagraph(flow, { dir: context.dir, line: true })
  return flow.blocks
}

function readList(element: Element, flow: RichCopyFlow, context: Context): void {
  const ordered = element.tagName === 'ol'
  const items: RichCopyListItem[] = []
  let next = Number(element.properties.start ?? 1)
  for (const child of element.children) {
    if (child.type !== 'element' || child.tagName !== 'li') {
      continue
    }
    next = Number(child.properties.value ?? next)
    const dir = markdownNodeDirection(child, { skipNestedLists: true }) ?? context.dir
    items.push({ number: ordered ? next : null, blocks: blocksOf(child, { ...context, dir }) })
    next += 1
  }
  if (items.length > 0) {
    pushRichCopyBlock(flow, { type: 'list', ordered, items, dir: context.dir })
  }
}

function readTable(element: Element, flow: RichCopyFlow, context: Context): void {
  const rows: RichCopyTableRow[] = []
  const readRows = (parent: Element, head: boolean): void => {
    for (const child of parent.children) {
      if (child.type !== 'element') {
        continue
      }
      if (child.tagName === 'tr') {
        rows.push({ head, cells: child.children.flatMap((cell) => readCell(cell, context)) })
      } else {
        readRows(child, child.tagName === 'thead')
      }
    }
  }
  readRows(element, false)
  if (rows.length > 0) {
    pushRichCopyBlock(flow, { type: 'table', rows, dir: context.dir })
  }
}

function readCell(cell: Nodes, context: Context): RichCopyTableCell[] {
  if (cell.type !== 'element' || (cell.tagName !== 'td' && cell.tagName !== 'th')) {
    return []
  }
  const { align, colSpan, rowSpan } = cell.properties
  const dir = markdownNodeDirection(cell) ?? context.dir
  return [
    {
      header: cell.tagName === 'th',
      blocks: blocksOf(cell, { ...context, dir }),
      colSpan: Number(colSpan ?? 1),
      rowSpan: Number(rowSpan ?? 1),
      align: align === 'center' || align === 'right' ? align : null,
      dir
    }
  ]
}

function readFormula(element: Element, flow: RichCopyFlow, context: Context): void {
  const display = element.properties[FORMULA] === 'display'
  if (display) {
    endRichCopyParagraph(flow, { dir: context.dir })
  }
  appendRichCopyText(flow, textOf(element).trim(), context.marks, 'keep', true)
  if (display) {
    endRichCopyParagraph(flow, { dir: context.dir })
  }
}

function markOf(element: Element): RichCopyMark | null {
  if (element.tagName === 'a') {
    const href = portableLinkHref(String(element.properties.href ?? ''))
    return href ? { tag: 'a', href } : null
  }
  const tag = richCopyMarkTag(element.tagName)
  return tag ? { tag } : null
}

/** A block's words, or its formula: the blocks that hold others are read by {@link readElement}. */
function readFrame(element: Element, flow: RichCopyFlow, context: Context): void {
  const heading = richCopyHeadingLevel(element.tagName)
  if (heading === null && !BLOCK_TAGS.has(element.tagName)) {
    const mark = markOf(element)
    readChildren(element, flow, mark ? { ...context, marks: [...context.marks, mark] } : context)
    return
  }
  const dir = markdownNodeDirection(element) ?? context.dir
  endRichCopyParagraph(flow, { dir: context.dir, line: true })
  readChildren(element, flow, { ...context, dir })
  endRichCopyParagraph(flow, {
    dir,
    ...(heading === null ? {} : { heading }),
    line: heading === null && element.tagName !== 'p'
  })
}

function readElement(element: Element, flow: RichCopyFlow, context: Context): void {
  const tag = element.tagName
  if (element.properties[FORMULA] !== undefined) {
    readFormula(element, flow, context)
  } else if (tag === 'input' && element.properties.type === 'checkbox') {
    const box = element.properties.checked ? '[x] ' : '[ ] '
    appendRichCopyText(flow, box, context.marks, 'collapse', true)
  } else if (DROPPED_TAGS.has(tag)) {
    // Sanitizing already takes these out of anything an author can write.
  } else if (tag === 'br') {
    appendRichCopyBreak(flow, context.marks)
  } else if (tag === 'img') {
    const { src, alt } = element.properties
    const remote = classifyRemoteChatImageUrl(String(src ?? ''))
    // One the reader has not loaded stays its words: pasting it elsewhere would load it unasked.
    const loaded = remote !== null && isApprovedRemoteChatImageUrl(remote.url)
    appendRichCopyImage(
      flow,
      { src: loaded ? remote.url : null, alt: String(alt ?? '').trim() },
      context.marks
    )
  } else if (['hr', 'pre', 'ul', 'ol', 'table', 'blockquote'].includes(tag)) {
    endRichCopyParagraph(flow, { dir: context.dir, line: true })
    const dir = markdownNodeDirection(element) ?? context.dir
    readBlock(element, flow, { ...context, dir })
  } else {
    readFrame(element, flow, context)
  }
}

function readBlock(element: Element, flow: RichCopyFlow, context: Context): void {
  switch (element.tagName) {
    case 'hr':
      pushRichCopyBlock(flow, { type: 'rule' })
      return
    case 'pre':
      // The parser ends every block with a line break its author did not write.
      pushRichCopyBlock(flow, { type: 'code', text: textOf(element).replace(/\n$/, '') })
      return
    case 'table':
      readTable(element, flow, context)
      return
    case 'blockquote':
      pushRichCopyBlock(flow, {
        type: 'quote',
        blocks: blocksOf(element, context),
        dir: context.dir
      })
      return
    default:
      readList(element, flow, context)
  }
}

function readChildren(
  parent: { children: readonly Nodes[] },
  flow: RichCopyFlow,
  context: Context
): void {
  for (const child of parent.children) {
    if (child.type === 'text') {
      appendRichCopyText(flow, child.value, context.marks)
    } else if (child.type === 'element') {
      readElement(child, flow, context)
    }
  }
}

function readMarkdown(markdown: string): readonly RichCopyBlock[] {
  processor ??= createProcessor()
  const source = boundUnclosedHtmlComments(markdown)
  const flow = createRichCopyFlow()
  readChildren(processor.runSync(processor.parse(source), source), flow, {
    marks: [],
    dir: undefined
  })
  endRichCopyParagraph(flow, { dir: undefined, line: true })
  return flow.blocks
}

/** Both formats of an author's Markdown, as a draft's Copy button writes them. */
export function richCopyOfMarkdown(markdown: string): RichCopyContent | null {
  return printRichCopy({ blocks: readMarkdown(markdown), inline: false })
}
