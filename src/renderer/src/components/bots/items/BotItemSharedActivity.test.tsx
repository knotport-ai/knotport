// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import * as rpc from '@/runtime/rpc/calls/runtime-rpc-call'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import type { BotItemEvent } from '../../../../../shared/bots/bot-items'
import { botFaceSrc } from '../bot-avatar-image'
import { BotItemDirectory } from './BotItemActivityCard'
import { BotItemActivityList } from './BotItemActivityList'
import { useBotItemSharedActivity } from './BotItemSharedActivity'
import { useBotItemQuestionSteps } from './use-bot-item-question-steps'
import { coordinatorBot, makeSharedView, specialistBot } from './shared-task.test-fixture'
import { resetSharedTaskRequestsStore } from './shared-task-requests-store'

const item = makeTestBotItem(42, { uid: 'uid-mirror' })
const at = makeSharedView().question!.askedAt
const events: BotItemEvent[] = [
  {
    id: 'e1',
    kind: 'commented',
    actor: { kind: 'owner' },
    data: { text: 'Earlier message' },
    at: at - 1
  },
  {
    id: 'e2',
    kind: 'commented',
    actor: { kind: 'owner' },
    data: { text: 'Latest message' },
    at: at + 2400000
  },
  {
    id: 'e3',
    kind: 'status',
    actor: { kind: 'owner' },
    data: { from: 'needs_you', to: 'working' },
    at: at + 2400000
  }
]

function Activity() {
  const { links, questions } = useBotItemSharedActivity(coordinatorBot, item)
  return (
    <TooltipProvider>
      {links}
      <BotItemActivityList bot={coordinatorBot} item={item} events={events} mirrored={questions} />
    </TooltipProvider>
  )
}

function order() {
  return Array.from(document.querySelectorAll('[data-bot-item-activity-slot]'), (row) =>
    row.getAttribute('data-bot-item-activity-slot')
  )
}

afterEach(() => {
  cleanup()
  resetSharedTaskRequestsStore()
  vi.restoreAllMocks()
})

