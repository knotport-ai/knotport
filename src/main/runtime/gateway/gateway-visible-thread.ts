import type { MobileAttachment } from '../../../shared/rpc-contract/bot-attachment-download'
import type { AgentSessionLatestTurn } from '../../../shared/agent-session/agent-session-wire'
import { visibleBotReplyText, visibleBotText } from '../../../shared/bots/bot-visible-text'
import { GATEWAY_THREAD_TEXT_LIMIT as limit } from '../../../shared/gateway/gateway-network-v1'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import {
  gatewayGoalCard,
  type GatewayGoalCard,
  type GatewayGoalCardScope
} from './gateway-goal-cards'
import type { GatewayStatusGroup } from './gateway-status-group-types'
import { settledTurnLabel } from './gateway-settled-turn-label'
import { turnItemId, withLatestTurn } from './gateway-page-turns'
import { gatewayWorkerReport } from './gateway-worker-report-row'

export type GatewayThreadMessage = Partial<
  GatewayStatusGroup & Pick<GatewayGoalCard, 'goalRollup' | 'goalPlan'>
> & {
  id: string
  role: 'user' | 'assistant'
  kind:
    | 'human_comment'
    | 'bot_reply'
    | 'item_status'
    | 'work'
    | 'update_group'
    | GatewayGoalCard['kind']
  text: string
  at: number
  mobileAttachments?: MobileAttachment[]
  cut?: true
  fold?: 'item' | 'work'
  detail?: string
  itemNumber?: number
  itemUID?: string
  itemStatus?: string
  /** An `update_group` row tells this item change, or the desktop chat leaves it to the item's page. */
  grouped?: true
}

export type GatewayJournalItem = {
  itemId?: string
  observedAt?: number
  turnScope?: unknown
  agentId?: string
  shortened?: boolean
  body?: {
    kind?: string
    state?: string
    outcome?: string
    startedAt?: number
    requestedAt?: number
    completedAt?: number
    durationMs?: number
    role?: string
    from?: unknown
    agentStart?: boolean
    orchestration?: unknown
    by?: unknown
    mobileAttachments?: MobileAttachment[]
    blocks?: { type?: string; text?: string }[]
    entries?: {
      uid: string
      number: number
      status: string
      title?: string
      text?: string
      question?: { text?: string }
    }[]
  }
}

type JournalMessage = NonNullable<GatewayJournalItem['body']>

export function visibleGatewayMessageText(body: JournalMessage): string | undefined {
  if (
    body.from !== undefined ||
    body.agentStart ||
    body.orchestration !== undefined ||
    !Array.isArray(body.blocks)
  ) {
    return
  }
  const raw = body.blocks
    .flatMap((block) =>
      block?.type === 'text' && typeof block.text === 'string' ? [block.text] : []
    )
    .join('\n\n')
    .trim()
  if (!raw) {
    return ''
  }
  return (body.role === 'assistant' ? visibleBotReplyText(raw) : visibleBotText(raw)) || undefined
}

export type GatewayVisibleThread = {
  rows: GatewayThreadMessage[]
  /** The turn whose work row tells each progress reply that has no row of its own. */
  progressOf: ReadonlyMap<string, string>
  /** Turns' work rows that are left out, by turn. */
  leftOutWork: ReadonlyMap<string, GatewayThreadMessage>
}

/** A provider's user role includes agent mail. Only a source-free human prompt may take the owner's
 *  face. Goal cards are shown only to a phone that asked for them, so only with `goalCards`. The
 *  progress of `splitTurn` keeps rows of its own (`gatewaySplitTurn`). */
