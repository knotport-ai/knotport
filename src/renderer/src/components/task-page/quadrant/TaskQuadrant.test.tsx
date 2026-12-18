// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotItem } from '../../../../../shared/bots/bot-items'
import type { Frame, ScheduleRow } from '../../../../../shared/orchestration/scheduler'
import { knotportItemBoardItem } from '../board/task-board-items'
import type { TaskBoardCard } from '../board/use-task-board-columns'
import { subscribeSchedule } from './schedule-feed'
import { TaskQuadrant } from './TaskQuadrant'

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: vi.fn(async () => ({ revision: 2 }))
}))
vi.mock('./schedule-feed', () => ({
  subscribeSchedule: vi.fn(() => () => {}),
  subscribeTelemetry: () => () => {}
}))
const testStore = vi.hoisted(() => {
  const repos: { id: string; displayName: string }[] = []
  return { repos, activeWorktreeId: null }
})
vi.mock('@/store', () => ({
  useAppStore: (select: (state: unknown) => unknown) => select(testStore)
}))
vi.mock('../board/TaskBoardKnotportParts', () => ({ AgentTile: () => null }))
vi.mock('../board/use-task-board-columns', () => ({ matchesTaskSearch: () => true }))
vi.mock('@/components/bots/BotAvatar', () => ({ BotAvatar: () => null }))
vi.mock('@/components/bots/BotAgentAvatar', () => ({
  BotAgentAvatar: ({ bot, agent }: { bot: { name: string }; agent: string }) => (
    <span data-testid="bot-agent" data-bot={bot.name} data-agent={agent} />
  )
}))
vi.mock('@/components/repo/RepoMark', () => ({
  RepoMark: ({ repo }: { repo: { displayName: string } }) => (
    <span data-testid="repo" data-repo={repo.displayName} />
  )
}))
vi.mock('@/runtime/rpc/targets/runtime-client-target', () => ({
  runtimeRpcTargetForAuthorityKey: () => ({ kind: 'local' })
}))

afterEach(cleanup)
it('renders the saved scan in the existing plane, keeps status out of flow and lets the owner reset a pin', () => {
  const frame: Frame = {
    stream: 'stream',
    seq: 1,
    revision: 1,
    active: 0,
    slots: [],
    quotas: [],
    scanStatus: 'scanning',
    pool: {
      id: 'pool',
      host: 'local',
      capacity: 2,
      memoryMiB: 1024,
      scratchMiB: 1000,
      accountCap: 1,
      revision: 1
    },
    rows: [
      {
        key: 'task:one',
        ready: true,
        startMs: 0,
        finishMs: 0,
        status: 'queued',
        priority: 20,
        effectivePriority: 90,
        after: [],
        conflicts: [],
        work: {
          runId: 'run',
          objective: 'Ship changes',
          taskId: 'one',
          dispatchId: null,
          title: 'Plan'
        },
        scan: {
          preference: { priority: 90, preferredLane: 2, pin: { x: 0.2, y: 0.9 } },
          tier: 'L2',
          minutes: 10,
          modules: [],
          after: [],
          rationale: 'Review needed.'
        }
      }
    ]
  }
  const { container } = render(
    <TooltipProvider>
      <TaskQuadrant
        columns={{ todo: [], done: [], 'needs-you': [], 'in-review': [], 'in-progress': [] }}
        active
        includeWork
        loading={false}
        search=""
        more={null}
        detail={() => null}
      />
    </TooltipProvider>
  )
  const publish = vi.mocked(subscribeSchedule).mock.calls.at(-1)![2]
  act(() => publish(frame))
  const plane = container.querySelector('[data-task-plane]')
  const node = container.querySelector<HTMLElement>('[data-task-node]')!
  expect(node.dataset.quadrant).toBe('2')
  expect(node.style.left).toBe('20%')
  expect(screen.getByText(/organizing tasks/).classList.contains('absolute')).toBe(true)
  act(() =>
    publish({
      ...frame,
      scanStatus: 'deferred',
      rows: [
        {
          ...frame.rows[0],
          preference: { priority: 20, preferredLane: 3, pin: { x: 0.8, y: 0.2 } }
        }
      ]
    })
  )
  expect(screen.getByText(/No model quota/)).toBeTruthy()
  expect(container.querySelector('[data-task-plane]')).toBe(plane)
  expect(node.dataset.quadrant).toBe('3')
  expect(node.style.left).toBe('80%')
  fireEvent.click(node)
  expect(screen.getByText(/Review needed/)).toBeTruthy()
  fireEvent.click(screen.getByText('Reset position'))
  expect(callRuntimeRpc).toHaveBeenCalledWith({ kind: 'local' }, 'orchestration.schedulePropose', {
    stream: 'stream',
    verb: 'propose',
    revision: 1,
    key: 'task:one',
    preference: null
  })
})

