import { createContext, useLayoutEffect, useRef } from 'react'
import { useStreamingTextEffect } from './use-streaming-text-effect'
import { attachStreamingText, supportsStreamingTextEffects } from './streaming-text-painter'
import './streaming-text.css'

/** Whether the steps drawn here belong to work that is running now. */
export const StreamingStepsLiveContext = createContext(false)

const REMEMBERED_STEPS = 500
/** Steps already played, so one that scrolls out of the window and back does not play again. */
const playedSteps = new Set<string>()

function playsFirstTime(key: string): boolean {
  if (playedSteps.has(key)) {
    return false
  }
  playedSteps.add(key)
  if (playedSteps.size > REMEMBERED_STEPS) {
    const [oldest] = playedSteps
    playedSteps.delete(oldest!)
  }
  return true
}

/** Decodes an agent's step (an activity label, a tool line, its output) where its words are new.
 *  Returns the ref for the element holding them; give that element `data-native-chat-step-text`. */
export function useStreamingStepText<T extends HTMLElement>({
  live,
  added,
  stepKey
}: {
  /** The step is still running, so its words can change. */
  live: boolean
  /** The step was added while the reader watched; otherwise what it says already is not new. */
  added: boolean
  stepKey?: string
}): React.RefObject<T | null> {
  const root = useRef<T | null>(null)
  const playedHere = useRef(false)
  const effect = useStreamingTextEffect()
  const decodes = live && effect !== 'off'
  useLayoutEffect(() => {
    const element = root.current
    if (!decodes || !element || !supportsStreamingTextEffects()) {
      return
    }
    const playsFromStart =
      added && (stepKey === undefined ? !playedHere.current : playsFirstTime(stepKey))
    playedHere.current = true
    const attached = attachStreamingText(element, { kind: 'step', playsFromStart })
    return () => attached.end()
  }, [decodes, added, stepKey])
  return root
}
