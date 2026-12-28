import React, { createContext, useContext } from 'react'
import type { Element, ElementContent, Root } from 'hast'
import type { Components } from 'react-markdown'
import {
  markdownNodeDirection,
  type MarkdownTextDirection
} from '../../../../shared/markdown/markdown-text-direction'

const MarkdownListDirectionContext = createContext<MarkdownTextDirection | undefined>(undefined)

// Structural blocks set their own direction. Media stays in the run: every image renderer emits
// phrasing elements, inline fallbacks must keep reading order, and block-displayed ones lay out
// against the <li> either way.
const BLOCK_TAGS = new Set([
  'p',
  'pre',
  'ul',
  'ol',
  'blockquote',
  'table',
  'hr',
  'div',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'details',
  'summary',
  'dl',
  'section',
  'figure'
])

/** Stays outside a run: blocks, display math and the task checkbox, plus <br> so each line isolates.
 *  Known limit: a block inside a phrasing element (raw HTML such as `<a><div>`) stays in the run and
 *  takes the item's direction from it. */
function endsInlineRun(child: Element): boolean {
  const className = child.properties.className
  return (
    BLOCK_TAGS.has(child.tagName) ||
    child.tagName === 'input' ||
    child.tagName === 'br' ||
    child.properties.dataMathDisplay !== undefined ||
    (Array.isArray(className) && className.includes('block'))
  )
}

/** Whitespace, including the word groups streaming wraps it in. */
function isBlank(child: ElementContent): boolean {
  if (child.type === 'text') {
    return child.value.trim() === ''
  }
  return child.type === 'element' && child.tagName === 'span' && child.children.every(isBlank)
}

function isCheckbox(node: ElementContent | undefined): boolean {
  return node?.type === 'element' && node.tagName === 'input' && node.properties.type === 'checkbox'
}

function splitCheckboxGap(node: Root | Element): void {
  for (const child of node.children) {
    if (child.type === 'element' && child.tagName !== 'code' && child.tagName !== 'pre') {
      splitCheckboxGap(child)
    }
  }
  if (node.type !== 'element' || node.tagName !== 'li') {
    return
  }
  for (let index = node.children.length - 1; index > 0; index--) {
    const text = node.children[index]
    const gap = text.type === 'text' ? /^\s+/.exec(text.value)?.[0] : undefined
    if (
      text.type !== 'text' ||
      !gap ||
      gap.length === text.value.length ||
      !isCheckbox(node.children[index - 1])
    ) {
      continue
    }
    // Why: a markdown task's gap is synthetic and its text arrives unpositioned; only raw HTML text
    // has a start, and only a space/tab gap keeps its line and column when shifted.
    const { start, end } = text.position ?? {}
    const at =
      start?.offset === undefined || end === undefined || !/^[ \t]+$/.test(gap)
        ? undefined
        : { ...start, column: start.column + gap.length, offset: start.offset + gap.length }
    node.children.splice(
      index,
      1,
      { type: 'text', value: gap, ...(start && at ? { position: { start, end: at } } : {}) },
      {
        type: 'text',
        value: text.value.slice(gap.length),
        ...(at && end ? { position: { start: at, end } } : {})
      }
    )
  }
}

/** Gives the space after a task checkbox its own text node (also before words fade), so it stays in
 *  the list's direction beside the checkbox instead of moving to the far end of an isolated run. */
export function rehypeTaskCheckboxGap(): (tree: Root) => void {
  return (tree) => splitCheckboxGap(tree)
}

/** Groups each run of inline children in a span, isolated in `dir` when the item opposes its list.
 *  Why always a span: a streamed sibling can flip the list's direction, and a span that only gains
 *  or loses `dir` keeps its words mounted, so their fade does not replay and a selection holds.
 *  Known limit: the span takes `:first-child`, so a block after text (`- Intro\n  ## Next`) keeps
 *  the top margin it would have dropped. */
function inlineRuns(
  node: Element,
  children: React.ReactNode,
  dir: MarkdownTextDirection | undefined
): React.ReactNode {
  const rendered = Array.isArray(children) ? children : children === undefined ? [] : [children]
  // Why: the renderer drops only comments and doctypes, so the rest line up with rendered children one to one.
  const sources = node.children.filter((child) => child.type === 'element' || child.type === 'text')
  if (sources.length !== rendered.length) {
    return children
  }
  const out: React.ReactNode[] = []
  let run: React.ReactNode[] = []
  let runs = 0
  const flush = (): void => {
    if (run.length > 0) {
      out.push(
        <span key={`inline-run-${runs++}`} dir={dir}>
          {run}
        </span>
      )
    }
    run = []
  }
  sources.forEach((source, index) => {
    if (source.type === 'element' && endsInlineRun(source)) {
      flush()
      out.push(rendered[index])
    } else if (run.length === 0 && isBlank(source)) {
      // Leading whitespace (the checkbox gap, a loose item's newlines) stays in the list's direction.
      out.push(rendered[index])
    } else {
      run.push(rendered[index])
    }
  })
  flush()
  return out
}

export function MarkdownList({
  tag,
  node,
  start,
  className,
  children
}: {
  tag: 'ul' | 'ol'
  node?: Element
  start?: number
  className: string
  children?: React.ReactNode
}): React.JSX.Element {
  const dir = markdownNodeDirection(node)
  const content = (
    <MarkdownListDirectionContext.Provider value={dir}>
      {children}
    </MarkdownListDirectionContext.Provider>
  )
  return tag === 'ol' ? (
    <ol start={start} dir={dir} className={className}>
      {content}
    </ol>
  ) : (
    <ul dir={dir} className={className}>
      {content}
    </ul>
  )
}

export function MarkdownListItem({
  node,
  value,
  className,
  children
}: {
  node?: Element
  value?: React.ComponentPropsWithoutRef<'li'>['value']
  className: string
  children?: React.ReactNode
}): React.JSX.Element {
  const listDir = useContext(MarkdownListDirectionContext)
  const itemDir = markdownNodeDirection(node, { skipNestedLists: true })
  // Why: the <li> keeps the list's direction so its marker, number and checkbox stay on the list's edge.
  const mixedInList = itemDir !== undefined && listDir !== undefined && itemDir !== listDir
  return (
    <li value={value} className={className}>
      {node ? inlineRuns(node, children, mixedInList ? itemDir : undefined) : children}
    </li>
  )
}

export const MARKDOWN_TABLE_CELL_COMPONENTS: Pick<Components, 'th' | 'td'> = {
  th: ({ node, style, colSpan, rowSpan, children }) => (
    <th dir={markdownNodeDirection(node)} style={style} colSpan={colSpan} rowSpan={rowSpan}>
      {children}
    </th>
  ),
  td: ({ node, style, colSpan, rowSpan, children }) => (
    <td dir={markdownNodeDirection(node)} style={style} colSpan={colSpan} rowSpan={rowSpan}>
      {children}
    </td>
  )
}
