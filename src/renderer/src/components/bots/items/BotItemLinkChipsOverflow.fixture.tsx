import { defineFixture } from '../../../component-fixtures/component-fixture'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import type { BotItemLinkView } from '../../../../../shared/bots/bot-items'
import { BotItemLinkChips } from './BotItemLinkChips'
import { now, signedIn, store, wait } from './bot-item-link-chips-fixtures'

const OVERFLOW_DEMO_LINKS: BotItemLinkView[] = [
  {
    kind: 'url',
    ref: 'https://github.com/acme/app/issues/115'
  },
  {
    kind: 'pr',
    ref: 'acme/app#116',
    pr: {
      shown: true,
      ref: 'acme/app#116',
      number: 116,
      url: 'https://github.com/acme/app/pull/116',
      state: 'open',
      checks: 'success',
      review: null,
      title: null,
      checkedAt: now
    }
  },
  {
    kind: 'dispatch',
    ref: 'ctx_repro_scroll',
    latest: null,
    title: 'Reproduce chat task link jump and record side-by-side verification',
    state: 'completed',
    host: null,
    startedAt: now - 35 * 60_000,
    settledAt: now - 18 * 60_000,
    report: { subject: 'Recorded reproduction video and verified fix.', body: null },
    pr: null
  },
  {
    kind: 'url',
    ref: 'https://docs.example.com/engineering/scroll-anchor-design-spec'
  },
  {
    kind: 'file',
    ref: 'notes/scroll-anchor-verification-checklist.md'
  },
  {
    kind: 'dispatch',
    ref: 'ctx_audit_regression',
    latest: null,
    title: 'Audit transcript reflow on rapid consecutive messages and verify zero link jump',
    state: 'completed',
    host: null,
    startedAt: now - 62 * 60_000,
    settledAt: now - 45 * 60_000,
    report: { subject: 'Confirmed zero scroll shift across 40 burst messages.', body: null },
    pr: null
  }
]

function mockBotActivity(): () => void {
  const github = signedIn()
  return () => {
    github()
    const runtime = window.api.runtime
    const fallback = runtime.call
    Reflect.set(window.api, 'runtime', {
      ...runtime,
      call: async (request: Parameters<typeof fallback>[0]) =>
        request.method === 'bots.activity'
          ? {
              ok: true,
              result: {
                activity: { workers: [], inProgress: [], completed: [], automations: [], waits: [] }
              }
            }
          : fallback(request)
    })
  }
}

function overflowDemoHeader(): React.JSX.Element {
  return (
    <div className="flex flex-col gap-1 border-b border-border/60 px-3 pt-2 pb-2">
      <div className="text-sm font-semibold leading-[19px] text-foreground">
        <span className="font-normal tabular-nums text-muted-foreground">#68</span> Stabilize chat
        reading position and remove link jump
      </div>
      <div className="text-2xs text-muted-foreground">
        Needs you · Item 68 · Home Chat · Dec 16, 3:36 PM
      </div>
      <div className="pt-0.5">
        <BotItemLinkChips bot={fixtureCos} links={OVERFLOW_DEMO_LINKS} chat="Home Chat" />
      </div>
    </div>
  )
}

/** Single-row linked resources with a truncating trailing chip and right-side "+N" overflow pill. */
export const singleRowOverflowPill = defineFixture({
  width: 480,
  store,
  setup: mockBotActivity(),
  render: () => (
    <div className="bg-[var(--bot-item-surface,var(--sidebar))] pb-6">{overflowDemoHeader()}</div>
  )
})

/** Clicking the right-side "+N" pill opens the borderless glass popover listing overflowing links. */
export const singleRowOverflowPopoverOpen = defineFixture({
  width: 480,
  store,
  setup: mockBotActivity(),
  render: () => (
    <div className="bg-[var(--bot-item-surface,var(--sidebar))] pb-56">{overflowDemoHeader()}</div>
  ),
  interact: async (frame) => {
    const more = frame.querySelector<HTMLButtonElement>('[data-bot-item-links-overflow]')
    if (!more) {
      throw new Error('Missing +N overflow pill')
    }
    more.click()
    await wait(250)
  }
})
