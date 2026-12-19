import React, { useCallback, useEffect, useMemo, useState } from 'react'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotItemsListRead } from '../../../../../shared/bots/bot-item-schema'
import type { KnotportWorkerDispatchStatus } from '../../../../../shared/work-items/task-board-knotport'
import { useBots } from '@/lib/bot-catalog'
import { botRefKey } from '@/lib/bot-hosts'
import { isSharedBotPlaceholder } from '@/lib/shared-bot-placeholder'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import { botItemsLastRead, useBotItems } from '@/components/bots/items/use-bot-items'
import {
  knotportItemBoardItem,
  knotportWorkerBoardItem,
  type KnotportWorkerRow,
  type TaskBoardItem
} from './task-board-items'

/** The owner's own bots: never a teammate's shared agent, which the owner only views. */
function isOwnBot(bot: Bot): boolean {
  return !bot.shareViewer && !isSharedBotPlaceholder(bot)
}

type ProbeRead = { read: BotItemsListRead | null; failed: boolean }

/** Reads one bot's items as its Items tab does (its kept list first, then its host's notices). */
function BotItemsProbe({
  bot,
  onRead
}: {
  bot: Bot
  onRead: (key: string, read: ProbeRead) => void
}): null {
  const { read, state } = useBotItems(bot)
  const key = botRefKey(bot)
  const failed = state === 'failed'
  useEffect(() => {
    onRead(key, { read, failed })
  }, [key, read, failed, onRead])
  return null
}

const EMPTY_WORKERS: KnotportWorkerRow[] = []

/** Orchestration workers on this machine as a compact, stable key; the board parses it once per change. */
function selectWorkersKey(state: AppState): string {
  const rows: (string | number | null)[][] = []
  for (const [paneKey, context] of Object.entries(state.runtimeAgentOrchestrationByPaneKey)) {
    const title = context.taskTitle ?? context.displayName ?? ''
    if (!title) {
      continue
    }
    const entry = state.agentStatusByPaneKey.get(paneKey)
    rows.push([
      paneKey,
      context.dispatchId,
      title,
      entry?.agentType ?? null,
      context.dispatchStatus ?? null,
      entry?.state ?? null,
      entry?.worktreeId ?? null,
      entry?.updatedAt ?? 0
    ])
  }
  return rows.length ? JSON.stringify(rows) : ''
}

function parseWorkers(key: string): KnotportWorkerRow[] {
  if (!key) {
    return EMPTY_WORKERS
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: selectWorkersKey wrote this shape.
  const rows = JSON.parse(key) as [
    string,
    string,
    string,
    string | null,
    KnotportWorkerDispatchStatus | null,
    string | null,
    string | null,
    number
  ][]
  return rows.map(
    ([
      paneKey,
      dispatchId,
      title,
      agentLabel,
      dispatchStatus,
      agentState,
      worktreeId,
      updatedAt
    ]) => ({
      paneKey,
      dispatchId,
      title,
      agentLabel,
      dispatchStatus,
      agentState,
      worktreeId,
      updatedAt
    })
  )
}

export type TaskBoardKnotport = {
  /** Mount once: one hidden reader per own bot. */
  probes: React.ReactNode
  items: readonly TaskBoardItem[]
  /** A bot's items are still being read for the first time. */
  pending: boolean
}

export function useTaskBoardKnotport(selected: boolean, active = selected): TaskBoardKnotport {
  const enabled = selected && active
  const allBots = useBots(selected)
  const bots = useMemo(() => allBots.filter(isOwnBot), [allBots])
  const [reads, setReads] = useState<ReadonlyMap<string, ProbeRead>>(new Map())
  const onRead = useCallback((key: string, read: ProbeRead) => {
    setReads((prev) => {
      const current = prev.get(key)
      return current?.read === read.read && current.failed === read.failed
        ? prev
        : new Map(prev).set(key, read)
    })
  }, [])
  const workersKey = useAppStore((s) => (selected ? selectWorkersKey(s) : ''))
  const workers = useMemo(() => parseWorkers(workersKey), [workersKey])
  const items = useMemo(() => {
    if (!selected) {
      return []
    }
    const rows: TaskBoardItem[] = []
    for (const bot of bots) {
      const list = reads.get(botRefKey(bot))?.read?.items ?? botItemsLastRead(bot) ?? []
      for (const item of list) {
        rows.push(knotportItemBoardItem(bot, item))
      }
    }
    for (const worker of workers) {
      rows.push(knotportWorkerBoardItem(worker))
    }
    return rows
  }, [selected, bots, reads, workers])
  // A bot whose first read failed stops counting as loading, so its column never waits on it.
  const pending =
    enabled &&
    bots.some((bot) => {
      const probe = reads.get(botRefKey(bot))
      return !probe?.read && !botItemsLastRead(bot) && !probe?.failed
    })
  const probes = enabled
    ? bots.map((bot) => <BotItemsProbe key={botRefKey(bot)} bot={bot} onRead={onRead} />)
    : null
  return { probes, items, pending }
}
