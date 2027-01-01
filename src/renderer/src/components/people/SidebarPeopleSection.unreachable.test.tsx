// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fixtureContacts, readySnapshot } from '@/component-fixtures/fixture-people'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { clientPeopleSource, PeopleSourceContext, type PeopleSource } from './people-source'
import type { PeopleApi } from '../../../../preload/api/people/people-api'
import type { PeopleSnapshot } from './people-view-model'
import { SidebarPeopleSection } from './SidebarPeopleSection'

const LINE = 'Can’t reach Knotport. Trying again.'
const STALE_LINE = 'Can’t reach Knotport. This list may be out of date.'
const REFUSAL = 'sync service refused the read'

type Read = { answer: () => void; refuse: () => void }

/** A source whose snapshot the test moves, and whose every re-read waits for the test to settle it. */
function controlledSource(first: PeopleSnapshot): {
  source: PeopleSource
  reads: Read[]
  show: (next: PeopleSnapshot) => void
} {
  let snapshot = first
  const listeners = new Set<() => void>()
  const reads: Read[] = []
  const source: PeopleSource = {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    refresh: () =>
      new Promise<void>((resolve, reject) => {
        reads.push({ answer: resolve, refuse: () => reject(new Error(REFUSAL)) })
      }),
    findPerson: async () => null,
    sendRequest: async () => 'requested',
    answerRequest: async () => {},
    setUseMyAgents: async () => {},
    removeContact: async () => {}
  }
  const show = (next: PeopleSnapshot): void => {
    snapshot = next
    act(() => listeners.forEach((listener) => listener()))
  }
  return { source, reads, show }
}

function renderWith(source: PeopleSource): void {
  render(
    <TooltipProvider>
      <PeopleSourceContext.Provider value={source}>
        <SidebarPeopleSection />
      </PeopleSourceContext.Provider>
    </TooltipProvider>
  )
}

const UNREACHABLE: PeopleSnapshot = { kind: 'loading', connection: 'disconnected' }

function tryAgain(): HTMLButtonElement {
  const [button, ...more] = screen.getAllByRole('button', { name: 'Try again' })
  expect(more).toHaveLength(0)
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error('Try again is not a button')
  }
  return button
}

function expectOneLineAndOneTryAgain(): void {
  expect(screen.getAllByText(LINE)).toHaveLength(1)
  expect(screen.getAllByRole('status').map((status) => status.textContent)).toEqual([LINE])
  tryAgain()
  expect(screen.queryByText('Couldn’t reach Knotport')).toBeNull()
  expect(screen.queryByText(REFUSAL, { exact: false })).toBeNull()
}

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('the People list when Knotport cannot be reached before it has loaded', () => {
  it('says so once in the line, with one Try again under it and no card', () => {
    renderWith(controlledSource(UNREACHABLE).source)

    expectOneLineAndOneTryAgain()
    const line = screen.getByText(LINE)
    expect(line.closest('[data-people-unreachable]')).toBe(line)
    expect(line.getAttribute('role')).toBe('status')
    // Try again comes straight after the line, in its slot, so it opens with the line.
    expect(line.nextElementSibling).toBe(tryAgain().closest('[data-people-unreachable-retry]'))
  })

  it('reads again once, is busy until that read settles, and after a refusal still shows one line and one Try again', async () => {
    const { source, reads } = controlledSource(UNREACHABLE)
    renderWith(source)

    fireEvent.click(tryAgain())
    expect(reads).toHaveLength(1)
    expect(tryAgain().getAttribute('aria-busy')).toBe('true')
    expect(tryAgain().disabled).toBe(true)
    fireEvent.click(tryAgain())
    expect(reads).toHaveLength(1)

    await act(async () => reads[0]!.refuse())
    expect(tryAgain().getAttribute('aria-busy')).toBeNull()
    expect(tryAgain().disabled).toBe(false)
    expectOneLineAndOneTryAgain()

    fireEvent.click(tryAgain())
    expect(reads).toHaveLength(2)
    await act(async () => reads[1]!.answer())
    expect(tryAgain().getAttribute('aria-busy')).toBeNull()
    expectOneLineAndOneTryAgain()
  })

  it('gives way to the people when they arrive while still offline, and the line stops announcing', () => {
    const { source, show } = controlledSource(UNREACHABLE)
    renderWith(source)

    show(readySnapshot(fixtureContacts(3), { connection: 'disconnected' }))

    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    const line = screen.getByText(STALE_LINE)
    expect(line.getAttribute('role')).toBeNull()
    expect(screen.queryAllByRole('status')).toHaveLength(0)
  })

  it('leaves the loading rows, a pending device review and a reconnect as they were', () => {
    const { source, show } = controlledSource({ kind: 'loading', connection: 'connecting' })
    renderWith(source)
    expect(screen.getByRole('status', { name: 'Loading people' })).toBeTruthy()
    expect(screen.queryByText(LINE)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()

    show(UNREACHABLE)
    expectOneLineAndOneTryAgain()
    expect(screen.queryByRole('status', { name: 'Loading people' })).toBeNull()

    show({ kind: 'loading', connection: 'disconnected', devicePendingReview: true })
    expect(screen.getByText(LINE).getAttribute('role')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()

    show(readySnapshot([], { connection: 'connected' }))
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    expect(screen.getByText('Add the people you work with')).toBeTruthy()
  })
})

describe('the People refresh a Try again waits on', () => {
  it('settles with the preload read, so a refused read is the caller’s to handle', async () => {
    const refusal = new Error(REFUSAL)
    const refresh = vi.fn(() => Promise.reject(refusal))
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the source calls nothing but `refresh` until something subscribes, and nothing does here.
    const source = clientPeopleSource({ refresh } as unknown as PeopleApi)
    await expect(source.refresh()).rejects.toBe(refusal)
    expect(refresh).toHaveBeenCalledTimes(1)
  })
})
