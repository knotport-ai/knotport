import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { useRef } from 'react'
import { StatusBarResources } from '../../composition/StatusBarResources'
import type {
  ChatAgentMemory,
  MemorySnapshot,
  WorktreeMemory
} from '../../../../../../shared/diagnostics/process-stats-types'
import type { PtyListedSession } from '../../../../../../shared/terminal/pty/lifecycle/pty-listed-session'
import type { WorkspaceSpaceAnalysis } from '../../../../../../shared/workspace-disk-space/workspace-space-types'
import type { AppState } from '../../../../store/types'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../../shared/worktree/types'
import type { TerminalTab } from '../../../../../../shared/workspace-layout/terminal-tab-types'
import { makeWorktree } from '../../../../store/slices/worktrees/worktree.test-fixture'

const GiB = 1024 * 1024 * 1024
const MiB = 1024 * 1024

const BASE_SNAPSHOT: Omit<MemorySnapshot, 'app' | 'worktrees' | 'totalCpu' | 'totalMemory'> = {
  host: {
    totalMemory: 36 * GiB,
    freeMemory: 8 * GiB,
    availableMemory: 14 * GiB,
    availableMemorySource: 'free-memory',
    usedMemory: 22 * GiB,
    memoryUsagePercent: 61,
    cpuCoreCount: 14,
    loadAverage1m: 2.1
  },
  processMemoryMetric: 'footprint',
  collectedAt: 1
}

// ---- Polished-popover scenarios: made-up projects, workspaces and chats at a set popover width ----

type ScenarioKind =
  | 'normal'
  | 'worst'
  | 'stale'
  | 'empty'
  | 'ptys'
  | 'manyPtys'
  | 'spaceScanned'
  | 'spaceFailed'

const LONG_CHAT_NAMES = [
  'Refactor the billing reconciliation job to stream rows instead of loading everything',
  'Investigate flaky checkout test that only fails on the second retry in CI',
  'Draft migration plan for moving session storage to the new key-value service',
  'Why does the onboarding tour skip step three when the window is narrow?'
]

function chat(
  id: string,
  name: string | null,
  cpu: number,
  mb: number,
  agent = 'claude'
): ChatAgentMemory {
  return { agentSessionId: id, agent, name, cpu, memory: Math.round(mb * MiB) }
}

function workspace(
  repoId: string,
  repoName: string,
  id: string,
  name: string,
  chats: ChatAgentMemory[],
  terminals: { id: string; cpu: number; mb: number }[] = []
): WorktreeMemory {
  const sessions = terminals.map((term, index) => ({
    sessionId: term.id,
    paneKey: null,
    pid: 5000 + index,
    cpu: term.cpu,
    memory: Math.round(term.mb * MiB)
  }))
  const all = [...chats, ...sessions]
  return {
    worktreeId: id,
    worktreeName: name,
    repoId,
    repoName,
    cpu: all.reduce((sum, item) => sum + item.cpu, 0),
    memory: all.reduce((sum, item) => sum + item.memory, 0),
    sessions,
    chats,
    history: []
  }
}

function scenarioWorktrees(kind: ScenarioKind): WorktreeMemory[] {
  if (kind === 'empty') {
    return []
  }
  const normal = [
    workspace(
      'repo-atlas',
      'atlas-web',
      'wt-atlas-main',
      'main',
      [
        chat('c1', 'Tidy up the settings page spacing', 34.2, 412),
        chat('c2', 'Add retry to webhook sender', 0.3, 188, 'codex')
      ],
      [{ id: 'term-atlas-1', cpu: 0, mb: 42 }]
    ),
    workspace('repo-atlas', 'atlas-web', 'wt-atlas-login', 'fix-login-redirect', [
      chat('c3', null, 0, 96)
    ]),
    workspace('repo-home', '~', 'wt-home', 'scratch', [
      chat('c4', 'Summarize meeting notes', 1.4, 220)
    ]),
    workspace(
      'repo-notes',
      'notes-api',
      'wt-notes-main',
      'main',
      [],
      [{ id: 'term-notes-1', cpu: 0.7, mb: 64 }]
    )
  ]
  if (kind !== 'worst') {
    return normal
  }
  const many = Array.from({ length: 42 }, (_, index) =>
    chat(
      `w${index}`,
      `${LONG_CHAT_NAMES[index % LONG_CHAT_NAMES.length]} (${index + 1})`,
      index % 5 === 0 ? 304.2 / (index + 1) : 0,
      90 + ((index * 37) % 400)
    )
  )
  return [
    workspace(
      'repo-atlas',
      'atlas-web',
      'wt-atlas-long',
      'feature/checkout-flow-redesign-with-a-very-long-branch-name-for-testing',
      many.slice(0, 24),
      [{ id: 'term-atlas-1', cpu: 0, mb: 42 }]
    ),
    workspace('repo-home', '~', 'wt-home', 'scratch', many.slice(24)),
    ...normal.filter((wt) => wt.worktreeId !== 'wt-home')
  ]
}