it('moves a mirrored question from the answer area back to its original time, keeping host ties stable', async () => {
  const open = makeSharedView()
  const closed = makeSharedView({ waiting: false, answered: true, answerText: 'Approve push' })
  const outgoing = {
    ...open,
    id: 'outgoing',
    origin: open.mirror,
    mirror: { ...open.origin, uid: 'other', number: 22 }
  }
  const call = vi
    .spyOn(rpc, 'callRuntimeRpc')
    .mockResolvedValueOnce({ tasks: [outgoing, open], approvals: [] })
    .mockResolvedValueOnce({ status: 'answered' })
    .mockResolvedValue({ tasks: [outgoing, closed], approvals: [] })
  render(<Activity />)
  const option = await screen.findByRole('button', { name: 'Approve push' })
  const shared = 'mirrored:uid-origin:101'
  expect(order()).toEqual(['e1', 'e2', 'e3', shared])
  expect(screen.getByText(/Mirrored in/).closest('[data-bot-item-activity-slot]')).toBeNull()
  expect(screen.getByPlaceholderText('Your answer…')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Send answer' })).toHaveProperty('disabled', true)
  fireEvent.click(option)
  await screen.findByText('Approve push', { selector: 'p' })
  expect(call).toHaveBeenCalledWith(expect.anything(), 'bots.items.owner.answerSharedQuestion', {
    itemUid: open.origin.uid,
    event: 101,
    line: 0,
    option: 0
  })
  expect(order()).toEqual(['e1', shared, 'e2', 'e3'])
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Approve push' })).toBeNull()
})

it.each([true, false])(
  'renders the stored attachment and the origin face with a warm catalog = %s',
  async (warm) => {
    const view = makeSharedView({ waiting: warm, answered: !warm })
    view.origin.avatar = 'face:cachedface'
    const path =
      '/test/Example Files/agent-session-attachments/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/Icons.zip'
    view.question!.context = `Review the icon set.\n@"${path}"`
    vi.spyOn(rpc, 'callRuntimeRpc').mockResolvedValue({ tasks: [view], approvals: [] })
    const peer = { ...specialistBot, avatar: 'face:actualface' }
    render(
      <BotItemDirectory value={new Map(warm ? [[peer.id, peer]] : [])}>
        <Activity />
      </BotItemDirectory>
    )
    const chip = await screen.findByRole('link', { name: 'Icons.zip' })
    expect(chip.getAttribute('title')).toBe('Icons.zip')
    expect(document.body.textContent).not.toContain('agent-session-attachments')
    expect(screen.getByText('Review the icon set.')).toBeTruthy()
    const card = chip.closest('[data-item-activity-card]')
    expect(card?.querySelector('img')?.getAttribute('src')).toBe(
      botFaceSrc(warm ? 'actualface' : 'cachedface')
    )
  }
)

it('keeps file paths out of mirrored questions and options', async () => {
  const view = makeSharedView()
  const reference = '@"/demo/Release files/Preview.zip"'
  const line = view.question!.lines[0]!
  line.question = `Publish ${reference}?`
  line.options = [{ label: `Publish ${reference}`, detail: `Include ${reference}` }]
  vi.spyOn(rpc, 'callRuntimeRpc').mockResolvedValue({ tasks: [view], approvals: [] })
  render(<Activity />)
  expect(await screen.findByRole('link', { name: 'Preview.zip' })).toBeTruthy()
  expect(screen.getByTitle('Include Preview.zip').textContent).toContain('Publish Preview.zip')
  expect(document.body.textContent).not.toContain('/demo/')
})

it('submits the selected options and free text to the original task', async () => {
  const view = makeSharedView()
  view.question!.lines[0]!.multi = true
  const call = vi.spyOn(rpc, 'callRuntimeRpc').mockResolvedValue({ tasks: [view], approvals: [] })
  render(<Activity />)
  const pick = await screen.findByRole('button', { name: 'Decline' })
  fireEvent.click(pick)
  expect(pick.getAttribute('aria-pressed')).toBe('true')
  expect(call).toHaveBeenCalledTimes(1)
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Keep the archive private' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send answer' }))
  expect(call).toHaveBeenCalledWith(expect.anything(), 'bots.items.owner.answerSharedQuestion', {
    itemUid: view.origin.uid,
    event: 101,
    line: 0,
    text: 'Decline, Keep the archive private'
  })
})

it('puts a regular text-only Needs you last and targets its event when answering', () => {
  const text = 'Which release should we use?'
  const event: BotItemEvent = {
    id: 'e22',
    at,
    kind: 'commented',
    actor: { kind: 'bot', botId: coordinatorBot.id, chatId: 'home' },
    data: { text }
  }
  const current = makeTestBotItem(22, {
    status: 'needs_you',
    question: { eventId: event.id, text }
  })
  const activity = [event, ...events.slice(1, 2)]
  const type = vi.fn()
  const send = vi.fn()
  const { result } = renderHook(() =>
    useBotItemQuestionSteps(coordinatorBot, current, activity, send, [], true)
  )
  render(
    <TooltipProvider>
      <BotItemActivityList
        item={current}
        bot={coordinatorBot}
        events={activity}
        quickReplies={{ type, send, restore: () => true, edit: () => {} }}
      />
    </TooltipProvider>
  )
  expect(order()).toEqual(['e2', 'e22'])
  // No duplicate "Your answer…" button inside the card; the bottom composer already targets this event.
  expect(screen.queryByRole('button', { name: 'Your answer…' })).toBeNull()
  expect(type).not.toHaveBeenCalled()
  expect(result.current.waitingLine?.eventId).toBe(event.id)
  expect(result.current.waitingLine?.replies).toBe(false)
  act(() => {
    result.current.fromBox('Use the latest', [], result.current.waitingLine!.id)
  })
  expect(send.mock.calls[0]?.slice(0, 4)).toEqual(['Use the latest', [], event.id, false])
})
