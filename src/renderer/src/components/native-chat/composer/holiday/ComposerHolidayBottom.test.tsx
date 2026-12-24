// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../../shared/knotport-profiles/constants'
import type { ComposerAutocomplete } from '../../../../../../shared/native-chat/input/composer/native-chat-composer-autocomplete'
import { useAppStore } from '@/store/index'
import { installWebPreloadApi } from '@/web/web-preload-api'
import {
  COMPOSER_CARD_PADDING,
  NativeChatComposerCard,
  NativeChatComposerColumn
} from '../editor/NativeChatComposerCard'
import { NativeChatComposerMenus } from '../pickers/NativeChatComposerMenus'
import { NativeChatComposerFooter } from '../controls/NativeChatComposerFooter'
import { NativeChatComposerActions } from '../controls/NativeChatComposerActions'
import { TooltipProvider } from '@/components/ui/tooltip'
import type {
  SessionOptionDescriptor,
  SessionOptionsSurface
} from '../../../../../../shared/native-chat/input/native-chat-session-options'
import { SNOWBANK_HEIGHT, SNOWBANK_RADIUS } from './composer-snowbank'
import { ComposerHolidayTool } from './ComposerHolidayDecoration'
import { snowfallMask } from './composer-snowfall-mask'

// The holiday decorations live under the composer card: nothing holiday-related sits above the
// card, so menus, prompts and pills there are laid out exactly as with no decorations. Snow falls
// across the strip under the card behind the context row's text, a white and ice-blue snowbank
// fills the card's bottom padding inside its own outline, under its controls, the snowflake switch sits at that
// row's far left like its own icons, only the switch takes clicks, and nothing reaches past the
// pane's bottom edge.

const css = readFileSync(join(import.meta.dirname, 'composer-holiday.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  ''
)

/** Declarations of every flat rule whose selector list is exactly `selector`, nested or not. */
function declarations(selector: string): Map<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const found = new Map<string, string>()
  for (const match of css.matchAll(
    new RegExp(`(?:^|[\\n;{}])\\s*${escaped}\\s*\\{([^{}]*)\\}`, 'g')
  )) {
    for (const line of match[1].split(';')) {
      const colon = line.indexOf(':')
      if (colon > 0) {
        found.set(line.slice(0, colon).trim(), line.slice(colon + 1).trim())
      }
    }
  }
  expect(found.size, `${selector} has rules`).toBeGreaterThan(0)
  return found
}

function px(value: string | undefined): number {
  expect(value).toMatch(/^-?\d+(\.\d+)?px$|^0$/)
  return Number.parseFloat(value!)
}

const DECORATIVE_LAYERS = ['.composer-snow', '.snow-fall']

// Under the card: the context row (9px gap, 22px row) when the composer has one, then the dock's
// 21px bottom margin. The row insets its first item 12px (px-3), and the composer gutter
// leaves 16px either side of the card.
const CONTEXT_ROW_TOP = 9
const CONTEXT_ROW_HEIGHT = 22
const DOCK_BOTTOM_MARGIN = 21
const CONTEXT_ROW_INSET = 12
const SIDE_GUTTER = 16

