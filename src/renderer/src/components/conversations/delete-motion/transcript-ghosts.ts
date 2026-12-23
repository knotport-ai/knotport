// Draws messages that already left the transcript while they fade or dissolve. The layer exists only
// while something is leaving, sits under the live rows, and scrolls with them.
import { buildMotes, playVapor, readColor, type Box, type BubbleSample } from './bubble-vapor'
import { glideFrom } from './transcript-glide'
import type { GlideSpec } from './transcript-exit-timing'
import {
  EXIT_LAYER_ATTRIBUTE,
  followPath,
  partsBeside,
  senderAvatarOf,
  senderNameOf
} from './transcript-rows'

/** Height above the column that ghosts may use. Overflow above the scroll origin adds no scroll range. */
const LAYER_RISE_PX = 4000
const LAYER_BLEED_PX = 32
/** Removes a ghost whose animation never reports back, such as in a window that stopped painting. */
const GHOST_LIMIT_MS = 1000

export type GhostVapor = {
  /** The bubble's place in the row's element tree. */
  bubblePath: readonly number[]
  /** The visible part of the bubble, relative to the row. */
  box: Box
  sample: BubbleSample
  mine: boolean
  share: number
}

export type GhostSource = {
  element: HTMLElement
  /** Viewport box before the row left. */
  rect: Box
  /** Rows that sat below it, nearest first. The ghost rides with the first one still present. */
  below: readonly HTMLElement[]
  /** The next message took over this one's name and avatar. */
  senderHandedOver: boolean
  vapor: GhostVapor | null
}

export type Ghost = { host: HTMLElement; below: readonly HTMLElement[]; remove: () => void }

/** A still copy that finds, menus, selection and assistive technology cannot reach. */
function stillCopy(source: HTMLElement): HTMLElement {
  const copy = source.cloneNode(true)
  if (!(copy instanceof HTMLElement)) {
    throw new TypeError('Expected an element copy')
  }
  // Actions belong to the live row under the pointer.
  for (const actions of copy.querySelectorAll<HTMLElement>('[data-message-hover-actions]')) {
    actions.style.display = 'none'
  }
  for (const element of [copy, ...copy.querySelectorAll<HTMLElement>('*')]) {
    element.removeAttribute('id')
    for (const name of element.getAttributeNames()) {
      if (/^data-(native-chat|contact|private)-message|^data-voice-note-row/.test(name)) {
        element.removeAttribute(name)
      }
    }
  }
  for (const image of copy.querySelectorAll('img')) {
    image.decoding = 'sync'
    image.loading = 'eager'
  }
  const canvases = source.querySelectorAll('canvas')
  copy.querySelectorAll('canvas').forEach((canvas, index) => {
    const original = canvases[index]
    if (original && original.width > 0 && original.height > 0) {
      canvas.getContext('2d')?.drawImage(original, 0, 0)
    }
  })
  return copy
}

function fadeOut(element: HTMLElement, spec: GlideSpec): Animation | null {
  if (typeof element.animate !== 'function') {
    return null
  }
  return element.animate([{ opacity: 0 }], { ...spec, fill: 'forwards' })
}

export class TranscriptGhosts {
  readonly active = new Set<Ghost>()
  private layer: HTMLElement | null = null
  private vapors = 0

  constructor(private readonly column: HTMLElement) {}

  get vaporCount(): number {
    return this.vapors
  }

  private openLayer(scroller: HTMLElement): HTMLElement {
    if (this.layer) {
      return this.layer
    }
    const layer = document.createElement('div')
    layer.setAttribute(EXIT_LAYER_ATTRIBUTE, '')
    layer.setAttribute('aria-hidden', 'true')
    layer.inert = true
    const contentBottom =
      scroller.getBoundingClientRect().top + scroller.scrollHeight - scroller.scrollTop
    // Reaches the end of the scrolled content but not past it, so a ghost never adds scroll range.
    const reach = Math.max(0, contentBottom - this.column.getBoundingClientRect().bottom)
    layer.style.cssText = `position:absolute;z-index:-1;top:${-LAYER_RISE_PX}px;bottom:${-reach}px;left:${-LAYER_BLEED_PX}px;right:${-LAYER_BLEED_PX}px;overflow:clip;pointer-events:none`
    this.column.style.position = 'relative'
    this.column.style.isolation = 'isolate'
    this.column.append(layer)
    this.layer = layer
    return layer
  }

  private closeLayer(): void {
    this.layer?.remove()
    this.layer = null
    this.column.style.removeProperty('position')
    this.column.style.removeProperty('isolation')
  }

  /** `ride` is how far the row below is from its place, so the ghost moves along with it. */
  add(source: GhostSource, scroller: HTMLElement, fade: GlideSpec, ride: number, glide: GlideSpec) {
    const layer = this.openLayer(scroller)
    const columnRect = this.column.getBoundingClientRect()
    const host = document.createElement('div')
    const { rect } = source
    host.style.cssText = `position:absolute;left:${rect.left - columnRect.left + LAYER_BLEED_PX}px;top:${rect.top - columnRect.top + LAYER_RISE_PX - ride}px;width:${rect.width}px;height:${rect.height}px`
    const copy = stillCopy(source.element)
    copy.style.margin = '0'
    copy.style.width = `${rect.width}px`
    copy.style.backgroundColor = 'transparent'
    if (source.senderHandedOver) {
      senderNameOf(copy)?.style.setProperty('visibility', 'hidden')
      senderAvatarOf(copy)?.style.setProperty('visibility', 'hidden')
    }
    host.append(copy)
    layer.append(host)

    let stopVapor: (() => void) | null = null
    let removed = false
    const remove = (): void => {
      if (removed) {
        return
      }
      removed = true
      window.clearTimeout(limit)
      if (stopVapor) {
        stopVapor()
        this.vapors -= 1
      }
      host.remove()
      this.active.delete(ghost)
      if (this.active.size === 0) {
        this.closeLayer()
      }
    }
    const limit = window.setTimeout(remove, GHOST_LIMIT_MS)
    const ghost: Ghost = { host, below: source.below, remove }
    this.active.add(ghost)
    glideFrom(host, ride, glide)

    const bubble = source.vapor && followPath(copy, source.vapor.bubblePath)
    if (source.vapor && bubble) {
      for (const part of partsBeside(copy, bubble)) {
        fadeOut(part, fade)
      }
      this.vapors += 1
      stopVapor = this.dissolve(host, bubble, source.vapor, remove)
      return
    }
    const fading = fadeOut(copy, fade)
    if (fading) {
      fading.finished.then(remove, remove)
    } else {
      remove()
    }
  }

  private dissolve(
    host: HTMLElement,
    bubble: HTMLElement,
    { sample, mine, share, box }: GhostVapor,
    onDone: () => void
  ): () => void {
    const probe = document.createElement('div')
    probe.style.backgroundColor = `var(${mine ? '--chat-user-surface' : '--chat-peer-surface'})`
    host.append(probe)
    const surface = sample.hasPicture ? readColor(getComputedStyle(probe).backgroundColor) : null
    probe.remove()
    return playVapor(host, bubble, buildMotes(sample, { mine, surface, share }), {
      box,
      mine,
      onDone
    })
  }

  clear(): void {
    for (const ghost of this.active) {
      ghost.remove()
    }
  }
}
