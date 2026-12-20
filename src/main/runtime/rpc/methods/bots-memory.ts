// Unified bot memory & consolidation RPC surface backed by memory/ledger.jsonl & SQLite FTS5.
import type * as z from 'zod'
import { botTidyUp } from '../../../../shared/bot-memory/views'
import * as LA from '../../../../shared/rpc-contract/bots-look-around-params'
import * as P from '../../../../shared/rpc-contract/bots-params'
import { botHomeFolder } from '../../../bots/bot-home'
import { botRunFailure } from '../../../bots/bot-run-failure-code'
import { runBotMemoryConsolidation } from '../../../bots/memory/consolidator'
import { dreamRunning, runBotDream } from '../../../bots/memory/dream-runtime'
import {
  BotMemoryError,
  type BotMemoryLedgerStore,
  type MemoryCaller
} from '../../../bots/memory/ledger-store'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { namedOrCallerBot } from './bots-caller-bot'
import { readBotChats } from './bots-chats'

const OWN: MemoryCaller = { authority: 'owner', source: 'owner-settings' }
const fail = (m: string): never => {
  throw new InvalidArgumentError(m)
}
const actor = (sid: string | null | undefined): MemoryCaller =>
  sid ? { authority: 'owner-delegated', source: `chat:${sid}`, sessionId: sid } : OWN
type BotP = z.ZodType<{ botId?: string; callerSessionId?: string }>
type Ctx<S extends BotP> = {
  p: z.infer<S>
  c: RpcContext
  bot: ReturnType<typeof namedOrCallerBot>['bot']
  dir: string
  mem: BotMemoryLedgerStore
  caller: MemoryCaller
}
const rpc = <N extends string, S extends BotP, R>(
  name: N,
  params: S,
  fn: (a: Ctx<S>) => Promise<R> | R
) =>
  defineMethod({
    name,
    permission: 'workspace',
    share: 'not-shared',
    params,
    handler: async (raw, c) => {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: defineMethod parses params with Zod schema S before calling handler.
      const p = raw as z.infer<S>
      const { bot, caller } = namedOrCallerBot(p, c)
      const [mem, dir] = [c.runtime.bots.memory, botHomeFolder(bot)]
      try {
        return await fn({ p, c, bot, dir, mem, caller: actor(caller) })
      } catch (err) {
        throw err instanceof BotMemoryError ? new InvalidArgumentError(err.message) : err
      }
    }
  })

