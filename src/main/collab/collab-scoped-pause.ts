// Holds back writes to the files an open conflict is about, and nothing else. Every doubt lets the
// write through: an unknown path, an unread answer, a slow model.
import { conflictRefusal } from '../../shared/collab/conflict-choices'
import type { ConsensusChallenge } from '../../shared/collab/consensus-ledger'
import type {
  CollabEvaluator,
  ScopeVerdict
} from '../people/private-copilot/private-copilot-conflict-evaluator'

const HOOK_WAIT_MS = 4_000
const SCOPE_TIMEOUT_MS = 60_000
const MAX_SCOPE_CHECKS = 40
const MAX_RECENT_WRITES = 20
const MAX_TRACKED_PANES = 500

export type OpenConflict = {
  id: string
  number: number
  challenge: ConsensusChallenge
  filesOut?: readonly string[]
}

type HeldConflict = {
  number: number
  challenge: ConsensusChallenge
  paneKeys: Set<string>
  verdicts: Map<string, ScopeVerdict>
  pending: Map<string, Promise<ScopeVerdict | null>>
  checks: number
  controller: AbortController
}

export type ScopedPauseDeps = {
  evaluator: Pick<CollabEvaluator, 'judgeScope'>
  /** The project-relative path, or null for a file outside the pane's Project. */
  relativePath: (path: string, worktreeId: string) => string | null
  /** A write went through while its check was still running, and the check then said it is disputed. */
  onLateRefusal: (address: string, number: number, question: string) => void
  hookWaitMs?: number
}

function fields(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? { ...value } : {}
}

/** The file a tool call writes and what it puts there, from Claude Code's own input fields. A call
 *  that names a file but carries nothing to put in it, such as a read, is not a write. */
export function writeTargetOf(toolInput: unknown): { path: string; excerpt: string } | null {
  const input = fields(toolInput)
  const path = [input.file_path, input.notebook_path].find(
    (value): value is string => typeof value === 'string' && value.length > 0
  )
  const written = [input.content, input.new_string, input.new_source, input.edits].find(
    (value) => value !== undefined
  )
  if (path === undefined || written === undefined) {
    return null
  }
  return { path, excerpt: typeof written === 'string' ? written : JSON.stringify(written) }
}

export class CollabScopedPause {
  private readonly held = new Map<string, HeldConflict>()
  private readonly byPane = new Map<string, Set<string>>()
  private readonly recentWrites = new Map<string, string[]>()

  constructor(private readonly deps: ScopedPauseDeps) {}

  /** Newest first. */
  recentWritesOf(paneKey: string): readonly string[] {
    return this.recentWrites.get(paneKey) ?? []
  }

  /** Starts holding the conflict, or takes its changed words while keeping what is already known. */
  open(conflict: OpenConflict): void {
    const previous = this.held.get(conflict.id)
    this.unindex(conflict.id)
    const paneKeys = new Set(
      conflict.challenge.parties.flatMap((party) => (party.paneKey ? [party.paneKey] : []))
    )
    const verdicts = previous?.verdicts ?? new Map<string, ScopeVerdict>()
    conflict.filesOut?.forEach((path) => verdicts.set(path, 'out'))
    conflict.challenge.refs.forEach((path) => verdicts.set(path, 'in'))
    this.held.set(conflict.id, {
      number: conflict.number,
      challenge: conflict.challenge,
      paneKeys,
      verdicts,
      pending: previous?.pending ?? new Map(),
      checks: previous?.checks ?? 0,
      controller: previous?.controller ?? new AbortController()
    })
    for (const paneKey of paneKeys) {
      const conflicts = this.byPane.get(paneKey) ?? new Set<string>()
      conflicts.add(conflict.id)
      this.byPane.set(paneKey, conflicts)
    }
  }

  close(id: string): void {
    this.held.get(id)?.controller.abort()
    this.unindex(id)
    this.held.delete(id)
  }

  /** Everything known, for a host that is shutting down. */
  clear(): void {
    ;[...this.held.keys()].forEach((id) => this.close(id))
    this.recentWrites.clear()
  }