it('draws real bot and project marks, short titles and the scan relations between tasks', () => {
  testStore.repos = [{ id: 'repo-k', displayName: 'knotport' }]
  const original = globalThis.ResizeObserver
  globalThis.ResizeObserver = class {
    constructor(private readonly report: ResizeObserverCallback) {}
    observe() {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The plane reads only the content box.
      this.report([{ contentRect: { width: 1000, height: 600 } } as ResizeObserverEntry], this)
    }
    unobserve() {}
    disconnect() {}
  }
  try {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Marks read the bot as an opaque owner.
    const bot = { id: 'bot', name: 'Supershu', hostId: 'local', avatar: null } as unknown as Bot
    const card = (number: number, title: string): TaskBoardCard => ({
      item: knotportItemBoardItem(
        bot,
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The plane reads identity and title only.
        {
          uid: `uid-${number}`,
          number,
          title,
          status: 'working',
          links: [],
          lastActivityAt: 1000 - number,
          updatedAt: 0
        } as unknown as BotItem
      ),
      column: 'in-progress',
      workspace: null,
      agent: null,
      viewerReviewRequested: false,
      linkedPr: null
    })
    const cards = [
      card(83, 'Build the chat toolbar with lightweight grouping and a GitHub issue'),
      card(84, 'Build the chat toolbar grouping'),
      card(54, 'Acceptance build'),
      card(60, 'Ship the release')
    ]
    const [a, b, c, d] = cards.map((entry) => entry.item.key)
    const placement = (x: number, y: number) => ({
      preference: { priority: Math.round(y * 100), preferredLane: 1 as const, pin: { x, y } },
      after: [],
      modules: [],
      minutes: 20,
      tier: 'L2' as const,
      rationale: 'Placed by the scan.'
    })
    const row = (key: string, extra: Partial<ScheduleRow>): ScheduleRow => ({
      key,
      ready: false,
      startMs: 0,
      finishMs: 60000,
      status: 'queued',
      priority: 50,
      effectivePriority: 50,
      after: [],
      conflicts: [],
      ...extra
    })
    const frame: Frame = {
      stream: 'stream',
      seq: 1,
      revision: 4,
      active: 1,
      slots: [],
      quotas: [],
      pool: {
        id: 'pool',
        host: 'local',
        capacity: 2,
        memoryMiB: 1024,
        scratchMiB: 1000,
        accountCap: 1,
        revision: 4
      },
      rows: [
        row(a, {
          status: 'running',
          account: 'codex',
          workspace: 'repo-k::/work/knotport',
          conflicts: [b],
          scan: {
            ...placement(0.8, 0.9),
            links: [{ key: b, kind: 'conflict', reason: 'Both build the same toolbar.' }]
          }
        }),
        row(b, { conflicts: [a], scan: placement(0.7, 0.8) }),
        row(c, {
          status: 'blocked',
          finishMs: null,
          after: [d],
          // The owner's drag outranks the scan's placement.
          preference: { priority: 70, preferredLane: 2, pin: { x: 0.3, y: 0.7 } },
          scan: {
            ...placement(0.9, 0.9),
            after: [d],
            links: [{ key: d, kind: 'after', reason: 'Ships only after the release.' }]
          }
        }),
        row(d, { scan: placement(0.2, 0.3) })
      ]
    }
    const { container } = render(
      <TooltipProvider>
        <TaskQuadrant
          columns={{ todo: [], done: [], 'needs-you': [], 'in-review': [], 'in-progress': cards }}
          active
          includeWork
          loading={false}
          search=""
          more={null}
          detail={() => null}
        />
      </TooltipProvider>
    )
    const publish = vi.mocked(subscribeSchedule).mock.calls.at(-1)![2]
    act(() => publish(frame))
    const node = (ref: string) => container.querySelector<HTMLElement>(`[data-task-node="${ref}"]`)!
    expect(container.querySelectorAll('[data-task-node]')).toHaveLength(4)
    const toolbar = node('#83')
    const title = toolbar.querySelector('[data-node-title]')!
    expect(title.textContent).toContain('Build the chat toolbar')
    expect(title.classList.contains('truncate')).toBe(true)
    expect(toolbar.querySelector('[data-testid="repo"]')?.getAttribute('data-repo')).toBe(
      'knotport'
    )
    const avatar = toolbar.querySelector('[data-testid="bot-agent"]')!
    expect([avatar.getAttribute('data-bot'), avatar.getAttribute('data-agent')]).toEqual([
      'Supershu',
      'codex'
    ])
    expect(toolbar.className).not.toMatch(/(?:^|\s)border(?:-\d)?(?:\s|$)/)
    expect(toolbar.style.borderWidth).toBe('')
    expect(node('#54').dataset.quadrant).toBe('2')
    expect(container.querySelectorAll('[data-task-edge="after"]')).toHaveLength(1)
    expect(container.querySelectorAll('[data-task-edge="conflict"]')).toHaveLength(1)
    fireEvent.pointerEnter(toolbar)
    expect(node('#84').dataset.emphasis).toBe('chain')
    expect(node('#54').dataset.emphasis).toBe('dim')
    fireEvent.pointerLeave(toolbar)
    expect(node('#54').dataset.emphasis).toBeUndefined()
    const conflict = container.querySelector('[data-task-edge="conflict"]')!
    fireEvent.pointerEnter(conflict.querySelectorAll('path')[1])
    expect(screen.getByRole('tooltip').textContent).toBe(
      '#83 and #84 conflict · Both build the same toolbar.'
    )
    fireEvent.keyDown(node('#54'), { key: 'ArrowUp' })
    expect(callRuntimeRpc).toHaveBeenLastCalledWith(
      { kind: 'local' },
      'orchestration.schedulePropose',
      expect.objectContaining({
        key: c,
        revision: 4,
        preference: expect.objectContaining({ pin: { x: 0.3, y: 0.75 }, preferredLane: 2 })
      })
    )
  } finally {
    globalThis.ResizeObserver = original
    testStore.repos = []
  }
})
