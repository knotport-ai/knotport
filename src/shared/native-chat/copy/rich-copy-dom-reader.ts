// Reads what a range selects on the chat page into words and structure. It looks only at tags and a
// few attributes it knows, never clones a node, and never touches the selection.
import { kpUiCopyPolicy } from '../../kp-ui/document/kp-ui-copy-policy'
import { readRichCopyCode } from './rich-copy-dom-code'
import {
  cachedStyle,
  isControlMarkup,
  isHiddenFromRichCopy,
  showsSelectableText
} from './rich-copy-dom-exclusions'
import {
  MESSAGE_IMAGE_ALT,
  readRichCopyControl,
  readRichCopyFormula,
  readRichCopyImage,
  readRichCopyText
} from './rich-copy-dom-leaves'
import { readRichCopyList, readRichCopyTable } from './rich-copy-dom-structures'
import {
  createRichCopyDomRead,
  RICH_COPY_MAX_CHARACTERS,
  RICH_COPY_MAX_NODES,
  RichCopyDeclined,
  selectedChildren,
  spendRichCopyNode,
  type RichCopyDomContext,
  type RichCopyDomRead
} from './rich-copy-dom-walk'
import type { RichCopyBlock, RichCopyMark } from './rich-copy-document'
import {
  appendRichCopyBreak,
  appendRichCopyText,
  createRichCopyFlow,
  endRichCopyParagraph,
  pushRichCopyBlock,
  type RichCopyFlow
} from './rich-copy-flow'
import { portableLinkHref } from './rich-copy-links'
import { KP_UI_MARKS, richCopyHeadingLevel, richCopyMarkTag } from './rich-copy-tags'

const KNOWN_MARKDOWN = ['document', 'activity']
const BLOCK_DISPLAY = /^(?:block|flex|grid|list-item|flow-root|table)/

export type RichCopyChildReader = (
  read: RichCopyDomRead,
  parent: Element,
  contained: boolean,
  flow: RichCopyFlow,
  context: RichCopyDomContext
) => void

function markOf(element: Element, context: RichCopyDomContext): RichCopyMark | null {
  if (element.tagName === 'A') {
    // The attribute, because the property resolves a path against the app's own page.
    const href = portableLinkHref(element.getAttribute('href'))
    return href ? { tag: 'a', href } : null
  }
  const kpUiMark = context.lines ? element.getAttribute('data-kp-ui-mark') : null
  const tag = kpUiMark ? KP_UI_MARKS[kpUiMark] : richCopyMarkTag(element.tagName)
  return tag ? { tag } : null
}

/** Bold words inside a bold heading are only bold once. */
function withMark(marks: readonly RichCopyMark[], mark: RichCopyMark): readonly RichCopyMark[] {
  return mark.tag !== 'a' && mark.tag !== 'span' && marks.some(({ tag }) => tag === mark.tag)
    ? marks
    : [...marks, mark]
}

function contextInside(element: Element, context: RichCopyDomContext): RichCopyDomContext {
  const dir = element.getAttribute('dir')
  const variant = element.getAttribute('data-markdown-variant')
  const kpUi = element.hasAttribute('data-kp-ui-block')
  return {
    ...context,
    ...(dir === 'ltr' || dir === 'rtl' ? { dir } : {}),
    ...(variant === null ? {} : { supported: KNOWN_MARKDOWN.includes(variant), lines: false }),
    ...(kpUi ? { supported: true, lines: true } : {})
  }
}

function readKpUiTag(
  read: RichCopyDomRead,
  element: Element,
  tag: string,
  contained: boolean,
  flow: RichCopyFlow,
  context: RichCopyDomContext
): boolean {
  const policy = kpUiCopyPolicy(tag)
  const line = { dir: context.dir, line: true }
  if (policy === 'content') {
    if (tag === 'Heading') {
      endRichCopyParagraph(flow, line)
      const marks = withMark(context.marks, { tag: 'strong' })
      readChildren(read, element, contained, flow, { ...context, marks })
      endRichCopyParagraph(flow, line)
      return true
    }
    if (tag === 'Diff') {
      endRichCopyParagraph(flow, line)
      pushCode(flow, readRichCopyCode(read, element, contained), contained)
      return true
    }
    if (tag === 'Table') {
      // Beside its rows it can only say that a filter left none.
      for (const { child, contained: whole } of selectedChildren(read, element, contained)) {
        if (child instanceof HTMLTableElement) {
          readElement(read, child, whole, flow, context)
        }
      }
      return true
    }
    return false
  }
  const label = policy === 'label-only' ? element.querySelector('label') : null
  if (label && (contained || read.range.intersectsNode(label))) {
    endRichCopyParagraph(flow, line)
    readChildren(read, label, contained, flow, context)
    endRichCopyParagraph(flow, line)
  }
  return true
}

/** Blank code is kept only where the reader selected past it, not where a drag just touched it. */
function pushCode(flow: RichCopyFlow, text: string, contained: boolean): void {
  if (contained ? text : text.trim()) {
    pushRichCopyBlock(flow, { type: 'code', text })
  }
}