function scenarioSnapshot(kind: ScenarioKind): MemorySnapshot {
  const worktrees = scenarioWorktrees(kind)
  const agents = worktrees.reduce(
    (sum, wt) => sum + (wt.chats ?? []).reduce((acc, item) => acc + item.memory, 0),
    0
  )
  const terminals = worktrees.reduce(
    (sum, wt) => sum + wt.sessions.reduce((acc, item) => acc + item.memory, 0),
    0
  )
  const knotport = Math.round(2.31 * GiB)
  return {
    ...BASE_SNAPSHOT,
    app: {
      cpu: 12.6,
      memory: knotport,
      main: { cpu: 3.1, memory: Math.round(0.42 * GiB) },
      renderer: { cpu: 9.5, memory: Math.round(1.6 * GiB) },
      other: { cpu: 0, memory: Math.round(0.29 * GiB) },
      history: []
    },
    agentProcesses: { cpu: 0, memory: agents },
    // Embedded browser tabs get their own legend column and row when they use memory.
    ...(kind === 'empty' ? {} : { browserProcesses: { cpu: 2.4, memory: Math.round(1.1 * GiB) } }),
    worktrees,
    totalCpu: 12.6,
    totalMemory: knotport + agents + terminals + (kind === 'empty' ? 0 : Math.round(1.1 * GiB))
  }
}

const SCENARIO_PTYS: PtyListedSession[] = [
  {
    id: 'term-atlas-1',
    incarnationId: 'inc-1',
    fencedTermination: true,
    cwd: '/work/atlas-web',
    title: 'zsh',
    worktreeId: 'wt-atlas-main',
    foregroundProcess: 'node',
    agentOwnership: 'absent'
  },
  {
    id: 'term-notes-1',
    incarnationId: 'inc-2',
    fencedTermination: true,
    cwd: '/work/notes-api',
    title: 'dev server',
    worktreeId: 'wt-notes-main',
    agentOwnership: 'absent'
  },
  {
    id: 'orphan-1',
    incarnationId: 'inc-3',
    fencedTermination: true,
    cwd: '/work/old-checkout',
    title: 'Terminal',
    agentOwnership: 'absent'
  },
  {
    id: 'orphan-2',
    incarnationId: 'inc-4',
    fencedTermination: true,
    cwd: '/work/old-checkout/packages/a-really-long-nested-directory-name',
    title: 'Terminal 2',
    agentOwnership: 'absent'
  }
]

// Enough terminals that the PTY list must scroll inside the popover's height cap.
const MANY_PTYS: PtyListedSession[] = [
  ...SCENARIO_PTYS,
  ...Array.from({ length: 30 }, (_, index) => ({
    id: `orphan-extra-${index}`,
    incarnationId: `inc-extra-${index}`,
    fencedTermination: true,
    cwd: `/work/scratch/run-${index + 1}`,
    title: `Terminal ${index + 3}`,
    agentOwnership: 'absent' as const
  }))
]

const SCENARIO_SPACE: WorkspaceSpaceAnalysis = {
  scannedAt: Date.now() - 4 * 60 * 1000,
  totalSizeBytes: Math.round(61.8 * GiB),
  reclaimableBytes: Math.round(23.4 * GiB),
  worktreeCount: 14,
  scannedWorktreeCount: 14,
  unavailableWorktreeCount: 0,
  repos: [],
  worktrees: []
}

function scenarioStore(kind: ScenarioKind): Partial<AppState> {
  const repo = (id: string, displayName: string): Repo => ({
    id,
    displayName,
    path: `/work/${displayName}`,
    badgeColor: '#4f46e5',
    addedAt: 0
  })
  const wt = (id: string, repoId: string, displayName: string): Worktree =>
    makeWorktree({
      id,
      repoId,
      displayName,
      path: `/work/${id}`,
      isMainWorktree: displayName === 'main'
    })
  const tab = (id: string, worktreeId: string, ptyId: string, title: string): TerminalTab => ({
    id,
    worktreeId,
    ptyId,
    title,
    customTitle: null,
    color: null,
    sortOrder: 0,
    createdAt: 1
  })
  return {
    memorySnapshot: scenarioSnapshot(kind),
    workspaceSessionReady: true,
    repos: [repo('repo-atlas', 'atlas-web'), repo('repo-notes', 'notes-api')],
    worktreesByRepo: {
      'repo-atlas': [
        wt('wt-atlas-main', 'repo-atlas', 'main'),
        wt('wt-atlas-login', 'repo-atlas', 'fix-login-redirect')
      ],
      'repo-notes': [wt('wt-notes-main', 'repo-notes', 'main')]
    },
    tabsByWorktree: {
      'wt-atlas-main': [tab('tab-a', 'wt-atlas-main', 'term-atlas-1', 'zsh')],
      'wt-notes-main': [tab('tab-n', 'wt-notes-main', 'term-notes-1', 'dev server')]
    },
    ...(kind === 'spaceScanned' ? { workspaceSpaceAnalysis: SCENARIO_SPACE } : {}),
    ...(kind === 'spaceFailed'
      ? {
          workspaceSpaceScanError:
            'Could not measure /work/atlas-web/.worktrees/feature-checkout-flow: permission denied while reading node_modules/.cache (EACCES).'
        }
      : {})
  }
}

