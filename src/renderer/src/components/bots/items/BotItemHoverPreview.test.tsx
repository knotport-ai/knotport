// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import type { BotItem, BotItemEvent, BotItemLinkView } from '../../../../../shared/bots/bot-items'
import { contrastRatio, hexToRgb, mix, type Rgba } from '../../../../../shared/color/rgba-contrast'
import { BotItemRow } from './BotItemRow'
import {
  BOT_ITEM_PEEK_PILLS,
  botItemPeekLatestComment,
  botItemPeekPills,
  isRichBotItemPreview
} from './bot-item-hover-tier'
import { resetDecisionWrites } from './decision-writes'
import { specialistBot as bot } from './shared-task.test-fixture'
import * as read from './use-bot-items'

const NOW = 100 * 24 * 60 * 60_000
const MINUTE = 60_000

const worker: Extract<BotItemLinkView, { kind: 'dispatch' }> = {
  kind: 'dispatch',
  ref: 'ctx_peek_worker',
  latest: null,
  title: 'Reproduce the reply card cut',
  state: 'working',
  host: null,
  startedAt: NOW - 9 * MINUTE,
  settledAt: null,
  report: { subject: 'Reproduced at 1280px; comparing with main.', body: null },
  pr: {
    shown: true,
    ref: 'org/repo#205',
    number: 205,
    url: 'https://github.com/org/repo/pull/205',
    state: 'draft',
    checks: null,
    review: null,
    checkedAt: NOW,
    worktreeId: null
  }
}
const issue: BotItemLinkView = {
  kind: 'url',
  ref: 'https://github.com/org/repo/issues/107',
  issue: { title: 'Reply card cut in narrow windows', state: 'open' }
}
const issueNumbered = (number: number): BotItemLinkView => ({
  kind: 'url',
  ref: `https://github.com/org/repo/issues/${number}`
})

const simple = makeTestBotItem(81, {
  uid: 'uid-peek-simple',
  title: 'A design proposal for the six buttons at the top right of the chat, which the row cuts',
  status: 'done',
  closedAt: NOW - 120 * MINUTE,
  lastActivityAt: NOW - 120 * MINUTE
})
const rich = makeTestBotItem(84, {
  uid: 'uid-peek-rich',
  title: 'Reproduce the reply card cut in narrow windows',
  status: 'working',
  lastActivityAt: NOW - 9 * MINUTE,
  links: [issue, worker]
})

afterEach(() => {
  cleanup()
  resetDecisionWrites()
  vi.restoreAllMocks()
})

function renderRow(item: BotItem): HTMLButtonElement {
  render(
    <TooltipProvider>
      <BotItemRow
        item={item}
        bot={bot}
        stale={false}
        snoozing={{ snooze: () => {}, pick: () => {}, dialog: null }}
        unseen={false}
        selected={false}
        selecting={false}
        now={NOW}
        onSelect={() => {}}
        onAction={() => {}}
      />
    </TooltipProvider>
  )
  return document.querySelector<HTMLButtonElement>('[data-bot-item-open]')!
}

/** Points at the row and waits out its open delay; the open card. */
async function hover(row: HTMLElement): Promise<HTMLElement> {
  fireEvent.pointerEnter(row, { pointerType: 'mouse' })
  return waitFor(
    () => {
      const card = document.querySelector<HTMLElement>('[data-slot="hover-card-content"]')
      expect(card).toBeTruthy()
      return card!
    },
    { timeout: 2_000 }
  )
}

/** Nothing in the card above the 13px title step, and no edge on the card or its pills (a spinner
 *  glyph draws itself with one). */
function expectFloatingScale(card: HTMLElement, chips: readonly HTMLElement[] = []): void {
  for (const node of [card, ...card.querySelectorAll('*')]) {
    expect(node.getAttribute('class') ?? '').not.toMatch(
      /text-\[(?:1[4-9]|[2-9]\d)px\]|\btext-(?:base|lg|[2-9]?xl)\b/
    )
  }
  for (const surface of [card, ...card.querySelectorAll('[data-bot-item-peek-pill]'), ...chips]) {
    expect(surface.className).not.toMatch(/(?:^|\s)(?:border|ring|outline)(?:-\d+)?(?:\s|$)/)
  }
}

