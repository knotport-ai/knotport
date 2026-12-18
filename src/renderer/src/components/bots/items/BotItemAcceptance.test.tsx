// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { botItemQuestionView } from '../../../../../shared/bots/bot-item-ask'
import { botItemDeliveryAsk } from '../../../../../shared/bots/bot-item-delivery'
import { BotItemEventSchema } from '../../../../../shared/bots/bot-item-schema'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'
import { BotItemEventCard } from './BotItemEventCard'
import { BotItemQuestionCard } from './BotItemOwnerAction'
import { BotItemQuickReplyRows } from './BotItemQuickReplyRows'

// A delivery in the owner's hands: the card says it waits for their acceptance, its replies say what
// each does, and the item's activity tells the owner's acceptance from a bot's own Done.

const bot = makeTestBot()
const item = makeTestBotItem(42)
const at = Date.UTC(2026, 11, 18, 9)

afterEach(cleanup)

function event(data: Record<string, unknown>, actor: Record<string, unknown> = { kind: 'owner' }) {
  return BotItemEventSchema.parse({ id: 'e20', actor, kind: 'status', at, data })
}

function activity(data: Record<string, unknown>, actor?: Record<string, unknown>) {
  const { container, unmount } = render(
    <BotItemEventCard bot={bot} item={item} event={event(data, actor)} />,
    { wrapper: TooltipProvider }
  )
  const text = container.textContent ?? ''
  unmount()
  return text
}

it('shows a delivery as ready for the owner’s acceptance, not merely for verification', () => {
  const question = botItemQuestionView('e15', { ask: botItemDeliveryAsk('Fixed the flaky test.') })
  const delivered = makeTestBotItem(3, { status: 'needs_you', question })
  render(<BotItemQuestionCard title={delivered.title} question={question} />)
  expect(screen.getByText('Ready for your acceptance')).toBeTruthy()
  expect(screen.queryByText('Ready for verification')).toBeNull()
  const tag = document.querySelector('[data-bot-item-question-delivery="true"]')
  expect(tag?.getAttribute('data-bot-item-question-intent')).toBe('verify')
})

it('labels a delivery’s replies by what they do, and sends the reply the owner picks', () => {
  const onPick = vi.fn()
  render(
    <BotItemQuickReplyRows
      question="Accept this delivery?"
      quickReplies={[
        { label: 'Accept', recommended: false, effect: 'accept' },
        { label: 'Request changes', recommended: false, effect: 'request_changes' }
      ]}
      onPick={onPick}
      onOther={() => {}}
      onAnswerInBox={() => {}}
    />
  )
  const accept = document.querySelector<HTMLButtonElement>('[data-reply-effect="accept"]')!
  expect(accept.textContent).toContain('Accept and mark done')
  expect(accept.title).toContain('Closes the item as your acceptance.')
  const changes = document.querySelector<HTMLButtonElement>(
    '[data-reply-effect="request_changes"]'
  )!
  expect(changes.textContent).toContain('Request changes')
  expect(changes.title).toContain('Hands it back to the bot with your notes.')
  fireEvent.click(accept)
  expect(onPick).toHaveBeenCalledWith(
    expect.objectContaining({ label: 'Accept', effect: 'accept' }),
    false
  )
})

it('tells the owner’s acceptance from a bot’s own Done, and says what each leave changed', () => {
  const accepted = activity({ from: 'needs_you', to: 'done', cause: 'accept', delivery: 'e19' })
  expect(accepted).toContain('You')
  expect(accepted).toContain('accepted this and marked it done')
  expect(accepted).not.toContain('marked this done')

  const botActor = { kind: 'bot', botId: bot.id, chatId: 'chat-1' }
  const closed = activity({ from: 'working', to: 'done' }, botActor)
  expect(closed).toContain('marked this done')
  expect(closed).not.toContain('accepted')

  const edited = (fields: Record<string, unknown>, actor?: Record<string, unknown>) => {
    const parsed = BotItemEventSchema.parse({
      id: 'e21',
      actor: actor ?? { kind: 'owner' },
      kind: 'edited',
      at,
      data: { fields }
    })
    const { container, unmount } = render(
      <BotItemEventCard bot={bot} item={item} event={parsed} />,
      { wrapper: TooltipProvider }
    )
    const text = container.textContent ?? ''
    unmount()
    return text
  }
  expect(edited({ autoClose: { from: false, to: true } })).toContain(
    'let the bot close this once its work clears'
  )
  expect(edited({ autoClose: { from: true, to: false } })).toContain(
    'took back letting the bot close this'
  )
  expect(edited({ selfClosing: { from: false, to: true } }, botActor)).toContain(
    'declared this self-closing: nothing to hand over'
  )
  expect(edited({ selfClosing: { from: true, to: false } }, botActor)).toContain(
    'withdrew self-closing'
  )
})