beforeAll(() => {
  installWebPreloadApi()
})
const previous = useAppStore.getState()
beforeEach(() => {
  useAppStore.setState({
    settings: { ...getDefaultSettings('/test'), holidayDecorations: 'on' },
    updateSettings: async (updates) => {
      useAppStore.setState((state) => ({
        settings: {
          ...getDefaultSettings('/test'),
          ...state.settings,
          ...updates
        }
      }))
    }
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useAppStore.setState({
    settings: previous.settings,
    updateSettings: previous.updateSettings
  })
})

const CLOSED: ComposerAutocomplete = { mode: 'none' }

function Composer({ menu = CLOSED }: { menu?: ComposerAutocomplete }) {
  return (
    <NativeChatComposerColumn>
      <NativeChatComposerMenus
        autocomplete={menu}
        mention={{ files: ['AGENTS.md', 'bot.json'], loading: false, failed: false }}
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

it('hangs the decorations right after the card, with nothing holiday-related above it', () => {
  // happy-dom lays nothing out; give the card a width so the snowbank draws.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 640, 9)
  )
  const { container } = render(<Composer />)
  const card = container.querySelector('.native-chat-composer-card')!
  const holiday = container.querySelector('[data-composer-holiday]')!
  expect(card.nextElementSibling).toBe(holiday)
  expect(holiday.querySelector('.composer-snow .snow-fall .flake')).not.toBeNull()
  expect(holiday.querySelector('.snowflake-toggle')).not.toBeNull()
  // The snowbank: a drawn drift with a shimmer and glints masked to it, all hidden from readers.
  const bank = holiday.querySelector('.composer-snowbank')!
  expect(bank.getAttribute('aria-hidden')).toBe('true')
  expect(bank.querySelector('.snowbank .snowbank-art')?.getAttribute('width')).toBe('640')
  expect(bank.querySelector('.snowbank-glow .snowbank-shimmer')).not.toBeNull()
  expect(bank.querySelectorAll('.snowbank-sparkle .snowbank-glint').length).toBeGreaterThan(0)
  expect(bank.querySelectorAll('.snowbank-sparkle .snowbank-drift').length).toBeGreaterThan(0)
  // No cartoon ornaments anywhere: no hat, no holly bell.
  expect(
    container.querySelector('.santa-hat, .right-ornament, .snow-drift, .bell-swing')
  ).toBeNull()
  // Above the card: only the pill's zero-height float line, which is not part of the holiday layer.
  let above = card.previousElementSibling
  while (above) {
    expect(above.matches('.composer-holiday, [data-composer-holiday]')).toBe(false)
    expect(above.querySelector('.composer-holiday, .composer-snow, .snowflake-toggle')).toBe(null)
    above = above.previousElementSibling
  }
  // The retired roof leaves no band, host edge or riding layer behind.
  expect(
    document.querySelector(
      '[data-composer-roof-band], [data-composer-roof-host], [data-roof-riding], .composer-roof'
    )
  ).toBeNull()
})

it('reserves no height: the holiday layer is a zero-height line', () => {
  const line = declarations('.composer-holiday')
  expect(line.get('height')).toBe('0')
  for (const property of [
    'min-height',
    'padding',
    'padding-top',
    'padding-bottom',
    'padding-block',
    'margin',
    'margin-top',
    'margin-bottom',
    'margin-block'
  ]) {
    expect(line.has(property), `.composer-holiday ${property}`).toBe(false)
  }
  // Everything it carries hangs off that line out of flow, so none of it adds height either.
  for (const layer of [
    ...DECORATIVE_LAYERS,
    '.composer-snowbank',
    '.snowbank',
    '.flake',
    '.snowflake-toggle'
  ]) {
    expect(declarations(layer).get('position'), layer).toBe('absolute')
  }
})

it('paints no slab or outline: the snow strip and the snowbank box are transparent', () => {
  for (const layer of [
    '.composer-holiday',
    ...DECORATIVE_LAYERS,
    '.composer-snowbank',
    '.snowbank'
  ]) {
    const rule = declarations(layer)
    for (const property of [
      'background',
      'background-color',
      'background-image',
      'backdrop-filter',
      'border',
      'outline'
    ]) {
      expect(rule.has(property), `${layer} ${property}`).toBe(false)
    }
  }
  // The switch draws no chip of its own until hovered.
  expect(declarations('.snowflake-toggle').get('background')).toBe('transparent')
})

it('lets the pointer through every decorative layer and takes it only on the switch', () => {
  for (const layer of ['.composer-holiday', '.composer-snow', '.composer-snowbank']) {
    expect(declarations(layer).get('pointer-events'), layer).toBe('none')
  }
  expect(declarations('.snowflake-toggle').get('pointer-events')).toBe('auto')
  expect(css.match(/pointer-events:\s*auto/g)).toHaveLength(1)
  // The switch keeps focus (and an open menu's keyboard) in the composer.
  render(<Composer />)
  const toggle = screen.getByRole('button', { name: 'Turn off holiday decorations' })
  const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
  toggle.dispatchEvent(press)
  expect(press.defaultPrevented).toBe(true)
})

it('fits the snowbank exactly to the card: its bottom padding, its edges and its 22px corners', () => {
  const cardSource = readFileSync(
    join(import.meta.dirname, '../editor/NativeChatComposerCard.tsx'),
    'utf8'
  )
  const cardRadius = Number(cardSource.match(/rounded-\[(\d+)px\]/)![1])
  const cardBottomPadding = Number(COMPOSER_CARD_PADDING.match(/pb-\[(\d+)px\]/)![1])
  const box = declarations('.composer-snowbank')
  // Zero overhang: flush with the card's left, right and bottom edges, filling only its bottom
  // padding, which nothing but the snow occupies (every control sits above it).
  expect(px(box.get('left'))).toBe(0)
  expect(px(box.get('right'))).toBe(0)
  expect(px(box.get('top')) + px(box.get('height'))).toBe(0)
  expect(px(box.get('height'))).toBe(cardBottomPadding)
  expect(SNOWBANK_HEIGHT).toBe(cardBottomPadding)
  expect(box.has('filter'), 'no shadow spilling past the card').toBe(false)
  const shared = css.match(
    /\.snowbank-art,\s*\.snowbank-glow,\s*\.snowbank-sparkle\s*\{([^{}]*)\}/
  )![1]
  expect(shared).toMatch(/bottom:\s*0;/)
  expect(shared).toMatch(new RegExp(`height:\\s*${cardBottomPadding}px`))
  // The clip is the card's own bottom contour: flush with its edges and as tall as its corners,
  // since a box shorter than its radii shrinks them and would let snow past the card's curve.
  const clip = declarations('.snowbank')
  expect(clip.get('overflow')).toBe('hidden')
  expect(clip.get('border-radius')).toBe(`0 0 ${cardRadius}px ${cardRadius}px`)
  expect(SNOWBANK_RADIUS).toBe(cardRadius)
  expect(px(clip.get('left'))).toBe(0)
  expect(px(clip.get('right'))).toBe(0)
  expect(px(clip.get('bottom'))).toBe(0)
  expect(px(clip.get('height'))).toBeGreaterThanOrEqual(cardRadius)
  // Glints and wisps are kept inside the padding too.
  expect(declarations('.snowbank-sparkle').get('overflow')).toBe('hidden')
  // White and ice-blue in both appearances.
  const light = declarations('.composer-holiday')
  const dark = declarations('.dark .composer-holiday')
  for (const theme of [light, dark]) {
    for (const name of ['crest', 'body', 'deep', 'edge', 'highlight']) {
      expect(theme.get(`--holiday-bank-${name}`), name).toBeTruthy()
    }
  }
  expect(light.get('--holiday-bank-crest')).toBe('#ffffff')
  expect(dark.get('--holiday-bank-crest')).toMatch(/^rgba\(24\d, 2[45]\d, 255/)
})

it('keeps the real control row, permission icon included, in the card above the snow', () => {
  const snapshot: SessionOptionDescriptor[] = [
    {
      id: 'permissionMode',
      label: 'Permissions',
      category: 'mode',
      transport: 'agent-session',
      valueSource: 'applied',
      settable: true,
      kind: {
        type: 'select',
        currentValue: 'auto',
        settingsAgent: 'claude',
        choices: [
          { value: 'ask', label: 'Ask for approval' },
          { value: 'auto', label: 'Approve for me' }
        ]
      }
    }
  ]
  const surface: SessionOptionsSurface = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    setOption: async () => ({ snapshot }),
    invokeAction: async () => ({ snapshot })
  }
  const { container } = render(
    <TooltipProvider>
      <NativeChatComposerColumn>
        <NativeChatComposerCard>
          <textarea />
          <NativeChatComposerActions
            attachDisabled={false}
            dictationDisabled
            sendDisabled={false}
            isWorking={false}
            isDictating={false}
            isDictationHoldMode={false}
            onAttach={() => {}}
            onDictationToggle={() => {}}
            onDictationHoldStart={() => {}}
            onDictationHoldEnd={() => {}}
            onSend={() => {}}
            sessionOptionsSurface={surface}
            sessionOptionsSnapshot={snapshot}
            agent="claude"
          />
        </NativeChatComposerCard>
      </NativeChatComposerColumn>
    </TooltipProvider>
  )
  const card = container.querySelector('.native-chat-composer-card')!
  const permission = card.querySelector('[data-composer-control="permissions"] button')
  expect(permission, 'the permission icon beside Attach').not.toBeNull()
  expect(permission!.querySelector('svg.lucide-key-round')).not.toBeNull()
  expect(card.querySelector('[data-composer-control="attach"]')).not.toBeNull()
  // The snow is the card's next sibling, never inside the card or its control row, and the card
  // keeps its bottom padding, which is all the snow covers.
  const holiday = card.nextElementSibling!
  expect(holiday.matches('[data-composer-holiday]')).toBe(true)
  expect(holiday.querySelector('.composer-snowbank')).not.toBeNull()
  expect(card.querySelector('.composer-snowbank, [data-composer-holiday]')).toBeNull()
  expect(card.className).toMatch(/(^|\s)pb-\[9px\](\s|$)/)
})

it('keeps the composer the same with decorations on and off', async () => {
  function shape(root: Element) {
    const field = root.querySelector('[data-composer-field]')!
    const gutter = field.firstElementChild!
    return {
      field: field.className,
      gutter: gutter.className,
      column: gutter.firstElementChild!.className,
      children: Array.from(gutter.firstElementChild!.children, (child) => child.className)
    }
  }
  const { container } = render(<Composer />)
  const holiday = container.querySelector<HTMLElement>('[data-composer-holiday]')!
  expect(holiday.querySelector('.composer-snow')).not.toBeNull()
  // No inline height, padding or background sneaks onto the layer either.
  expect(holiday.style.cssText).toBe('')
  const on = shape(container)
  // The dock keeps its usual spacing: the gutter's pt-2 above the card and pb-[21px] below.
  expect(on.gutter).toContain('pt-2')
  expect(on.gutter).toContain('pb-[21px]')
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Turn off holiday decorations' }))
  })
  expect(holiday.querySelector('.composer-snow')).toBeNull()
  // The switch stays where it was, muted, so it can turn the snow back on.
  expect(screen.getByRole('button', { name: 'Turn on holiday decorations' }).isConnected).toBe(true)
  expect(shape(container)).toEqual(on)
})

it('falls behind the context row across the whole strip under the card', () => {
  const snow = declarations('.composer-snow')
  // Behind the row's text and links, inside a column isolated so it never drops behind the pane.
  expect(snow.get('z-index')).toBe('-1')
  const { container } = render(<Composer />)
  const column =
    container.querySelector('[data-composer-field]')!.firstElementChild!.firstElementChild!
  expect(column.classList.contains('isolate')).toBe(true)
  // From the card's bottom edge, across the full width and into the side gutters.
  expect(snow.get('top')).toBe('0')
  expect(-px(snow.get('left'))).toBeLessThanOrEqual(SIDE_GUTTER)
  expect(-px(snow.get('right'))).toBeLessThanOrEqual(SIDE_GUTTER)
  expect(snow.get('height')).toBe('var(--holiday-strip)')
  // Down to the pane's edge: the dock's bottom margin, plus the context row when there is one.
  expect(px(declarations('.composer-holiday').get('--holiday-strip'))).toBe(DOCK_BOTTOM_MARGIN)
  expect(
    px(declarations('.composer-holiday:has(+ [data-composer-footer])').get('--holiday-strip'))
  ).toBe(CONTEXT_ROW_TOP + CONTEXT_ROW_HEIGHT + DOCK_BOTTOM_MARGIN)
  expect(declarations('.snow-fall').get('overflow')).toBe('hidden')
})

it('keeps falling snow from showing between the letters of the context row', () => {
  // The snow layer under the card, the row's label and icon, and the switch's icon, as measured.
  const boxes: Record<string, DOMRect> = {
    snow: new DOMRect(84, 600, 768, 52),
    icon: new DOMRect(112, 609, 12, 12),
    label: new DOMRect(128, 611, 58, 8),
    toggle: new DOMRect(95, 609, 12, 12)
  }
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const svg = this.tagName.toLowerCase() === 'svg'
    if (this.classList.contains('composer-snow')) {
      return boxes.snow
    }
    if (svg && this.closest('.snowflake-toggle')) {
      return boxes.toggle
    }
    if (this.closest('[data-composer-footer]')) {
      if (svg) {
        return boxes.icon
      }
      if (this.textContent === 'Studio Mac') {
        return boxes.label
      }
    }
    return new DOMRect(0, 0, 0, 0)
  })
  const { container } = render(
    <NativeChatComposerColumn>
      <NativeChatComposerCard>
        <textarea />
      </NativeChatComposerCard>
      <NativeChatComposerFooter>
        <span>
          <svg aria-hidden />
          <span>Studio Mac</span>
        </span>
      </NativeChatComposerFooter>
    </NativeChatComposerColumn>
  )
  const fall = container.querySelector<HTMLElement>('.snow-fall')!
  const mask = fall.style.getPropertyValue('--holiday-row-mask')
  expect(mask).toBe(snowfallMask(boxes.snow, [boxes.icon, boxes.label, boxes.toggle]))
  // The mask joins the snow layer's own fades, and nothing else changes without it.
  const fallRule = declarations('.snow-fall')
  expect(fallRule.get('mask-image')).toContain(
    'var(--holiday-row-mask, linear-gradient(#000, #000))'
  )
  expect(fallRule.get('-webkit-mask-image')).toContain(
    'var(--holiday-row-mask, linear-gradient(#000, #000))'
  )
  expect(fallRule.get('mask-composite')).toBe('intersect')
})