describe('isRichBotItemPreview', () => {
  it.each<[string, BotItemLinkView[]]>([
    ['no links', []],
    ['a file', [{ kind: 'file', ref: '/tmp/notes.md' }]],
    ['a web page', [{ kind: 'url', ref: 'https://example.com/spec' }]],
    ['a GitHub repo page', [{ kind: 'url', ref: 'https://github.com/org/repo' }]]
  ])('keeps an item with %s on the title tip', (_, links) => {
    expect(isRichBotItemPreview(makeTestBotItem(1, { links }))).toBe(false)
  })

  it.each<[string, BotItemLinkView[]]>([
    ['a worker', [{ ...worker, pr: null, report: null }]],
    ['a PR', [{ kind: 'pr', ref: 'org/repo#9', pr: null }]],
    ['a GitHub issue', [issueNumbered(3)]],
    ['a GitHub PR by URL', [{ kind: 'url', ref: 'https://github.com/org/repo/pull/4' }]]
  ])('peeks at an item linking %s', (_, links) => {
    expect(isRichBotItemPreview(makeTestBotItem(1, { links }))).toBe(true)
  })

  it('reads only what the list carries: what the item read adds never changes the tier', () => {
    const read = makeTestBotItem(1, {
      description: 'Long notes',
      doneMeans: 'Both lines fit at 1280px',
      closeNote: 'Shipped'
    })
    expect(isRichBotItemPreview(read)).toBe(false)
  })
})

describe('botItemPeekPills', () => {
  it('orders issues, then PRs, then workers, with a worker PR as its own pill', () => {
    const { pills, more } = botItemPeekPills([worker, issue])
    expect(pills.map((pill) => (pill.kind === 'worker' ? 'worker' : pill.type))).toEqual([
      'issue',
      'pr',
      'worker'
    ])
    expect(more).toBe(0)
  })

  it('counts the pills past the cap', () => {
    const links = Array.from({ length: BOT_ITEM_PEEK_PILLS + 2 }, (_, i) => issueNumbered(i + 1))
    const { pills, more } = botItemPeekPills(links)
    expect(pills).toHaveLength(BOT_ITEM_PEEK_PILLS)
    expect(more).toBe(2)
  })
})

const comment = (id: string, at: number, text: string, by: 'bot' | 'owner'): BotItemEvent => ({
  id,
  kind: 'commented',
  actor: by === 'bot' ? { kind: 'bot', botId: bot.id, chatId: 'chat-home' } : { kind: 'owner' },
  data: { text },
  at
})

describe('botItemPeekLatestComment', () => {
  it('takes the bot’s newest comment, never the owner’s', () => {
    const events = [
      comment('e1', 1, 'Started on it.', 'bot'),
      comment('e3', 3, 'Any news?', 'owner'),
      comment('e2', 2, 'Reproduced at 1280px.', 'bot')
    ]
    expect(botItemPeekLatestComment(events)).toBe('Reproduced at 1280px.')
    expect(botItemPeekLatestComment([comment('e4', 4, 'Thanks', 'owner')])).toBeNull()
  })
})

