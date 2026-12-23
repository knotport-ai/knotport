// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installSidebarActiveGlide, shouldGlide } from './sidebar-active-glide'
import { SidebarRowName } from './SidebarRowName'

let reduced = false
let land: (() => void)[] = []
const animate = vi.fn<HTMLElement['animate']>()
let dispose: (() => void) | null = null
let viewport: HTMLElement
let shift = 0

function rows(): HTMLElement[] {
  return [...viewport.querySelectorAll<HTMLElement>('[data-sidebar-interactive-row]')]
}

function select(index: number): void {
  for (const [at, row] of rows().entries()) {
    if (at === index) {
      row.setAttribute('data-sidebar-active-row', 'true')
    } else {
      row.removeAttribute('data-sidebar-active-row')
    }
  }
}

/** The one animation the last selection started. */
async function lastMotion(): Promise<Keyframe[]> {
  await vi.waitFor(() => expect(animate).toHaveBeenCalled())
  const frames = animate.mock.calls.at(-1)![0]
  animate.mockClear()
  return Array.isArray(frames) ? frames : []
}

beforeEach(() => {
  reduced = false
  shift = 0
  land = []
  animate.mockReset()
  animate.mockImplementation(() => {
    const finished = new Promise<void>((resolve) => land.push(resolve))
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the glide only holds it and awaits `finished`.
    return { finished, pause: vi.fn() } as unknown as Animation
  })
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }))
  HTMLElement.prototype.animate = animate
  viewport = document.createElement('div')
  for (const pane of ['people', 'groups']) {
    const section = document.createElement('div')
    section.setAttribute(`data-sidebar-${pane}-pane`, '')
    for (let index = 0; index < 14; index += 1) {
      const row = document.createElement('div')
      row.setAttribute('data-sidebar-interactive-row', '')
      row.style.backgroundImage = 'linear-gradient(red, blue)'
      section.append(row)
    }
    viewport.append(section)
  }
  document.body.append(viewport)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    const index = rows().indexOf(this)
    return index === -1 ? new DOMRect(0, 0, 240, 2000) : new DOMRect(8, index * 40 + shift, 220, 36)
  })
  select(1)
  dispose = installSidebarActiveGlide(viewport)
})

afterEach(() => {
  dispose?.()
  viewport.remove()
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('slides one highlight from the old row, then hands the wash back to the new row', async () => {
  select(4)
  const [from] = await lastMotion()
  expect(from!.transform).toBe('translateY(-120px)')
  expect(viewport.querySelectorAll('.sidebar-active-glide')).toHaveLength(1)
  expect(rows()[4]!.hasAttribute('data-sidebar-glide-target')).toBe(true)
  land.at(-1)!()
  await vi.waitFor(() => expect(viewport.querySelector('.sidebar-active-glide')).toBeNull())
  expect(rows()[4]!.hasAttribute('data-sidebar-glide-target')).toBe(false)
})

it('fades in place for a far jump, another section, or after rows have moved', async () => {
  select(13)
  expect(await lastMotion()).toEqual([{ opacity: 0 }, { opacity: 1 }])
  select(15)
  expect(await lastMotion()).toEqual([{ opacity: 0 }, { opacity: 1 }])
  shift = 60
  select(17)
  expect(await lastMotion()).toEqual([{ opacity: 0 }, { opacity: 1 }])
  select(18)
  expect((await lastMotion())[0]).toHaveProperty('transform')
})

it('keeps to short trips within one list', () => {
  expect(shouldGlide({ sameSection: true, rows: 10, moved: false })).toBe(true)
  expect(shouldGlide({ sameSection: true, rows: 11, moved: false })).toBe(false)
  expect(shouldGlide({ sameSection: false, rows: 1, moved: false })).toBe(false)
  expect(shouldGlide({ sameSection: true, rows: 1, moved: true })).toBe(false)
})

it('selects without any travel under reduced motion', async () => {
  reduced = true
  select(2)
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(animate).not.toHaveBeenCalled()
  expect(viewport.querySelector('.sidebar-active-glide')).toBeNull()
})

it('presses the row, but not when a control inside it is pressed', () => {
  const row = rows()[3]!
  const toggle = document.createElement('button')
  row.append(toggle)
  const press = (target: Element): void => {
    target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
  }
  press(row)
  expect(row.hasAttribute('data-sidebar-pressed')).toBe(true)
  window.dispatchEvent(new PointerEvent('pointerup'))
  expect(row.hasAttribute('data-sidebar-pressed')).toBe(false)
  press(toggle)
  expect(row.hasAttribute('data-sidebar-pressed')).toBe(false)
})

it('marks a name for the edge fade only while it overflows', () => {
  let width = 200
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(120)
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(() => width)
  const { container, rerender } = render(<SidebarRowName>A very long release name</SidebarRowName>)
  const name = container.firstElementChild!
  expect(name.hasAttribute('data-overflow')).toBe(true)
  width = 120
  rerender(<SidebarRowName>Short</SidebarRowName>)
  expect(name.hasAttribute('data-overflow')).toBe(false)
})