it('puts the switch at the far left of the context row, styled like its icons', () => {
  const toggle = declarations('.snowflake-toggle')
  const left = px(toggle.get('left'))
  // Left of the row's first item, inside the gutter.
  expect(left + px(toggle.get('width'))).toBeLessThan(CONTEXT_ROW_INSET)
  expect(-left).toBeLessThanOrEqual(SIDE_GUTTER)
  // On the row: same top and height as its 22px items.
  expect(px(toggle.get('top'))).toBe(CONTEXT_ROW_TOP)
  expect(px(toggle.get('height'))).toBe(CONTEXT_ROW_HEIGHT)
  // The row's 12px monochrome icon size and muted color while off.
  expect(declarations('.snowflake-toggle svg').get('width')).toBe('12px')
  expect(declarations(".snowflake-toggle[aria-pressed='false']").get('color')).toBe(
    'var(--chat-foreground-faint)'
  )
  // With no context row (Private mode), it keeps to the dock's bottom margin.
  const bare = declarations(
    '.composer-holiday:not(:has(+ [data-composer-footer])) .snowflake-toggle'
  )
  expect(px(bare.get('top')) + px(bare.get('height'))).toBeLessThanOrEqual(DOCK_BOTTOM_MARGIN)
})

it('marks the context row so the strip can reach under it', () => {
  const { container } = render(
    <NativeChatComposerColumn>
      <NativeChatComposerCard>
        <textarea />
      </NativeChatComposerCard>
      <NativeChatComposerFooter>{null}</NativeChatComposerFooter>
    </NativeChatComposerColumn>
  )
  const holiday = container.querySelector('[data-composer-holiday]')!
  expect(holiday.nextElementSibling?.matches('[data-composer-footer]')).toBe(true)
})

