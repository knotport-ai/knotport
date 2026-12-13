// `knotport bot delegate`: hand off a task or question from the calling Bot to a permitted
// peer Bot in a shared 1:1 DM or Group conversation.
import type { DelegationView } from '../../shared/conversations/delegation-wire'
import { readTextOrFileFlag } from '../arguments/command-body-input'
import { getOptionalStringFlag, getRequiredStringFlag } from '../arguments/flags'
import { callerChat } from '../automations/automation-caller-chat'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots } from './bot'

type BotDelegateResult = {
  delegation: DelegationView
  runId?: string
}

export const BOT_DELEGATE_HANDLERS: Record<string, CommandHandler> = {
  'bot delegate': async ({ flags, client, json, cwd }) => {
    const conversationId = getOptionalStringFlag(flags, 'conversation')
    const fromBotId = getOptionalStringFlag(flags, 'from-bot')
    const toBotId = getRequiredStringFlag(flags, 'to-bot')
    const owner = getOptionalStringFlag(flags, 'owner')
    const subject = getRequiredStringFlag(flags, 'subject')
    const brief = await readTextOrFileFlag(flags, cwd, 'brief', false)
    const rawPurpose = getOptionalStringFlag(flags, 'purpose')
    if (rawPurpose !== undefined && rawPurpose !== 'handoff' && rawPurpose !== 'question') {
      throw new RuntimeClientError('invalid_argument', '--purpose takes handoff or question')
    }
    const parentDelegationId = getOptionalStringFlag(flags, 'parent')
    const callerBotId = process.env.KNOTPORT_BOT_ID?.trim() || undefined
    const result = await callBots<BotDelegateResult>(client, 'bots.delegate', {
      ...callerChat(),
      ...(callerBotId ? { callerBotId } : {}),
      ...(cwd ? { callerCwd: cwd } : {}),
      ...(fromBotId ? { fromBotId } : {}),
      ...(conversationId ? { conversationId } : {}),
      toBotId,
      ...(owner ? { owner } : {}),
      subject,
      ...(brief !== undefined ? { brief } : {}),
      ...(rawPurpose ? { purpose: rawPurpose } : {}),
      ...(parentDelegationId ? { parentDelegationId } : {})
    })
    printResult(result, json, ({ delegation, runId }) => {
      const verb = delegation.purpose === 'question' ? 'Asked' : 'Handed off to'
      const runPart = runId ? ` (run ${runId})` : ''
      return `${verb} ${delegation.toBotId ?? delegation.toAccountId}: ${delegation.subject} [${delegation.id}]${runPart}`
    })
  }
}
