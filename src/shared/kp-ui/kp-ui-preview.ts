import { compileKpUiBlock } from './compiler/kp-ui-block-compiler'
import { kpUiToMarkdown } from './document/kp-ui-markdown'
import { KpUiMessageState } from './kp-ui-state'

// A preview may have been cut short, or had its line breaks flattened, before it gets here.
const BLOCK = /(^|\s)(`{3,}|~{3,})kp-ui(?=\s|$)([\s\S]*?)(?:\2(?!\S)|$)/g

function firstLine(source: string): string {
  const { root, state } = compileKpUiBlock(source)
  const cells = new KpUiMessageState()
  cells.declare(0, state)
  return (
    kpUiToMarkdown(root, cells.getReading())
      .split('\n')
      .find((line) => /[\p{L}\p{N}]/u.test(line)) ?? ''
  )
}

/** A reply as its words alone; one that is only a visual reads as the first line of it. */
export function withoutKpUiBlocks(text: string): string {
  if (!text.includes('kp-ui')) {
    return text
  }
  const sources: string[] = []
  const words = text.replace(BLOCK, (_, before: string, _fence: string, source: string) => {
    sources.push(source)
    return before === '' ? '' : '\n'
  })
  return words.trim() === '' && sources[0] !== undefined ? firstLine(sources[0]) : words
}