export const BOT_MEMORY_METHODS = [
  rpc('bots.memory.add', P.BotMemoryAdd, ({ p, bot, dir, mem, caller }) =>
    mem.add(bot.id, dir, p, caller)
  ),
  rpc('bots.memory.supersede', P.BotMemorySupersede, ({ p, bot, dir, mem, caller }) =>
    mem.supersede(bot.id, dir, p.oldId, p, caller)
  ),
  rpc('bots.memory.edit', P.BotMemoryEdit, async ({ p, bot, dir, mem, caller }) => {
    const t = p.id ?? p.fact
    if (t === undefined) {
      const r = await mem.add(bot.id, dir, { text: p.text, kind: 'rule' }, caller)
      return { alreadyInMemory: r.alreadyInMemory, id: r.entry.id }
    }
    await mem.edit(bot.id, dir, t, p.text, caller)
    return {}
  }),
  rpc('bots.memory.forget', P.BotMemoryForget, async ({ p, bot, dir, mem, caller }) => {
    const t = p.id ?? p.fact ?? fail('Missing memory id or fact')
    const { forgot, id } = await mem.forget(bot.id, dir, t, caller, p)
    return { forgot, id }
  }),
  rpc('bots.memory.search', P.BotMemorySearch, async ({ p, c, bot, dir, mem }) => {
    await mem.ensureReady(bot.id, dir)
    return { hits: await c.runtime.searchBotMemoryIndex(bot.id, dir, p.query, p) }
  }),
  rpc(
    'bots.memory.show',
    P.BotMemoryShow,
    async ({ p, bot, dir, mem }) =>
      (await mem.show(bot.id, dir, p.id)) ?? fail(`Memory entry ${p.id} not found`)
  ),
  rpc('bots.memory.log', P.BotMemoryLog, async ({ p, bot, dir, mem }) => ({
    events: await mem.log(bot.id, dir, p.limit ?? 50)
  })),
  rpc('bots.memory.revert', P.BotMemoryRevert, ({ p, bot, dir, mem, caller }) =>
    mem.revert(bot.id, dir, p.seq, caller)
  ),
  rpc('bots.memory.consolidate', P.BotMemoryConsolidate, ({ p, bot, dir, mem }) => {
    const o = { botId: bot.id, folder: dir, store: mem, trigger: 'manual' as const }
    return runBotMemoryConsolidation({ ...o, dryRun: p.dryRun === true })
  }),
  rpc('bots.memory.history', P.BotChat, async ({ c, bot, dir, mem }) => {
    const rows = await mem.history(bot.id, dir)
    const titles = new Map(
      (await readBotChats(c.runtime, bot, null, true)).map((x) => [x.id, x.title])
    )
    return {
      rows: rows.map((r) => ({
        ...r,
        chat: 'sessionId' in r.by ? (titles.get(r.by.sessionId) ?? null) : null
      }))
    }
  }),
  rpc('bots.memory.undo', P.BotMemoryUndo, async ({ p, bot, dir, mem }) => {
    const seq = Number.parseInt(p.id, 10)
    const ok = Number.isInteger(seq) && seq >= 1
    return { undone: ok ? (await mem.revert(bot.id, dir, seq, OWN)).reverted : false }
  }),
  rpc('bots.tidyUp.get', LA.BotTidyUpAct, async ({ c, bot, dir, mem }) => {
    const s = c.runtime.lookAround.get(bot.id).tidyUp
    const last = s?.last ?? null
    if (last?.rowId != null && mem.undoneKnown(bot.id, last.rowId) === undefined) {
      await mem.ensureReady(bot.id, dir)
    }
    return { tidyUp: dreamView(c, bot, mem) }
  }),
  rpc('bots.tidyUp.now', LA.BotTidyUpAct, async ({ c, bot }) => ({
    started: true,
    ...(await runBotDream(c.runtime, bot, 'manual'))
  })),
  rpc('bots.tidyUp.undo', LA.BotTidyUpUndo, async ({ p, c, bot, dir, mem }) => {
    const seq = Number(p.rowId)
    const ok =
      c.runtime.lookAround.get(bot.id).tidyUp?.last?.rowId === p.rowId &&
      Number.isInteger(seq) &&
      seq >= 1
    const res = ok ? await mem.revert(bot.id, dir, seq, OWN) : fail('tidy_up_stale')
    c.runtime.notifyBotsChanged({ botIds: [bot.id], kinds: ['lookAround'] })
    return { undone: res.reverted, tidyUp: dreamView(c, bot, mem) }
  })
]

function dreamView(
  c: RpcContext,
  bot: ReturnType<typeof namedOrCallerBot>['bot'],
  mem: BotMemoryLedgerStore
) {
  const s = c.runtime.lookAround.get(bot.id).tidyUp
  const run = s?.runs?.at(-1)
  const error = run?.endedAt !== undefined ? (run.error ?? null) : null
  const [{ on, every }, last] = [botTidyUp(bot), s?.last ?? null]
  const undone = last?.rowId != null && mem.undoneKnown(bot.id, last.rowId) === true
  const extra = error ? { failure: botRunFailure(error) } : {}
  return {
    setting: { on, every },
    last: last ? { ...last, undone } : null,
    running: dreamRunning(c.runtime, bot.id),
    turnedOff: s?.turnedOff ?? null,
    error,
    ...extra
  }
}