it('moves the switch into the tool row and drops the snowfall where no row sits under the card', () => {
  const { container } = render(
    <NativeChatComposerColumn contextRow={false}>
      <NativeChatComposerCard contextRow={false}>
        <ComposerHolidayTool />
      </NativeChatComposerCard>
    </NativeChatComposerColumn>
  )
  const holiday = container.querySelector('[data-composer-holiday]')!
  expect(holiday.hasAttribute('data-composer-holiday-low')).toBe(true)
  expect(holiday.querySelector('.composer-snowbank')).not.toBeNull()
  expect(holiday.querySelector('.composer-snow, .snowflake-toggle')).toBeNull()
  // One switch, and it still turns the decorations off.
  const tool = screen.getByRole('button', { name: 'Turn off holiday decorations' })
  expect(tool.closest('.native-chat-composer-card')).not.toBeNull()
  fireEvent.click(tool)
  expect(useAppStore.getState().settings?.holidayDecorations).toBe('off')
  expect(container.querySelector('.composer-snowbank')).toBeNull()
  expect(screen.getByRole('button', { name: 'Turn on holiday decorations' })).toBe(tool)
})

it('opens a portaled `@` menu right on the composer, with no holiday headroom or roof edge', async () => {
  const COLUMN_TOP = 600
  const ROW = 32
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.matches('[role="listbox"]')) {
      return new DOMRect(0, 0, 500, this.querySelectorAll('[role="option"]').length * ROW + 8)
    }
    if (this.querySelector(':scope > .native-chat-composer-card')) {
      return new DOMRect(100, COLUMN_TOP, 500, 80)
    }
    return new DOMRect(0, 0, 0, 0)
  })
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(500)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this.matches('[role="listbox"]')
      ? this.querySelectorAll('[role="option"]').length * ROW + 8
      : 0
  })
  render(<Composer menu={{ mode: 'mention', query: '', triggerKey: '@:0' }} />)
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  const list = document.querySelector<HTMLElement>('[role="listbox"]')!
  const height = list.querySelectorAll('[role="option"]').length * ROW + 8
  // The list's bottom edge sits the native 4px over the composer stack.
  expect(COLUMN_TOP - (Number.parseFloat(list.style.top) + height)).toBe(4)
  // Nothing holiday-related rides on it or inside it.
  expect(list.parentElement!.querySelector('[data-composer-roof-host], .composer-roof')).toBeNull()
  expect(list.querySelector('.composer-holiday, .snowflake-toggle')).toBeNull()
})
