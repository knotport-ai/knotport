import type { WriteApprovalRequest } from '../../shared/context-adapters/types'

const TEXT_MAX_CHARS = 4_000

export type ApprovalBot = { id: string; chiefOfStaff?: unknown }

/** The bot whose Needs you lists a request: the one that asked, or for an external client the
 *  Superagent, so a phone, whose Needs you is per bot, has one place for it. */
export function approvalNeedsYouBot<B extends ApprovalBot>(
  request: Pick<WriteApprovalRequest, 'botId' | 'principalType'>,
  bots: readonly B[]
): B | undefined {
  return request.principalType === 'external_client'
    ? (bots.find((bot) => bot.chiefOfStaff) ?? bots[0])
    : bots.find((bot) => bot.id === request.botId)
}

function shortened(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.length > TEXT_MAX_CHARS
      ? `${value.slice(0, TEXT_MAX_CHARS)}… (${value.length} characters)`
      : value
  }
  if (Array.isArray(value)) {
    return value.map(shortened)
  }
  return value !== null && typeof value === 'object' ? shortenedFields(value) : value
}

function shortenedFields(value: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, shortened(entry)]))
}

/** A request as a card shows it: a file's megabytes stay on the host, which runs the stored ones. */
export function approvalOwnerView(
  request: WriteApprovalRequest,
  bots: readonly ApprovalBot[]
): WriteApprovalRequest {
  const needsYouBot = approvalNeedsYouBot(request, bots)
  return {
    ...request,
    payload: shortenedFields(request.payload),
    ...(request.replay
      ? { replay: { ...request.replay, params: shortenedFields(request.replay.params) } }
      : {}),
    ...(needsYouBot ? { needsYouBotId: needsYouBot.id } : {})
  }
}
