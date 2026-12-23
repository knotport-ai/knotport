import { useLayoutEffect, useRef, useState } from 'react'
import type { NativeChatLiveLine } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-live-line'
import type { NativeChatTranscriptRowContext } from '../rows/NativeChatTranscriptRow'
import { NativeChatTurnActivityLine } from './NativeChatTurnActivityLine'
import './native-chat-live-line.css'

/** Matches the entrance delay in native-chat-live-line.css. */
const FIRST_LINE_DELAY_MS = 300

type Entrance = 'none' | 'delayed' | 'now'

/** Closes the line's space after React has removed it. The transcript windows its rows but not this
 *  tail, so nothing here is estimated; the scroller follows the shrinking column as it resizes. */
function collapse(host: HTMLElement, line: HTMLElement, wasVisible: boolean): () => void {
  const leaving = document.createElement('div')
  leaving.className = 'native-chat-live-line-leave'
  leaving.setAttribute('aria-hidden', 'true')
  leaving.inert = true
  const clip = document.createElement('div')
  clip.className = 'min-h-0 overflow-hidden'
  const copy = document.importNode(line, true)
  copy.removeAttribute('data-native-chat-turn-activity')
  copy.removeAttribute('aria-live')
  // A cloned canvas is blank, so the wait figure is drawn over from the one that left.
  const canvases = copy.querySelectorAll('canvas')
  line.querySelectorAll('canvas').forEach((canvas, index) => {
    const target = canvases[index]
    if (target && canvas.width > 0 && canvas.height > 0) {
      target.getContext('2d')?.drawImage(canvas, 0, 0)
    }
  })
  copy.style.visibility = wasVisible ? '' : 'hidden'
  clip.append(copy)
  leaving.append(clip)
  host.append(leaving)
  const remove = (): void => leaving.remove()
  // No animation means reduced motion, or nothing on screen to close.
  const running = leaving.getAnimations?.() ?? []
  if (running.length === 0) {
    remove()
  } else {
    void Promise.allSettled(running.map((animation) => animation.finished)).then(remove)
  }
  return remove
}

/** Holds the transcript's live line: a first line waits 300ms so quick turns never flash one, and a
 *  finished one closes its space instead of dropping what follows it. */
export function NativeChatLiveLineSlot({
  line,
  working,
  replaced,
  context
}: {
  line: NativeChatLiveLine | null
  working: boolean
  /** Another tail row takes the line's place, so there is no space to close. */
  replaced: boolean
  context?: Pick<NativeChatTranscriptRowContext, 'heldTextSession' | 'savesAsRepliesGrow'>
}): React.JSX.Element {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const shownRef = useRef<{ node: HTMLElement; at: number; entrance: Entrance } | null>(null)
  const leavingRef = useRef<(() => void) | null>(null)
  const present = line !== null
  // A turn already running when the chat opens shows its line at once. Later lines in the same
  // turn follow visible work, so only the turn's first one waits.
  const [phase, setPhase] = useState<{ present: boolean; entrance: Entrance; seen: boolean }>({
    present,
    entrance: 'none',
    seen: present
  })
  if (phase.present !== present || (!working && !present && phase.seen)) {
    setPhase({
      present,
      entrance: present ? (phase.seen ? 'now' : 'delayed') : phase.entrance,
      seen: present || (working && phase.seen)
    })
  }

  useLayoutEffect(() => {
    const host = hostRef.current
    leavingRef.current?.()
    leavingRef.current = null
    if (!host) {
      return
    }
    if (present) {
      const node = host.querySelector<HTMLElement>('[data-native-chat-turn-activity]')
      shownRef.current = node
        ? { node, at: performance.now(), entrance: phase.entrance }
        : shownRef.current
      return
    }
    const shown = shownRef.current
    shownRef.current = null
    if (shown && !replaced) {
      const wasVisible =
        shown.entrance !== 'delayed' || performance.now() - shown.at > FIRST_LINE_DELAY_MS
      leavingRef.current = collapse(host, shown.node, wasVisible)
    }
    // `replaced` and the entrance matter only at the moment the line comes or goes.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [present])

  return (
    <div ref={hostRef} className="contents">
      {line ? (
        <div data-live-line-entrance={phase.entrance}>
          <NativeChatTurnActivityLine line={line} context={context} />
        </div>
      ) : null}
    </div>
  )
}
