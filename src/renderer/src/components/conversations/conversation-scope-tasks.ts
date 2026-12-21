// Lightweight per-conversation scoped task persistence stored in `<scopeDir>/tasks.json`
// so users can create, track, and close tasks directly inside any People 1:1 DM or Group Home sidebar.
import { useCallback, useEffect, useState } from 'react'
import type { BotItemStatus } from '../../../../shared/bots/bot-items'
import type { ConversationScopeKind } from '../../../../shared/conversations/conversation-scope-types'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { joinPath } from '@/lib/path'

export type ConversationScopedTask = {
  id: string
  title: string
  status: BotItemStatus
  createdAt: number
  updatedAt: number
}

const VALID_STATUSES = new Set<BotItemStatus>([
  'needs_you',
  'working',
  'waiting',
  'planned',
  'done',
  'canceled'
])

function parseTasksFile(raw: string): ConversationScopedTask[] {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return []
    }
    const items: ConversationScopedTask[] = []
    for (const entry of parsed) {
      if (typeof entry !== 'object' || entry === null) {
        continue
      }
      const record = entry as Record<string, unknown>
      if (
        typeof record.id === 'string' &&
        typeof record.title === 'string' &&
        record.title.trim() &&
        typeof record.status === 'string' &&
        VALID_STATUSES.has(record.status as BotItemStatus)
      ) {
        const now = Date.now()
        items.push({
          id: record.id,
          title: record.title.trim(),
          status: record.status as BotItemStatus,
          createdAt: typeof record.createdAt === 'number' ? record.createdAt : now,
          updatedAt: typeof record.updatedAt === 'number' ? record.updatedAt : now
        })
      }
    }
    return items
  } catch {
    return []
  }
}

export function useConversationScopedTasks(args: {
  accountId?: string | null
  kind: ConversationScopeKind
  scopeId: string
  title?: string
}): {
  tasks: readonly ConversationScopedTask[]
  loading: boolean
  addTask: (title: string, status?: BotItemStatus) => Promise<void>
  setTaskStatus: (id: string, status: BotItemStatus) => Promise<void>
  removeTask: (id: string) => Promise<void>
} {
  const { accountId, kind, scopeId, title } = args
  const [tasksPath, setTasksPath] = useState<string | null>(null)
  const [tasks, setTasks] = useState<ConversationScopedTask[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    setTasks([])
    setTasksPath(null)
    setLoading(true)
    const ensure = window.api?.chat?.ensureScope
    if (!ensure || !scopeId || !accountId) {
      setLoading(false)
      return
    }
    // The title heads memory that Bots replying in this chat read. A contact's may be your remark for
    // them, which nobody else may see, so only a group's is passed on.
    void ensure({ accountId, kind, scopeId, title: kind === 'group' ? title : undefined })
      .then(async (scope) => {
        if (cancelled || !scope.scopeDir) {
          return
        }
        const filePath = joinPath(scope.scopeDir, 'tasks.json')
        setTasksPath(filePath)
        const pathExists = window.api?.fs?.pathExists
        if (pathExists) {
          const exists = await pathExists({ filePath }).catch(() => false)
          if (!exists) {
            return
          }
        }
        const readResult = await window.api?.fs?.readFile({ filePath }).catch(() => null)
        if (!cancelled && readResult && typeof readResult.content === 'string') {
          setTasks(parseTasksFile(readResult.content))
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) {
          setLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [accountId, kind, scopeId, title])

  const persist = useCallback(
    async (next: ConversationScopedTask[]) => {
      setTasks(next)
      if (tasksPath && window.api?.fs?.writeFile) {
        await window.api.fs
          .writeFile({ filePath: tasksPath, content: `${JSON.stringify(next, null, 2)}\n` })
          .catch(() => {})
      }
    },
    [tasksPath]
  )

  const addTask = useCallback(
    async (rawTitle: string, status: BotItemStatus = 'planned') => {
      const trimmed = rawTitle.trim()
      if (!trimmed) {
        return
      }
      const now = Date.now()
      const created: ConversationScopedTask = {
        id: createNonSecureContextUuid(),
        title: trimmed,
        status,
        createdAt: now,
        updatedAt: now
      }
      await persist([created, ...tasks])
    },
    [persist, tasks]
  )

  const setTaskStatus = useCallback(
    async (id: string, status: BotItemStatus) => {
      const now = Date.now()
      await persist(
        tasks.map((task) => (task.id === id ? { ...task, status, updatedAt: now } : task))
      )
    },
    [persist, tasks]
  )

  const removeTask = useCallback(
    async (id: string) => {
      await persist(tasks.filter((task) => task.id !== id))
    },
    [persist, tasks]
  )

  return { tasks, loading, addTask, setTaskStatus, removeTask }
}
