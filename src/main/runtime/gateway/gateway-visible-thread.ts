import type { MobileAttachment } from '../../../shared/rpc-contract/bot-attachment-download'
import { formatNativeChatDuration } from '../../../shared/native-chat/transcript/turns/native-chat-duration'
import { visibleBotText } from '../../../shared/bots/bot-visible-text'
import { GATEWAY_THREAD_TEXT_LIMIT as limit } from '../../../shared/gateway/gateway-network-v1'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'

export type GatewayThreadMessage = {
  id: string
  role: 'user' | 'assistant'
  kind: 'human_comment' | 'bot_reply' | 'item_status' | 'work'
  text: string
  at: number
  mobileAttachments?: MobileAttachment[]
  cut?: true
  fold?: 'item' | 'work'
  detail?: string
  itemNumber?: number
  itemUID?: string
  itemStatus?: string
}

type JournalItem = {
  itemId?: string
  observedAt?: number
  turnScope?: unknown
  body?: {
    kind?: string
    state?: string
    outcome?: string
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

/** A provider's user role includes agent mail. Only a source-free human prompt may take the owner's face. */
export function visibleThreadRows(items: readonly JournalItem[]): GatewayThreadMessage[] {
  const rows: GatewayThreadMessage[] = []
  const questions = new Map<string, GatewayThreadMessage>()
  const turns = new Map<string, GatewayThreadMessage[]>()
  const folded = new Set<GatewayThreadMessage>()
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
    if (
      body.kind === 'turn' &&
      body.state === 'completed' &&
      body.outcome === 'success' &&
      typeof body.durationMs === 'number'
    ) {
      turns.set(id, [])
      const duration = formatNativeChatDuration(body.durationMs / 1000)
      rows.push({
        id,
        at,
        role: 'assistant',
        kind: 'work',
        fold: 'work',
        text: `Worked for ${duration}`
      })
      continue
    }
    if (
      body.kind !== 'message' ||
      body.from !== undefined ||
      body.agentStart ||
      body.orchestration !== undefined ||
      !Array.isArray(body.blocks)
    ) {
      continue
    }
    const role = body.role
    if (role !== 'user' && role !== 'assistant') {
      continue
    }
    const text = visibleBotText(
      body.blocks
        .flatMap((block) =>
          block?.type === 'text' && typeof block.text === 'string' ? [block.text] : []
        )
        .join('\n\n')
        .trim()
    )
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
    const scope = item.turnScope
    if (
      role === 'assistant' &&
      scope &&
      typeof scope === 'object' &&
      'turnItemId' in scope &&
      typeof scope.turnItemId === 'string'
    ) {
      turns.get(scope.turnItemId)?.push(row)
    }
  }
  for (const row of rows) {
    if (row.kind !== 'work') {
      continue
    }
    const replies = turns.get(row.id) ?? []
    if (!replies.length) {
      folded.add(row)
    }
    const progress = replies.slice(0, -1).filter((reply) => !reply.mobileAttachments?.length)
    if (progress.length) {
      row.detail = sliceAtCodeUnitLimit(progress.map((reply) => reply.text).join('\n\n'), limit)
    }
    for (const reply of progress) {
      folded.add(reply)
    }
  }
  return rows.filter((row) => !folded.has(row))
}
