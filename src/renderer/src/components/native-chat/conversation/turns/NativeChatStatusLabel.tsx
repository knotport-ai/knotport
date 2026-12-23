import { useCallback, useState } from 'react'
import { observeOffscreenAnimation } from '@/lib/window-activity/offscreen-animation-pause'
import './native-chat-status-label.css'

type LabelParts = { before: string; duration: string; after: string }

/** Splits a translated label around its clock, wherever the language puts it. */
export function splitStatusLabel(label: string, duration: string): LabelParts {
  const at = label.lastIndexOf(duration)
  return at === -1
    ? { before: label, duration: '', after: '' }
    : { before: label.slice(0, at), duration, after: label.slice(at + duration.length) }
}

/** Lines digits up from the right, so 9s to 10s rolls the 9 and lets the 1 arrive beside it. */
function rollingCells(text: string, previous: string): { key: string; now: string; was: string }[] {
  const characters = [...text]
  const before = [...previous]
  return characters.map((now, index) => {
    const fromEnd = characters.length - index
    const was = before[before.length - fromEnd] ?? ''
    return { key: `${fromEnd}:${now}`, now, was: was === now ? now : was }
  })
}

function RollingDuration({ text, previous }: { text: string; previous: string }): React.ReactNode {
  return rollingCells(text, previous).map(({ key, now, was }) =>
    now === was ? (
      now
    ) : (
      // The outgoing digit is drawn from an attribute, so the label's text is only ever the new one.
      <span key={key} className="native-chat-status-digit" data-was={was}>
        <span>{now}</span>
      </span>
    )
  )
}

function SwappedWords({ text, previous }: { text: string; previous: string }): React.ReactNode {
  const before = previous.split(/(\s+)/)
  return text.split(/(\s+)/).map((word, index) =>
    word === before[index] || !word.trim() ? (
      word
    ) : (
      <span key={`${index}:${word}`} className="native-chat-status-word" data-was={before[index]}>
        <span>{word}</span>
      </span>
    )
  )
}

/** The turn clock's words: only the digits that changed roll, and only the word that changed fades. */
export function NativeChatStatusLabel({
  label,
  duration,
  settled
}: {
  label: string
  duration: string
  settled: boolean
}): React.JSX.Element {
  const [shown, setShown] = useState<{
    label: string
    settled: boolean
    parts: LabelParts
    previous: LabelParts | null
  }>(() => ({ label, settled, parts: splitStatusLabel(label, duration), previous: null }))
  let current = shown
  if (shown.label !== label || shown.settled !== settled) {
    current = {
      label,
      settled,
      parts: splitStatusLabel(label, duration),
      // A settled label that changes again is a correction, not the clock running.
      previous: shown.settled ? null : shown.parts
    }
    setShown(current)
  }
  const observe = useCallback((element: HTMLSpanElement | null) => {
    return element ? observeOffscreenAnimation(element) : undefined
  }, [])
  const { parts, previous } = current
  if (!previous || !previous.duration || !parts.duration) {
    return <span ref={observe}>{label}</span>
  }
  return (
    <span ref={observe}>
      <SwappedWords text={parts.before} previous={previous.before} />
      <RollingDuration text={parts.duration} previous={previous.duration} />
      <SwappedWords text={parts.after} previous={previous.after} />
    </span>
  )
}
