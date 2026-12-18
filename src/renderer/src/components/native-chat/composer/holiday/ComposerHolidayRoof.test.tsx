// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../../shared/knotport-profiles/constants'
import type { ComposerAutocomplete } from '../../../../../../shared/native-chat/input/composer/native-chat-composer-autocomplete'
import { useAppStore } from '@/store/index'
import { installWebPreloadApi } from '@/web/web-preload-api'
import { NativeChatComposerCard, NativeChatComposerColumn } from '../editor/NativeChatComposerCard'
import { NativeChatComposerMenus } from '../pickers/NativeChatComposerMenus'
import { composerMenuAnchorRect } from './composer-roof'
import { COMPOSER_ROOF_GLIDE_EASING, COMPOSER_ROOF_GLIDE_MS } from './use-composer-roof-glide'

// happy-dom has no layout, so a small model stands in: a 44px band over an 80px card whose top
// is at y=600, a list 32px per row, and an in-flow slot as tall as its rows.
const CARD_TOP = 600
const ROW = 32
const BAND = 44
const GAP = 4

function rows(element: Element): number {
  return element.querySelectorAll('[role="option"]').length
}
function listHeight(list: Element): number {
  return rows(list) * ROW + 8
}
function slotHeight(card: Element): number {
  const slot = card.previousElementSibling
  return slot?.matches('[data-composer-popover-slot]') ? rows(slot) * ROW : 0
}
function cardOf(scope: Element): Element | null {
  return scope.querySelector('.native-chat-composer-card')
}

function top(element: Element): number | null {
  if (element.matches('.native-chat-composer-card')) {
    return CARD_TOP
  }
  if (element.matches('[data-composer-popover-slot]')) {
    return CARD_TOP - slotHeight(element.nextElementSibling!)
  }
  if (element.matches('[data-composer-roof-band]')) {
    return CARD_TOP - slotHeight(cardOf(element.parentElement!)!) - BAND
  }
  if (element.querySelector(':scope > [data-composer-roof-band]')) {
    return top(element.querySelector(':scope > [data-composer-roof-band]')!)
  }
  const floating = element.matches('[role="listbox"], [data-composer-roof-host]')
    ? element.parentElement
    : element
  if (floating instanceof HTMLElement && floating.style.top) {
    return Number.parseFloat(floating.style.top)
  }
  if (element.matches('.composer-roof')) {
    const parent = element.parentElement!
    return parent.matches('[data-composer-roof-band]') ? top(parent)! + BAND : top(parent)
  }
  return null
}

function height(element: Element): number {
  if (element.matches('.native-chat-composer-card')) {
    return 80
  }
  if (element.matches('[data-composer-roof-band]')) {
    return BAND
  }
  if (element.matches('[data-composer-popover-slot]')) {
    return slotHeight(element.nextElementSibling!)
  }
  const list = element.matches('[role="listbox"]')
    ? element
    : element.querySelector(':scope > [role="listbox"]')
  return list ? listHeight(list) : 0
}

function rect(element: Element): DOMRect {
  const y = top(element)
  return new DOMRect(100, y ?? 0, 500, y === null ? 0 : height(element))
}

type Keyframes = Parameters<Element['animate']>[0]
type Glide = { keyframes: Keyframes; options: Parameters<Element['animate']>[1] }
let glides: Glide[] = []
// Glides finish at once unless a test holds them partway, as if time stopped mid-glide.
let heldAt: number | null = null
let reduceMotion = false
let resize: (() => void)[] = []

/** A glide frozen at `heldAt` eased progress; with none it has finished (no progress left). */
class HeldEffect extends KeyframeEffect {
  override getComputedTiming(): ComputedEffectTiming {
    return { progress: heldAt }
  }
}

beforeAll(() => {
  installWebPreloadApi()
})
const previous = useAppStore.getState()
beforeEach(() => {
  glides = []
  heldAt = null
  reduceMotion = false
  resize = []
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return rect(this)
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return height(this)
  })
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(500)
  vi.spyOn(Element.prototype, 'animate').mockImplementation((keyframes, options) => {
    glides.push({ keyframes, options })
    return new Animation(new HeldEffect(null, null))
  })
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({ matches: reduceMotion && query.includes('reduce'), media: query }))
  )
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly callback: () => void) {}
      observe() {
        resize.push(this.callback)
      }
      unobserve() {}
      disconnect() {
        resize = resize.filter((callback) => callback !== this.callback)
      }
    }
  )
  useAppStore.setState({
    settings: { ...getDefaultSettings('/test'), holidayDecorations: 'on' },
    updateSettings: async (updates) => {
      useAppStore.setState((state) => ({
        settings: { ...getDefaultSettings('/test'), ...state.settings, ...updates }
      }))
    }
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  useAppStore.setState({ settings: previous.settings, updateSettings: previous.updateSettings })
})

