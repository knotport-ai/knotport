import * as z from 'zod'
import { BOT_MEMORY_NO_FACT } from '../../../../src/shared/bot-memory/ledger'
import type { BotMemoryAuthor, BotMemoryHistoryView } from '../../../../src/shared/bot-memory/views'
import type { RpcResponse } from '../../transport/rpc/rpc-wire-types'
import { bindDeferredRpcOperation, defineRpcOperation } from '../../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../../transport/rpc/rpc-operation-result-reader'

const BotMemoryLineSchema = z.looseObject({
  line: z.string(),
  after: z.string().nullable()
})

const BotMemoryAuthorSchema: z.ZodType<BotMemoryAuthor> = z.discriminatedUnion('kind', [
  z.looseObject({
    kind: z.literal('chat'),
    sessionId: z.string(),
    source: z.string().nullable()
  }),
  z.looseObject({ kind: z.literal('owner') }),
  z.looseObject({ kind: z.literal('bot'), sessionId: z.string() }),
  z.looseObject({ kind: z.literal('undo'), of: z.string() }),
  z.looseObject({ kind: z.literal('tidy-up') })
])

const BotMemoryHistoryViewSchema: z.ZodType<BotMemoryHistoryView> = z.looseObject({
  id: z.string(),
  at: z.number(),
  by: BotMemoryAuthorSchema,
  change: z.looseObject({
    added: z.array(BotMemoryLineSchema),
    removed: z.array(BotMemoryLineSchema)
  }),
  undoable: z.boolean(),
  chat: z.string().nullable()
})

// A bot's MEMORY.md as Settings changes it on the bot's host, so each change lands in its history.
export const botMemoryEdit = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bots.memory.edit',
    method: 'bots.memory.edit',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant(
      'memory-edited',
      z.looseObject({ alreadyInMemory: z.boolean().optional(), id: z.string().optional() })
    )
  })
)

/** What the host's reply to an add or edit says; a refused add with no words throws `noFact`, the
 *  owner's words for it, instead of the host's code. */
export function interpretBotMemoryEdit(
  response: RpcResponse,
  noFact: string
): { alreadyInMemory?: boolean; id?: string } {
  try {
    return botMemoryEdit.interpret(response)
  } catch (error) {
    throw error instanceof Error && error.message === BOT_MEMORY_NO_FACT ? new Error(noFact) : error
  }
}

export const botMemoryForget = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bots.memory.forget',
    method: 'bots.memory.forget',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('memory-forgot', z.unknown())
  })
)

export const botMemoryHistory = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bots.memory.history',
    method: 'bots.memory.history',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant(
      'memory-history',
      z.looseObject({ rows: z.array(BotMemoryHistoryViewSchema) })
    )
  })
)

export const botMemoryUndo = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bots.memory.undo',
    method: 'bots.memory.undo',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('memory-undone', z.looseObject({ undone: z.boolean() }))
  })
)
