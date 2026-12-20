import { AppleOperation } from '../../shared/bots/apple-events'
// `knotport bot connectors [--offer <source>]`: what a bot can use where, or a Connect card for its owner.
import { OFFER_SOURCES } from '../../shared/bots/bot-connector-offer'
import { formatBotConnectors, type BotConnectorsView } from '../../shared/bots/bot-connectors-view'
import { readInjectedAgentSessionId } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import type { CommandHandler } from '../dispatch/dispatch'
import { getOptionalStringFlag } from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots } from './bot'

export const BOT_CONNECTORS_HANDLERS: Record<string, CommandHandler> = {
  'bot connectors': async ({ flags, client, json }) => {
    const callerSessionId = readInjectedAgentSessionId()
    if (!callerSessionId) {
      throw new RuntimeClientError('invalid_argument', "Run this from a bot's chat.")
    }
    const action = getOptionalStringFlag(flags, 'apple')
    const input = getOptionalStringFlag(flags, 'input')
    if (action || input) {
      if (
        !action ||
        [
          'offer',
          'workspace',
          'server-id',
          'continuation-prompt',
          'continuation-label',
          'required-connectors'
        ].some((key) => flags.has(key))
      ) {
        throw new RuntimeClientError(
          'invalid_argument',
          'Use --apple <operation> [--input <JSON>] separately from an offer.'
        )
      }
      let fields: unknown
      try {
        fields = JSON.parse(input ?? '{}')
      } catch {
        throw new RuntimeClientError('invalid_argument', 'Expected a JSON object for --input.')
      }
      if (!fields || typeof fields !== 'object' || Array.isArray(fields) || 'action' in fields) {
        throw new RuntimeClientError('invalid_argument', 'Pass the operation only in --apple.')
      }
      const parsed = AppleOperation.safeParse({ ...fields, action })
      if (!parsed.success) {
        throw new RuntimeClientError(
          'invalid_argument',
          parsed.error.issues
            .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
            .join(' / ')
        )
      }
      const result = await callBots<unknown>(client, 'bots.apple.perform', {
        callerSessionId,
        operation: parsed.data
      })
      printResult(result, json, (value) => JSON.stringify(value, null, 2))
      return
    }
    const offer = getOptionalStringFlag(flags, 'offer')
    const workspace = getOptionalStringFlag(flags, 'workspace')
    const serverId = getOptionalStringFlag(flags, 'server-id')
    const continuationLabel = getOptionalStringFlag(flags, 'continuation-label')
    const continuationPrompt = getOptionalStringFlag(flags, 'continuation-prompt')
    const required = getOptionalStringFlag(flags, 'required-connectors')
    if ((serverId || continuationLabel || continuationPrompt || required) && !offer) {
      throw new RuntimeClientError('invalid_argument', 'Connector options require --offer.')
    }
    if (
      (continuationLabel || continuationPrompt || required) &&
      !(continuationLabel && continuationPrompt)
    ) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Provide both --continuation-label and --continuation-prompt.'
      )
    }
    if (offer === undefined) {
      if (workspace) {
        throw new RuntimeClientError('invalid_argument', '--workspace goes with --offer.')
      }
      const view = await callBots<BotConnectorsView>(client, 'bots.connectors', {
        callerSessionId
      })
      printResult(view, json, formatBotConnectors)
      return
    }
    const source = OFFER_SOURCES.find((entry) => entry === offer)
    if (!source) {
      throw new RuntimeClientError('invalid_argument', `Offer one of: ${OFFER_SOURCES.join(', ')}`)
    }
    const result = await callBots<{ offered: boolean; message: string }>(
      client,
      'bots.connector.offer',
      {
        callerSessionId,
        source,
        ...(serverId ? { serverId } : {}),
        ...(continuationLabel
          ? {
              continuation: {
                continuationLabel,
                continuationPrompt,
                requiredConnectorIds: required?.split(',').map((id) => id.trim()) ?? [source]
              }
            }
          : {}),
        ...(workspace ? { workspace } : {})
      }
    )
    printResult(result, json, (value) => value.message)
  }
}
