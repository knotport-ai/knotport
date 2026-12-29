import { readFile } from 'node:fs/promises'
import { BOT_ITEM_STATUSES, type BotItemStatus } from '../../shared/bots/bot-items'
import type {
  ChiefOfStaffActivityEvent,
  ChiefOfStaffApprovalDigest,
  ChiefOfStaffAutomationFailureDigest,
  ChiefOfStaffConnectorReceipt,
  ChiefOfStaffConnectorStatus,
  ChiefOfStaffDelegation,
  ChiefOfStaffItemDigest,
  ChiefOfStaffOverview,
  ChiefOfStaffProposalDigest,
  ChiefOfStaffProposalPlan,
  ChiefOfStaffSessionDigest,
  ChiefOfStaffWatermark
} from '../../shared/bots/chief-of-staff-types'
import {
  getOptionalPositiveIntegerFlag,
  getOptionalStringFlag,
  getRepeatedStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import { callerChat } from '../automations/automation-caller-chat'
import { botItemStatusFlagWords, botItemStatusFromCli } from '../bots/bot-item-cli-status'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import {
  formatCosActivity,
  formatCosConnectors,
  formatCosDelegations,
  formatCosItems,
  formatCosOverview,
  formatCosProposalPlan,
  formatCosProposals,
  formatCosSessions,
  formatCosWatermark
} from './cos-format'

function commonCosParams(flags: Map<string, string | boolean>): {
  botId?: string
  callerSessionId?: string
} {
  const cosBot = getOptionalStringFlag(flags, 'cos-bot')
  return {
    ...(cosBot ? { botId: cosBot } : {}),
    ...callerChat()
  }
}

/** Accept both `bot item list` CLI words (`in-progress`, `in_progress`, `needs-you`) and stored `BotItemStatus` values (`working`, `needs_you`). */
export function normalizeCosItemStatusFlag(value: string): BotItemStatus {
  const trimmed = value.trim()
  const direct = BOT_ITEM_STATUSES.find((status) => status === trimmed)
  if (direct) {
    return direct
  }
  const fromCli = botItemStatusFromCli(trimmed)
  if (fromCli) {
    return fromCli
  }
  throw new RuntimeClientError(
    'invalid_argument',
    `--status takes ${botItemStatusFlagWords()} (or working)`
  )
}

/** Repeated, or several in one with commas between. */
const proposalIdsFlag = (flags: Map<string, string | boolean>, name: string): string[] =>
  getRepeatedStringFlag(flags, name).flatMap((value) =>
    value
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean)
  )

