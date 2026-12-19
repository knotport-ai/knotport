import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { getOptionalStringFlag, getRequiredStringFlag } from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callerChat } from '../automations/automation-caller-chat'
import { callBots, findBot } from './bot'

async function resolveBotId(
  client: HandlerContext['client'],
  flags: HandlerContext['flags']
): Promise<string | undefined> {
  const selector = getOptionalStringFlag(flags, 'bot')
  return selector ? (await findBot(client, selector)).id : undefined
}

export const BOT_MEMORY_HANDLERS: Record<string, CommandHandler> = {
  'bot memory add': async ({ flags, client, json }) => {
    const text = getRequiredStringFlag(flags, 'text').trim()
    const botId = await resolveBotId(client, flags)
    const kind = getOptionalStringFlag(flags, 'kind')
    const scope = getOptionalStringFlag(flags, 'scope')
    const validAt = getOptionalStringFlag(flags, 'valid-at')
    const validUntil = getOptionalStringFlag(flags, 'valid-until')
    const noteRef = getOptionalStringFlag(flags, 'note-ref')
    const result = await callBots<{
      entry: { id: string; text: string }
      alreadyInMemory: boolean
    }>(client, 'bots.memory.add', {
      ...callerChat(),
      ...(botId ? { botId } : {}),
      text,
      ...(kind ? { kind } : {}),
      ...(scope ? { scope } : {}),
      ...(validAt ? { validAt } : {}),
      ...(validUntil ? { validUntil } : {}),
      ...(noteRef ? { noteRef } : {})
    })
    printResult(result, json, (v) =>
      v.alreadyInMemory
        ? `Already in memory [${v.entry.id}].`
        : `Saved [${v.entry.id}] ${v.entry.text}`
    )
  },

  'bot memory supersede': async ({ flags, client, json }) => {
    const oldId = getRequiredStringFlag(flags, 'id')
    const text = getRequiredStringFlag(flags, 'text').trim()
    const botId = await resolveBotId(client, flags)
    const reason = getOptionalStringFlag(flags, 'reason')
    const result = await callBots<{ newEntry: { id: string; text: string } }>(
      client,
      'bots.memory.supersede',
      {
        ...callerChat(),
        ...(botId ? { botId } : {}),
        oldId,
        text,
        ...(reason ? { reason } : {})
      }
    )
    printResult(result, json, (v) => `Superseded ${oldId} -> [${v.newEntry.id}] ${v.newEntry.text}`)
  },

  'bot memory edit': async ({ flags, client, json }) => {
    const id = getRequiredStringFlag(flags, 'id')
    const text = getRequiredStringFlag(flags, 'text').trim()
    const botId = await resolveBotId(client, flags)
    const result = await callBots<Record<string, unknown>>(client, 'bots.memory.edit', {
      ...callerChat(),
      ...(botId ? { botId } : {}),
      id,
      text
    })
    printResult(result, json, () => `Updated [${id}].`)
  },

  'bot memory forget': async ({ flags, client, json }) => {
    const id = getOptionalStringFlag(flags, 'id')
    const fact = getOptionalStringFlag(flags, 'fact')
    if (!id && !fact) {
      throw new RuntimeClientError('invalid_argument', 'Missing --id or --fact')
    }
    const botId = await resolveBotId(client, flags)
    const reason = getOptionalStringFlag(flags, 'reason')
    const result = await callBots<{ forgot: boolean; id: string | null }>(
      client,
      'bots.memory.forget',
      {
        ...callerChat(),
        ...(botId ? { botId } : {}),
        ...(id ? { id } : {}),
        ...(fact ? { fact } : {}),
        ...(reason ? { reason } : {}),
        ...(flags.has('purge') ? { purge: true } : {})
      }
    )
    if (!result.result.forgot) {
      throw new RuntimeClientError(
        'invalid_argument',
        'No active memory entry matched that id or fact.'
      )
    }
    printResult(result, json, (v) => `Forgot [${v.id ?? id ?? 'entry'}].`)
  },

  'bot memory search': async ({ flags, client, json }) => {
    const query = getRequiredStringFlag(flags, 'query').trim()
    const botId = await resolveBotId(client, flags)
    const limitRaw = getOptionalStringFlag(flags, 'limit')
    const limit = limitRaw ? Number.parseInt(limitRaw, 10) : undefined
    const tier = getOptionalStringFlag(flags, 'tier')
    const since = getOptionalStringFlag(flags, 'since')
    const result = await callBots<{
      hits: {
        entryId: string | null
        sourcePath: string
        body: string
        score: number
        validAt: string | null
      }[]
    }>(client, 'bots.memory.search', {
      ...callerChat(),
      ...(botId ? { botId } : {}),
      query,
      ...(limit && Number.isInteger(limit) ? { limit } : {}),
      ...(tier ? { tier } : {}),
      ...(since ? { since } : {}),
      ...(flags.has('include-history') ? { includeHistory: true } : {})
    })
    printResult(result, json, (v) =>
      v.hits.length === 0
        ? 'No matching memories.'
        : v.hits
            .map(
              (h) =>
                `${h.entryId ? `[${h.entryId}] ` : ''}${h.body}${h.validAt ? ` (date:${h.validAt})` : ''} [${h.sourcePath}]`
            )
            .join('\n')
    )
  },

  'bot memory show': async ({ flags, client, json }) => {
    const id = getRequiredStringFlag(flags, 'id')
    const botId = await resolveBotId(client, flags)
    const result = await callBots<{
      entry: {
        id: string
        kind: string
        authority: string
        status: string
        text: string
        createdAt: string
        validAt: string | null
      }
      lineage: { id: string; status: string; text: string }[]
    }>(client, 'bots.memory.show', {
      ...callerChat(),
      ...(botId ? { botId } : {}),
      id
    })
    printResult(result, json, (v) => {
      const e = v.entry
      const chain = v.lineage.map((n) => `  - [${n.id}] (${n.status}) ${n.text}`).join('\n')
      return `[${e.id}] ${e.kind} (${e.authority}, ${e.status}) ${e.createdAt}${e.validAt ? ` validAt=${e.validAt}` : ''}\n${e.text}\nLineage:\n${chain}`
    })
  },

  'bot memory log': async ({ flags, client, json }) => {
    const botId = await resolveBotId(client, flags)
    const limitRaw = getOptionalStringFlag(flags, 'limit')
    const limit = limitRaw ? Number.parseInt(limitRaw, 10) : 50
    const result = await callBots<{
      events: { seq: number; at: string; op: string; authority: string }[]
    }>(client, 'bots.memory.log', { ...callerChat(), ...(botId ? { botId } : {}), limit })
    printResult(result, json, (v) =>
      v.events.map((e) => `#${e.seq} ${e.at} ${e.op} (${e.authority})`).join('\n')
    )
  },

  'bot memory revert': async ({ flags, client, json }) => {
    const raw = getRequiredStringFlag(flags, 'seq')
    const seq = Number.parseInt(raw, 10)
    if (!Number.isInteger(seq) || seq < 1) {
      throw new RuntimeClientError('invalid_argument', 'Missing valid ledger --seq')
    }
    const botId = await resolveBotId(client, flags)
    const result = await callBots<{ reverted: boolean; seq: number }>(
      client,
      'bots.memory.revert',
      {
        ...callerChat(),
        ...(botId ? { botId } : {}),
        seq
      }
    )
    printResult(result, json, (v) =>
      v.reverted ? `Reverted event #${seq} (new seq #${v.seq}).` : `Event #${seq} not found.`
    )
  },

  'bot memory consolidate': async ({ flags, client, json }) => {
    const botId = await resolveBotId(client, flags)
    const dryRun = flags.has('dry-run')
    const result = await callBots<{
      committed: boolean
      dryRun: boolean
      seq: number | null
      plan: { ops: unknown[] }
    }>(client, 'bots.memory.consolidate', {
      ...callerChat(),
      ...(botId ? { botId } : {}),
      ...(dryRun ? { dryRun: true } : {})
    })
    printResult(result, json, (v) =>
      v.dryRun
        ? `Dry-run planned ${v.plan.ops.length} consolidation op(s).`
        : v.committed
          ? `Committed ${v.plan.ops.length} consolidation op(s) at seq #${v.seq}.`
          : 'Memory is already clean; 0 consolidation ops.'
    )
  }
}
