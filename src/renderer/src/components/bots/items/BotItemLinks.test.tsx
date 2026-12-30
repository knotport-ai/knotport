// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { drawnText, smartLabel, stubSmartLabels } from '@/components/ui/smart-truncate.test-fixture'
import {
  openTooltips,
  restPointerOn,
  type LabelBox
} from '@/components/ui/text-overflow.test-fixture'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { BotItemLinkView } from '../../../../../shared/bots/bot-items'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import { BotItemLinks } from './BotItemLinks'

vi.mock('../use-bot-activity', () => ({
  useBotActivity: () => ({ workers: [], inProgress: [], completed: [], automations: [], waits: [] })
}))

const PAGE = 'docs.example.com/guides/getting-started/install'
const FILE = 'notes/harbor/2026/quarterly-tide-table-review-final.md'
const TITLE = 'Keep the harbor lights on while the tide table loads'

const LINKS: BotItemLinkView[] = [
  { kind: 'url', ref: `https://${PAGE}` },
  { kind: 'file', ref: FILE },
  {
    kind: 'pr',
    ref: 'example/harbor#204',
    pr: {
      shown: true,
      ref: 'example/harbor#204',
      number: 204,
      url: 'https://github.com/example/harbor/pull/204',
      state: 'open',
      checks: null,
      review: null,
      title: TITLE,
      checkedAt: 1_700_000_000_000
    }
  }
]

let box: LabelBox

beforeEach(() => {
  vi.useFakeTimers()
  box = { width: 28 * 7, lines: 1 }
  stubSmartLabels(box)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function hover(name: RegExp): void {
  const row = (): HTMLElement => {
    const line = screen.getByRole('button', { name }).parentElement
    if (!line) {
      throw new Error('The row has no line around it')
    }
    return line
  }
  restPointerOn(row)
  act(() => {
    vi.advanceTimersByTime(400)
  })
}

function renderRows(): void {
  render(
    <TooltipProvider>
      <BotItemLinks bot={fixtureCos} links={LINKS} chat="Home" />
    </TooltipProvider>
  )
}

describe('BotItemLinks', () => {
  it('keeps the page of a web link and the end of a file name in sight', () => {
    renderRows()
    expect(drawnText(smartLabel(PAGE))).toBe('docs.example.com/…/install')
    expect(drawnText(smartLabel('quarterly-tide-table-review-final.md'))).toBe(
      'quarterly-tid…eview-final.md'
    )
  })

  it('fades a long pull request title and keeps its number whole', () => {
    renderRows()
    const title = screen.getByText(TITLE, { selector: '[data-slot="fade-text"]' })
    expect(title.dataset.overflow).toBe('true')
    expect(screen.getByText('#204').className).toContain('shrink-0')
  })

  it.each([
    ['a web link', /install/, PAGE],
    ['a file', /quarterly/, FILE],
    ['a pull request', /harbor lights/, `${TITLE} · Open · example/harbor`]
  ])('says the whole of %s on hover while it is cut short', (_kind, name, expected) => {
    renderRows()
    hover(name)
    expect(openTooltips().map((tip) => tip.text)).toEqual([expected])
  })

  it.each([
    ['a web link', /install/, 'docs.example.com'],
    ['a pull request', /harbor lights/, 'Open · example/harbor']
  ])('says only what the row leaves out of %s while it fits', (_kind, name, expected) => {
    box.width = 900
    renderRows()
    hover(name)
    expect(openTooltips().map((tip) => tip.text)).toEqual([expected])
  })
})
