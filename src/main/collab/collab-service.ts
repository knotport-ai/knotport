// Shared Project work on this computer: who is doing what, what was agreed, and what collides.
import {
  adjacentNotice,
  conflictAnswerOf,
  conflictNotice,
  type ConflictAnswer
} from '../../shared/collab/conflict-choices'
import type { ConsensusEntry, ConsensusWeight } from '../../shared/collab/consensus-ledger'
import {
  consensusIndexLines,
  renderConsensusMarkdown,
  type ConsensusIndex
} from '../../shared/collab/consensus-render'
import { collabRelativePath, redactCollabText } from '../../shared/collab/collab-redaction'
import { normalizeMemoryText } from '../../shared/bot-memory/ledger'
import type { WorkSignal } from '../../shared/collab/work-signal'
import type { CollabHookPorts } from '../agent-hooks/collab-hook-ports'
import type { CollabEvaluator } from '../people/private-copilot/private-copilot-conflict-evaluator'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { CollabNotice } from './collab-agent-notice'
import {
  CollabConflictDetector,
  type CollabCheck,
  type FoundConflict
} from './collab-conflict-detector'
import { CollabConflictGate } from './collab-conflict-gate'
import {
  challengeRaisedBy,
  conflictRaisedBy,
  type AgentChallenge,
  type CollabCaller
} from './collab-raised-conflicts'
import { CollabNeedsYouBridge, type CollabNeedsYouPorts } from './collab-needs-you-bridge'
import {
  collabPathRoots,
  projectById,
  projectOfWorktree,
  type CollabProject,
  type CollabProjectStore
} from './collab-project-resolver'
import { CollabScopedPause } from './collab-scoped-pause'
import { ConsensusStore, type ConsensusActor } from './consensus-store'
import { WorkSignalStore } from './work-signal-store'

export type CollabSignalInput = Pick<WorkSignal, 'intent' | 'touching' | 'assumes' | 'state'>

export type CollabServiceDeps = {
  projects: () => CollabProjectStore | null
  folderOf: (projectId: string) => string
  evaluator: CollabEvaluator
  db: () => OrchestrationDb | null
  notify: (address: string, notice: CollabNotice) => void
  needsYou: Pick<CollabNeedsYouPorts, 'items' | 'botId' | 'homeChatOf'>
  now?: () => number
  debounceMs?: number
  hookWaitMs?: number
}

const OWNER: ConsensusActor = { authority: 'owner', source: null }
const KNOTPORT: ConsensusActor = { authority: 'bot', source: 'knotport' }
const actorOf = (caller: CollabCaller): ConsensusActor => ({
  authority: 'bot',
  source: caller.label
})

export class CollabService implements CollabHookPorts {
  readonly signals: WorkSignalStore
  readonly consensus: ConsensusStore
  private readonly pause: CollabScopedPause
  private readonly needsYou: CollabNeedsYouBridge
  private readonly gate: CollabConflictGate
  private readonly detector: CollabConflictDetector
  private readonly listeners = new Set<(projectId: string) => void>()

  constructor(private readonly deps: CollabServiceDeps) {
    const onChanged = (projectId: string): void =>
      this.listeners.forEach((listener) => listener(projectId))
    this.signals = new WorkSignalStore({ now: deps.now, onChanged })
    this.consensus = new ConsensusStore({
      folderOf: deps.folderOf,
      rootsOf: (projectId) => this.rootsOf(projectId),
      now: deps.now,
      onChanged
    })
    this.pause = new CollabScopedPause({
      evaluator: deps.evaluator,
      relativePath: (path, worktreeId) => this.relativePath(path, worktreeId),
      onLateRefusal: (address, number, question) =>
        deps.notify(address, conflictNotice(number, question)),
      hookWaitMs: deps.hookWaitMs
    })
    this.needsYou = new CollabNeedsYouBridge({
      ...deps.needsYou,
      now: deps.now,
      entryOf: (projectId, id) => this.consensus.read(projectId).byId.get(id),
      link: (projectId, id, needsYou) => {
        if (this.consensus.read(projectId).byId.get(id)?.state === 'conflicting') {
          this.consensus.linkConflict(projectId, id, { needsYou }, KNOTPORT)
        }
      },
      onReply: (projectId, id, reply) => {
        const challenge = this.consensus.read(projectId).byId.get(id)?.challenge
        if (challenge) {
          this.resolve(projectId, id, conflictAnswerOf(challenge, reply))
        }
      }
    })
    this.gate = new CollabConflictGate({
      consensus: this.consensus,
      pause: this.pause,
      needsYou: this.needsYou,
      db: deps.db,
      notify: deps.notify
    })
    this.detector = new CollabConflictDetector({
      signalsOf: (projectId) => this.signals.list(projectId),
      consensusOf: (projectId) => this.consensus.read(projectId),
      recentWritesOf: (paneKey) => this.pause.recentWritesOf(paneKey),
      evaluator: deps.evaluator,
      onConflict: (found) => this.raiseFound(found),
      onAdjacent: (signal, note) => {
        if (signal.address) {
          deps.notify(signal.address, adjacentNotice(note))
        }
      },
      now: deps.now,
      debounceMs: deps.debounceMs
    })
  }
  /** Picks up conflicts left open by the last run. */
  start(): void {
    for (const project of this.deps.projects()?.getProjects?.() ?? []) {
      try {
        this.gate.restore(project.id)
      } catch (error) {
        console.warn('[collab] could not read a Project ledger', error)
      }
    }
  }

