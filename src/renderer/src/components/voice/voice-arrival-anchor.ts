const TRANSCRIPT =
  '[data-native-chat-scroll], [data-group-chat-scroll], [data-private-mode-timeline]'
const ROW = '[data-contact-message], [data-native-chat-message-author], [data-private-message]'

type Anchor = { transcript: HTMLElement; row: HTMLElement; top: number }

/** Track the last painted position until the first voice row takes its space. */
export function captureVoiceArrival() {
  const anchors: Anchor[] = []
  for (const transcript of document.querySelectorAll<HTMLElement>(TRANSCRIPT)) {
    const bounds = transcript.getBoundingClientRect()
    if (bounds.height === 0) {
      continue
    }
    const row = [...transcript.querySelectorAll<HTMLElement>(ROW)].find((element) => {
      const rect = element.getBoundingClientRect()
      return rect.height > 0 && rect.bottom > bounds.top && rect.top < bounds.bottom
    })
    if (row) {
      anchors.push({ transcript, row, top: row.getBoundingClientRect().top })
    }
  }

  let frame = 0
  const started = performance.now()
  const follow = (): void => {
    for (const anchor of anchors) {
      if (anchor.row.isConnected) {
        anchor.top = anchor.row.getBoundingClientRect().top
      }
    }
    if (performance.now() - started < 600) {
      frame = requestAnimationFrame(follow)
    }
  }
  if (anchors.length) {
    frame = requestAnimationFrame(follow)
  }

  return (message: HTMLElement): void => {
    cancelAnimationFrame(frame)
    const anchor = anchors.find((candidate) => candidate.transcript.contains(message))
    if (!anchor) {
      return
    }
    let moved = false
    const settle = (): void => {
      if (moved || !message.isConnected || !anchor.row.isConnected) {
        return
      }
      const offset = anchor.top - anchor.row.getBoundingClientRect().top
      if (offset < 4 || offset > 180 || typeof anchor.transcript.animate !== 'function') {
        return
      }
      moved = true
      // Move the viewport, not its scrollable contents: translating rows alters their scroll
      // overflow and can make the follow-to-end observer undo the correction.
      anchor.transcript.animate(
        [
          { translate: `0 ${offset}px`, clipPath: `inset(0 0 ${offset}px 0)` },
          { translate: '0 0', clipPath: 'inset(0)' }
        ],
        {
          duration: Math.max(420, offset * 3.25),
          easing: 'cubic-bezier(0.33, 0, 0.4, 1)',
          fill: 'backwards'
        }
      )
    }
    queueMicrotask(settle)
    requestAnimationFrame(settle)
  }
}