function readElement(
  read: RichCopyDomRead,
  element: Element,
  contained: boolean,
  flow: RichCopyFlow,
  outer: RichCopyDomContext
): void {
  // First of all, so nothing further down can take a word or a picture out of a hidden part.
  if (isHiddenFromRichCopy(element, read.caches)) {
    return
  }
  if (contained && outer.supported && element.hasAttribute(MESSAGE_IMAGE_ALT)) {
    readRichCopyImage(read, element, flow, outer)
    return
  }
  if (isControlMarkup(element)) {
    readRichCopyControl(element, contained, flow, outer)
    return
  }
  if (element.shadowRoot) {
    throw new RichCopyDeclined('The selection holds a part drawn in its own tree')
  }
  const formula = element.getAttribute('data-math-source')
  if (formula !== null) {
    readRichCopyFormula(read, element, formula, contained, flow, outer)
    return
  }
  const context = contextInside(element, outer)
  const tag = element.tagName.toUpperCase()
  const kpUiTag = context.lines ? element.getAttribute('data-kp-ui') : null
  if (kpUiTag !== null && readKpUiTag(read, element, kpUiTag, contained, flow, context)) {
    return
  }
  if (tag === 'BR') {
    // A range that ends at a break stops before it.
    if (context.supported && (contained || read.range.endContainer !== element)) {
      appendRichCopyBreak(flow, context.marks)
    }
    return
  }
  const around = { dir: outer.dir, line: true }
  if (tag === 'HR') {
    endRichCopyParagraph(flow, around)
    pushRichCopyBlock(flow, { type: 'rule' })
  } else if (tag === 'PRE') {
    endRichCopyParagraph(flow, around)
    if (context.supported && showsSelectableText(element, read.caches)) {
      pushCode(flow, readRichCopyCode(read, element, contained), contained)
    } else {
      readChildren(read, element, contained, flow, context)
    }
  } else if (tag === 'UL' || tag === 'OL') {
    endRichCopyParagraph(flow, around)
    readRichCopyList(read, element, contained, flow, context, readChildren)
  } else if (tag === 'TABLE') {
    endRichCopyParagraph(flow, around)
    readRichCopyTable(read, element, contained, flow, context, readChildren)
  } else if (tag === 'BLOCKQUOTE') {
    endRichCopyParagraph(flow, around)
    const quote = createRichCopyFlow()
    readChildren(read, element, contained, quote, context)
    endRichCopyParagraph(quote, { dir: context.dir, line: true })
    if (quote.blocks.length > 0) {
      pushRichCopyBlock(flow, { type: 'quote', blocks: quote.blocks, dir: context.dir })
    }
  } else {
    readFrame(read, element, contained, flow, outer, context)
  }
}

/** Any other element: a block gives its words lines of their own, and the rest flow on. */
function readFrame(
  read: RichCopyDomRead,
  element: Element,
  contained: boolean,
  flow: RichCopyFlow,
  outer: RichCopyDomContext,
  context: RichCopyDomContext
): void {
  const heading = richCopyHeadingLevel(element.tagName)
  const block =
    heading !== null ||
    element.tagName === 'P' ||
    BLOCK_DISPLAY.test(cachedStyle(element, read.caches)?.display ?? '')
  if (!block) {
    readInline(read, element, contained, flow, outer, context)
    return
  }
  if (outer.cell && element.tagName !== 'P') {
    appendRichCopyText(flow, ' ', context.marks)
    readChildren(read, element, contained, flow, context)
    appendRichCopyText(flow, ' ', context.marks)
    return
  }
  const apart =
    element.hasAttribute('data-markdown-variant') || element.hasAttribute('data-kp-ui-block')
  endRichCopyParagraph(flow, { dir: outer.dir, line: true })
  if (apart) {
    flow.afterLine = false
  }
  // The first thing in a callout is its title, drawn in the callout's color.
  const title =
    element.parentElement?.hasAttribute('data-callout') === true &&
    element.parentElement.firstElementChild === element
  const mark = title ? { tag: 'strong' as const } : markOf(element, context)
  readChildren(
    read,
    element,
    contained,
    flow,
    mark ? { ...context, marks: withMark(context.marks, mark) } : context
  )
  endRichCopyParagraph(flow, {
    dir: context.dir,
    ...(heading === null ? {} : { heading }),
    line: heading === null && !title && (context.lines || element.tagName !== 'P')
  })
  if (apart) {
    flow.afterLine = false
  }
}

function readInline(
  read: RichCopyDomRead,
  element: Element,
  contained: boolean,
  flow: RichCopyFlow,
  outer: RichCopyDomContext,
  context: RichCopyDomContext
): void {
  const turns = context.dir !== undefined && context.dir !== (outer.dir ?? 'ltr')
  const mark = markOf(element, context)
  let { marks } = outer
  if (turns) {
    marks = withMark(marks, { tag: 'span', dir: context.dir! })
  }
  if (mark) {
    marks = withMark(marks, mark)
  }
  readChildren(read, element, contained, flow, {
    ...context,
    marks,
    dir: turns ? context.dir : outer.dir
  })
}

function readChildren(
  read: RichCopyDomRead,
  parent: Element,
  contained: boolean,
  flow: RichCopyFlow,
  context: RichCopyDomContext
): void {
  for (const { child, contained: whole } of selectedChildren(read, parent, contained)) {
    spendRichCopyNode(read)
    if (child instanceof Text) {
      readRichCopyText(read, child, flow, context)
    } else if (child instanceof Element) {
      readElement(read, child, whole, flow, context)
    }
  }
}

/**
 * The blocks `range` selects under `root`. Throws {@link RichCopyDeclined} when it holds visible
 * words this reader does not know, or more than a copy should make anyone wait for.
 */
export function readRichCopyRange(
  range: Range,
  root: Element,
  {
    supported = false,
    limits = { nodes: RICH_COPY_MAX_NODES, characters: RICH_COPY_MAX_CHARACTERS }
  }: { supported?: boolean; limits?: { nodes: number; characters: number } } = {}
): readonly RichCopyBlock[] {
  const read = createRichCopyDomRead(range, limits)
  const flow = createRichCopyFlow()
  const context: RichCopyDomContext = {
    marks: [],
    dir: undefined,
    supported,
    lines: false,
    cell: false
  }
  readChildren(read, root, false, flow, context)
  endRichCopyParagraph(flow, { dir: undefined, line: true })
  return flow.blocks
}
