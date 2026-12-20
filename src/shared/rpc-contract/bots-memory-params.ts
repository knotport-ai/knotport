import * as z from 'zod'
import { MEMORY_KINDS } from '../bot-memory/ledger'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { OptionalBoolean, OptionalString, requiredString } from './rpc-param-primitives'

const BotMemoryScope = lazyZodSchema(() =>
  z.object({
    botId: OptionalString,
    callerSessionId: OptionalString
  })
)

export const BotMemoryAdd = lazyZodSchema(() =>
  BotMemoryScope.extend({
    text: requiredString('Missing text'),
    kind: z.enum(MEMORY_KINDS).optional(),
    scope: OptionalString,
    validAt: OptionalString,
    validUntil: OptionalString,
    noteRef: OptionalString
  })
)

export const BotMemorySupersede = lazyZodSchema(() =>
  BotMemoryScope.extend({
    oldId: requiredString('Missing memory id'),
    text: requiredString('Missing replacement text'),
    kind: z.enum(MEMORY_KINDS).optional(),
    scope: OptionalString,
    reason: OptionalString,
    validAt: OptionalString,
    validUntil: OptionalString,
    noteRef: OptionalString
  })
)

export const BotMemoryForget = lazyZodSchema(() =>
  BotMemoryScope.extend({
    id: OptionalString,
    fact: OptionalString,
    reason: OptionalString,
    purge: OptionalBoolean
  })
)

export const BotMemoryEdit = lazyZodSchema(() =>
  BotMemoryScope.extend({
    id: OptionalString,
    fact: OptionalString,
    text: requiredString('Missing text')
  })
)

export const BotMemorySearch = lazyZodSchema(() =>
  BotMemoryScope.extend({
    query: requiredString('Missing query'),
    limit: z.number().int().positive().max(50).optional(),
    includeHistory: OptionalBoolean,
    tier: z.enum(['ledger', 'notes', 'journal']).optional(),
    since: OptionalString
  })
)

export const BotMemoryShow = lazyZodSchema(() =>
  BotMemoryScope.extend({
    id: requiredString('Missing memory id')
  })
)

export const BotMemoryLog = lazyZodSchema(() =>
  BotMemoryScope.extend({
    limit: z.number().int().positive().max(500).optional()
  })
)

export const BotMemoryRevert = lazyZodSchema(() =>
  BotMemoryScope.extend({
    seq: z.number().int().positive()
  })
)

export const BotMemoryConsolidate = lazyZodSchema(() =>
  BotMemoryScope.extend({
    dryRun: OptionalBoolean
  })
)

export const BotMemoryUndo = lazyZodSchema(() =>
  z.object({
    botId: requiredString('Missing bot id'),
    id: requiredString('Missing change id')
  })
)
