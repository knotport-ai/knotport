import type { ProviderCheckSummary } from '../../../../../shared/github/pull-requests/pull-request-types'
import { botItemPrRefOfUrl, type BotItem } from '../../../../../shared/bots/bot-items'
import {
  botItemDispatchIds,
  botItemPrRefs,
  taskBoardFoldedRows,
  type TaskBoardDedupeRow
} from '../../../../../shared/work-items/task-board-knotport'
import type { TaskBoardItem } from './task-board-items'

/** The PR a bot item's card shows: the item's own link, with checks from the board's PR row when it had one. */
export type TaskBoardLinkedPr = {
  ref: string
  url: string
  state: 'open' | 'draft' | 'merged' | 'closed' | null
  checksSummary?: ProviderCheckSummary
  /** The host's checks word (`success`, `failure`, `pending`) when no PR row was folded in. */
  checksWord: string | null
}

function itemPr(item: BotItem): TaskBoardLinkedPr | null {
  for (const link of item.links) {
    const pr = link.kind === 'pr' || link.kind === 'dispatch' ? link.pr : null
    if (pr?.shown) {
      return { ref: pr.ref, url: pr.url, state: pr.state, checksWord: pr.checks }
    }
    if (link.kind === 'pr') {
      return { ref: link.ref, url: '', state: null, checksWord: null }
    }
  }
  return null
}

function dedupeRow(item: TaskBoardItem): TaskBoardDedupeRow {
  const { source } = item
  if (source.provider === 'knotport') {
    return source.kind === 'item'
      ? {
          key: item.key,
          linkedPrRefs: botItemPrRefs(source.item).map(({ ref }) => ref),
          linkedDispatchIds: botItemDispatchIds(source.item)
        }
      : { key: item.key, dispatchId: source.worker.dispatchId }
  }
  return {
    key: item.key,
    prRef: item.kind === 'pr' ? (botItemPrRefOfUrl(item.url)?.toLowerCase() ?? null) : null
  }
}

/** Drops rows a bot item already shows and gives each item card its PR, merged with the folded PR row. */
export function foldTaskBoardItems(items: readonly TaskBoardItem[]): {
  items: readonly TaskBoardItem[]
  linkedPrs: ReadonlyMap<string, TaskBoardLinkedPr>
} {
  const hasKnotport = items.some((item) => item.provider === 'knotport')
  if (!hasKnotport) {
    return { items, linkedPrs: new Map() }
  }
  const folded = taskBoardFoldedRows(items.map(dedupeRow))
  const byKey = new Map(items.map((item) => [item.key, item]))
  const linkedPrs = new Map<string, TaskBoardLinkedPr>()
  for (const item of items) {
    if (item.source.provider === 'knotport' && item.source.kind === 'item') {
      const pr = itemPr(item.source.item)
      if (pr) {
        linkedPrs.set(item.key, pr)
      }
    }
  }
  for (const [rowKey, ownerKey] of folded) {
    const row = byKey.get(rowKey)
    const pr = linkedPrs.get(ownerKey)
    if (row?.kind === 'pr' && row.provider === 'github') {
      linkedPrs.set(ownerKey, {
        ref: pr?.ref ?? row.ref,
        url: row.url,
        state: row.state,
        checksSummary: row.checksSummary,
        checksWord: pr?.checksWord ?? null
      })
    }
  }
  return {
    items: folded.size ? items.filter((item) => !folded.has(item.key)) : items,
    linkedPrs
  }
}
