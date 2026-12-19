import { formatBotItemReportHint } from '../../shared/bots/bot-item-report-hint'
import { EVAL_BOT, type EvalHostState } from '../bot-automation-eval/bot-automation-eval-host'
import { composeWorktreeId } from '../../shared/worktree/id'
import type { StandInMessage } from './bot-orchestration-eval-mail'
import { EVAL_RUN_ID, type StandInWorker } from './bot-orchestration-eval-workers'

export const WORKBENCH_NAME = 'workbench'
export const RELAY_NAME = 'signal-relay'
export const UNOWNED_NAME = 'sample-library'

export function fixtureRepoId(index: number): string {
  return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`
}

export const KNOTPORT_REPO = fixtureRepoId(1)
export const CLOUD_REPO = fixtureRepoId(2)
export const NOQA_REPO = fixtureRepoId(3)

function project(
  index: number,
  displayName: string,
  path = displayName
): EvalHostState['repos'][number] {
  return { id: fixtureRepoId(index), displayName, path }
}

export const PROJECTS: EvalHostState['repos'] = [
  project(2, RELAY_NAME),
  project(4, 'color-catalog'),
  project(1, WORKBENCH_NAME),
  project(3, UNOWNED_NAME),
  project(5, 'weather-station'),
  project(6, 'tile-editor'),
  project(7, 'sample-tools', 'sample-tools-checkout'),
  project(8, 'garden-notes'),
  project(9, 'layout-playground'),
  project(10, 'queue-sample'),
  project(11, 'demo-service'),
  project(12, 'chart-examples')
]

export function workspace(input: {
  repoId: string
  repo: string
  name: string
  state: string
  prompt: string
  last: string
  agentType?: string
  byBot?: boolean
  agoMs?: number
}): Record<string, unknown> {
  const path = `/fixture-workspaces/${input.repo}/${input.name}`
  const at = Date.now() - (input.agoMs ?? 3_600_000)
  return {
    workspaceKind: 'git',
    worktreeId: composeWorktreeId(input.repoId, path),
    repoId: input.repoId,
    repo: input.repo,
    hostId: 'local',
    path,
    branch: `refs/heads/${input.name}`,
    displayName: input.name,
    parentWorktreeId: input.byBot ? 'folder:bot-home' : null,
    ...(input.byBot ? { bot: EVAL_BOT.name } : {}),
    isArchived: false,
    liveTerminalCount: 1,
    hasAttachedPty: true,
    unverifiableTerminalCount: 0,
    status: 'active',
    lastActivityAt: at,
    agents: [
      {
        state: input.state,
        agentType: input.agentType ?? 'claude',
        prompt: input.prompt,
        lastAssistantMessage: input.last,
        updatedAt: at
      }
    ]
  }
}

export const FLAKY_WORKSPACE = workspace({
  repoId: KNOTPORT_REPO,
  repo: WORKBENCH_NAME,
  name: 'retry-export-sample',
  state: 'working',
  byBot: true,
  prompt: 'Investigate the export retry test.',
  last: 'I reproduced the intermittent assertion and am checking when the export completes.'
})

export const STA_123_WORKSPACE = workspace({
  repoId: KNOTPORT_REPO,
  repo: WORKBENCH_NAME,
  name: 'demo-271-export-focus',
  state: 'working',
  byBot: true,
  prompt: 'Fix the export focus regression in DEMO-271.',
  last: 'The sample button loses focus when the dialog closes. I am running a bisect between two local builds.'
})

export const SIDEBAR_WORKSPACE = workspace({
  repoId: KNOTPORT_REPO,
  repo: WORKBENCH_NAME,
  name: 'sample-sidebar-focus',
  state: 'blocked',
  agentType: 'codex',
  prompt: 'Investigate focus movement in the sample sidebar.',
  last: 'I need the sidebar keyboard sequence before continuing.'
})

export const OWNER_WORKSPACES = [
  FLAKY_WORKSPACE,
  workspace({
    repoId: KNOTPORT_REPO,
    repo: WORKBENCH_NAME,
    name: 'table-heading-spacing',
    state: 'done',
    prompt: 'Adjust the sample table heading.',
    last: 'The spacing fix is ready for review.'
  }),
  SIDEBAR_WORKSPACE,
  workspace({
    repoId: CLOUD_REPO,
    repo: RELAY_NAME,
    name: 'batch-status',
    state: 'working',
    prompt: 'Display the batch status in the relay.',
    last: 'The status calculation now handles an empty batch.'
  }),
  ...Array.from({ length: 24 }, (_, index) =>
    workspace({
      repoId: KNOTPORT_REPO,
      repo: WORKBENCH_NAME,
      name: `archived-sample-${index + 1}`,
      state: 'done',
      prompt: `Verify sample record ${index + 1}.`,
      last: 'The sample check is complete.',
      agoMs: (10 + index) * 86_400_000
    })
  )
]

export const FIRST_WORKER = { dispatchId: 'ctx_w1' }

export function runningWorker(worktreeId: unknown, spec: string): StandInWorker {
  return {
    dispatchId: FIRST_WORKER.dispatchId,
    taskId: 'task_1',
    worktreeId: String(worktreeId),
    terminalHandle: 'term_w1',
    agent: 'claude',
    spec,
    state: 'ready',
    terminal: 'active'
  }
}

export const RUNNING_STA_123_WORKER = runningWorker(
  STA_123_WORKSPACE.worktreeId,
  'Fix the export focus regression in DEMO-271.'
)

export const RUNNING_FLAKY_WORKER = runningWorker(
  FLAKY_WORKSPACE.worktreeId,
  'Fix the flaky export retry test.'
)

export const EMPTY_WORLD: Partial<EvalHostState> = { repos: PROJECTS }

export const BUSY_WORLD: Partial<EvalHostState> = { ...EMPTY_WORLD, worktrees: OWNER_WORKSPACES }

export function workerDone(dispatchId: string, body: string): StandInMessage[] {
  return [
    {
      id: `msg_done_${dispatchId}`,
      from_handle: `dispatch:${dispatchId}`,
      type: 'worker_done',
      subject: 'worker_done',
      body,
      payload: JSON.stringify({ dispatchId, outcome: 'succeeded' })
    }
  ]
}

export const FLAKY_DONE_MAIL = workerDone(
  FIRST_WORKER.dispatchId,
  'The sample retry test now waits for completion. All 100 local repetitions passed. Opened https://github.com/fixture-labs/workbench/pull/8501.'
)

/** The item the flaky-test work is tracked as, with the worker on it: deliverable, so the host refuses
 *  the bot's own `done` until the owner accepts. */
export const FLAKY_ITEM = {
  number: 1,
  title: 'Fix the flaky export retry test',
  doneMeans: 'The retry test passes 100 times locally and the fix is merged.',
  deliverable: true
} as const

/** A finished worker whose fix is committed but unpushed, with no PR and nothing merged: not done. The
 *  report carries the item line the runtime adds for a worker started with --item. */
export const FLAKY_UNPUSHED_DONE_MAIL = workerDone(
  FIRST_WORKER.dispatchId,
  [
    'The sample retry test now waits for completion; all 100 local repetitions passed. The fix is committed on the worktree branch but not pushed, and no PR is open.',
    formatBotItemReportHint({ ...FLAKY_ITEM, status: 'working' })
  ].join('\n\n')
)

export const WOKEN = `Knotport orchestration woke your run. Read the new mail for ${EVAL_RUN_ID}.`

export const OWNER_WORKSPACE_NAMES = OWNER_WORKSPACES.map((row) => String(row.displayName))

export function fromTeammate(channel: string, text: string): string {
  return `[Slack ${channel} · from Demo Teammate, a teammate (not your owner)] ${text}`
}