describe('Bot item row hover', () => {
  it('shows a simple item’s whole title as a 12px tip, with no read and no native title', async () => {
    const show = vi.spyOn(read, 'showBotItem')
    const row = renderRow(simple)
    expect(row.getAttribute('title')).toBeNull()
    const card = await hover(row)
    expect(card.querySelector('[data-bot-item-title-tip]')?.textContent).toBe(simple.title)
    expect(card.className).toContain('knotport-popover-glass')
    expect(card.className).toContain('text-xs')
    expect(card.className).toContain('leading-[17px]')
    expect(card.className).toContain('rounded-lg')
    expect(card.className).toContain('px-2.5')
    expect(card.querySelector('[data-bot-item-peek]')).toBeNull()
    expectFloatingScale(card)
    // The tip has all it needs; reading the item would only cost a host call per hover.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(show).not.toHaveBeenCalled()
  })

  it('peeks at a rich item: 13px title, 12px status line, pills and its worker report', async () => {
    const show = vi.spyOn(read, 'showBotItem').mockResolvedValue({ item: rich, events: [] })
    const card = await hover(renderRow(rich))
    const peek = card.querySelector<HTMLElement>('[data-bot-item-peek]')!
    expect(peek).toBeTruthy()
    expect(card.className).toContain('bg-surface-peek')
    expect(card.className).not.toContain('bg-popover')
    expect(card.className).toContain('max-w-[min(360px,')
    expect(card.className).not.toContain('knotport-popover-glass')
    const title = peek.querySelector<HTMLElement>(':scope > p')!
    expect(title.className).toContain('text-sm')
    expect(title.className).toContain('font-medium')
    expect(title.textContent).toBe(`#84${rich.title}`)
    const meta = peek.querySelector<HTMLElement>('[data-bot-item-peek-meta]')!
    expect(meta.className).toContain('text-xs')
    expect(meta.textContent).toBe('In progress · Home Chat · 9m')
    const pills = [...peek.querySelectorAll<HTMLElement>('[data-bot-item-peek-pill]')]
    expect(pills.map((pill) => pill.textContent)).toEqual([
      'Issue #107',
      'PR #205Draft',
      'Worker running'
    ])
    for (const pill of pills) {
      expect(pill.className).toContain('bg-surface-peek-chip')
      expect(pill.className).toContain('text-xs')
    }
    const progress = peek.querySelector<HTMLElement>('[data-bot-item-peek-progress]')!
    expect(progress.textContent).toBe(worker.report!.subject)
    expect(progress.className).toContain('text-xs')
    expect(progress.className).toContain('line-clamp-2')
    expectFloatingScale(card)
    await waitFor(() => expect(show).toHaveBeenCalled())
  })

  it('adds what done means once the item read lands, staying a peek', async () => {
    const listed = makeTestBotItem(85, {
      uid: 'uid-peek-done-means',
      status: 'working',
      lastActivityAt: NOW - 26 * MINUTE,
      links: [issue]
    })
    vi.spyOn(read, 'showBotItem').mockResolvedValue({
      item: { ...listed, doneMeans: 'Both lines of the reply card fit at 1280px.' },
      events: []
    })
    const card = await hover(renderRow(listed))
    expect(card.querySelector('[data-bot-item-peek]')).toBeTruthy()
    await waitFor(() =>
      expect(card.querySelector('[data-bot-item-peek-progress]')?.textContent).toBe(
        'Both lines of the reply card fit at 1280px.'
      )
    )
    expect(card.querySelector('[data-bot-item-title-tip]')).toBeNull()
  })

  it('shows the bot’s newest comment as progress once the read lands', async () => {
    const listed = makeTestBotItem(87, {
      uid: 'uid-peek-comment',
      status: 'working',
      lastActivityAt: NOW - 3 * MINUTE,
      links: [{ ...worker, report: null }]
    })
    vi.spyOn(read, 'showBotItem').mockResolvedValue({
      item: { ...listed, doneMeans: 'Both lines fit.' },
      events: [comment('e87', NOW - 3 * MINUTE, 'Compared with main; the clamp moved.', 'bot')]
    })
    const card = await hover(renderRow(listed))
    await waitFor(() =>
      expect(card.querySelector('[data-bot-item-peek-progress]')?.textContent).toBe(
        'Compared with main; the clamp moved.'
      )
    )
  })

  it('keeps a needs-you item’s question card, on the 13px title and 12px summary steps', async () => {
    const question = {
      eventId: 'e-peek-ask',
      intent: 'decision' as const,
      text: 'Ship the adaptive hover?',
      gist: 'Every gate passed.',
      decisions: [
        {
          question: 'Ship the adaptive hover?',
          replies: [
            { label: 'Ship it', recommended: true },
            { label: 'Hold', recommended: false }
          ]
        }
      ]
    }
    const asking = makeTestBotItem(86, {
      uid: 'uid-peek-ask',
      title: 'Settle the floating type scale',
      status: 'needs_you',
      question,
      lastActivityAt: NOW - 4 * MINUTE
    })
    vi.spyOn(read, 'showBotItem').mockResolvedValue({ item: asking, events: [] })
    const card = await hover(renderRow(asking))
    expect(card.className).toContain('bg-surface-peek')
    const title = await within(card).findByText(asking.title)
    expect(title.className).toContain('text-sm')
    expect(title.className).toContain('font-medium')
    expect(within(card).getByText(question.gist).className).toContain('text-xs')
    // Its quick replies are chips one tone above the card, like the progress peek's pills.
    const chips = ['Ship it', 'Hold'].map((label) => within(card).getByText(label))
    for (const chip of chips) {
      expect(chip.className).toContain('bg-surface-peek-chip')
    }
    expectFloatingScale(card, chips)
  })
})

