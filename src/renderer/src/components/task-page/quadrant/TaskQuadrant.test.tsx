// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotItem } from '../../../../../shared/bots/bot-items'
import type { Frame, ScheduleRow } from '../../../../../shared/orchestration/scheduler'
import { knotportItemBoardItem } from '../board/task-board-items'
import { updateTaskBoardPreferences } from '../board/task-board-preferences'
import { TaskBoardLoadingFallback } from '../board/TaskBoardLoadingFallback'
import type { TaskBoardCard, TaskBoardColumns } from '../board/use-task-board-columns'
import type { ResourceTelemetrySnapshot } from '../../../../../shared/orchestration/resource-telemetry'
import { subscribeSchedule, subscribeTelemetry } from './schedule-feed'
import { resetLiveScheduleCacheForTests } from './use-live-schedule'
import { TaskQuadrant } from './TaskQuadrant'

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: vi.fn(async () => ({ revision: 2 }))
}))
vi.mock('./schedule-feed', () => ({
  subscribeSchedule: vi.fn(() => () => {}),
  subscribeTelemetry: vi.fn(() => () => {})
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

afterEach(() => {
  cleanup()
  resetLiveScheduleCacheForTests()
  vi.mocked(subscribeSchedule).mockClear()
  vi.mocked(subscribeTelemetry).mockClear()
})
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

it('preserves live cards, telemetry and plane identity across feed churn, tab re-entry and remount without empty flashes', () => {
  const sample: ResourceTelemetrySnapshot = {
    v: 1,
    seq: 1,
    sampledAtMs: 100,
    source: 'native',
    stale: false,
    host: {
      cpuBusyPct: 22,
      foregroundHeadroomPct: 81,
      ramUsedMiB: 9300,
      ramTotalMiB: 16384,
      swapUsedMiB: 0,
      diskFreeGiB: 160,
      diskTotalGiB: 1000,
      memoryPressure: 'normal'
    },
    power: {
      source: 'ac',
      chargePct: 100,
      remainingMinutes: null,
      lowPowerMode: false,
      thermal: 'nominal',
      policyMode: 'ac-full'
    }
  }
  const frame: Frame = {
    stream: 'stream',
    seq: 1,
    revision: 1,
    active: 1,
    slots: [{ name: 'codex', running: 1 }],
    quotas: [],
    scanStatus: 'scanning',
    pool: {
      id: 'pool',
      host: 'local',
      capacity: 4,
      memoryMiB: 2048,
      scratchMiB: 2000,
      accountCap: 2,
      revision: 1
    },
    rows: [
      {
        key: 'task:alpha',
        ready: true,
        startMs: 0,
        finishMs: 120000,
        status: 'running',
        priority: 85,
        effectivePriority: 85,
        after: [],
        conflicts: [],
        work: {
          runId: 'run-1',
          objective: 'Stabilize quadrant open',
          taskId: 'alpha',
          dispatchId: null,
          title: 'Stabilize quadrant open'
        },
        scan: {
          preference: { priority: 85, preferredLane: 1, pin: { x: 0.72, y: 0.85 } },
          tier: 'L2',
          minutes: 10,
          modules: [],
          after: [],
          rationale: 'Active task.'
        }
      }
    ]
  }
  const emptyColumns = (): TaskBoardColumns => ({
    todo: [],
    done: [],
    'needs-you': [],
    'in-review': [],
    'in-progress': []
  })
  const view = (active: boolean) => (
    <TooltipProvider>
      <TaskQuadrant
        columns={emptyColumns()}
        active={active}
        includeWork
        loading={false}
        search=""
        more={null}
        detail={() => null}
      />
    </TooltipProvider>
  )
  const { container, rerender, unmount } = render(view(true))
  // Plane stays mounted even before the first frame arrives so axes never flash away.
  const planeBeforeFirstFrame = container.querySelector('[data-task-plane]')
  expect(planeBeforeFirstFrame).not.toBeNull()
  expect(screen.getByText('Loading tasks…')).toBeTruthy()
  expect(container.querySelector('[data-thermal-slot]')).not.toBeNull()

  const publishSchedule = vi.mocked(subscribeSchedule).mock.calls.at(-1)![2]
  const publishTelemetry = vi.mocked(subscribeTelemetry).mock.calls.at(-1)![1]
  act(() => {
    publishSchedule(frame)
    publishTelemetry(sample)
  })
  expect(container.querySelector('[data-task-plane]')).toBe(planeBeforeFirstFrame)
  expect(container.querySelectorAll('[data-task-node]')).toHaveLength(1)
  expect(screen.getByText('Live schedule')).toBeTruthy()
  expect(screen.getByText('Thermal · nominal')).toBeTruthy()
  expect(screen.queryByText(/Unavailable|Loading tasks|Connecting/)).toBeNull()

  // Feed churn with equivalent BoardSeed payloads must not restart subscriptions or wipe frames.
  const subsBeforeChurn = vi.mocked(subscribeSchedule).mock.calls.length
  const telemetrySubsBeforeChurn = vi.mocked(subscribeTelemetry).mock.calls.length
  rerender(view(true))
  expect(vi.mocked(subscribeSchedule)).toHaveBeenCalledTimes(subsBeforeChurn)
  expect(vi.mocked(subscribeTelemetry)).toHaveBeenCalledTimes(telemetrySubsBeforeChurn)
  expect(container.querySelectorAll('[data-task-node]')).toHaveLength(1)

  // Toggling scanStatus keeps the banner out-of-flow and leaves the plane mounted.
  act(() => publishSchedule({ ...frame, seq: 2, scanStatus: undefined }))
  expect(screen.queryByText(/organizing tasks/)).toBeNull()
  expect(container.querySelector('[data-task-plane]')).toBe(planeBeforeFirstFrame)

  // Re-entering Tasks (active: true -> false -> true) must not flash empty, loading or Unavailable.
  rerender(view(false))
  rerender(view(true))
  expect(container.querySelector('[data-task-plane]')).toBe(planeBeforeFirstFrame)
  expect(container.querySelectorAll('[data-task-node]')).toHaveLength(1)
  expect(screen.getByText('Live schedule')).toBeTruthy()
  expect(screen.getByText('Thermal · nominal')).toBeTruthy()
  expect(screen.queryByText(/Unavailable|Loading tasks|Connecting/)).toBeNull()

  // Unmounting and remounting (Board -> Quadrant) must paint cached live state on frame 0.
  unmount()
  const remounted = render(view(true))
  expect(remounted.container.querySelectorAll('[data-task-node]')).toHaveLength(1)
  expect(remounted.getByText('Live schedule')).toBeTruthy()
  expect(remounted.getByText('Thermal · nominal')).toBeTruthy()
  expect(remounted.queryByText(/Unavailable|Loading tasks|Connecting/)).toBeNull()
})

it('measures plane geometry synchronously before paint and ignores 0x0 hidden ResizeObserver frames', () => {
  const originalRO = globalThis.ResizeObserver
  const originalRect = HTMLElement.prototype.getBoundingClientRect
  let reportHidden: (() => void) | null = null
  globalThis.ResizeObserver = class {
    constructor(cb: ResizeObserverCallback) {
      reportHidden = () =>
        cb(
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: ResizeObserver test fixture.
          [{ contentRect: { width: 0, height: 0 } } as ResizeObserverEntry],
          this
        )
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  HTMLElement.prototype.getBoundingClientRect = function () {
    if (this.hasAttribute('data-task-plane')) {
      return new DOMRect(0, 0, 1000, 600)
    }
    return originalRect.call(this)
  }
  try {
    const frame: Frame = {
      stream: 'stream',
      seq: 1,
      revision: 1,
      active: 0,
      slots: [],
      quotas: [],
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
          key: 'task:a',
          ready: true,
          startMs: 0,
          finishMs: 60000,
          status: 'queued',
          priority: 80,
          effectivePriority: 80,
          after: [],
          conflicts: [],
          work: { runId: 'r', objective: 'A', taskId: 'a', dispatchId: null, title: 'Task A' },
          scan: {
            preference: { priority: 80, preferredLane: 1, pin: { x: 0.7, y: 0.8 } },
            tier: 'L2',
            minutes: 10,
            modules: [],
            after: [],
            rationale: 'A'
          }
        },
        {
          key: 'task:b',
          ready: true,
          startMs: 0,
          finishMs: 60000,
          status: 'queued',
          priority: 80,
          effectivePriority: 80,
          after: ['task:a'],
          conflicts: [],
          work: { runId: 'r', objective: 'B', taskId: 'b', dispatchId: null, title: 'Task B' },
          scan: {
            preference: { priority: 80, preferredLane: 1, pin: { x: 0.7, y: 0.8 } },
            tier: 'L2',
            minutes: 10,
            modules: [],
            after: ['task:a'],
            rationale: 'B'
          }
        }
      ]
    }
    const { container, rerender } = render(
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
    // Even without ResizeObserver firing, synchronous useLayoutEffect placed pixels & SVG edge!
    const nodes = [...container.querySelectorAll<HTMLElement>('[data-task-node]')]
    expect(nodes).toHaveLength(2)
    expect(nodes[0].style.left).toMatch(/px$/)
    expect(nodes[0].style.top).toMatch(/px$/)
    expect(nodes[0].style.top).not.toBe(nodes[1].style.top)
    expect(container.querySelectorAll('[data-task-edge="after"]')).toHaveLength(1)
    const settledPos = nodes.map((n) => [n.style.left, n.style.top])

    // Hiding the page triggers a 0x0 ResizeObserver entry; geometry must not reset to %.
    act(() => {
      reportHidden?.()
    })
    rerender(
      <TooltipProvider>
        <TaskQuadrant
          columns={{ todo: [], done: [], 'needs-you': [], 'in-review': [], 'in-progress': [] }}
          active={false}
          includeWork
          loading={false}
          search=""
          more={null}
          detail={() => null}
        />
      </TooltipProvider>
    )
    rerender(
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
    const afterReentry = [...container.querySelectorAll<HTMLElement>('[data-task-node]')].map(
      (n) => [n.style.left, n.style.top]
    )
    expect(afterReentry).toEqual(settledPos)
    expect(container.querySelectorAll('[data-task-edge="after"]')).toHaveLength(1)
  } finally {
    globalThis.ResizeObserver = originalRO
    HTMLElement.prototype.getBoundingClientRect = originalRect
  }
})

it('renders a matching quadrant loading fallback instead of a blank screen during lazy load', () => {
  updateTaskBoardPreferences({ view: 'quadrant' })
  const { container } = render(<TaskBoardLoadingFallback />)
  const railPage = container.querySelector('[data-rail-page]')
  expect(railPage).not.toBeNull()
  expect(railPage?.getAttribute('aria-busy')).toBe('true')
})
