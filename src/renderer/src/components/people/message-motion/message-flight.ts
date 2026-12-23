// Flies one sent message from the composer to its place in the transcript.
import { motionEasing, playFromFirstFrame } from '@/lib/motion/motion-tokens'
import type { SendOrigin } from './send-origin'

const FLIGHT_MS = 420
const BACKGROUND_MS = 180
const META_MS = 180
const COPIED_STYLES = [
  'color',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontFeatureSettings',
  'letterSpacing',
  'lineHeight',
  'padding',
  'borderRadius',
  'overflowWrap',
  'textWrap'
] as const

/** Asks the text alone, since the time can take a line of its own under a single line of text. */
function wrapsLines(bubble: HTMLElement): boolean {
  const text = bubble.querySelector<HTMLElement>('[data-message-text]') ?? bubble
  const style = getComputedStyle(text)
  const padding = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom)
  return text.offsetHeight - padding > Number.parseFloat(style.lineHeight) * 1.5
}

/**
 * The transcript clips its overflow, so a stand-in travels above it while the real bubble holds its
 * place unseen. Returns null when the message should arrive the ordinary way.
 */
export function flyMessageFromComposer(
  bubble: HTMLElement,
  origin: SendOrigin,
  settledTop: (rect: DOMRect) => number
): (() => void) | null {
  if (typeof bubble.animate !== 'function' || bubble.offsetWidth === 0 || wrapsLines(bubble)) {
    return null
  }
  const style = getComputedStyle(bubble)
  const flyer = document.createElement('div')
  flyer.setAttribute('aria-hidden', 'true')
  flyer.dataset.messageFlight = ''
  // Closed, so the message is never in the document twice for a reader or a query.
  flyer.attachShadow({ mode: 'closed' }).append(origin.text)
  for (const property of COPIED_STYLES) {
    flyer.style[property] = style[property]
  }
  flyer.style.setProperty('corner-shape', style.getPropertyValue('corner-shape'))
  Object.assign(flyer.style, {
    position: 'fixed',
    zIndex: '30',
    boxSizing: 'border-box',
    whiteSpace: 'pre',
    pointerEvents: 'none',
    left: `${origin.left - Number.parseFloat(style.paddingLeft)}px`,
    top: `${origin.top - Number.parseFloat(style.paddingTop)}px`
  })
  document.body.append(flyer)
  bubble.style.visibility = 'hidden'

  let done = false
  const finish = (): void => {
    if (done) {
      return
    }
    done = true
    cancelAnimationFrame(frame)
    bubble.style.removeProperty('visibility')
    flyer.remove()
  }
  // The stand-in carries only the text, so the time and receipt ease in once it lands.
  const land = (): void => {
    if (done) {
      return
    }
    finish()
    bubble
      .querySelector<HTMLElement>('[data-message-meta]')
      ?.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: META_MS,
        easing: motionEasing('--ease-out')
      })
  }
  // Scroll following and row measurement settle within the frame, so measure the destination there.
  const frame = requestAnimationFrame(() => {
    const target = bubble.getBoundingClientRect()
    if (!bubble.isConnected || target.width === 0) {
      finish()
      return
    }
    const from = flyer.getBoundingClientRect()
    const x = target.left - from.left
    const y = settledTop(target) - from.top
    flyer.style.width = `${target.width}px`
    flyer.style.height = `${target.height}px`
    flyer.style.backgroundColor = style.backgroundColor
    const opacity = getComputedStyle(bubble.parentElement ?? bubble).opacity
    const tint = flyer.animate(
      [{ backgroundColor: 'transparent' }, { backgroundColor: style.backgroundColor }],
      {
        duration: BACKGROUND_MS,
        easing: motionEasing('--ease-out')
      }
    )
    const travel = flyer.animate(
      [
        { transform: 'translate(0, 0)', opacity: 1 },
        { transform: `translate(${x}px, ${y}px)`, opacity }
      ],
      { duration: FLIGHT_MS, easing: motionEasing('--ease-out-strong'), fill: 'forwards' }
    )
    playFromFirstFrame(tint)
    playFromFirstFrame(travel).finished.then(land, finish)
  })
  return finish
}
