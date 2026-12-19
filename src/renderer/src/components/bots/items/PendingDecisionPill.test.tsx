// @vitest-environment happy-dom
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { useContext, useLayoutEffect, type ReactNode } from 'react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import type { SharedTaskView } from '../../../../../shared/bots/shared-task-approval'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../../shared/bots/bot-chat-tree'
import type { ChatTask } from '../../../../../shared/bots/bot-chat-tasks'
import type { HolidayDecorations } from '../../../../../shared/settings/holiday-decorations'
import { useAppStore } from '@/store/index'
import { installWebPreloadApi } from '@/web/web-preload-api'
import * as catalog from '@/lib/bot-catalog'
import * as catalogSnapshot from '@/lib/bot-catalog-snapshot'
import * as rpc from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  NativeChatComposerCard,
  NativeChatComposerColumn
} from '@/components/native-chat/composer/editor/NativeChatComposerCard'
import {
  ComposerFloatSlotProvider,
  ComposerMenuClaimContext
} from '@/components/native-chat/composer/editor/composer-float-slot'
import * as itemOpen from './bot-item-open'
import { coordinatorBot, makeSharedView, specialistBot } from './shared-task.test-fixture'
import { SharedTaskRequests } from './SharedTaskRequests'
import { resetSharedTaskRequestsStore } from './shared-task-requests-store'

const tree = vi.hoisted(() => ({ chats: [] as BotChatTreeChat[] }))

vi.mock('../use-bot-chat-tree', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useBotOwnChatTree: (bot: Bot | null) => ({ chats: bot ? tree.chats : [], landed: true })
}))

const previous = useAppStore.getState()

beforeAll(() => {
  installWebPreloadApi()
})

beforeEach(() => {
  resetSharedTaskRequestsStore()
  holiday('on')
  tree.chats = []
})

afterEach(() => {
  cleanup()
  resetSharedTaskRequestsStore()
  vi.restoreAllMocks()
  useAppStore.setState({ settings: previous.settings, updateSettings: previous.updateSettings })
})

function holiday(mode: HolidayDecorations): void {
  useAppStore.setState({
    settings: { ...getDefaultSettings('/test'), holidayDecorations: mode },
    updateSettings: async () => {}
  })
}

function pendingViews(count: number): SharedTaskView[] {
  return Array.from({ length: count }, (_, index) => {
    const view = makeSharedView()
    view.id = `chat:${index}`
    view.origin = { ...view.origin, uid: `origin-${index}`, number: 18 + index }
    return view
  })
}

function serveViews(views: SharedTaskView[]): void {
  vi.spyOn(rpc, 'callRuntimeRpc').mockImplementation(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test stub returns the exact response shapes for the mocked RPC methods.
    (async (_target, method, params) => {
      if (method === 'bots.items.owner.sharedRequests') {
        return { tasks: views, approvals: [] }
      }
      if (
        method === 'bots.items.owner.show' &&
        typeof params === 'object' &&
        params &&
        'item' in params
      ) {
        return { item: { uid: params.item, owner: { botId: specialistBot.id } } }
      }
      throw new Error(`Unexpected RPC: ${method}`)
    }) as typeof rpc.callRuntimeRpc
  )
}

/** Stands in for a portaled `@` or `/` list: while open it claims the space over the card. */
function Menu({ open }: { open: boolean }): null {
  const claim = useContext(ComposerMenuClaimContext)
  useLayoutEffect(() => (open && claim ? claim() : undefined), [open, claim])
  return null
}

/** A bot Home chat's transcript end and its docked composer, sharing one float slot. */
function Chat({
  menu = false,
  popover,
  bot
}: {
  menu?: boolean
  popover?: ReactNode
  bot?: Bot
}): React.JSX.Element {
  return (
    <ComposerFloatSlotProvider>
      <div data-testid="transcript-end">
        <SharedTaskRequests sessionId={coordinatorBot.chatSessionId!} bot={bot} />
      </div>
      <NativeChatComposerColumn>
        <Menu open={menu} />
        <NativeChatComposerCard popover={popover}>
          <textarea />
        </NativeChatComposerCard>
      </NativeChatComposerColumn>
    </ComposerFloatSlotProvider>
  )
}

