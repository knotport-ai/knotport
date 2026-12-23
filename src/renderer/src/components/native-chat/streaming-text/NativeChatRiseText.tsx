import { useEffect, useMemo, useState } from 'react'
import { riseLengthMs, risePhraseWords } from './rise-phrases'
import { RISE_MS } from './streaming-text-defaults'
import { useStreamingTextEffect } from './use-streaming-text-effect'
import './streaming-text.css'

const REMEMBERED_TEXTS = 100
/** Short texts that have risen already; showing one again shows it in place. */
const risen = new Set<string>()

function remember(text: string): void {
  risen.add(text)
  if (risen.size > REMEMBERED_TEXTS) {
    const [oldest] = risen
    risen.delete(oldest!)
  }
}

/** Whether `text` is rising now: once, the first time it is shown. */
function useRisesOnce(text: string, enabled: boolean): boolean {
  const first = (): { text: string; rises: boolean } => ({ text, rises: !risen.has(text) })
  const [shown, setShown] = useState(first)
  if (shown.text !== text) {
    setShown(first())
  }
  const rises = enabled && shown.text === text && shown.rises
  useEffect(() => {
    remember(text)
    if (!rises) {
      return
    }
    const timer = setTimeout(
      () => setShown({ text, rises: false }),
      riseLengthMs(risePhraseWords(text), RISE_MS)
    )
    return () => clearTimeout(timer)
  }, [rises, text])
  return rises
}

/** Whether a suggested prompt is rising into the empty composer. */
export function useSuggestionRises(suggestion: string | undefined): boolean {
  const showsEffects = useStreamingTextEffect() !== 'off'
  return useRisesOnce(suggestion ?? '', showsEffects && suggestion !== undefined)
}

type PhraseStyle = React.CSSProperties & { '--phrase-delay': string }

/** A short text that comes all at once, lifting into place phrase by phrase. */
export function NativeChatRisingWords({ text }: { text: string }): React.JSX.Element {
  const words = useMemo(() => risePhraseWords(text), [text])
  return (
    <>
      {words.map(({ value, delayMs, space, at }) => {
        const style: PhraseStyle = { '--phrase-delay': `${delayMs}ms` }
        return space ? (
          value
        ) : (
          <span key={at} className="native-chat-rise-word" style={style}>
            {value}
          </span>
        )
      })}
    </>
  )
}

/** The same, for text that stays: once it has risen it is plain text again. */
export function NativeChatRiseText({
  text,
  enabled
}: {
  text: string
  enabled: boolean
}): React.JSX.Element {
  return useRisesOnce(text, enabled) ? <NativeChatRisingWords text={text} /> : <>{text}</>
}