const CLOSED: ComposerAutocomplete = { mode: 'none' }
function mention(query = ''): ComposerAutocomplete {
  return { mode: 'mention', query, triggerKey: '@:0' }
}
function slash(names: string[]): ComposerAutocomplete {
  return {
    mode: 'slash',
    query: '',
    triggerKey: '/:0',
    prefix: '/',
    dispatchable: true,
    grouped: false,
    commandsEnabled: true,
    skillsEnabled: false,
    skillStatus: 'ready',
    items: names.map((name) => ({
      kind: 'command',
      id: `command:${name}`,
      name,
      token: `/${name}`,
      skillCollision: false
    }))
  }
}

const NO_FILES: string[] = []

function BotComposer({ menu, files = NO_FILES }: { menu: ComposerAutocomplete; files?: string[] }) {
  return (
    <NativeChatComposerColumn>
      <NativeChatComposerMenus
        autocomplete={menu}
        mention={{ files, loading: false, failed: false }}
        activeIndex={0}
        listboxId="menu"
        onChooseItem={() => {}}
        onRetrySkills={() => {}}
        onChooseMention={() => {}}
      />
      <NativeChatComposerCard>
        <textarea />
      </NativeChatComposerCard>
    </NativeChatComposerColumn>
  )
}

const FILES = ['AGENTS.md', 'bot.json', 'CLAUDE.md', 'MEMORY.md', 'SOUL.md']

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}
function floatingTop(): number {
  const floating = document.querySelector('[role="listbox"]')?.parentElement
  return floating instanceof HTMLElement ? Number.parseFloat(floating.style.top) : Number.NaN
}
function roofLayer(): Element {
  return document.querySelector('.composer-roof')!
}
function glideFrames(glide: Glide | undefined): Keyframe[] {
  return Array.isArray(glide?.keyframes) ? glide.keyframes : []
}
function lastGlideFrom(): number {
  const start = String(glideFrames(glides.at(-1))[0]?.transform)
  return Number.parseFloat(start.split(',')[1])
}

it('rests the roof on the card while nothing is open', () => {
  const { container } = render(<BotComposer menu={CLOSED} />)
  expect(container.querySelector('.composer-holiday > .composer-roof')).not.toBeNull()
  expect(container.querySelector('[data-roof-riding]')).toBeNull()
  expect(container.querySelector('.composer-roof .santa-hat')).not.toBeNull()
  expect(glides).toHaveLength(0)
})

it('opens `@` as tight on the card as with no band, and glides the roof up onto its top edge', async () => {
  const { container, rerender } = render(<BotComposer menu={CLOSED} files={FILES} />)
  rerender(<BotComposer menu={mention()} files={FILES} />)
  await settle()
  const list = document.querySelector('[role="listbox"]')!
  // The band is skipped: the list's bottom edge sits 4px over the card, not over the band.
  expect(CARD_TOP - (floatingTop() + listHeight(list))).toBe(GAP)
  // The whole roof (ornaments and switch) now rides the list's edge, above it in its layer.
  const host = list.parentElement!.querySelector('[data-composer-roof-host]')!
  expect(host.querySelector('.composer-roof[data-roof-riding] .santa-hat')).not.toBeNull()
  expect(host.querySelector('.snowflake-toggle')).not.toBeNull()
  expect(container.querySelector('.composer-holiday > .composer-roof')).toBeNull()
  // FLIP: it starts where it rested on the card and glides up by the list's height plus the gap.
  expect(glides).toHaveLength(1)
  expect(lastGlideFrom()).toBe(listHeight(list) + GAP)
  expect(glideFrames(glides[0])[1]?.transform).toBe('translate3d(0, 0, 0)')
  expect(glides[0].options).toEqual({
    duration: COMPOSER_ROOF_GLIDE_MS,
    easing: COMPOSER_ROOF_GLIDE_EASING
  })
})

it('keeps the roof glued to the list as filtering shrinks and grows it', async () => {
  const { rerender } = render(<BotComposer menu={mention()} files={FILES} />)
  await settle()
  const tall = floatingTop()
  rerender(<BotComposer menu={mention('so')} files={['SOUL.md']} />)
  await act(async () => {
    window.dispatchEvent(new Event('resize'))
  })
  await settle()
  const short = floatingTop()
  expect(short - tall).toBe(4 * ROW)
  // The edge dropped by four rows: the roof starts four rows higher and glides down onto it.
  expect(lastGlideFrom()).toBe(-4 * ROW)
  expect(roofLayer().matches('[data-roof-riding]')).toBe(true)
  rerender(<BotComposer menu={mention()} files={FILES} />)
  await act(async () => {
    window.dispatchEvent(new Event('resize'))
  })
  await settle()
  expect(lastGlideFrom()).toBe(4 * ROW)
  expect(CARD_TOP - (floatingTop() + listHeight(document.querySelector('[role="listbox"]')!))).toBe(
    GAP
  )
})