export const COS_HANDLERS: Record<string, CommandHandler> = {
  'cos overview': async ({ flags, client, json }) => {
    const since = getOptionalStringFlag(flags, 'since')
    const sync = flags.has('sync')
    const response = await client.call<ChiefOfStaffOverview>('cos.overview', {
      ...commonCosParams(flags),
      ...(since ? { since } : {}),
      ...(sync ? { includeConnectorSync: true } : {})
    })
    printResult(response, json, formatCosOverview)
  },

  'cos items': async ({ flags, client, json }) => {
    const targetBot = getOptionalStringFlag(flags, 'bot')
    const rawStatus = getOptionalStringFlag(flags, 'status')
    const status = rawStatus !== undefined ? normalizeCosItemStatusFlag(rawStatus) : undefined
    const since = getOptionalStringFlag(flags, 'since')
    const limit = getOptionalPositiveIntegerFlag(flags, 'limit')
    const response = await client.call<{ items: ChiefOfStaffItemDigest[]; total: number }>(
      'cos.items',
      {
        ...commonCosParams(flags),
        ...(targetBot ? { targetBot } : {}),
        ...(status ? { status } : {}),
        ...(since ? { since } : {}),
        ...(limit !== undefined ? { limit } : {})
      }
    )
    printResult(response, json, (result) => formatCosItems(result.items))
  },

  'cos sessions': async ({ flags, client, json }) => {
    const since = getOptionalStringFlag(flags, 'since')
    const query = getOptionalStringFlag(flags, 'query')
    const agent = getOptionalStringFlag(flags, 'agent')
    const limit = getOptionalPositiveIntegerFlag(flags, 'limit')
    const response = await client.call<{ sessions: ChiefOfStaffSessionDigest[]; total: number }>(
      'cos.sessions',
      {
        ...commonCosParams(flags),
        ...(since ? { since } : {}),
        ...(query ? { query } : {}),
        ...(agent ? { agent } : {}),
        ...(limit !== undefined ? { limit } : {})
      }
    )
    printResult(response, json, (result) => formatCosSessions(result.sessions))
  },

  'cos activity': async ({ flags, client, json }) => {
    const since = getOptionalStringFlag(flags, 'since')
    const limit = getOptionalPositiveIntegerFlag(flags, 'limit')
    const response = await client.call<{
      events: ChiefOfStaffActivityEvent[]
      pendingApprovals: ChiefOfStaffApprovalDigest[]
      failedAutomations: ChiefOfStaffAutomationFailureDigest[]
    }>('cos.activity', {
      ...commonCosParams(flags),
      ...(since ? { since } : {}),
      ...(limit !== undefined ? { limit } : {})
    })
    printResult(response, json, formatCosActivity)
  },

  'cos connectors': async ({ flags, client, json }) => {
    const since = getOptionalStringFlag(flags, 'since')
    const provider = getOptionalStringFlag(flags, 'provider')
    const sync = flags.has('sync')
    const limit = getOptionalPositiveIntegerFlag(flags, 'limit')
    const response = await client.call<{
      providers: ChiefOfStaffConnectorStatus[]
      updates: ChiefOfStaffConnectorReceipt[]
      syncedProviders: string[]
      readOnly: true
    }>('cos.connectors', {
      ...commonCosParams(flags),
      ...(since ? { since } : {}),
      ...(provider ? { provider } : {}),
      ...(sync ? { sync: true } : {}),
      ...(limit !== undefined ? { limit } : {})
    })
    printResult(response, json, formatCosConnectors)
  },

  'cos delegate': async ({ flags, client, json }) => {
    const toBot = getRequiredStringFlag(flags, 'to')
    const subject = getRequiredStringFlag(flags, 'subject')
    const inlineBody = getOptionalStringFlag(flags, 'body')
    const bodyFile = getOptionalStringFlag(flags, 'body-file')
    if (inlineBody && bodyFile) {
      throw new RuntimeClientError('invalid_argument', 'Pass --body or --body-file, not both.')
    }
    let body = inlineBody
    if (bodyFile) {
      body = await readFile(bodyFile, 'utf8')
    }
    if (!body?.trim()) {
      throw new RuntimeClientError('invalid_argument', 'Provide --body or --body-file.')
    }
    const type = getOptionalStringFlag(flags, 'type')
    const chat = getOptionalStringFlag(flags, 'chat')
    const item = getOptionalStringFlag(flags, 'item')
    const response = await client.call<{ delegation: ChiefOfStaffDelegation }>('cos.delegate', {
      ...commonCosParams(flags),
      toBot,
      subject,
      body,
      ...(type ? { type } : {}),
      ...(chat ? { chat } : {}),
      ...(item ? { item } : {})
    })
    printResult(
      response,
      json,
      (result) =>
        `Delegated ${result.delegation.id} (${result.delegation.delegationType}) to ${result.delegation.targetBotName}: ${result.delegation.subject}`
    )
  },

  'cos delegations': async ({ flags, client, json }) => {
    const status = getOptionalStringFlag(flags, 'status')
    const limit = getOptionalPositiveIntegerFlag(flags, 'limit')
    const response = await client.call<{ delegations: ChiefOfStaffDelegation[] }>(
      'cos.delegations',
      {
        ...commonCosParams(flags),
        ...(status ? { status } : {}),
        ...(limit !== undefined ? { limit } : {})
      }
    )
    printResult(response, json, (result) => formatCosDelegations(result.delegations))
  },

  'cos watermark': async ({ flags, client, json }) => {
    const advance = flags.has('advance')
    const seenKeys = getRepeatedStringFlag(flags, 'seen-key')
    const response = await client.call<{ watermark: ChiefOfStaffWatermark | null }>(
      'cos.watermark',
      {
        ...commonCosParams(flags),
        ...(advance ? { advance: true } : {}),
        ...(seenKeys.length > 0 ? { seenKeys } : {})
      }
    )
    printResult(response, json, (result) => formatCosWatermark(result.watermark))
  },

  'cos proposals': async ({ flags, client, json }) => {
    const response = await client.call<{ proposals: ChiefOfStaffProposalDigest[]; total: number }>(
      'cos.proposals',
      commonCosParams(flags)
    )
    printResult(response, json, (result) => formatCosProposals(result.proposals))
  },

  'cos proposals plan': async ({ flags, client, json }) => {
    const until = getOptionalStringFlag(flags, 'until')
    const snoozeUntil = until === undefined ? undefined : Date.parse(until)
    if (snoozeUntil !== undefined && Number.isNaN(snoozeUntil)) {
      throw new RuntimeClientError('invalid_argument', '--until takes an ISO date and time')
    }
    const response = await client.call<ChiefOfStaffProposalPlan>('cos.proposals.plan', {
      ...commonCosParams(flags),
      accept: proposalIdsFlag(flags, 'accept'),
      notNow: proposalIdsFlag(flags, 'not-now'),
      snooze: proposalIdsFlag(flags, 'snooze'),
      ...(snoozeUntil === undefined ? {} : { snoozeUntil })
    })
    printResult(response, json, formatCosProposalPlan)
  }
}
