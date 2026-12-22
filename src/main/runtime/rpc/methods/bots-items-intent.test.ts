import { afterEach, expect, it, vi } from 'vitest'
import {
  normalizeCommandPositionals,
  parseArgs,
  validateCommandAndFlags
} from '../../../../cli/arguments/args'
import { BOT_ITEM_HANDLERS } from '../../../../cli/bots/bot-items'
import type { HandlerContext } from '../../../../cli/dispatch/dispatch'
import { BOT_ITEM_COMMAND_SPECS as specs } from '../../../../cli/specs/bot-items'
import { BotIdSchema } from '../../../../shared/conversations/chat-view'
import { BotItemsStore } from '../../../bots/bot-items-store'
import { callBotItemsOp } from '../../../bots/bot-items-ops'
import { SharedGroupBotItemProjector } from '../../../bots/shared-groups/shared-group-bot-item-projector'
import { BOT_ITEMS_WRITE_METHODS } from './bots-items-write-methods'
import type * as WriteSupport from './bots-items-write-support'

const bot = { kind: 'bot', botId: 'author', chatId: 'synthetic' } as const

// Only the caller identity and the post-write notifications are replaced.
vi.mock('./bots-items-write-support', async (actual) => ({
  ...(await actual<typeof WriteSupport>()),
  writerOf: () => ({ actor: bot, source: { kind: 'home' } }),
  writeResult: async (_context: unknown, outcome: unknown) => outcome
}))

afterEach(() => vi.restoreAllMocks())

it.each([
  ['verify', 'Which option should we use?'],
  ['decision', 'Please verify the result.']
] as const)(
  'keeps the bot’s explicit %s across CLI, RPC and shared writes',
  async (intent, question) => {
    const store = BotItemsStore.open(':memory:')
    try {
      const { uid } = store.add(
        {
          ownerBotId: bot.botId,
          chatId: bot.chatId,
          title: 'Synthetic',
          source: { kind: 'home', title: null },
          status: 'working',
          links: []
        },
        bot
      )
      const method = BOT_ITEMS_WRITE_METHODS.find((m) => m.name === 'bots.items.set')!
      const remote = {
        byNumber: async (n: number) => store.byNumber(n),
        set: async (...args: Parameters<BotItemsStore['set']>) =>
          callBotItemsOp(store, 'set', structuredClone(args))
      }
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The handler only uses the test store.
      const context = { runtime: { botItems: { store: () => remote } } } as unknown as Parameters<
        typeof method.handler
      >[1]
      vi.spyOn(console, 'log').mockImplementation(() => undefined)
      const data = () => store.viewRows([uid]).questions[uid]!.data
      // Words alone ask nothing, so the host refuses them whatever intent came along.
      for (const flag of ['--comment', '--ask']) {
        const rawArgs = [
          'bot',
          'item',
          'set',
          '1',
          '--status',
          'needs-you',
          '--intent',
          intent,
          flag,
          question
        ]
        const args = normalizeCommandPositionals(
          specs,
          parseArgs(
            rawArgs,
            specs.map((s) => s.path),
            specs
          )
        )
        validateCommandAndFlags(specs, args)
        const call = async (name: string, input: unknown) => {
          expect(name).toBe(method.name)
          const params = method.params.parse(input)
          expect(params.intent).toBe(intent)
          if (flag === '--ask') {
            expect(params.ask?.intent).toBe(intent)
          }
          return { ok: true, result: await method.handler(params, context) }
        }
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: In-process transport with parsed arguments.
        const cli = {
          rawArgs,
          flags: args.flags,
          cwd: process.cwd(),
          json: true,
          client: { call }
        } as unknown as HandlerContext
        const written = BOT_ITEM_HANDLERS['bot item set']!(cli)
        if (flag === '--comment') {
          await expect(written).rejects.toMatchObject({ code: 'invalid_argument' })
          expect(store.getStatus(uid)).toBe('working')
          continue
        }
        await written
        expect(data()).toMatchObject({ ask: { intent } })
      }

      const projector = new SharedGroupBotItemProjector({
        add: vi.fn(),
        close: vi.fn(),
        set: async (...args) => store.set(...args)
      })
      await projector.markNeedsOwner({
        itemUid: uid,
        botId: BotIdSchema.parse(bot.botId),
        sessionId: bot.chatId,
        question,
        intent
      })
      expect(data()).toMatchObject({ ask: { intent }, askedInConversation: bot.chatId })
    } finally {
      store.dispose()
    }
  }
)