function selectResourceTab(index: 1 | 2): void {
  document
    .querySelector<HTMLButtonElement>(
      `[data-slot="popover-content"] [role="tab"]:nth-child(${index})`
    )
    ?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
}

/** A plain button that opens the Resource Manager, standing in for the control center. */
function ResourcesOpener(): React.JSX.Element {
  const anchorRef = useRef<HTMLButtonElement>(null)
  return (
    <div className="relative">
      <StatusBarResources showResourceUsage showPorts={false} showSsh={false} anchorRef={anchorRef}>
        {({ open }) => (
          <button
            ref={anchorRef}
            type="button"
            data-resources-opener=""
            disabled={!open}
            onClick={() => open?.()}
          >
            Resources
          </button>
        )}
      </StatusBarResources>
    </div>
  )
}

/** `width` null keeps the popover's own width and height, as the status bar opens it. */
async function openResourcePopover(
  frame: HTMLElement,
  width: number | null
): Promise<HTMLElement | null> {
  // The panel's code loads lazily, so its opener takes a moment to be ready.
  let clicked = false
  for (let i = 0; i < 200; i++) {
    await new Promise(requestAnimationFrame)
    if (!clicked) {
      const opener = frame.querySelector<HTMLButtonElement>('[data-resources-opener]:enabled')
      opener?.click()
      clicked = Boolean(opener)
    }
    const popover = document.querySelector<HTMLElement>('[data-slot="popover-content"]')
    if (popover) {
      if (width !== null) {
        popover.style.width = `${width}px`
        popover.style.maxHeight = '560px'
      }
      return popover
    }
  }
  return null
}

function popoverScenario(
  kind: ScenarioKind,
  width: number | null,
  interact?: (frame: HTMLElement) => Promise<void>,
  tab?: 1 | 2
) {
  return defineFixture({
    width: (width ?? 448) + 32,
    store: scenarioStore(kind),
    setup: () => {
      const snapshot = scenarioSnapshot(kind)
      window.api.memory.getSnapshot = async () => snapshot
      window.api.pty.listSessions = async () => {
        if (kind === 'stale') {
          throw new Error('Fixture PTY inventory unavailable')
        }
        return kind === 'empty' ? [] : kind === 'manyPtys' ? MANY_PTYS : SCENARIO_PTYS
      }
    },
    render: () => (
      <div className="flex h-[600px] items-end justify-end">
        <ResourcesOpener />
      </div>
    ),
    interact:
      interact ??
      (async (frame) => {
        await openResourcePopover(frame, width)
        // The last-used tab is remembered across popovers, so pick one explicitly.
        selectResourceTab(tab ?? (kind === 'ptys' || kind === 'manyPtys' ? 2 : 1))
      })
  })
}

// The popover at its own size in a 600px-tall window: content height up to its cap, footer under it.
export const ownSizeEmpty = popoverScenario('empty', null)
export const ownSizeNormal = popoverScenario('normal', null)
export const ownSizeWorst = popoverScenario('worst', null)
export const ownSizeNoPtys = popoverScenario('empty', null, undefined, 2)
export const ownSizePtys = popoverScenario('ptys', null)
export const ownSizeManyPtys = popoverScenario('manyPtys', null, async (frame) => {
  await openResourcePopover(frame, null)
  selectResourceTab(2)
  for (let i = 0; i < 20; i++) {
    await new Promise(requestAnimationFrame)
    const group = [
      ...document.querySelectorAll<HTMLButtonElement>('[data-slot="popover-content"] button')
    ].find((button) => button.textContent?.startsWith('Not in a tab'))
    if (group) {
      group.click()
      return
    }
  }
})

// Polished-popover states at a chosen popover width; made-up data only.
export const normal380 = popoverScenario('normal', 380)
export const normal320 = popoverScenario('normal', 320)
export const worst320 = popoverScenario('worst', 320)
export const worst380 = popoverScenario('worst', 380)
export const worst416 = popoverScenario('worst', 416)
export const stale380 = popoverScenario('stale', 380)
export const empty380 = popoverScenario('empty', 380)
export const ptys380 = popoverScenario('ptys', 380)
export const ptys320 = popoverScenario('ptys', 320)
export const spaceScanned380 = popoverScenario('spaceScanned', 380)
export const menuOpen380 = popoverScenario('normal', 380, async (frame) => {
  await openResourcePopover(frame, 380)
  selectResourceTab(1)
  document
    .querySelector<HTMLButtonElement>(
      '[data-slot="popover-content"] button[aria-label="More actions"]'
    )
    ?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
})
export const spaceFailed320 = popoverScenario('spaceFailed', 320, async (frame) => {
  await openResourcePopover(frame, 320)
  selectResourceTab(1)
  await new Promise(requestAnimationFrame)
  const status = [
    ...document.querySelectorAll<HTMLElement>('[data-slot="popover-content"] span')
  ].find((el) => el.textContent === 'Scan failed')
  status?.focus()
})