  dispose(): void {
    this.detector.dispose()
    this.needsYou.dispose()
    this.pause.clear()
    this.listeners.clear()
  }

  onChanged(listener: (projectId: string) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  setSignal(
    caller: CollabCaller,
    input: CollabSignalInput
  ): { signal: WorkSignal; peers: WorkSignal[]; check: CollabCheck } {
    const roots = this.rootsOf(caller.project.id, [caller.worktreeId])
    const clean = (text: string): string => normalizeMemoryText(redactCollabText(text, roots))
    const { project, ...from } = caller
    const signal = this.signals.set({
      ...from,
      projectId: project.id,
      intent: clean(input.intent),
      touching: input.touching.map(clean),
      assumes: input.assumes.map(clean),
      state: input.state
    })
    return { signal, peers: this.peersOf(caller), check: this.detector.signalSet(signal) }
  }

  clearSignal(caller: CollabCaller): boolean {
    return this.signals.clear(caller.project.id, caller.paneKey)
  }

  propose(
    caller: CollabCaller,
    input: {
      claim: string
      why?: string
      rejected?: readonly string[]
      weight?: ConsensusWeight
      supersedes?: string
    }
  ): ConsensusEntry {
    const entry = this.consensus.propose(caller.project.id, input, actorOf(caller))
    this.detector.proposed(caller.project.id, entry, caller.paneKey)
    return entry
  }

  challenge(caller: CollabCaller, input: AgentChallenge): ConsensusEntry {
    return this.gate.raise(
      caller.project.id,
      challengeRaisedBy(caller, input, { signals: this.signals, consensus: this.consensus }),
      actorOf(caller)
    )
  }

  /** One entry in full, which counts as using it. */
  cite(caller: CollabCaller, ref: string): ConsensusEntry {
    return this.consensus.cite(caller.project.id, ref, actorOf(caller))
  }

  ratify(projectId: string, id: string, expectedVersion?: number): ConsensusEntry {
    return this.consensus.ratify(projectId, id, OWNER, expectedVersion)
  }

  withdraw(projectId: string, id: string, expectedVersion?: number): ConsensusEntry {
    return this.consensus.withdraw(projectId, id, OWNER, expectedVersion)
  }

  downgrade(projectId: string, id: string, expectedVersion?: number): ConsensusEntry {
    return this.consensus.downgrade(projectId, id, OWNER, expectedVersion)
  }

  resolve(
    projectId: string,
    id: string,
    answer: ConflictAnswer,
    expectedVersion?: number
  ): ConsensusEntry {
    return this.gate.resolve(projectId, id, answer, OWNER, expectedVersion)
  }

  /** What a new worker in this checkout should know; undefined when nothing is agreed. */
  indexForWorktree(worktreeId: string): ConsensusIndex | undefined {
    const project = this.projectOf(worktreeId)
    return project ? this.indexForProject(project.id) : undefined
  }

  indexForProject(projectId: string): ConsensusIndex | undefined {
    const index = consensusIndexLines(this.consensus.read(projectId), { nowMs: this.now() })
    return index.lines.length > 0 ? index : undefined
  }

  /** `CONSENSUS.md` as of now, or null for a Project with nothing written down. */
  markdownForProject(projectId: string): string | null {
    const folded = this.consensus.read(projectId)
    return folded.entries.length > 0 ? renderConsensusMarkdown(folded, { nowMs: this.now() }) : null
  }

  projectOf(worktreeId: string): CollabProject | null {
    const store = this.deps.projects()
    return store ? projectOfWorktree(store, worktreeId) : null
  }

  hasProject(projectId: string): boolean {
    const store = this.deps.projects()
    return store !== null && projectById(store, projectId) !== null
  }

  retryDeferredGates(db: OrchestrationDb): void {
    this.gate.retryDeferredGates(db)
  }

  paneEnded(paneKey: string): void {
    this.signals.clearPane(paneKey)
    this.pause.forgetPane(paneKey)
  }

  async checkWrite(write: Parameters<CollabHookPorts['checkWrite']>[0]): Promise<string | null> {
    try {
      return await this.pause.check(write)
    } catch (error) {
      console.warn('[collab] write check skipped', error)
      return null
    }
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private peersOf(caller: CollabCaller): WorkSignal[] {
    return this.signals
      .list(caller.project.id)
      .filter((signal) => signal.paneKey !== caller.paneKey)
  }

  private raiseFound(found: FoundConflict): void {
    this.gate.raise(
      found.projectId,
      conflictRaisedBy(found, this.rootsOf(found.projectId)),
      KNOTPORT
    )
  }

  private rootsOf(
    projectId: string,
    worktreeIds: readonly string[] = this.signals.list(projectId).map((entry) => entry.worktreeId)
  ): ReturnType<typeof collabPathRoots> {
    const store = this.deps.projects()
    return store ? collabPathRoots(store, projectId, worktreeIds) : { homeDir: '', repoRoots: [] }
  }

  private relativePath(path: string, worktreeId: string): string | null {
    const project = this.projectOf(worktreeId)
    return project ? collabRelativePath(path, this.rootsOf(project.id, [worktreeId])) : null
  }
}
