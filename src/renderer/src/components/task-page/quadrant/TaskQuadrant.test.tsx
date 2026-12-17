// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { Frame } from '../../../../../shared/orchestration/scheduler'
import { subscribeSchedule } from './schedule-feed'
import { TaskQuadrant } from './TaskQuadrant'

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: vi.fn(async () => ({ revision: 2 }))
}))
vi.mock('./schedule-feed', () => ({
  subscribeSchedule: vi.fn(() => () => {}),
  subscribeTelemetry: () => () => {}
}))
const testStore = vi.hoisted(() => ({ repos: [], activeWorktreeId: null }))
vi.mock('@/store', () => ({
  useAppStore: (select: (state: unknown) => unknown) => select(testStore)
}))
vi.mock('../board/TaskBoardKnotportParts', () => ({ AgentTile: () => null }))
vi.mock('../board/use-task-board-columns', () => ({ matchesTaskSearch: () => true }))
vi.mock('@/components/bots/BotAvatar', () => ({ BotAvatar: () => null }))
vi.mock('@/components/repo/RepoMark', () => ({ RepoMark: () => null }))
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
