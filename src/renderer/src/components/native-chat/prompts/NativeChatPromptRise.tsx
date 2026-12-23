import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import type { StructuredPromptItem } from '../../../../../shared/agent-session/view/structured-agent-session-message-projection'
import { invalidateNativeChatDockFit } from '../pane/dock/native-chat-dock-fit'
import { NativeChatStructuredPromptCard } from './NativeChatStructuredPromptCard'

/** The approval card's way in and out, in ms. `main.css` animates over the same two lengths. */
export const NATIVE_CHAT_APPROVAL_RISE_MS = 320
export const NATIVE_CHAT_APPROVAL_LEAVE_MS = 220

/** Raises an approval above the composer as it arrives and lets it down once answered. An answered
 *  card stays drawn for its way out, inert and hidden from assistive tech; every other prompt, and one a
 *  subagent's sheet shows, comes and goes at once. */
export function NativeChatPromptRise({
  prompt,
  children
}: {
  prompt: StructuredPromptItem | null
  /** Draws the prompt, or the answered one on its way out. */
  children: (prompt: StructuredPromptItem | null, leaving: boolean) => React.ReactNode
}): React.JSX.Element {
  const reduced = usePrefersReducedMotion()
  const boxRef = useRef<HTMLDivElement>(null)
  const [last, setLast] = useState(prompt)
  const [leaving, setLeaving] = useState<StructuredPromptItem | null>(null)
  if (prompt !== last) {
    setLast(prompt)
    if (prompt !== null) {
      setLeaving(null)
    } else if (last?.body.kind === 'approval' && last.agentId === undefined && !reduced) {
      setLeaving(last)
    }
  }
  const shown = prompt ?? leaving
  const isLeaving = prompt === null && leaving !== null
  const movingId = shown?.body.kind === 'approval' && !reduced ? shown.itemId : undefined
  // The dock measures whether its cards fit only once the card stands still.
  useLayoutEffect(() => {
    const box = boxRef.current
    if (!box || movingId === undefined) {
      return undefined
    }
    box.setAttribute('data-native-chat-dock-animating', '')
    const settle = (): void => {
      box.removeAttribute('data-native-chat-dock-animating')
      invalidateNativeChatDockFit(box)
    }
    const timer = setTimeout(
      settle,
      isLeaving ? NATIVE_CHAT_APPROVAL_LEAVE_MS : NATIVE_CHAT_APPROVAL_RISE_MS
    )
    return () => {
      clearTimeout(timer)
      settle()
    }
  }, [movingId, isLeaving])
  useEffect(() => {
    if (!isLeaving) {
      return undefined
    }
    const timer = setTimeout(() => setLeaving(null), NATIVE_CHAT_APPROVAL_LEAVE_MS)
    return () => clearTimeout(timer)
  }, [isLeaving])
  return (
    <div
      key={movingId}
      ref={boxRef}
      data-native-chat-approval-rise={
        movingId === undefined ? undefined : isLeaving ? 'leaving' : 'in'
      }
      inert={isLeaving}
      aria-hidden={isLeaving || undefined}
      className={movingId === undefined ? 'contents' : 'native-chat-approval-rise'}
    >
      <div className={movingId === undefined ? 'contents' : undefined}>
        {children(shown, isLeaving)}
      </div>
    </div>
  )
}

/** The chat's own prompt card with its way in and out, keyed by revision so new questions open expanded. */
export function NativeChatRisingPromptCard({
  prompt,
  shouldFocus,
  ...card
}: React.ComponentProps<typeof NativeChatStructuredPromptCard>): React.JSX.Element {
  return (
    <NativeChatPromptRise prompt={prompt}>
      {(shown, leaving) => (
        <NativeChatStructuredPromptCard
          key={shown ? `${shown.itemId}:${shown.revision}` : undefined}
          prompt={shown}
          shouldFocus={shouldFocus && !leaving}
          {...card}
        />
      )}
    </NativeChatPromptRise>
  )
}