export function readVisibleThread(
  items: readonly GatewayJournalItem[],
  latest?: AgentSessionLatestTurn | null,
  goalCards?: GatewayGoalCardScope,
  splitTurn?: string
): GatewayVisibleThread {
  items = withLatestTurn(items, latest)
  const rows: GatewayThreadMessage[] = []
  const questions = new Map<string, GatewayThreadMessage>()
  const turns = new Map<string, GatewayThreadMessage[]>()
  const internalTurns = new Set<string>()
  const cutShort = new Set<string>()
  const progressOf = new Map<string, string>()
  const leftOutWork = new Map<string, GatewayThreadMessage>()
  const toolCounts = new Map<string, number>()
  let pendingInternalPrompt = false
  for (const item of items) {
    if (item?.body?.kind === 'tool-call') {
      const turn = turnItemId(item)
      if (turn) {
        toolCounts.set(turn, (toolCounts.get(turn) ?? 0) + 1)
      }
    }
  }
  for (const item of items) {
    const id = item?.itemId
    const body = item?.body
    if (!id || !body) {
      continue
    }
    const at = item.observedAt ?? 0
    if (body.kind === 'bot-item-note' && Array.isArray(body.entries)) {
      const seen = new Set<string>()
      for (const entry of body.entries) {
        const { uid, number, status } = entry
        if (!uid || seen.has(uid) || !status || !Number.isSafeInteger(number)) {
          continue
        }
        seen.add(uid)
        const label =
          status === 'needs_you'
            ? 'Needs you'
            : status === 'working'
              ? 'In progress'
              : status[0]!.toUpperCase() + status.slice(1)
        const text = `${label} #${number}`
        const detail = sliceAtCodeUnitLimit(
          visibleBotText(entry.question?.text ?? entry.text ?? entry.title ?? ''),
          limit
        )
        const question = questions.get(uid)
        if (body.by === 'owner' && question && detail) {
          question.text = text
          question.itemStatus = status
          question.detail = sliceAtCodeUnitLimit(
            `${question.detail ?? ''}\nYour decision: ${detail}`,
            limit
          )
          questions.delete(uid)
          continue
        }
        const row: GatewayThreadMessage = {
          id: `${id}:${uid}`,
          role: 'assistant',
          kind: 'item_status',
          fold: 'item',
          at,
          text,
          detail,
          itemUID: uid,
          itemNumber: number,
          itemStatus: status
        }
        rows.push(row)
        if (entry.question) {
          questions.set(uid, row)
        }
      }
      continue
    }
    if (body.kind === 'turn' && body.state && body.state !== 'running') {
      if (pendingInternalPrompt) {
        internalTurns.add(id)
        pendingInternalPrompt = false
      }
      const count = toolCounts.get(id)
      const summary = count ? `${count} tool ${count === 1 ? 'call' : 'calls'}` : undefined
      const settled = settledTurnLabel(id, at, body)
      if (!settled && !summary) {
        continue
      }
      if (settled?.cutShort) {
        cutShort.add(id)
      }
      turns.set(id, [])
      rows.push({
        id,
        at,
        role: 'assistant',
        kind: 'work',
        fold: 'work',
        text: settled?.text ?? summary ?? '',
        ...(settled && summary ? { detail: summary } : {})
      })
      continue
    }
    if (body.kind === 'turn') {
      pendingInternalPrompt = false
      continue
    }
    if (body.kind === 'status') {
      const card = goalCards && gatewayGoalCard(item, goalCards)
      if (card) {
        rows.push({ id, at, role: 'assistant', ...card })
      }
      const report = gatewayWorkerReport(item)
      if (report) {
        rows.push({ id, at, role: 'assistant', kind: 'bot_reply', ...report })
      }
      continue
    }
    if (body.kind !== 'message') {
      continue
    }
    const role = body.role
    if (role !== 'user' && role !== 'assistant') {
      continue
    }
    const turn = turnItemId(item)
    const text = visibleGatewayMessageText(body)
    if (text === undefined) {
      if (turn) {
        internalTurns.add(turn)
      } else if (role === 'user') {
        pendingInternalPrompt = true
      }
      continue
    }
    if (role === 'user') {
      pendingInternalPrompt = false
    }
    if (!text && !body.mobileAttachments?.length) {
      continue
    }
    const row: GatewayThreadMessage = {
      id,
      at,
      role,
      kind: role === 'user' ? 'human_comment' : 'bot_reply',
      text: sliceAtCodeUnitLimit(text, limit),
      ...(body.mobileAttachments?.length ? { mobileAttachments: body.mobileAttachments } : {}),
      ...(text.length > limit ? { cut: true } : {})
    }
    rows.push(row)
    if (role === 'assistant' && turn) {
      turns.get(turn)?.push(row)
    }
  }
  for (const row of rows) {
    if (row.kind !== 'work') {
      continue
    }
    const replies = turns.get(row.id) ?? []
    const saysSomething = toolCounts.has(row.id) || cutShort.has(row.id)
    if (!replies.length && (internalTurns.has(row.id) || !saysSomething)) {
      leftOutWork.set(row.id, row)
    }
    const folded = row.id === splitTurn ? [] : replies.slice(0, -1)
    const progress = folded.filter((reply) => !reply.mobileAttachments?.length)
    if (progress.length) {
      row.detail = sliceAtCodeUnitLimit(
        [row.detail, ...progress.map((reply) => reply.text)].filter(Boolean).join('\n\n'),
        limit
      )
    }
    for (const reply of progress) {
      progressOf.set(reply.id, row.id)
    }
  }
  return {
    rows: rows.filter(({ id }) => !progressOf.has(id) && !leftOutWork.has(id)),
    progressOf,
    leftOutWork
  }
}

export const visibleThreadRows = (
  ...page: Parameters<typeof readVisibleThread>
): GatewayThreadMessage[] => readVisibleThread(...page).rows
