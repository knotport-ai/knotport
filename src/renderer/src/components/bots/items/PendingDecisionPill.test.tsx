// @vitest-environment happy-dom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { useContext, useLayoutEffect, type ReactNode } from 'react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import type { SharedTaskView } from '../../../../../shared/bots/shared-task-approval'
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
import { ComposerFloatSlotProvider } from '@/components/native-chat/composer/holiday/composer-float-slot'
import { ComposerRoofContext } from '@/components/native-chat/composer/holiday/composer-roof'
import * as itemOpen from './bot-item-open'
import { coordinatorBot, makeSharedView, specialistBot } from './shared-task.test-fixture'
import { SharedTaskRequests } from './SharedTaskRequests'
import { resetSharedTaskRequestsStore } from './shared-task-requests-store'

const previous = useAppStore.getState()

beforeAll(() => {
  installWebPreloadApi()
})

beforeEach(() => {
  resetSharedTaskRequestsStore()
  holiday('on')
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

/** Stands in for a portaled `@` or `/` list: while open it lends the roof its top edge. */
function Menu({ open }: { open: boolean }): null {
  const lend = useContext(ComposerRoofContext)?.lend
  useLayoutEffect(() => {
    if (!open || !lend) {
      return
    }
    const edge = document.createElement('div')
    document.body.appendChild(edge)
    const release = lend(edge)
    return () => {
      release()
      edge.remove()
    }
  }, [open, lend])
  return null
}

/** A bot Home chat's transcript end and its docked composer, sharing one float slot. */
function Chat({
  menu = false,
  popover
}: {
  menu?: boolean
  popover?: ReactNode
}): React.JSX.Element {
  return (
    <ComposerFloatSlotProvider>
      <div data-testid="transcript-end">
        <SharedTaskRequests sessionId={coordinatorBot.chatSessionId!} />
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
  return container.querySelector<HTMLElement>('[data-composer-roof-band] > .composer-float-slot')!
}

it('floats one neutral pill in the sky over the composer card, adding nothing under the transcript', async () => {
  serveViews(pendingViews(2))
  const { container, findByRole, getByTestId } = render(<Chat />)
  const pill = await findByRole('button', { name: '2 decisions needed Review' })
  // In the band's slot on the card's top edge, not a row of its own under the transcript.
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
  expect(pill.querySelector('[aria-live="polite"]')!.textContent).toBe('2 decisions needed')
})

it('counts a single decision in the singular', async () => {
  serveViews(pendingViews(1))
  const { findByRole } = render(<Chat />)
  const pill = await findByRole('button', { name: '1 decision needed Review' })
  expect(pill.querySelector('[aria-live="polite"]')!.textContent).toBe('1 decision needed')
})

it('opens the pending question where it is asked', async () => {
  serveViews(pendingViews(1))
  const openItem = vi.spyOn(itemOpen, 'openBotItem').mockImplementation(() => {})
  vi.spyOn(catalog, 'openBotHome').mockReturnValue(true)
  vi.spyOn(catalogSnapshot, 'readHostBots').mockReturnValue([coordinatorBot, specialistBot])
  const { findByRole } = render(<Chat />)
  fireEvent.click(await findByRole('button', { name: '1 decision needed Review' }))
  await waitFor(() => expect(openItem).toHaveBeenCalledWith(specialistBot, 'origin-0'))
})

it('yields the sky while a menu rides the roof, and takes it back when the menu closes', async () => {
  serveViews(pendingViews(1))
  const { container, findByRole, rerender } = render(<Chat />)
  const pill = await findByRole('button', { name: '1 decision needed Review' })
  expect(slotOf(container).hasAttribute('data-composer-float-yield')).toBe(false)
  rerender(<Chat menu />)
  expect(slotOf(container).hasAttribute('data-composer-float-yield')).toBe(true)
  // Hidden with its slot, never unmounted: it is back the moment the menu closes.
  expect(pill.isConnected).toBe(true)
  rerender(<Chat />)
  expect(slotOf(container).hasAttribute('data-composer-float-yield')).toBe(false)
  expect(slotOf(container).contains(pill)).toBe(true)
})

it('keeps the slot in the band next to an in-flow list, which the sky rule hides it under', async () => {
  serveViews(pendingViews(1))
  const list = (
    <div role="listbox">
      <div role="option" aria-selected />
    </div>
  )
  const { container, findByRole } = render(<Chat popover={list} />)
  const pill = await findByRole('button', { name: '1 decision needed Review' })
  const band = container.querySelector('[data-composer-roof-band]')!
  expect(band.nextElementSibling?.matches('[data-composer-popover-slot]')).toBe(true)
  expect(slotOf(container).contains(pill)).toBe(true)
  const css = readFileSync(
    join(import.meta.dirname, '../../native-chat/composer/holiday/composer-holiday.css'),
    'utf8'
  )
  // 10px over the card (6px clear of the rim's top), centered, and hidden under either kind of menu.
  expect(css).toMatch(/\.composer-holiday \.composer-float-slot \{[^}]*inset: auto 0 10px;/)
  expect(css).toMatch(/\.composer-holiday \.composer-float-slot \{[^}]*justify-content: center;/)
  expect(css).toMatch(
    /\.composer-float-slot\[data-composer-float-yield\],\s*\.composer-holiday:has\(\+ \[data-composer-popover-slot\] > \*\) \.composer-float-slot \{\s*visibility: hidden;/
  )
})

it('stays in the band with the decorations off', async () => {
  holiday('off')
  serveViews(pendingViews(1))
  const { container, findByRole } = render(<Chat />)
  const pill = await findByRole('button', { name: '1 decision needed Review' })
  expect(container.querySelector('.composer-ornaments')).toBeNull()
  expect(slotOf(container).contains(pill)).toBe(true)
})

it('sits in flow, centered, for a chat with no composer slot', async () => {
  serveViews(pendingViews(1))
  const { findByRole } = render(<SharedTaskRequests sessionId={coordinatorBot.chatSessionId!} />)
  const pill = await findByRole('button', { name: '1 decision needed Review' })
  expect(pill.parentElement!.className).toContain('justify-center')
  expect(pill.classList.contains('rounded-full')).toBe(true)
})
