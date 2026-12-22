// @vitest-environment happy-dom
import { render as renderIn } from '@testing-library/react'
import type { ReactElement } from 'react'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { BotItemEventSchema } from '../../../../../shared/bots/bot-item-schema'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'
import { BotItemEventCard } from './BotItemEventCard'

const bot = makeTestBot()
const item = makeTestBotItem(42)
const at = Date.UTC(2024, 6, 11, 13)
const render = (event: ReactElement) => renderIn(event, { wrapper: TooltipProvider })

describe('Bot item status events', () => {
  it.each([
    ['planned', 'Planned'],
    ['working', 'In progress'],
    ['waiting', 'Waiting'],
    ['needs_you', 'Needs you'],
    ['done', 'marked this done'],
    ['canceled', 'canceled this']
  ])('uses the shared %s mark in the rail and inline for saved moves', (to, label) => {
    const shape = `svg[data-bot-item-status="${to}"]`
    for (const actor of [{ kind: 'knotport', why: 'saved system event' }, { kind: 'owner' }]) {
      const event = BotItemEventSchema.parse({ id: 'e17', actor, kind: 'status', at, data: { to } })
      const { container, unmount } = render(
        <BotItemEventCard bot={bot} item={item} event={event} />
      )
      const [rail, body, time] = container.firstElementChild!.children
      const system = actor.kind === 'knotport'
      const glyph = (system ? rail : body).querySelector(shape)?.closest('svg')
      expect(glyph?.getAttribute('aria-hidden')).toBe('true')
      expect((system ? body : rail).querySelector(shape)).toBeNull()
      if (!system) {
        expect(rail.firstElementChild).not.toBeNull()
      }
      expect(body.textContent).toContain(system ? 'Knotport' : 'You')
      expect(body.textContent).toContain(label)
      expect(time.textContent).toBeTruthy()
      unmount()
    }
  })

  it('uses the distinct snooze glyph for a saved system snooze event', () => {
    const event = BotItemEventSchema.parse({
      id: 'e19',
      actor: { kind: 'knotport', why: 'saved system event' },
      kind: 'snoozed',
      at,
      data: {}
    })
    const { container } = render(<BotItemEventCard bot={bot} item={item} event={event} />)
    const [rail, body] = container.firstElementChild!.children
    expect(rail.querySelector('svg[data-bot-item-status="snoozed"]')).not.toBeNull()
    expect(body.textContent).toContain('snoozed this')
  })

  it('retains the text of an unknown saved status without assigning it another glyph', () => {
    const event = BotItemEventSchema.parse({
      id: 'e18',
      actor: { kind: 'owner' },
      kind: 'status',
      at,
      data: { from: 'working', to: 'legacy status' }
    })
    const { container } = render(<BotItemEventCard bot={bot} item={item} event={event} />)
    const body = container.firstElementChild!.children[1]
    expect(body.textContent).toContain('moved this to legacy status')
    expect(body.querySelector('svg')).toBeNull()
  })

  it('names the other item when one replaces another', () => {
    const actor = { kind: 'bot', botId: bot.id, chatId: 'chat' }
    const replaced = BotItemEventSchema.parse({
      id: 'e20',
      actor,
      kind: 'status',
      at,
      data: {
        from: 'needs_you',
        to: 'canceled',
        cause: 'superseded',
        by: { uid: 'i-43', number: 43 }
      }
    })
    const made = BotItemEventSchema.parse({
      id: 'e21',
      actor,
      kind: 'made',
      at,
      data: { title: 'New', supersedes: [{ uid: 'i-40', number: 40 }] }
    })
    const old = render(<BotItemEventCard bot={bot} item={item} event={replaced} />)
    expect(old.container.textContent).toContain('#43')
    expect(old.container.textContent).not.toContain('canceled this')
    old.unmount()
    const { container } = render(<BotItemEventCard bot={bot} item={item} event={made} />)
    expect(container.textContent).toContain('Replaces #40')
  })
})