function slotOf(container: HTMLElement): HTMLElement {
  return container.querySelector<HTMLElement>('[data-composer-float-line] > .composer-float-slot')!
}

it('floats one neutral pill over the composer card, adding nothing under the transcript', async () => {
  serveViews(pendingViews(2))
  const { container, findByRole, getByTestId } = render(<Chat />)
  const pill = await findByRole('button', { name: '2 needs you Review' })
  // In the slot on the card's top edge, not a row of its own under the transcript.
  expect(getByTestId('transcript-end').childElementCount).toBe(0)
  expect(slotOf(container).contains(pill)).toBe(true)
  expect(pill.getAttribute('data-decision-needed-pill')).toBe('')
  // 28px, round, on the raised chip surface the worker dock and bot chat title use; no peach bar.
  for (const name of ['h-7', 'rounded-full', 'bg-surface-raised', 'shadow-surface-raised']) {
    expect(pill.classList.contains(name)).toBe(true)
  }
  expect(pill.className).not.toMatch(/bg-agent-question|(?:^|\s)w-full|rounded-lg/)
  const dot = pill.firstElementChild!
  expect(dot.getAttribute('aria-hidden')).toBe('true')
  expect(dot.className).toContain('size-1.5')
  expect(dot.className).toContain('bg-(--bot-activity-pill-needs-dot)')
  expect(pill.querySelector('svg.lucide-hand')).toBeNull()
  expect(pill.querySelector('[aria-live="polite"]')!.textContent).toBe('2 needs you')
})

it('counts a single ask the same way', async () => {
  serveViews(pendingViews(1))
  const { findByRole } = render(<Chat />)
  const pill = await findByRole('button', { name: '1 needs you Review' })
  expect(pill.querySelector('[aria-live="polite"]')!.textContent).toBe('1 needs you')
  expect(pill.hasAttribute('aria-haspopup')).toBe(false)
})

it('opens the pending question where it is asked', async () => {
  serveViews(pendingViews(1))
  const openItem = vi.spyOn(itemOpen, 'openBotItem').mockImplementation(() => {})
  vi.spyOn(catalog, 'openBotHome').mockReturnValue(true)
  vi.spyOn(catalogSnapshot, 'readHostBots').mockReturnValue([coordinatorBot, specialistBot])
  const { findByRole } = render(<Chat />)
  fireEvent.click(await findByRole('button', { name: '1 needs you Review' }))
  await waitFor(() => expect(openItem).toHaveBeenCalledWith(specialistBot, 'origin-0'))
})

it('yields while a portaled menu is open over the card, and comes back when it closes', async () => {
  serveViews(pendingViews(1))
  const { container, findByRole, rerender } = render(<Chat />)
  const pill = await findByRole('button', { name: '1 needs you Review' })
  expect(slotOf(container).hasAttribute('data-composer-float-yield')).toBe(false)
  rerender(<Chat menu />)
  expect(slotOf(container).hasAttribute('data-composer-float-yield')).toBe(true)
  // Hidden with its slot, never unmounted: it is back the moment the menu closes.
  expect(pill.isConnected).toBe(true)
  rerender(<Chat />)
  expect(slotOf(container).hasAttribute('data-composer-float-yield')).toBe(false)
  expect(slotOf(container).contains(pill)).toBe(true)
})

