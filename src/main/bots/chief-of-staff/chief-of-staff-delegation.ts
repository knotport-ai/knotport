import type { Bot } from '../../../shared/bot-types'
import {
  boundedRedactedPreview,
  isBotSingleSession,
  isChiefOfStaffBot
} from '../../../shared/bots/chief-of-staff-policy'
import type {
  ChiefOfStaffDelegation,
  ChiefOfStaffDelegationType
} from '../../../shared/bots/chief-of-staff-types'
import {
  COS_DEFAULT_LIMIT,
  mapBotItemStatusToDelegationStatus,
  resolveBotBySelector
} from './chief-of-staff-sanitizers'
import {
  ChiefOfStaffValidationError,
  type ChiefOfStaffServiceDeps,
  type RawBotItemSnapshot
} from './chief-of-staff-service-types'

export function reconcileCosDelegations(input: {
  deps: ChiefOfStaffServiceDeps
  cosBotId: string
  botsById: ReadonlyMap<string, Bot>
  items: readonly RawBotItemSnapshot[]
  now: number
}): ChiefOfStaffDelegation[] {
  const { deps, cosBotId, botsById, items, now } = input
  const itemsByBotAndNumber = new Map<string, RawBotItemSnapshot>()
  for (const item of items) {
    itemsByBotAndNumber.set(`${item.botId}:${item.number}`, item)
  }
  deps.store.reconcileDelegations(
    cosBotId,
    (delegation) => {
      if (!botsById.has(delegation.targetBotId)) {
        return { status: 'canceled' }
      }
      if (delegation.targetItemNumber !== null) {
        const matched = itemsByBotAndNumber.get(
          `${delegation.targetBotId}:${delegation.targetItemNumber}`
        )
        if (matched) {
          return { status: mapBotItemStatusToDelegationStatus(matched.status) }
        }
      }
      if (delegation.messageId && deps.getMessageStatus) {
        const msgStatus = deps.getMessageStatus(delegation.messageId)
        if (msgStatus === 'failed') {
          return { status: 'failed' }
        }
        if (msgStatus === 'replied' && delegation.status === 'sent') {
          return { status: 'in_progress' }
        }
      }
      return null
    },
    now
  )
  return deps.store.listDelegations({ cosBotId, limit: COS_DEFAULT_LIMIT })
}

export async function dispatchCosDelegation(input: {
  deps: ChiefOfStaffServiceDeps
  cosBot: Bot
  toBot: string
  subject: string
  body: string
  type?: 'handoff' | 'question'
  chat?: string
  item?: string
  now: number
}): Promise<{ delegation: ChiefOfStaffDelegation }> {
  const { deps, cosBot } = input
  const subject = input.subject.trim()
  const body = input.body.trim()
  if (!subject) {
    throw new ChiefOfStaffValidationError('Delegation subject is required.')
  }
  if (!body) {
    throw new ChiefOfStaffValidationError('Delegation body is required.')
  }
  const targetBot = resolveBotBySelector(deps.listBots(), input.toBot)
  if (!targetBot) {
    throw new ChiefOfStaffValidationError(`No target bot matching "${input.toBot}".`)
  }
  if (targetBot.id === cosBot.id) {
    throw new ChiefOfStaffValidationError(
      'Anti-loop guard: a Chief of Staff bot cannot delegate to itself.'
    )
  }
  if (isChiefOfStaffBot(targetBot)) {
    throw new ChiefOfStaffValidationError(
      `Anti-loop guard: cannot delegate to another Chief of Staff bot (${targetBot.name}).`
    )
  }
  if (input.chat === 'new' && isBotSingleSession(targetBot)) {
    throw new ChiefOfStaffValidationError(
      `${targetBot.name} uses a single continuous session and does not allow --chat new.`
    )
  }

  const type: 'handoff' | 'question' = input.type ?? 'handoff'
  const dispatch = await deps.dispatchDelegationMail({
    cosBot,
    targetBot,
    subject,
    body,
    type,
    chat: input.chat,
    item: input.item
  })

  const briefSummary = boundedRedactedPreview(body, 260) ?? subject
  const delegationType: ChiefOfStaffDelegationType = type
  const delegation = deps.store.createDelegation({
    cosBotId: cosBot.id,
    targetBotId: targetBot.id,
    targetBotName: targetBot.name,
    targetChatId: dispatch.targetChatId ?? (input.chat && input.chat !== 'new' ? input.chat : null),
    targetItemNumber: dispatch.targetItemNumber ?? null,
    messageId: dispatch.messageId,
    delegationType,
    subject: boundedRedactedPreview(subject, 180) ?? subject,
    briefSummary,
    status: 'sent',
    now: input.now
  })
  return { delegation }
}