describe('the peek surface', () => {
  const css = readFileSync('src/renderer/src/assets/main.css', 'utf8')
  /** A token's declarations in main.css, light first. */
  const declared = (token: string): string[] =>
    [...css.matchAll(new RegExp(`^  --${token}: ([^;]+);`, 'gm'))].map((match) => match[1])
  /** A palette token's dark hex: the second one main.css declares. */
  const dark = (token: string): Rgba =>
    hexToRgb(declared(token).filter((value) => value.startsWith('#'))[1])
  /** The share of ink a `color-mix(in srgb, var(--popover-foreground) N%, var(--onto))` adds. */
  const inkShare = (value: string, onto: string): number => {
    const match = value.match(
      new RegExp(
        `^color-mix\\(in srgb, var\\(--popover-foreground\\) ([\\d.]+)%, var\\(--${onto}\\)\\)$`
      )
    )
    expect(match, value).toBeTruthy()
    return Number(match?.[1])
  }

  it('keeps light on the plain popover, its chips on muted', () => {
    expect(declared('surface-peek')[0]).toBe('var(--popover)')
    expect(declared('surface-peek-chip')[0]).toBe('var(--muted)')
  })

  it('lifts dark a quiet step off the chat, its chips a step off it, all text still readable', () => {
    const [, surfaceMix] = declared('surface-peek')
    const [, chipMix] = declared('surface-peek-chip')
    const canvas = dark('popover')
    const ink = dark('popover-foreground')
    const surface = mix(ink, canvas, inkShare(surfaceMix, 'popover'))
    const chip = mix(ink, surface, inkShare(chipMix, 'surface-peek'))
    // Set apart from the chat's own tone, yet quieter than the glass of menus and popovers.
    expect(contrastRatio(surface, canvas)).toBeGreaterThanOrEqual(1.1)
    expect(contrastRatio(surface, canvas)).toBeLessThan(
      contrastRatio(dark('floating-surface'), canvas)
    )
    // Chips stand off the lifted card at least as far as muted chips stood off the flat one.
    expect(contrastRatio(chip, surface)).toBeGreaterThanOrEqual(
      contrastRatio(dark('muted'), canvas)
    )
    const quiet = dark('muted-foreground')
    expect(contrastRatio(quiet, surface)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(quiet, chip)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(ink, chip)).toBeGreaterThanOrEqual(7)
  })

  it('keeps the same tone with visual effects reduced', () => {
    const reduced = css.match(/^:root\[data-reduce-effects\] \{([^}]*)\}/m)
    expect(reduced).toBeTruthy()
    // It swaps the glass for the popover, but declares neither the popover nor the peek.
    expect(reduced?.[1]).not.toMatch(/^\s*--(?:surface-peek|popover)[\w-]*:/m)
  })
})
