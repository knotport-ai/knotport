// @vitest-environment happy-dom
import { TooltipProvider } from '@/components/ui/tooltip'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import { NativeChatBotNeedsYouCard } from '../../native-chat/bot-items/NativeChatBotNeedsYouCard'
import { BotItemDecisionPreview } from './BotItemOwnerAction'
import { MirroredTaskCard } from './MirroredTaskCard'
import { specialistBot as bot, makeSharedView } from './shared-task.test-fixture'
import { sendDecision, resetDecisionWrites, optimisticNeedsYou } from './decision-writes'
import * as store from './shared-task-requests-store'
import * as hosts from '@/lib/bot-hosts'
import * as read from './use-bot-items'
import { readFileSync } from 'node:fs'

const question = {
  eventId: 'e101',
  intent: 'decision' as const,
  text: 'Publish now?',
  gist: 'Checks passed.'
}
const item = makeTestBotItem(80, { uid: 'uid-origin', status: 'needs_you', question })
const write = { uid: item.uid, askId: 'e101', open: [0], lines: [0], words: 'Publish' }
afterEach(() => {
  cleanup()
  resetDecisionWrites()
  vi.restoreAllMocks()
})
function scene() {
  return (
    <>
      <NativeChatBotNeedsYouCard bot={bot} item={{ uid: item.uid, question: question.text }} />
      <BotItemDecisionPreview bot={bot} item={item} />
    </>
  )
}
it('shares one optimistic transition and rollback across the chat card and hover', async () => {
  vi.spyOn(read, 'showBotItem').mockResolvedValue({ item, events: [] })
  const { container } = render(scene())
  await screen.findByRole('button', { name: 'Review' })
  expect(container.querySelectorAll('[data-decision-status="needs_you"]')).toHaveLength(1)
  const post = vi.fn()
  const deferred = Promise.withResolvers<void>()
  let pending: Promise<void>
  act(() => {
    pending = sendDecision(bot, write, () => deferred.promise)
  })
  expect(screen.getAllByText('Processing')).toHaveLength(2)
  expect(screen.getAllByText('Your decision: Publish')).toHaveLength(2)
  expect(screen.queryByRole('button', { name: 'Review' })).toBeNull()
  await expect(sendDecision(bot, write, post)).rejects.toThrow()
  expect(post).not.toHaveBeenCalled()
  await act(async () => {
    deferred.reject(new Error('offline'))
    await expect(pending).rejects.toThrow('offline')
  })
  expect(screen.getAllByText('Decision needed')).toHaveLength(2)
})
it('restores the same draft on failed mirrored submission and uses neutral attribution', async () => {
  const deferred = Promise.withResolvers<never>()
  vi.spyOn(store, 'answerSharedTaskQuestion').mockReturnValue(deferred.promise)
  const { container } = render(
    <TooltipProvider>
      <MirroredTaskCard view={makeSharedView()} reciprocal={false} />
    </TooltipProvider>
  )
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Keep it private' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send answer' }))
  expect(container.querySelector('[data-item-answer]')?.textContent).toContain('Keep it private')
  expect(screen.getByText('Reply')).toBeTruthy()
  expect(screen.queryByText('You')).toBeNull()
  deferred.reject(new Error('offline'))
  expect(await screen.findByRole('textbox')).toHaveProperty('value', 'Keep it private')
})
it.each(['done', 'canceled'] as const)('shows only the current %s state', async (status) => {
  vi.spyOn(read, 'showBotItem').mockResolvedValue({
    item: { ...item, question: null, status, version: 2 },
    events: []
  })
  const { container } = render(scene())
  await waitFor(() =>
    expect(container.querySelectorAll(`[data-decision-status="${status}"]`)).toHaveLength(2)
  )
  expect(screen.queryByRole('button', { name: 'Review' })).toBeNull()
  expect(screen.getByRole('button', { name: 'View' })).toBeTruthy()
})
it('sets the chat card in the chat type steps: the question as chat text, the rest as its rows', async () => {
  // Its own item, so no earlier test's read of the shared one is shown.
  const open = { ...item, uid: 'uid-typography' }
  vi.spyOn(read, 'showBotItem').mockResolvedValue({ item: open, events: [] })
  const { container } = render(
    <NativeChatBotNeedsYouCard bot={bot} item={{ uid: open.uid, question: question.text }} />
  )
  const review = await screen.findByRole('button', { name: 'Review' })
  const heading = container.querySelector('[data-decision-heading]')!
  expect(heading.className).toContain('text-sm')
  expect(heading.className).not.toContain('leading-[')
  expect(screen.getByText(question.gist).className).toContain('text-xs')
  expect(container.querySelector('[data-decision-status]')!.className).toContain('text-xs')
  expect(review.className).toContain('h-6')
  expect(screen.getByRole('button', { name: 'Decision details' }).className).toContain('size-6')
  const css = readFileSync(
    'src/renderer/src/components/native-chat/appearance/native-chat-appearance.css',
    'utf8'
  )
  expect(css).not.toContain('[data-decision-heading]')
})
it('counts an optimistic answer once and releases the aggregate on the next host revision', () => {
  const pending = { ...write, baseline: 2, revision: 7, settled: false }
  expect(optimisticNeedsYou(2, [pending, pending], 7)).toBe(1)
  expect(optimisticNeedsYou(1, [pending], 7)).toBe(1)
  expect(optimisticNeedsYou(2, [pending], 8)).toBe(2)
})
it('reserves the header in normal flow and fits the hover in narrow panes', () => {
  const css = readFileSync('src/renderer/src/assets/terminal.css', 'utf8')
  expect(css).toMatch(
    /\.pane-title-bar\[data-bot-chat-header\] \{[^}]*position: relative;[^}]*flex: 0 0 42px;/
  )
  const hover = readFileSync('src/renderer/src/components/ui/hover-card.tsx', 'utf8')
  expect(hover).toContain('max-w-[min(360px,var(--bot-row-card-max-width,100vw),')
  expect(hover).not.toContain('w-[380px]')
})