it('rides the `/` list the same way and glides back down onto the card when it closes', async () => {
  const { container, rerender } = render(<BotComposer menu={CLOSED} />)
  rerender(<BotComposer menu={slash(['clear', 'compact', 'model'])} />)
  await settle()
  const list = document.querySelector('[role="listbox"]')!
  expect(CARD_TOP - (floatingTop() + listHeight(list))).toBe(GAP)
  expect(roofLayer().matches('[data-roof-riding]')).toBe(true)
  const riding = listHeight(list) + GAP
  expect(lastGlideFrom()).toBe(riding)
  rerender(<BotComposer menu={CLOSED} />)
  await settle()
  expect(
    container.querySelector('.composer-holiday > .composer-roof:not([data-roof-riding])')
  ).not.toBeNull()
  // Back on the card, starting from the list's old edge above it.
  expect(lastGlideFrom()).toBe(-riding)
})

it('moves the roof without animating under reduced motion', async () => {
  reduceMotion = true
  const { container, rerender } = render(<BotComposer menu={CLOSED} files={FILES} />)
  rerender(<BotComposer menu={mention()} files={FILES} />)
  await settle()
  expect(roofLayer().matches('[data-roof-riding]')).toBe(true)
  rerender(<BotComposer menu={CLOSED} files={FILES} />)
  await settle()
  expect(container.querySelector('.composer-holiday > .composer-roof')).not.toBeNull()
  expect(glides).toHaveLength(0)
})

it('keeps the snowflake switch on the open list and the list open while toggling', async () => {
  render(<BotComposer menu={mention()} files={FILES} />)
  await settle()
  const host = (): Element => document.querySelector('[data-composer-roof-host]')!
  const toggle = host().querySelector<HTMLButtonElement>('.snowflake-toggle')!
  // A press keeps focus (and the list's keyboard) in the composer.
  expect(fireEvent.mouseDown(toggle)).toBe(false)
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-pressed')).toBe('false')
  expect(host().querySelector('.composer-ornaments')).toBeNull()
  expect(host().querySelector('.snowflake-toggle')).toBe(toggle)
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-pressed')).toBe('true')
  expect(host().querySelector('.composer-ornaments .santa-hat')).not.toBeNull()
  expect(document.querySelector('[role="listbox"]')).not.toBeNull()
})

it('puts an in-flow People/Group list between the band and the card and glides with it', async () => {
  function Group({ open }: { open: boolean }) {
    return (
      <NativeChatComposerColumn>
        <NativeChatComposerCard
          popover={
            open ? (
              <div role="listbox" className="mb-1.5">
                <div role="option" aria-selected />
                <div role="option" aria-selected={false} />
              </div>
            ) : null
          }
        >
          <textarea />
        </NativeChatComposerCard>
      </NativeChatComposerColumn>
    )
  }
  const { container, rerender } = render(<Group open={false} />)
  const band = container.querySelector('[data-composer-roof-band]')!
  expect(band.nextElementSibling?.matches('[data-composer-popover-slot]')).toBe(true)
  expect(band.nextElementSibling?.nextElementSibling?.matches('.native-chat-composer-card')).toBe(
    true
  )
  rerender(<Group open />)
  await act(async () => resize.forEach((callback) => callback()))
  // The list pushed the band up by its height; the roof starts there and glides onto the list.
  expect(lastGlideFrom()).toBe(2 * ROW)
  expect(band.querySelector(':scope > .composer-roof')).not.toBeNull()
  rerender(<Group open={false} />)
  await act(async () => resize.forEach((callback) => callback()))
  expect(lastGlideFrom()).toBe(-2 * ROW)
})

it('reverses a glide from where the roof shows when the list closes mid-glide', async () => {
  heldAt = 0.5
  const { rerender } = render(<BotComposer menu={CLOSED} files={FILES} />)
  rerender(<BotComposer menu={mention()} files={FILES} />)
  await settle()
  const riding = listHeight(document.querySelector('[role="listbox"]')!) + GAP
  expect(lastGlideFrom()).toBe(riding)
  rerender(<BotComposer menu={CLOSED} files={FILES} />)
  await settle()
  // Halfway up (eased progress 0.5), it turns back from there instead of jumping to the list edge.
  expect(lastGlideFrom()).toBe(-riding / 2)
})

it('anchors menus past a leading band but never past a notice above it', () => {
  const anchor = document.createElement('div')
  const marker = document.createElement('span')
  const band = document.createElement('div')
  band.setAttribute('data-composer-roof-band', '')
  const card = document.createElement('div')
  card.className = 'native-chat-composer-card'
  anchor.append(marker, band, card)
  document.body.append(anchor)
  expect(composerMenuAnchorRect(anchor, marker).top).toBe(CARD_TOP)
  const notice = document.createElement('div')
  notice.getBoundingClientRect = () => new DOMRect(100, 520, 500, 30)
  anchor.insertBefore(notice, band)
  expect(composerMenuAnchorRect(anchor, marker).top).toBe(CARD_TOP - BAND)
  anchor.remove()
})
