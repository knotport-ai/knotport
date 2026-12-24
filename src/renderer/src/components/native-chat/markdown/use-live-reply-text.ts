import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { NativeChatHeldTextSessionContext } from './native-chat-reply-reveals'
import { followLiveReplyText } from '../session/structured/read/live-reply-text'
import { documentHeldDrawnCount } from '../session/structured/read/document-viewer-visibility'

type Arrival = { text: string; at: number }

export type LiveReplyText = {
  /** The row's text: what the transcript gave it, or the longer text it has taken itself. */
  text: string
  /** Text that arrived since the last render and continues `source`. */
  arrived: (source: string) => Arrival | undefined
  /** Renders the row with the text a reveal step has reached. Called in the step's own update. */
  reach: (source: string) => void
  /** While a reveal is stepping, arrivals wait for its next step instead of rendering the row themselves. */
  setRevealing: (revealing: boolean) => void
}

/** Lets a streaming reply take its own text, so only this row renders as it grows. `words` turns the reply's text into
 *  what the row draws, or null where drawing it needs the whole row. */
export function useLiveReplyText(
  rowKey: string,
  content: string,
  streaming: boolean,
  words: ((text: string) => string | null) | undefined
): LiveReplyText {
  const sessionId = useContext(NativeChatHeldTextSessionContext)
  const [ahead, setAhead] = useState('')
  const text =
    streaming && ahead.length > content.length && ahead.startsWith(content) ? ahead : content
  const drawn = useRef(text)
  const waiting = useRef<Arrival | undefined>(undefined)
  const revealing = useRef(false)
  const shape = useRef(words)
  useLayoutEffect(() => {
    drawn.current = text
    shape.current = words
    if (waiting.current && !continues(waiting.current.text, text)) {
      waiting.current = undefined
    }
  }, [text, words])
  const follows = streaming && words !== undefined
  useEffect(() => {
    if (!follows || sessionId === undefined) {
      return
    }
    let held = documentHeldDrawnCount(sessionId)
    return followLiveReplyText(sessionId, rowKey, (reply) => {
      // Text held while the window was hidden is drawn at once, by the transcript's own path.
      const caughtUp = documentHeldDrawnCount(sessionId) !== held
      held = documentHeldDrawnCount(sessionId)
      const next = caughtUp ? null : shape.current?.(reply)
      const last = waiting.current?.text ?? drawn.current
      if (next == null || !next.startsWith(last)) {
        return false
      }
      if (next.length > last.length) {
        waiting.current = { text: next, at: performance.now() }
        if (!revealing.current) {
          setAhead(next)
        }
      }
      return true
    })
  }, [follows, sessionId, rowKey])
  const arrived = useCallback((source: string): Arrival | undefined => {
    const arrival = waiting.current
    return arrival && continues(arrival.text, source) ? arrival : undefined
  }, [])
  const reach = useCallback((source: string): void => {
    if (source.length > drawn.current.length) {
      setAhead(source)
    }
  }, [])
  const setRevealing = useCallback((value: boolean): void => {
    revealing.current = value
  }, [])
  return useMemo(
    () => ({ text, arrived, reach, setRevealing }),
    [text, arrived, reach, setRevealing]
  )
}

function continues(text: string, source: string): boolean {
  return text.length > source.length && text.startsWith(source)
}
