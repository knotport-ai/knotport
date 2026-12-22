// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CollabConsensusRow, CollabSnapshot } from '../../../../shared/collab/collab-ipc'
import { ConversationHomeConsensusSection } from './ConversationHomeConsensusSection'
import { useConversationConsensus } from './use-conversation-consensus'

const NOW = Date.parse('2026-12-20T00:00:00.000Z')
const onOpenItem = vi.fn()
const ratify = vi.fn(async () => ({ ok: true as const }))
const resolve = vi.fn(async () => ({ ok: true as const }))
const snapshot = vi.fn(async (): Promise<CollabSnapshot> => ({ consensus: [], signals: [] }))

const row = (number: number, over: Partial<CollabConsensusRow> = {}): CollabConsensusRow => ({
  projectId: 'p1',
  id: `c_${number}`,
  number,
  state: 'active',
  version: 1,
  text: `Rule ${number}`,
  updatedAt: NOW - 3_600_000,
  conflict: null,
  ...over
})
const signal = (id: string, sessionId: string | null) => ({
  id,
  label: `Agent ${id}`,
  intent: 'tightening host ids',
  state: 'editing' as const,
  sessionId,
  updatedAt: NOW
})

function Home({ projectId = 'p1' }: { projectId?: string | null }): React.JSX.Element {
  const consensus = useConversationConsensus({
    memberBots: [{ projectId: projectId ?? undefined }],
    associatedTabs: [],
    ownSessionIds: ['mine']
  })
  return (
    <ConversationHomeConsensusSection consensus={consensus} now={NOW} onOpenItem={onOpenItem} />
  )
}

async function show(next: CollabSnapshot, projectId?: string | null) {
  snapshot.mockResolvedValue(next)
  Object.assign(window, {
    api: { collab: { snapshot, ratify, resolve, onChanged: () => () => {} } }
  })
  let view!: ReturnType<typeof render>
  await act(async () => {
    view = render(<Home projectId={projectId} />)
  })
  return view
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  Reflect.deleteProperty(window, 'api')
})

describe('ConversationHomeConsensusSection', () => {
  it('shows nothing, and reads nothing, for a chat without a Project', async () => {
    const { container } = await show({ consensus: [row(1)], signals: [] }, null)
    expect(container.innerHTML).toBe('')
    expect(snapshot).not.toHaveBeenCalled()
  })

  it('shows nothing while the Project has nothing to say', async () => {
    const { container } = await show({ consensus: [], signals: [signal('s1', 'mine')] })
    expect(container.innerHTML).toBe('')
  })

  it('agrees to a proposal in one click', async () => {
    await show({ consensus: [row(21, { state: 'proposed', version: 3 })], signals: [] })
    await act(async () => fireEvent.click(screen.getByText('Agree')))
    expect(ratify).toHaveBeenCalledWith({ projectId: 'p1', id: 'c_21', expectedVersion: 3 })
    expect(snapshot).toHaveBeenCalledTimes(2)
  })

  it('puts a proposal off without writing anything', async () => {
    const proposal = row(22, { state: 'proposed' })
    const { container } = await show({ consensus: [proposal], signals: [] })
    fireEvent.click(screen.getByText('Later'))
    expect(container.innerHTML).toBe('')
    expect(ratify).not.toHaveBeenCalled()

    cleanup()
    expect((await show({ consensus: [proposal], signals: [] })).container.innerHTML).toBe('')
    cleanup()
    await show({ consensus: [{ ...proposal, version: 2 }], signals: [] })
    expect(screen.getByText('Agree')).toBeTruthy()
  })

  it('lists five entries and then the rest, and only what other agents are doing', async () => {
    const { container } = await show({
      consensus: [1, 2, 3, 4, 5, 6, 7].map((number) => row(number)),
      signals: [signal('s1', 'mine'), signal('s2', null)]
    })
    expect(container.querySelectorAll('[data-consensus-row]')).toHaveLength(5)
    fireEvent.click(screen.getByText('2 more'))
    expect(container.querySelectorAll('[data-consensus-row]')).toHaveLength(7)
    expect(screen.getByText('Active now · Agent s2: tightening host ids · editing')).toBeTruthy()
    expect(container.querySelectorAll('[data-active-signal]')).toHaveLength(1)
  })

  it('stays quiet: no icons, no outlines, one hover fill per row', async () => {
    const { container } = await show({
      consensus: [row(1), row(2, { state: 'proposed' })],
      signals: [signal('s2', null)]
    })
    expect(container.querySelector('svg')).toBeNull()
    expect(container.innerHTML).not.toMatch(/\bborder\b|\bring-|shadow/)
    for (const entry of container.querySelectorAll('[data-consensus-row]')) {
      expect(entry.innerHTML).not.toMatch(/\bbg-/)
    }
  })

  it('opens the decision item of a conflict', async () => {
    const needsYou = { botId: 'bot_1', itemUid: 'item_1' }
    await show({
      consensus: [
        row(9, {
          state: 'conflicting',
          text: 'How long is a host id?',
          conflict: { sides: ['Claude', 'Codex'], hasProposal: false, needsYou }
        })
      ],
      signals: []
    })
    fireEvent.click(screen.getByText('How long is a host id?'))
    expect(onOpenItem).toHaveBeenCalledWith(needsYou)
    expect(screen.queryByText('Not a conflict')).toBeNull()
  })

  it('offers the choices in place when no local bot holds the decision', async () => {
    await show({
      consensus: [
        row(9, {
          state: 'conflicting',
          text: 'How long is a host id?',
          conflict: { sides: ['Claude', 'Codex'], hasProposal: false, needsYou: null }
        })
      ],
      signals: []
    })
    fireEvent.click(screen.getByText('How long is a host id?'))
    expect(screen.getByText('Continue separately (known divergence)')).toBeTruthy()
    expect(screen.queryByText('Adopt the proposal')).toBeNull()
    await act(async () => fireEvent.click(screen.getByText('Go with Codex')))
    expect(resolve).toHaveBeenCalledWith({
      projectId: 'p1',
      id: 'c_9',
      choice: 'side_b',
      expectedVersion: 1
    })
  })
})
