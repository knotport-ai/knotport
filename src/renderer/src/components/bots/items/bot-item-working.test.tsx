// @vitest-environment happy-dom
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import type { BotItem, BotItemEvent } from '../../../../../shared/bots/bot-items'
import { botItemShowsWorking } from '../../../../../shared/bots/bot-item-working'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import { BotItemActivityList } from './BotItemActivityList'
import { BotItemWorkingRow } from './BotItemWorkingRow'
import { useBotItemPendingComments } from './use-bot-item-pending-comments'
import { rereadBotItemView, useBotItemView } from './use-bot-item-view'

const host = vi.hoisted(() => ({
  showBotItem: vi.fn(),
  commentOnBotItem: vi.fn()
}))
vi.mock('./use-bot-items', () => ({
  showBotItem: host.showBotItem,
  commentOnBotItem: host.commentOnBotItem
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
vi.mock('../bot-host-capability', () => ({ botHostTakes: () => true }))
vi.mock('../bot-presentation', () => ({ botErrorMessage: (error: unknown) => String(error) }))

const bot = { id: fixtureCos.id, hostId: 'local' } as const
const OWNER = { kind: 'owner' } as const
const AGENT = { kind: 'bot', botId: fixtureCos.id, chatId: 'chat-home' } as const

// The item as its host has it now; a read returns it.
const hosted = new Map<string, { item: BotItem; events: BotItemEvent[] }>()
let answer: { accept: (eventId: string) => void; refuse: () => void } | null = null

function hostHas(uid: string, item: Partial<BotItem>, events: BotItemEvent[]): void {
  hosted.set(uid, {
    item: makeTestBotItem(1, { uid, owner: { botId: fixtureCos.id, name: null }, ...item }),
    events
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  hosted.clear()
  answer = null
  host.showBotItem.mockImplementation(async (_bot: unknown, uid: string) => hosted.get(uid)!)
  host.commentOnBotItem.mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        answer = {
          accept: (eventId) => resolve({ eventId }),
          refuse: () => reject(Object.assign(new Error('unavailable'), { code: 'unavailable' }))
        }
      })
  )
})
afterEach(cleanup)

// The item's view, its sent comments and whether it ends on the bot working, as BotItemBody reads them.
function openItem(uid: string, wakes = true) {
  return renderHook(() => {
    const view = useBotItemView(bot, uid)
    const pending = useBotItemPendingComments(bot, uid, view.events)
    const working =
      view.item !== null &&
      botItemShowsWorking({
        item: view.item,
        events: view.events,
        sending: pending.shown.some((entry) => !entry.failed),
        wakes
      })
    return { view, pending, working }
  })
}

it('shows the bot on it from Send, through the host saying so, until its answer', async () => {
  const uid = 'answered'
  hostHas(uid, {}, [])
  const open = openItem(uid)
  await waitFor(() => expect(open.result.current.view.eventsRead).toBe(true))
  expect(open.result.current.working).toBe(false)

  act(() => open.result.current.pending.send('Also publish the notes', [], null))
  expect(open.result.current.working).toBe(true)
  await waitFor(() => expect(host.commentOnBotItem).toHaveBeenCalledTimes(1))

  // The host stores the comment and says the bot is on it; the comment leaves the pending store.
  const comment: BotItemEvent = {
    id: 'e11',
    kind: 'commented',
    actor: OWNER,
    data: { text: 'Also publish the notes' },
    at: 2
  }
  hostHas(uid, { handling: { since: 2, eventId: 'e11' } }, [comment])
  await act(async () => answer!.accept('e11'))
  act(() => rereadBotItemView(bot, uid))
  await waitFor(() => expect(open.result.current.pending.shown).toEqual([]))
  expect(open.result.current.working).toBe(true)

  // The bot answers; the read shows the answer before the host's next read drops the mark.
  const reply: BotItemEvent = {
    id: 'e12',
    kind: 'commented',
    actor: AGENT,
    data: { text: 'Done.' },
    at: 3
  }
  hostHas(uid, { handling: { since: 2, eventId: 'e11' } }, [comment, reply])
  act(() => rereadBotItemView(bot, uid))
  await waitFor(() => expect(open.result.current.working).toBe(false))
})

it('stops showing it when the host refuses the comment', async () => {
  const uid = 'refused'
  hostHas(uid, {}, [])
  const open = openItem(uid)
  await waitFor(() => expect(open.result.current.view.eventsRead).toBe(true))
  act(() => open.result.current.pending.send('Ship it', [], null))
  expect(open.result.current.working).toBe(true)
  await waitFor(() => expect(host.commentOnBotItem).toHaveBeenCalledTimes(1))
  await act(async () => answer!.refuse())
  await waitFor(() => expect(open.result.current.pending.shown[0]?.failed).toBe(true))
  expect(open.result.current.working).toBe(false)
})

it('stops showing it when the turn ends silently and the host drops its mark', async () => {
  const uid = 'silent'
  const comment: BotItemEvent = {
    id: 'e11',
    kind: 'commented',
    actor: OWNER,
    data: { text: 'Hi' },
    at: 2
  }
  hostHas(uid, { handling: { since: 2, eventId: 'e11' } }, [comment])
  const open = openItem(uid)
  await waitFor(() => expect(open.result.current.working).toBe(true))
  hostHas(uid, {}, [comment])
  act(() => rereadBotItemView(bot, uid))
  await waitFor(() => expect(open.result.current.working).toBe(false))
})

it('never shows it where the comment wakes no bot', async () => {
  const uid = 'paused'
  hostHas(uid, {}, [])
  const open = openItem(uid, false)
  await waitFor(() => expect(open.result.current.view.eventsRead).toBe(true))
  act(() => open.result.current.pending.send('Wake up', [], null))
  expect(open.result.current.pending.shown).toHaveLength(1)
  expect(open.result.current.working).toBe(false)
})

it('ends the Activity on the bot working, read out politely', () => {
  render(
    <TooltipProvider>
      <BotItemActivityList
        bot={fixtureCos}
        item={makeTestBotItem(1, { owner: { botId: fixtureCos.id, name: fixtureCos.name } })}
        events={[{ id: 'e1', kind: 'commented', actor: OWNER, data: { text: 'Any news?' }, at: 1 }]}
        footer={<BotItemWorkingRow bot={fixtureCos} />}
      />
    </TooltipProvider>
  )
  const status = screen.getByRole('status')
  expect(status.getAttribute('aria-live')).toBe('polite')
  expect(status.textContent).toContain('Working on this…')
  // Its text shimmers only where motion is welcome: the shimmer utility stands still under reduced motion.
  expect(status.querySelector('.shimmer')).not.toBeNull()
  const rail = status.closest('[data-item-activity-working]')
  expect(rail?.compareDocumentPosition(screen.getByText('Any news?'))).toBe(
    Node.DOCUMENT_POSITION_PRECEDING
  )
})
