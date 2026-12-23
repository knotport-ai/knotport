// Reads the letters an effect may paint from the text React has drawn; it changes nothing.

/** What sits among the words but is not text being written: controls, labels, screen-reader copies. */
const NOT_TEXT =
  'button, .sr-only, .katex-mathml, svg, style, [data-native-chat-find-skip], [data-kp-ui-block], [data-native-chat-decode-layer]'
const CODE = '[data-native-chat-code-content]'

export type StreamingTextLetter = {
  node: Text
  start: number
  end: number
  /** Offset in the surface's text. */
  at: number
  code: boolean
}

const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' })

function textNodes(root: Node): Text[] {
  if (root instanceof Text) {
    return [root]
  }
  if (root instanceof Element && root.matches(NOT_TEXT)) {
    return []
  }
  const nodes: Text[] = []
  const walker = document.createTreeWalker(
    root,
    NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
    (node) =>
      node instanceof Element && node.matches(NOT_TEXT)
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT
  )
  while (walker.nextNode()) {
    if (walker.currentNode instanceof Text) {
      nodes.push(walker.currentNode)
    }
  }
  return nodes
}

/** A surface's text by top-level block. Block lengths are kept until the block changes, so a step
 *  of a long reply reads only its last blocks. */
export function createStreamingTextReader(root: HTMLElement) {
  const lengths = new WeakMap<Node, number>()
  const lengthOf = (block: Node): number => {
    const known = lengths.get(block)
    if (known !== undefined) {
      return known
    }
    const length = textNodes(block).reduce((sum, node) => sum + node.length, 0)
    lengths.set(block, length)
    return length
  }
  return {
    /** Forgets the blocks these changes reached. */
    changed(records: readonly MutationRecord[]): void {
      for (const { target } of records) {
        let block: Node | null = target
        while (block && block.parentNode !== root) {
          block = block.parentNode
        }
        if (block) {
          lengths.delete(block)
        }
      }
    },
    length(): number {
      let length = 0
      root.childNodes.forEach((block) => {
        length += lengthOf(block)
      })
      return length
    },
    text(): string {
      return Array.from(root.childNodes)
        .flatMap(textNodes)
        .map((node) => node.data)
        .join('')
    },
    /** The letters from offset `from` to the end; whitespace has no look, so it is left out. */
    letters(from: number): StreamingTextLetter[] {
      let blockEnd = this.length()
      const blocks: { block: Node; at: number }[] = []
      for (let block = root.lastChild; block && blockEnd > from; block = block.previousSibling) {
        blockEnd -= lengthOf(block)
        blocks.push({ block, at: blockEnd })
      }
      const letters: StreamingTextLetter[] = []
      for (const { block, at: blockAt } of blocks.toReversed()) {
        let at = blockAt
        for (const node of textNodes(block)) {
          if (at + node.length > from) {
            const code = node.parentElement?.closest(CODE) != null
            for (const { segment, index } of segmenter.segment(node.data)) {
              if (at + index >= from && segment.trim() !== '') {
                letters.push({
                  node,
                  start: index,
                  end: index + segment.length,
                  at: at + index,
                  code
                })
              }
            }
          }
          at += node.length
        }
      }
      return letters
    }
  }
}