it('keeps mirrored pending answers scoped to their original bot and task', async () => {
  const first = makeSharedView()
  const second = { ...first, origin: { ...first.origin, botId: 'unrelated' } }
  const { container } = render(
    <TooltipProvider>
      <MirroredTaskCard view={first} reciprocal={false} />
      <MirroredTaskCard view={second} reciprocal={false} />
    </TooltipProvider>
  )
  await act(async () => {
    await sendDecision(bot, write, async () => ({ status: 'already_answered' }))
  })
  expect(container.querySelectorAll('form')).toHaveLength(1)
  expect(container.querySelector('[data-item-answer]')?.textContent).not.toContain(write.words)
})

it('dismisses the question the chat card shows, and only while it waits', async () => {
  const open = { ...item, uid: 'uid-dismissed' }
  const show = vi.spyOn(read, 'showBotItem').mockResolvedValue({ item: open, events: [] })
  const call = vi.spyOn(hosts, 'callBotRpc').mockResolvedValue({ items: [] })
  const card = (uid: string) => (
    <NativeChatBotNeedsYouCard bot={bot} item={{ uid, question: question.text }} />
  )
  const { unmount } = render(card(open.uid))
  fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }))
  expect(call).toHaveBeenCalledWith(bot, 'bots.items.owner.dismiss', {
    botId: bot.id,
    items: [open.uid],
    questionIds: { [open.uid]: 'e101' }
  })
  unmount()
  const closed = { ...item, uid: 'uid-closed', status: 'done' as const, question: null }
  show.mockResolvedValue({ item: closed, events: [] })
  render(card(closed.uid))
  expect(await screen.findByRole('button', { name: 'View' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull()
})
