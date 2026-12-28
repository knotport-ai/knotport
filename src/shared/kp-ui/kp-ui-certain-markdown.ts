import { isKpUiElement, kpUiChildren, type KpUiElementNode } from './document/kp-ui-document'
import { kpUiToMarkdown, type KpUiMarkdownWords } from './document/kp-ui-markdown'
import { kpUiBoundCell } from './document/kp-ui-props'
import { KP_UI_CONSTANTS } from './expression/kp-ui-expression-evaluator'
import type { KpUiReading } from './kp-ui-state'

function controlCells(node: KpUiElementNode, into = new Set<string>()): Set<string> {
  const cell = kpUiBoundCell(node)
  if (cell !== null) {
    into.add(cell)
  }
  for (const child of kpUiChildren(node)) {
    if (isKpUiElement(child)) {
      controlCells(child, into)
    }
  }
  return into
}

/**
 * The Markdown a block stands for, or null when it rests on a name nothing has given a value. An
 * expression takes such a name for empty, so a price would be worked out all the same, and be wrong.
 *
 * `whole` says `reading` has the cells of every block of the message. Only then is a control's own
 * empty cell known to be one nobody has set, and PI to be the number, rather than what a block out
 * of sight gives.
 */
export function kpUiToCertainMarkdown(
  root: KpUiElementNode,
  reading: KpUiReading,
  words: KpUiMarkdownWords,
  whole: boolean
): string | null {
  const unknown = new Set<string>()
  const markdown = kpUiToMarkdown(root, reading.noting(unknown), words)
  if (whole) {
    for (const name of [...controlCells(root), ...KP_UI_CONSTANTS.keys()]) {
      unknown.delete(name)
    }
  }
  return unknown.size === 0 ? markdown : null
}
