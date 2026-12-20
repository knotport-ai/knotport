import { useLayoutEffect, useRef } from 'react'
import { captureVoiceArrival } from './voice-arrival-anchor'

const ENTRANCE_MS = 460
const pending = new Map<
  string,
  { created: number; started?: number; arrive?: (el: HTMLElement) => void }
>()

/** Mark local recordings only. History and recycled transcript rows never replay their entrance. */
export function markVoiceMessageForEntrance(voiceId: string): void {
  const now = performance.now()
  for (const [id, entry] of pending) {
    if (now - entry.created > 30_000) {
      pending.delete(id)
    }
  }
  const arrive = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? undefined
    : captureVoiceArrival()
  pending.set(voiceId, { created: now, arrive })
}

/** Estimate the first virtual row at its opening height, before ResizeObserver can measure it. */
export function voiceMessageIsEntering(voiceId: string): boolean {
  const entry = pending.get(voiceId)
  return Boolean(
    entry &&
    performance.now() - entry.created < 30_000 &&
    (entry.started === undefined || performance.now() - entry.started < ENTRANCE_MS) &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

export function useVoiceMessageEntrance(voiceId: string) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = ref.current
    const entry = pending.get(voiceId)
    if (!element || !entry || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return
    }
    const now = performance.now()
    if (now - entry.created > 30_000) {
      return
    }
    if (entry.started === undefined) {
      entry.arrive?.(element)
      entry.arrive = undefined
      entry.started = now
    }
    const elapsed = now - entry.started
    if (elapsed >= ENTRANCE_MS) {
      return
    }
    // Optimistic and confirmed rows share elapsed time, even if the transcript replaces their DOM.
    element.style.setProperty('--voice-entry-duration', `${ENTRANCE_MS}ms`)
    element.style.setProperty('--voice-entry-delay', `${-elapsed}ms`)
    element.dataset.voiceMessageEnter = ''
    const row = element.closest<HTMLElement>('[data-voice-note-row],[data-private-message]')
    const margin = row ? getComputedStyle(row).marginBlockStart : '0px'
    const spacing =
      row && margin !== '0px' && typeof row.animate === 'function'
        ? row.animate([{ marginBlockStart: '0px' }, { marginBlockStart: margin }], {
            duration: ENTRANCE_MS,
            delay: -elapsed,
            easing: 'cubic-bezier(0.33, 0, 0.4, 1)',
            fill: 'backwards'
          })
        : null
    const releaseHover = (): void => {
      if (row) {
        delete row.dataset.voiceNoteAwaitingPointer
      }
    }
    if (row) {
      row.dataset.voiceNoteAwaitingPointer = ''
      row.addEventListener('pointermove', releaseHover, { once: true })
    }
    const finish = (): void => {
      delete element.dataset.voiceMessageEnter
      element.style.removeProperty('--voice-entry-delay')
      element.style.removeProperty('--voice-entry-duration')
    }
    const timeout = window.setTimeout(finish, ENTRANCE_MS - elapsed)
    return () => {
      window.clearTimeout(timeout)
      spacing?.cancel()
      row?.removeEventListener('pointermove', releaseHover)
      releaseHover()
      finish()
    }
  }, [voiceId])
  return ref
}
