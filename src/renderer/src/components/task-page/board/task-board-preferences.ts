import { useSyncExternalStore } from 'react'
import {
  TASK_BOARD_COLUMN_IDS,
  type TaskBoardColumnId
} from '../../../../../shared/work-items/task-board-status'
import { isTaskProvider, type TaskProvider } from '../../../../../shared/work-items/task-providers'

export type TaskPageView = 'quadrant' | 'board' | 'list'
export type TaskBoardSource = 'all' | 'knotport' | TaskProvider
export type TaskBoardTab = 'all' | 'mine' | 'agents'

export type TaskBoardPreferences = {
  view: TaskPageView
  source: TaskBoardSource
  tab: TaskBoardTab
  collapsed: readonly TaskBoardColumnId[]
  hidden: readonly string[]
}

// Why local storage: a per-device view preference, kept out of the strict cross-version taskResumeState.
const STORAGE_KEY = 'knotport.tasks.boardPreferences'
const HIDDEN_LIMIT = 500
const DEFAULTS: TaskBoardPreferences = {
  view: 'quadrant',
  source: 'all',
  tab: 'all',
  collapsed: ['done'],
  hidden: []
}

function sanitize(value: unknown): TaskBoardPreferences {
  if (!value || typeof value !== 'object') {
    return DEFAULTS
  }
  const input = value as Record<string, unknown>
  const columns = new Set<string>(TASK_BOARD_COLUMN_IDS)
  return {
    view: input.view === 'board' || input.view === 'list' ? input.view : DEFAULTS.view,
    source:
      input.source === 'all' || input.source === 'knotport' || isTaskProvider(input.source)
        ? input.source
        : DEFAULTS.source,
    tab: input.tab === 'mine' || input.tab === 'agents' ? input.tab : 'all',
    collapsed: Array.isArray(input.collapsed)
      ? input.collapsed.filter((id): id is TaskBoardColumnId => columns.has(id as string))
      : DEFAULTS.collapsed,
    hidden: Array.isArray(input.hidden)
      ? input.hidden.filter((key): key is string => typeof key === 'string').slice(-HIDDEN_LIMIT)
      : []
  }
}

function read(): TaskBoardPreferences {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    return raw ? sanitize(JSON.parse(raw)) : DEFAULTS
  } catch {
    return DEFAULTS
  }
}

let snapshot: TaskBoardPreferences | null = null
const listeners = new Set<() => void>()

function getSnapshot(): TaskBoardPreferences {
  snapshot ??= read()
  return snapshot
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function updateTaskBoardPreferences(patch: Partial<TaskBoardPreferences>): void {
  snapshot = sanitize({ ...getSnapshot(), ...patch })
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot))
  } catch {}
  for (const listener of listeners) {
    listener()
  }
}

export function useTaskBoardPreferences(): TaskBoardPreferences {
  return useSyncExternalStore(subscribe, getSnapshot, () => DEFAULTS)
}

export function toggleTaskBoardColumnCollapsed(column: TaskBoardColumnId): void {
  const collapsed = new Set(getSnapshot().collapsed)
  if (collapsed.has(column)) {
    collapsed.delete(column)
  } else {
    collapsed.add(column)
  }
  updateTaskBoardPreferences({ collapsed: [...collapsed] })
}

export function hideTaskBoardItem(key: string): void {
  const hidden = getSnapshot().hidden.filter((existing) => existing !== key)
  updateTaskBoardPreferences({ hidden: [...hidden, key] })
}

export function unhideTaskBoardItem(key: string): void {
  updateTaskBoardPreferences({
    hidden: getSnapshot().hidden.filter((existing) => existing !== key)
  })
}
