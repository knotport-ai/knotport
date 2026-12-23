// Remembers where a message's text sat in the composer so its bubble can leave from there.
import { prefersReducedMotion } from '@/lib/motion/motion-tokens'

const ORIGIN_MAX_AGE_MS = 1_500
const COMPOSER_TEXT_SELECTOR = '.ProseMirror, textarea'

export type SendOrigin = { text: string; left: number; top: number; at: number }

let pending: SendOrigin | null = null

type ComposerOwner = { contains?: (node: Node | null) => boolean }

function editorTextOrigin(element: HTMLElement): Pick<SendOrigin, 'left' | 'top'> | null {
  if (element instanceof HTMLTextAreaElement) {
    const style = getComputedStyle(element)
    const box = element.getBoundingClientRect()
    const padding = Number.parseFloat(style.paddingTop) || 0
    const lineHeight = Number.parseFloat(style.lineHeight) || 20
    const room = padding + (Number.parseFloat(style.paddingBottom) || 0) + lineHeight * 1.5
    // An empty composer may be taller than one line, so ask for the text's own height instead.
    const probe = document.importNode(element, false)
    probe.value = element.value
    probe.style.cssText = `position:fixed;visibility:hidden;height:0;min-height:0;width:${box.width}px`
    probe.removeAttribute('id')
    element.parentElement?.append(probe)
    const singleLine = probe.scrollHeight <= room
    probe.remove()
    return singleLine && box.width > 0
      ? { left: box.left + (Number.parseFloat(style.paddingLeft) || 0), top: box.top + padding }
      : null
  }
  const range = document.createRange()
  range.selectNodeContents(element)
  const rects = [...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0)
  const first = rects[0]
  if (!first || rects.some((rect) => Math.abs(rect.top - first.top) > first.height / 2)) {
    return null
  }
  return { left: Math.min(...rects.map((rect) => rect.left)), top: first.top }
}

/** Call before the composer clears. Anything but one line of plain text simply arrives instead. */
export function captureSendOrigin(
  input: ComposerOwner | HTMLElement,
  text: string,
  plainText: boolean
): void {
  pending = null
  if (!plainText || !text || text.includes('\n') || prefersReducedMotion()) {
    return
  }
  const element = [...document.querySelectorAll<HTMLElement>(COMPOSER_TEXT_SELECTOR)].find(
    (candidate) => candidate === input || input.contains?.(candidate)
  )
  const origin = element ? editorTextOrigin(element) : null
  if (origin) {
    pending = { text, ...origin, at: performance.now() }
  }
}

/** Hands the origin to the one bubble it was captured for. */
export function takeSendOrigin(text: string): SendOrigin | null {
  const origin = pending
  if (!origin || origin.text !== text.trim()) {
    return null
  }
  pending = null
  return performance.now() - origin.at <= ORIGIN_MAX_AGE_MS ? origin : null
}
