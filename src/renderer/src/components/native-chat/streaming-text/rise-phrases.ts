import { STREAMING_TEXT_SPEED } from '../../../../../shared/native-chat/transcript/row-content/native-chat-adaptive-pace'
import { markdownWordTokens } from '@/components/comment-markdown/comment-markdown-word-fade'

/** A phrase ends at its punctuation, but not inside 3.14, 1,000 or a.b, where text follows on. */
const PHRASE_END = /[,.;:!?]["'”’)]*$/
const WIDE_PHRASE_END = /^[，。；：！？、]/
/** Closing marks stay with the character before them, so a line never starts with one. */
const CLOSING_MARK = /^[，。、；：！？”’）》」』】]/

export type RiseWord = { value: string; at: number; delayMs: number; space: boolean }

/** The words of a short text, each starting when its phrase would have been written. */
export function risePhraseWords(text: string): RiseWord[] {
  const words: RiseWord[] = []
  let phraseStart = 0
  let phraseEnds = false
  for (const { value, offset } of markdownWordTokens(text)) {
    const previous = words.at(-1)
    if (CLOSING_MARK.test(value) && previous && !previous.space) {
      previous.value += value
      phraseEnds ||= WIDE_PHRASE_END.test(value)
      continue
    }
    const space = value.trim() === ''
    if (phraseEnds && !space) {
      phraseStart = offset
      phraseEnds = false
    }
    words.push({
      value,
      at: offset,
      space,
      delayMs: Math.round((phraseStart / STREAMING_TEXT_SPEED) * 1000)
    })
    phraseEnds ||= !space && PHRASE_END.test(value)
  }
  return words
}

/** When the last phrase has settled. */
export function riseLengthMs(words: readonly RiseWord[], riseMs: number): number {
  return (words.at(-1)?.delayMs ?? 0) + riseMs
}
