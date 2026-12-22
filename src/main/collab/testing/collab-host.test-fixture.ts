// A host for shared Project work: the real stores and tables in memory, and a scripted model.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { vi } from 'vitest'
import { BotItemsStore } from '../../bots/bot-items-store'
import type {
  ConflictQuestion,
  ConflictVerdict,
  ScopeQuestion,
  ScopeVerdict
} from '../../people/private-copilot/private-copilot-conflict-evaluator'
import { OrchestrationDb } from '../../runtime/orchestration/db/orchestration-db'
import type { CollabNotice } from '../collab-agent-notice'
import type { CollabItems } from '../collab-needs-you-bridge'
import type { CollabCaller } from '../collab-raised-conflicts'
import { CollabService } from '../collab-service'

export const PROJECT = { id: 'p1', displayName: 'Relay', sourceRepoIds: ['r1'] }
export const REPO_PATH = '/work/relay'
export const WORKTREE = `r1::${REPO_PATH}`
export const BOT = 'bot_local'

export type CollabTestHost = ReturnType<typeof collabTestHost>

export function collabTestHost({ botId = BOT }: { botId?: string | null } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'collab-'))
  const db = new OrchestrationDb(':memory:')
  const itemStore = BotItemsStore.open(':memory:')
  const listeners = new Set<(uids: readonly string[]) => void>()
  const mail: { to: string; notice: CollabNotice }[] = []
  const judgeConflict = vi.fn(
    async (_question: ConflictQuestion): Promise<ConflictVerdict | null> => ({ verdict: 'none' })
  )
  const judgeScope = vi.fn(async (_question: ScopeQuestion): Promise<ScopeVerdict | null> => 'out')
  const store: ReturnType<CollabItems['store']> = {
    add: async (...args) => itemStore.add(...args),
    set: async (...args) => itemStore.set(...args),
    close: async (...args) => itemStore.close(...args),
    events: async (...args) => itemStore.events(...args),
    get: async (...args) => itemStore.get(...args),
    markMailSent: async (...args) => itemStore.markMailSent(...args)
  }
  const items: CollabItems = {
    store: () => store,
    changed: () => {},
    onChanged: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    suppressMail: () => () => {}
  }
  const startService = (): CollabService =>
    new CollabService({
      projects: () => ({
        getRepo: (repoId) =>
          repoId === 'r1'
            ? { id: 'r1', path: REPO_PATH, connectionId: null, executionHostId: undefined }
            : undefined,
        getProjects: () => [PROJECT]
      }),
      folderOf: (projectId) => join(root, `project-${projectId}`),
      evaluator: { judgeConflict, judgeScope },
      db: () => db,
      notify: (to, notice) => mail.push({ to, notice }),
      needsYou: { items: () => items, botId: () => botId, homeChatOf: async () => 'chat_home' },
      debounceMs: 5,
      hookWaitMs: 50
    })
  const service = startService()
  return {
    root,
    folder: join(root, `project-${PROJECT.id}`),
    db,
    itemStore,
    mail,
    judgeConflict,
    judgeScope,
    service,
    startService,
    caller: (name: string, over: Partial<CollabCaller> = {}): CollabCaller => ({
      project: PROJECT,
      paneKey: `pane-${name}`,
      sessionId: null,
      address: `term_${name}`,
      worktreeId: WORKTREE,
      taskId: null,
      label: `Worker ${name}`,
      ...over
    }),
    /** What the owner says on the card, the way the desk and the phone both say it. */
    reply: (uid: string, words: string): void => {
      itemStore.ownerComment(uid, words, { kind: 'owner' })
      listeners.forEach((listener) => listener([uid]))
    },
    dismiss: (uid: string): void => {
      itemStore.ownerDismiss([uid], { kind: 'owner' })
      listeners.forEach((listener) => listener([uid]))
    },
    dispose: (): void => {
      service.dispose()
      itemStore.dispose()
      db.close()
      rmSync(root, { recursive: true, force: true })
    }
  }
}

/** A supervised worker that is running its task right now. */
export function startWorker(db: OrchestrationDb): { taskId: string; dispatchId: string } {
  const task = db.createTask({ runId: 'run_legacy_local', spec: 'Test the relay' })
  const { dispatch } = db.createStartingWorkerDispatch({
    creator: { kind: 'system' },
    maxDepth: 10,
    taskId: task.id,
    startOptions: { agent: 'codex' }
  })
  db.db
    .prepare("UPDATE worker_dispatches SET state = 'ready' WHERE dispatch_id = ?")
    .run(dispatch.id)
  return { taskId: task.id, dispatchId: dispatch.id }
}

export function stopWorker(db: OrchestrationDb, dispatchId: string): void {
  db.beginWorkerStop(dispatchId, 'epoch_1')
  db.settleWorkerStop(dispatchId)
}