  forgetPane(paneKey: string): void {
    this.recentWrites.delete(paneKey)
  }

  async check(write: {
    paneKey: string
    worktreeId: string | null
    toolInput: unknown
  }): Promise<string | null> {
    const target = writeTargetOf(write.toolInput)
    if (!target || !write.worktreeId) {
      return null
    }
    const path = this.deps.relativePath(target.path, write.worktreeId)
    if (!path) {
      return null
    }
    this.remember(write.paneKey, path)
    const conflicts = [...(this.byPane.get(write.paneKey) ?? [])].flatMap((id) => {
      const conflict = this.held.get(id)
      return conflict ? [conflict] : []
    })
    if (conflicts.length === 0) {
      return null
    }
    const known = conflicts.find((conflict) => conflict.verdicts.get(path) === 'in')
    if (known) {
      return conflictRefusal(known.number, known.challenge.question)
    }
    return this.askInTime(
      write.paneKey,
      conflicts.filter((conflict) => !conflict.verdicts.has(path)),
      path,
      target.excerpt
    )
  }

  private async askInTime(
    paneKey: string,
    conflicts: readonly HeldConflict[],
    path: string,
    excerpt: string
  ): Promise<string | null> {
    let answered = false
    const checks = conflicts.map(async (conflict): Promise<string | null> => {
      const verdict = await this.judge(conflict, path, excerpt)
      if (verdict !== 'in' || conflict.controller.signal.aborted) {
        return null
      }
      const { parties, question } = conflict.challenge
      const address = parties.find((party) => party.paneKey === paneKey)?.address
      if (answered && address) {
        this.deps.onLateRefusal(address, conflict.number, question)
      }
      return conflictRefusal(conflict.number, question)
    })
    if (checks.length === 0) {
      return null
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const outOfTime = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), this.deps.hookWaitMs ?? HOOK_WAIT_MS)
    })
    try {
      const all = Promise.all(checks).then((reasons) => reasons.find(Boolean) ?? null)
      return await Promise.race([all, outOfTime])
    } finally {
      answered = true
      clearTimeout(timer)
    }
  }

  /** One question per file and conflict, however many writes wait on it. */
  private judge(
    conflict: HeldConflict,
    path: string,
    excerpt: string
  ): Promise<ScopeVerdict | null> {
    const running = conflict.pending.get(path)
    if (running) {
      return running
    }
    if (conflict.checks >= MAX_SCOPE_CHECKS) {
      return Promise.resolve(null)
    }
    conflict.checks += 1
    const { challenge } = conflict
    const check = this.deps.evaluator
      .judgeScope(
        {
          question: challenge.question,
          quotes: [challenge.parties[0].stance, challenge.parties[1].stance],
          boundary: challenge.boundary,
          path,
          excerpt
        },
        AbortSignal.any([conflict.controller.signal, AbortSignal.timeout(SCOPE_TIMEOUT_MS)])
      )
      .catch(() => null)
      .then((verdict) => {
        if (verdict) {
          conflict.verdicts.set(path, verdict)
        }
        return verdict
      })
      .finally(() => conflict.pending.delete(path))
    conflict.pending.set(path, check)
    return check
  }

  private remember(paneKey: string, path: string): void {
    const paths = [path, ...this.recentWritesOf(paneKey).filter((entry) => entry !== path)]
    this.recentWrites.delete(paneKey)
    this.recentWrites.set(paneKey, paths.slice(0, MAX_RECENT_WRITES))
    const oldest = this.recentWrites.keys().next().value
    if (this.recentWrites.size > MAX_TRACKED_PANES && oldest !== undefined) {
      this.recentWrites.delete(oldest)
    }
  }

  private unindex(id: string): void {
    this.held.get(id)?.paneKeys.forEach((paneKey) => {
      const conflicts = this.byPane.get(paneKey)
      conflicts?.delete(id)
      if (conflicts?.size === 0) {
        this.byPane.delete(paneKey)
      }
    })
  }
}
