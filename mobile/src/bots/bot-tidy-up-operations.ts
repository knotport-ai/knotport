import * as z from 'zod'
import {
  BotTidyUpSummarySchema,
  TIDY_UP_EVERY_CHOICES,
  type BotTidyUpView
} from '../../../src/shared/bot-memory/views'
import { bindDeferredRpcOperation, defineRpcOperation } from '../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../transport/rpc/rpc-operation-result-reader'

const BotTidyUpViewSchema: z.ZodType<BotTidyUpView> = z.looseObject({
  setting: z.looseObject({
    on: z.boolean(),
    every: z.enum(TIDY_UP_EVERY_CHOICES)
  }),
  last: BotTidyUpSummarySchema.extend({ undone: z.boolean() }).nullable(),
  running: z.boolean(),
  turnedOff: z.string().nullable(),
  error: z.string().nullable(),
  turnedOffFailure: z.unknown().optional(),
  failure: z.unknown().optional()
})

// A bot's Tidy-up on its host: its state and last summary, Tidy now, and Undo of the last one.
export const tidyUpGet = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bots.tidy-up.get',
    method: 'bots.tidyUp.get',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('tidy-up', z.looseObject({ tidyUp: BotTidyUpViewSchema }))
  })
)

export const tidyUpNow = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bots.tidy-up.now',
    method: 'bots.tidyUp.now',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('tidy-up-started', z.unknown())
  })
)

export const tidyUpUndo = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bots.tidy-up.undo',
    method: 'bots.tidyUp.undo',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('tidy-up-undone', z.looseObject({ undone: z.boolean() }))
  })
)
