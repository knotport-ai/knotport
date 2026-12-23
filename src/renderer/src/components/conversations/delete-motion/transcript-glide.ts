import type { GlideSpec } from './transcript-exit-timing'

type Glide = { animation: Animation; distance: number }

const glides = new WeakMap<Element, Set<Glide>>()

function remaining({ animation, distance }: Glide): number {
  return distance * (1 - (animation.effect?.getComputedTiming().progress ?? 1))
}

/** Plays an element from `distance` px off its place back to it. Overlapping glides add up. */
export function glideFrom(element: HTMLElement, distance: number, spec: GlideSpec): void {
  if (Math.abs(distance) < 0.5 || typeof element.animate !== 'function') {
    return
  }
  const active = glides.get(element) ?? new Set<Glide>()
  // `translate` leaves a virtual row's own `transform` alone. Only a glide over another, or on an
  // element placed by `translate`, is additive, because additive animations do not run on the compositor.
  const animation = element.animate([{ translate: `0 ${distance}px` }, { translate: '0 0' }], {
    ...spec,
    fill: 'backwards',
    composite: active.size > 0 || element.style.translate ? 'add' : 'replace'
  })
  const glide = { animation, distance }
  active.add(glide)
  glides.set(element, active)
  const forget = (): void => {
    active.delete(glide)
    if (active.size === 0 && glides.get(element) === active) {
      glides.delete(element)
    }
  }
  animation.finished.then(forget, forget)
}

/** How far an element is drawn from its layout position while it, or a row around it, glides. */
export function glideOffsetOf(element: Element): number {
  let offset = 0
  for (let node: Element | null = element; node; node = node.parentElement) {
    for (const glide of glides.get(node) ?? []) {
      offset += remaining(glide)
    }
  }
  return offset
}
