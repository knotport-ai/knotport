// Live work signals. They describe the present only, so they are held in memory and never written.
import { isSignalLive, WORK_SIGNAL_TTL_MS, type WorkSignal } from '../../shared/collab/work-signal'
import { generateCollabId } from './consensus-ledger-io'

export type WorkSignalInput = Omit<
  WorkSignal,
  'id' | 'spaceId' | 'createdAt' | 'updatedAt' | 'expiresAt'
>

export class WorkSignalStore {
  private readonly projects = new Map<string, Map<string, WorkSignal>>()

  constructor(
    private readonly deps: { now?: () => number; onChanged?: (projectId: string) => void } = {}
  ) {}

  /** A pane holds one signal: setting it again replaces the words, keeps the id and starts the
   *  lifetime over, so a conflict found about the pane stays about the same line of work. */
  set(input: WorkSignalInput): WorkSignal {
    const now = this.now()
    const previous = this.list(input.projectId).find((entry) => entry.paneKey === input.paneKey)
    this.clearPane(input.paneKey, input.projectId)
    const signal: WorkSignal = {
      ...input,
      id: previous?.id ?? generateCollabId('s'),
      spaceId: null,
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
      expiresAt: now + WORK_SIGNAL_TTL_MS
    }
    const project = this.projects.get(input.projectId) ?? new Map<string, WorkSignal>()
    project.set(signal.id, signal)
    this.projects.set(input.projectId, project)
    this.deps.onChanged?.(input.projectId)
    return signal
  }

  /** Live signals, oldest first. Expired ones are dropped as they are found. */
  list(projectId: string): WorkSignal[] {
    const project = this.projects.get(projectId)
    if (!project) {
      return []
    }
    const now = this.now()
    for (const [id, signal] of project) {
      if (!isSignalLive(signal, now)) {
        project.delete(id)
      }
    }
    if (project.size === 0) {
      this.projects.delete(projectId)
    }
    return [...project.values()].sort((a, b) => a.updatedAt - b.updatedAt)
  }

  get(projectId: string, id: string): WorkSignal | undefined {
    return this.list(projectId).find((signal) => signal.id === id)
  }

  ofPane(projectId: string, paneKey: string): WorkSignal | undefined {
    return this.list(projectId).find((signal) => signal.paneKey === paneKey)
  }

  clear(projectId: string, paneKey: string): boolean {
    const signal = this.ofPane(projectId, paneKey)
    if (!signal) {
      return false
    }
    this.clearPane(paneKey)
    return true
  }

  /** Drops the pane's signal everywhere; `except` is a Project about to receive its new one. */
  clearPane(paneKey: string, except?: string): void {
    for (const [projectId, project] of this.projects) {
      for (const [id, signal] of project) {
        if (signal.paneKey !== paneKey) {
          continue
        }
        project.delete(id)
        if (projectId !== except) {
          this.deps.onChanged?.(projectId)
        }
      }
      if (project.size === 0) {
        this.projects.delete(projectId)
      }
    }
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }
}
