// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { botItemQuestionView } from '../../../../../shared/bots/bot-item-ask'
import { botItemDeliveryAsk } from '../../../../../shared/bots/bot-item-delivery'
import { BotItemEventSchema } from '../../../../../shared/bots/bot-item-schema'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'
import type { BotItemEvent } from '../../../../../shared/bots/bot-items'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import { BotDecisionLabel } from './BotDecision'
import { BotItemActivityList } from './BotItemActivityList'
import { BotItemDeliveryMark, BotItemDeliveryTrail } from './BotItemDeliveryMark'
import { BotItemEventCard } from './BotItemEventCard'
import { BotItemQuestionCard } from './BotItemOwnerAction'

// A delivery's revision as the owner sees it: a quiet mark ("Local only · v2") beside the delivery, the
// item's trail ("v1 Changes requested → v2 Accepted"), and the revision their move named in Activity.

const bot = makeTestBot()
const item = makeTestBotItem(42)
const at = Date.UTC(2026, 11, 18, 9)

afterEach(cleanup)

function activity(kind: string, data: Record<string, unknown>, actor: Record<string, unknown>) {
  const event = BotItemEventSchema.parse({ id: 'e20', actor, kind, at, data })
  const { container } = render(<BotItemEventCard bot={bot} item={item} event={event} />, {
    wrapper: TooltipProvider
  })
  return container
}

it('marks a delivery quietly: unpushed work in the warning tone, no badge or border', () => {
  const { container } = render(
    <BotItemDeliveryMark
      revision={{ rev: 2, maturity: 'local-only', branch: 'fix/flaky', commit: 'abc1234' }}
    />
  )
  const mark = container.querySelector<HTMLElement>('[data-bot-item-delivery-rev="2"]')!
  expect(mark.textContent).toBe('Local only · v2')
  expect(mark.getAttribute('data-bot-item-delivery-maturity')).toBe('local-only')
  expect(mark.title).toBe('fix/flaky @ abc1234')
  expect(mark.className).toContain('text-status-warning-text')
  expect(mark.className).not.toMatch(/\bborder\b|rounded-(md|lg|full)\b/)
  expect(mark.querySelector('.bg-status-dot-warning')).not.toBeNull()
  cleanup()
  const plain = render(<BotItemDeliveryMark revision={{ rev: 1, maturity: 'none' }} />).container
  expect(plain.textContent).toBe('v1')
  expect(plain.querySelector('[aria-hidden]')).toBeNull()
  expect(plain.firstElementChild!.className).toContain('text-muted-foreground')
})

it('draws the revision trail oldest first, ending on how far the newest got', () => {
  const { container } = render(
    <BotItemDeliveryTrail
      deliveries={[
        {
          rev: 1,
          deliveryId: 'e4',
          deliveredAt: at,
          outcome: 'changes-requested',
          decision: 'request_changes'
        },
        { rev: 2, deliveryId: 'e9', deliveredAt: at, maturity: 'merged', outcome: 'accepted' }
      ]}
    />
  )
  const trail = container.querySelector('[data-bot-item-delivery-trail]')!
  expect(trail.getAttribute('aria-label')).toBe('Deliveries')
  expect(trail.textContent).toBe('v1 Changes requested→v2 Accepted·Merged')
  expect(
    [...trail.querySelectorAll('[data-bot-item-delivery-outcome]')].map((node) =>
      node.getAttribute('data-bot-item-delivery-outcome')
    )
  ).toEqual(['changes-requested', 'accepted'])
  expect(trail.querySelector('.bg-status-dot-success')).not.toBeNull()
  cleanup()
  expect(render(<BotItemDeliveryTrail deliveries={[]} />).container.innerHTML).toBe('')
})

it('shows the waiting delivery’s revision on its card and on the chat’s Needs you label', () => {
  const question = botItemQuestionView('e15', {
    ask: botItemDeliveryAsk('Fixed the flaky test.'),
    revision: { rev: 2, maturity: 'pushed' }
  })
  expect(question.revision).toEqual({ rev: 2, maturity: 'pushed' })
  const card = render(<BotItemQuestionCard title="Fix the flaky test" question={question} />)
  expect(card.container.querySelector('[data-bot-item-delivery-rev="2"]')?.textContent).toBe(
    'Pushed · v2'
  )
  cleanup()
  const label = render(
    <BotDecisionLabel status="needs_you" intent="verify" delivery revision={{ rev: 3 }} />
  )
  expect(label.container.querySelector('[data-bot-item-delivery-rev="3"]')?.textContent).toBe('v3')
  cleanup()
  // A delivery from before revisions shows none.
  const older = botItemQuestionView('e15', { ask: botItemDeliveryAsk('Fixed.') })
  expect(older).not.toHaveProperty('revision')
  const plain = render(<BotItemQuestionCard title="Fix the flaky test" question={older} />)
  expect(plain.container.querySelector('[data-bot-item-delivery-rev]')).toBeNull()
})

it('keeps each delivery’s revision in Activity, and names the revision the owner decided', () => {
  const delivery = (id: string, rev: number, maturity: string): BotItemEvent =>
    BotItemEventSchema.parse({
      id,
      kind: 'commented',
      actor: { kind: 'bot', botId: fixtureCos.id, chatId: 'chat' },
      at,
      data: {
        text: 'Fixed the flaky test.',
        ask: botItemDeliveryAsk('Fixed the flaky test.'),
        revision: { rev, maturity }
      }
    })
  const waiting = makeTestBotItem(42, {
    status: 'needs_you',
    question: { eventId: 'e9', text: 'Accept this delivery?' }
  })
  const { container } = render(
    <BotItemActivityList
      bot={fixtureCos}
      item={waiting}
      events={[delivery('e4', 1, 'local-only'), delivery('e9', 2, 'merged')]}
    />,
    { wrapper: TooltipProvider }
  )
  // The decided v1 keeps its mark; the waiting v2 shows its own beside "Ready for your acceptance".
  expect(container.querySelector('[data-bot-item-delivery-rev="1"]')?.textContent).toBe(
    'Local only · v1'
  )
  expect(container.querySelector('[data-bot-item-delivery-rev="2"]')?.textContent).toBe(
    'Merged · v2'
  )
  cleanup()
  const accepted = activity(
    'status',
    { from: 'needs_you', to: 'done', cause: 'accept', delivery: 'e19', rev: 2 },
    { kind: 'owner' }
  ).textContent
  expect(accepted).toContain('accepted v2 and marked it done')
  cleanup()
  const sentBack = activity(
    'status',
    { from: 'needs_you', to: 'working', effect: 'request_changes', delivery: 'e19', rev: 1 },
    { kind: 'owner' }
  ).textContent
  expect(sentBack).toContain('requested changes on v1')
})
