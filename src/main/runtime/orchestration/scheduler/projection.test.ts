import { expect, it } from 'vitest'
import type {
  BoardSeed,
  Preference,
  ScheduleScan
} from '../../../../shared/orchestration/scheduler'
import type { ScheduleSource } from '../db/schedule-source'
import { Kernel } from './kernel'
import { projectTasks } from './projection'
import { pool } from './scheduler-test-fixture'

const card = (key: string, workspace?: string, dispatchIds: string[] = []): BoardSeed => ({
  key,
  status: 'queued',
  dispatchIds,
  updatedAt: 0,
  workspace
})
const scan = (links: ScheduleScan['links'], after: string[] = []): ScheduleScan => ({
  preference: { priority: 90, preferredLane: 1, pin: { x: 0.8, y: 0.9 } },
  after,
  links,
  modules: [],
  minutes: 15,
  tier: 'L2',
  rationale: 'Placed by the scan.'
})
function source(
  scans: Record<string, ScheduleScan>,
  preferences: Record<string, Preference> = {}
): ScheduleSource {
  return {
    revision: 1,
    preferences: new Map(Object.entries(preferences)),
    preferenceRevisions: new Map(Object.keys(preferences).map((key) => [key, 1])),
    resetKeys: new Set(),
    rows: [],
    durations: [],
    scans: new Map(
      Object.entries(scans).map(([key, placement]) => [key, { fingerprint: key, placement }])
    )
  }
}

it('holds a scanned conflict apart in both directions and keeps scanned prerequisites', () => {
  const cards = [card('toolbar-a', 'wt-1'), card('toolbar-b'), card('release'), card('docs')]
  const tasks = projectTasks(
    source({
      'toolbar-a': scan(
        [
          { key: 'toolbar-b', kind: 'conflict', reason: 'Both build the same toolbar.' },
          { key: 'release', kind: 'after', reason: 'Needs the release first.' },
          // A relation to a task the view no longer shows is ignored.
          { key: 'closed', kind: 'conflict' }
        ],
        ['release']
      )
    }),
    cards
  )
  const byKey = new Map(tasks.map((task) => [task.key, task]))
  expect(byKey.get('toolbar-a')).toMatchObject({ after: ['release'], workspace: 'wt-1' })
  const plan = new Kernel(tasks, { ...pool, capacity: 4 }).plan(0)
  const rows = new Map(plan.rows.map((row) => [row.key, row]))
  expect(rows.get('toolbar-a')?.conflicts).toEqual(['toolbar-b'])
  expect(rows.get('toolbar-b')?.conflicts).toEqual(['toolbar-a'])
  expect(rows.get('docs')?.conflicts).toEqual([])
  // The pair never runs at the same time: one waits for the other to finish.
  const a = rows.get('toolbar-a')!
  const b = rows.get('toolbar-b')!
  expect(a.startMs! >= b.finishMs! || b.startMs! >= a.finishMs!).toBe(true)
})

it('keeps a manually dragged position over the scan placement', () => {
  const manual: Preference = { priority: 12, preferredLane: 4, pin: { x: 0.1, y: 0.1 } }
  const tasks = projectTasks(source({ moved: scan([]), placed: scan([]) }, { moved: manual }), [
    card('moved'),
    card('placed')
  ])
  const moved = tasks.find((task) => task.key === 'moved')!
  expect(moved.preference).toEqual(manual)
  expect(moved.scan?.preference.preferredLane).toBe(1)
  expect(tasks.find((task) => task.key === 'placed')?.preference).toBeUndefined()
  const rows = new Kernel(tasks, pool).plan(0).rows
  // The kernel ranks by the owner's priority, not the scan's.
  expect(rows.find((row) => row.key === 'moved')?.effectivePriority).toBe(12)
  expect(rows.find((row) => row.key === 'placed')?.effectivePriority).toBe(90)
})

it('resolves a scanned relation to an orchestration task onto the card that runs it', () => {
  const tasks = projectTasks(
    {
      ...source({
        tracker: scan(
          [{ key: 'task:impl', kind: 'after', reason: 'Needs the implementation first.' }],
          ['task:impl']
        )
      }),
      rows: [
        {
          taskId: 'impl',
          runId: 'run',
          objective: 'Toolbar',
          title: 'Build the toolbar',
          status: 'dispatched',
          dispatchId: 'ctx_impl',
          botUid: null,
          workspace: null,
          created: 0,
          started: 0,
          agent: 'codex',
          running: true,
          deps: []
        }
      ]
    },
    [card('tracker'), card('impl-card', undefined, ['ctx_impl'])]
  )
  const tracker = tasks.find((task) => task.key === 'tracker')!
  expect(tracker.after).toEqual(['impl-card'])
  expect(tracker.scan?.links).toEqual([
    { key: 'impl-card', kind: 'after', reason: 'Needs the implementation first.' }
  ])
})
