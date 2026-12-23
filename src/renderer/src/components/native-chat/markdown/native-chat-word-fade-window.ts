import { useEffect, useState } from 'react'
import { selectedFadingWords } from '@/components/comment-markdown/CommentMarkdownWords'
import { BLUR_IN_MS, BLUR_IN_STAGGER_MS } from '../streaming-text/streaming-text-defaults'

/** How long a new word keeps its element: its animation, after its turn within the step. */
export const WORD_FADE_MS = BLUR_IN_MS + BLUR_IN_STAGGER_MS

/** How much of a reply was on screen from a moment on. */
export type ShownSample = { at: number; length: number }

/** When the word at `offset` was shown; long ago for one shown before the samples start. The words
 *  of one step take their turns across it, so text shown every step reads as continuous. */
export function wordShownAt(history: readonly ShownSample[], offset: number): number {
  const index = history.findIndex(({ length }) => length > offset)
  const sample = history[index]
  const before = history[index - 1]
  return sample && before
    ? sample.at +
        (BLUR_IN_STAGGER_MS * Math.max(0, offset - before.length)) / (sample.length - before.length)
    : -Infinity
}

/** Whether words keep their elements after the reveal: until the last fades end, and a selection
 *  of them is gone. */
export function useWordFadeLinger(
  revealing: boolean,
  root: React.RefObject<HTMLElement | null>
): boolean {
  const [lingering, setLingering] = useState(false)
  useEffect(() => {
    if (revealing) {
      setLingering(true)
      return
    }
    let due = false
    // Dropping the word spans while text is selected would take the selection's nodes with them.
    const settle = (): void => {
      if (due && selectedFadingWords(root.current) === undefined) {
        document.removeEventListener('selectionchange', settle)
        setLingering(false)
      }
    }
    document.addEventListener('selectionchange', settle)
    const timer = setTimeout(() => {
      due = true
      settle()
    }, WORD_FADE_MS)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('selectionchange', settle)
    }
  }, [revealing, root])
  return lingering
}