it('keeps the slot on the card next to an in-flow list, which hides it while open', async () => {
  serveViews(pendingViews(1))
  const list = (
    <div role="listbox">
      <div role="option" aria-selected />
    </div>
  )
  const { container, findByRole } = render(<Chat popover={list} />)
  const pill = await findByRole('button', { name: '1 needs you Review' })
  const line = container.querySelector('[data-composer-float-line]')!
  expect(line.nextElementSibling?.matches('[data-composer-popover-slot]')).toBe(true)
  expect(slotOf(container).contains(pill)).toBe(true)
  // The pill's line belongs to the card, not to the holiday decorations on its bottom edge.
  expect(line.closest('.composer-holiday')).toBeNull()
  expect(line.querySelector('.composer-ornaments, .snowflake-toggle')).toBeNull()
  const css = readFileSync(
    join(import.meta.dirname, '../../native-chat/composer/editor/composer-float-slot.css'),
    'utf8'
  )
  // 10px over the card, centered, and hidden under either kind of menu.
  expect(css).toMatch(/\.composer-float-line \{[^}]*height: 0;/)
  expect(css).toMatch(/\.composer-float-line \.composer-float-slot \{[^}]*inset: auto 0 10px;/)
  expect(css).toMatch(/\.composer-float-line \.composer-float-slot \{[^}]*justify-content: center;/)
  expect(css).toMatch(
    /\.composer-float-slot\[data-composer-float-yield\],\s*\.composer-float-line:has\(\+ \[data-composer-popover-slot\] > \*\) \.composer-float-slot \{\s*visibility: hidden;/
  )
})

it('stays on the card with the decorations off', async () => {
  holiday('off')
  serveViews(pendingViews(1))
  const { container, findByRole } = render(<Chat />)
  const pill = await findByRole('button', { name: '1 needs you Review' })
  expect(container.querySelector('.composer-ornaments')).toBeNull()
  expect(slotOf(container).contains(pill)).toBe(true)
})

it('sits in flow, centered, for a chat with no composer slot', async () => {
  serveViews(pendingViews(1))
  const { findByRole } = render(<SharedTaskRequests sessionId={coordinatorBot.chatSessionId!} />)
  const pill = await findByRole('button', { name: '1 needs you Review' })
  expect(pill.parentElement!.className).toContain('justify-center')
  expect(pill.classList.contains('rounded-full')).toBe(true)
})

const DECIDE: ChatTask = {
  uid: 'own-decide',
  number: 31,
  title: 'Pick the release channel',
  state: { kind: 'needs-you', questions: 1, askId: 'e31', intent: 'decision' },
  workerKeys: []
}
const ACCEPT: ChatTask = {
  uid: 'own-accept',
  number: 32,
  title: 'Onboarding copy refresh',
  state: { kind: 'needs-you', questions: 1, askId: 'e32', intent: 'verify', delivery: true },
  workerKeys: []
}
const BUSY: ChatTask = {
  uid: 'own-busy',
  number: 33,
  title: 'Busy elsewhere',
  state: { kind: 'working', with: [] },
  workerKeys: []
}

function coordinatorChat(tasks: ChatTask[]): BotChatTreeChat {
  return {
    chatId: coordinatorBot.chatSessionId!,
    title: 'Home Chat',
    origin: 'home',
    live: 'idle',
    lastActiveAt: 1,
    unread: false,
    closed: false,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0,
    tasks
  }
}

function rowsOf(group: HTMLElement): string[] {
  return within(group)
    .getAllByRole('button')
    .map((row) => row.textContent ?? '')
}

it("counts the chat's own Needs you items and the other bots' asks as one list, each item once", async () => {
  tree.chats = [coordinatorChat([DECIDE, BUSY, ACCEPT])]
  const [ask] = pendingViews(1)
  // The same ask reached by a handoff and by a link, and an own item another source names again.
  const viaLink: SharedTaskView = { ...ask!, id: 'reference:origin-0', kind: 'reference' }
  const ownAgain = makeSharedView()
  ownAgain.id = 'own-again'
  ownAgain.origin = { ...ownAgain.origin, botId: coordinatorBot.id, uid: DECIDE.uid, number: 31 }
  serveViews([ask!, viaLink, ownAgain])
  const { container, findByRole } = render(<Chat bot={coordinatorBot} />)
  const pill = await findByRole('button', { name: '3 needs you Review' })
  expect(slotOf(container).contains(pill)).toBe(true)
  expect(container.querySelector('[data-testid="transcript-end"]')!.childElementCount).toBe(0)
  expect(pill.getAttribute('aria-haspopup')).toBe('dialog')
  fireEvent.click(pill)
  const list = await findByRole('dialog', { name: '3 needs you' })
  expect(list.querySelector('[data-needs-you-list]')).not.toBeNull()
  expect(
    within(list)
      .getAllByRole('group')
      .map((group) => group.querySelector('[data-needs-you-group]')!.textContent)
  ).toEqual(['Decide2', 'Verify1'])
  expect(rowsOf(within(list).getByRole('group', { name: 'Decide' }))).toEqual([
    'Pick the release channel',
    'Push cover branchSpecialist'
  ])
  expect(rowsOf(within(list).getByRole('group', { name: 'Verify' }))).toEqual([
    'Onboarding copy refreshReady for your acceptance'
  ])
  expect(within(list).queryByText('Busy elsewhere')).toBeNull()
  // 13px rows under 12px headings, on the borderless glass the other chat popovers use.
  const row = within(list).getAllByRole('button')[0]!
  expect(row.className).toContain('text-[13px]')
  expect(row.className).not.toMatch(/(?:^|\s)(?:border|ring|shadow)(?:\s|$)/)
  expect(list.querySelector('[data-needs-you-group]')!.className).toContain('text-xs')
})

it("opens a lone own item straight in its bot's Items panel", async () => {
  tree.chats = [coordinatorChat([ACCEPT, BUSY])]
  serveViews([])
  const openItem = vi.spyOn(itemOpen, 'openBotItem').mockImplementation(() => {})
  const { findByRole } = render(<Chat bot={coordinatorBot} />)
  fireEvent.click(await findByRole('button', { name: '1 needs you Review' }))
  await waitFor(() => expect(openItem).toHaveBeenCalledWith(coordinatorBot, ACCEPT.uid))
  expect(document.body.querySelector('[data-needs-you-list]')).toBeNull()
})

it('picks any of several items from the list over the pill', async () => {
  tree.chats = [coordinatorChat([DECIDE, ACCEPT])]
  serveViews(pendingViews(1))
  const openItem = vi.spyOn(itemOpen, 'openBotItem').mockImplementation(() => {})
  vi.spyOn(catalog, 'openBotHome').mockReturnValue(true)
  vi.spyOn(catalogSnapshot, 'readHostBots').mockReturnValue([coordinatorBot, specialistBot])
  const { findByRole } = render(<Chat bot={coordinatorBot} />)
  fireEvent.click(await findByRole('button', { name: '3 needs you Review' }))
  const list = await findByRole('dialog', { name: '3 needs you' })
  expect(openItem).not.toHaveBeenCalled()
  fireEvent.click(within(list).getByText('Onboarding copy refresh'))
  await waitFor(() => expect(openItem).toHaveBeenLastCalledWith(coordinatorBot, ACCEPT.uid))
  await waitFor(() => expect(document.body.querySelector('[data-needs-you-list]')).toBeNull())
  fireEvent.click(await findByRole('button', { name: '3 needs you Review' }))
  fireEvent.click(within(await findByRole('dialog')).getByText('Push cover branch'))
  await waitFor(() => expect(openItem).toHaveBeenLastCalledWith(specialistBot, 'origin-0'))
})

it('yields with its list trigger while a portaled menu is open over the card', async () => {
  tree.chats = [coordinatorChat([DECIDE, ACCEPT])]
  serveViews([])
  const { container, findByRole, rerender } = render(<Chat bot={coordinatorBot} />)
  const pill = await findByRole('button', { name: '2 needs you Review' })
  expect(slotOf(container).contains(pill)).toBe(true)
  rerender(<Chat bot={coordinatorBot} menu />)
  expect(slotOf(container).hasAttribute('data-composer-float-yield')).toBe(true)
  expect(pill.isConnected).toBe(true)
  rerender(<Chat bot={coordinatorBot} />)
  expect(slotOf(container).hasAttribute('data-composer-float-yield')).toBe(false)
  expect(slotOf(container).contains(pill)).toBe(true)
})

it('shows nothing while nothing waits on the owner', async () => {
  tree.chats = [coordinatorChat([BUSY])]
  const answered = makeSharedView({ waiting: false, answered: true })
  serveViews([answered])
  const call = vi.mocked(rpc.callRuntimeRpc)
  const { container } = render(<Chat bot={coordinatorBot} />)
  await waitFor(() => expect(call).toHaveBeenCalled())
  expect(container.querySelector('[data-decision-needed-pill]')).toBeNull()
})
