// `knotport bot item …`: a bot's items over `bots.items.*`. Writes run from the bot's own chat, which the
// host checks.
import { access } from 'node:fs/promises'
import { z } from 'zod'
import type { BotItemStatus } from '../../shared/bots/bot-items'
import {
  BOT_ITEM_OWNER_ACTION_KINDS,
  parseBotItemOwnerActionKind,
  type BotItemOwnerActionKind
} from '../../shared/bots/bot-item-owner-action'
import { terminalWorkerTargetOfRef } from '../../shared/bots/bot-item-terminal-ref'
import { BOTS_ITEM_SET_VERSION_RUNTIME_CAPABILITY } from '../../shared/bots/bot-item-version-capability'
import { BOTS_ITEM_ACCEPTANCE_RUNTIME_CAPABILITY } from '../../shared/bot-runtime-capabilities'
import type { RuntimeRpcSuccess } from '../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import {
  getOptionalPositiveIntegerFlag,
  getOptionalStringFlag,
  getRepeatedStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import { readTextOrFileFlag } from '../arguments/command-body-input'
import { printResult } from '../output/command-result-output'
import {
  botItemJsonView,
  type BotItemsView,
  botItemStatusFlagWords,
  botItemStatusFromCli
} from './bot-item-cli-status'
import { RuntimeClientError } from '../runtime/connection/types'
import { callerChat } from '../automations/automation-caller-chat'
import { callBots, findBot } from './bot'
import { botItemAskAdviceWithout } from '../../shared/bots/bot-item-ask-advice'
import { botItemAskFromFlags, botItemAskParams } from './bot-item-ask-flags'
import { BOT_ITEM_ASK_BOOLEAN_FLAGS } from '../specs/bot-items'
import {
  formatBotItemList,
  formatBotItemShow,
  formatBotItemWrite,
  type BotItemListView,
  type BotItemShowView,
  type BotItemWriteView
} from './bot-items-format'
import { resolveCallerFilePath } from '../arguments/caller-file-path'

type Flags = HandlerContext['flags']
const ItemVersionHostStatus = z.object({ capabilities: z.array(z.string()).optional() })

function intentFlag(value: string): BotItemOwnerActionKind {
  const known = parseBotItemOwnerActionKind(value.trim().toLowerCase())
  if (!known) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--intent takes ${BOT_ITEM_OWNER_ACTION_KINDS.join(' or ')}`
    )
  }
  return known
}

function statusFlag(value: string): BotItemStatus {
  const known = botItemStatusFromCli(value)
  if (!known) {
    throw new RuntimeClientError('invalid_argument', `--status takes ${botItemStatusFlagWords()}`)
  }
  return known
}

/** --json prints statuses by their CLI names; the text formats name them in words. */
function print<T extends BotItemsView>(
  response: RuntimeRpcSuccess<T>,
  json: boolean,
  format: (value: T) => string
): void {
  if (json) {
    printResult({ ...response, result: botItemJsonView(response.result) }, true, () => '')
    return
  }
  printResult(response, false, format)
}

/** A host capability a write needs, and what to say to a host without it. */
type HostNeed = { capability: string; refused: string }

const VERSION_NEED: HostNeed = {
  capability: BOTS_ITEM_SET_VERSION_RUNTIME_CAPABILITY,
  refused:
    'This Knotport host cannot check an item version before writing. Update Knotport on that host.'
}

const ACCEPTANCE_NEED: HostNeed = {
  capability: BOTS_ITEM_ACCEPTANCE_RUNTIME_CAPABILITY,
  refused:
    'This Knotport host does not take item deliveries yet. Update Knotport on that host, or ask your owner to check the result with `knotport bot item set <id> --status needs-you --intent verify`.'
}

async function write(
  { client, json, flags }: HandlerContext,
  method: string,
  params: Record<string, unknown> & { expectedVersion?: number },
  need?: HostNeed
): Promise<void> {
  const request = { ...callerChat(), ...params }
  const needs = [
    ...(params.expectedVersion === undefined ? [] : [VERSION_NEED]),
    ...(need ? [need] : [])
  ]
  const result =
    needs.length === 0
      ? await callBots<BotItemWriteView>(client, method, request)
      : await client.call<BotItemWriteView>(method, request, {
          requestSelection: {
            paramsForStatus: (raw) => {
              const status = ItemVersionHostStatus.safeParse(raw)
              if (!status.success) {
                throw new RuntimeClientError(
                  'invalid_runtime_response',
                  'The Knotport host returned an invalid status response.'
                )
              }
              const missing = needs.find(
                (entry) => !status.data.capabilities?.includes(entry.capability)
              )
              if (missing) {
                throw new RuntimeClientError('incompatible_runtime', missing.refused)
              }
              return request
            }
          }
        })
  const { advice, ...view } = result.result
  // Context read from --comment-file already follows the long-context tip; only the CLI knows.
  const kept =
    advice && flags.has('comment-file') ? botItemAskAdviceWithout(advice, 'long_context') : advice
  print({ ...result, result: kept ? { ...view, advice: kept } : view }, json, formatBotItemWrite)
}

function itemId(flags: Flags): string {
  return getRequiredStringFlag(flags, 'id')
}

function optional(name: string, value: string | undefined): Record<string, string> {
  return value === undefined ? {} : { [name]: value }
}

/** `--file`, each resolved against the caller's folder: the host copies them from its own disk. */
function files(flags: Flags, cwd: string): { files?: string[] } {
  const paths = getRepeatedStringFlag(flags, 'file').map((path) => resolveCallerFilePath(path, cwd))
  return paths.length > 0 ? { files: paths } : {}
}

/** Keep a real bare file whose name matches a terminal handle shape from being refused by the host. */
async function linkRefArg(ref: string, cwd: string): Promise<string> {
  const trimmed = ref.trim()
  if (terminalWorkerTargetOfRef(trimmed) !== null) {
    try {
      await access(resolveCallerFilePath(trimmed, cwd))
      return `file:${trimmed}`
    } catch {
      return ref
    }
  }
  return ref
}

export const BOT_ITEM_HANDLERS: Record<string, CommandHandler> = {
  'bot item add': async (ctx) => {
    const { flags, cwd } = ctx
    const status = getOptionalStringFlag(flags, 'status')
    const links = await Promise.all(
      getRepeatedStringFlag(flags, 'link').map((ref) => linkRefArg(ref, cwd))
    )
    await write(ctx, 'bots.items.add', {
      title: getRequiredStringFlag(flags, 'title'),
      ...optional('description', await readTextOrFileFlag(flags, cwd, 'description', false)),
      ...optional('doneMeans', await readTextOrFileFlag(flags, cwd, 'done-means', false)),
      ...(status ? { status: statusFlag(status) } : {}),
      ...(links.length > 0 ? { links } : {}),
      ...(flags.has('self-closing') ? { selfClosing: true } : {}),
      ...optional('forBot', getOptionalStringFlag(flags, 'for')),
      ...optional('chat', getOptionalStringFlag(flags, 'chat'))
    })
  },
  'bot item set': async (ctx) => {
    const { flags, cwd } = ctx
    const status = getOptionalStringFlag(flags, 'status')
    const expectedVersion = getOptionalPositiveIntegerFlag(flags, 'expected-version')
    if (flags.has('expected-version') && expectedVersion === undefined) {
      throw new RuntimeClientError(
        'invalid_argument',
        '--expected-version needs a positive integer.'
      )
    }
    const ask = botItemAskFromFlags(ctx, BOT_ITEM_ASK_BOOLEAN_FLAGS)
    const rawIntent = getOptionalStringFlag(flags, 'intent')
    const intent = rawIntent ? intentFlag(rawIntent) : undefined
    const comment = await readTextOrFileFlag(flags, cwd, 'comment', false)
    await write(ctx, 'bots.items.set', {
      item: itemId(flags),
      ...(expectedVersion === undefined ? {} : { expectedVersion }),
      ...optional('title', getOptionalStringFlag(flags, 'title')),
      ...optional('description', await readTextOrFileFlag(flags, cwd, 'description', false)),
      ...optional('doneMeans', await readTextOrFileFlag(flags, cwd, 'done-means', false)),
      ...(status ? { status: statusFlag(status) } : {}),
      ...(intent ? { intent } : {}),
      ...optional('note', await readTextOrFileFlag(flags, cwd, 'note', false)),
      ...optional('reason', await readTextOrFileFlag(flags, cwd, 'reason', false)),
      ...(flags.has('force') ? { force: true } : {}),
      ...(flags.has('self-closing') ? { selfClosing: true } : {}),
      ...(ask ? botItemAskParams(ask, comment, intent) : optional('comment', comment)),
      ...files(flags, cwd)
    })
  },
  'bot item deliver': async (ctx) => {
    const { flags, cwd } = ctx
    const expectedVersion = getOptionalPositiveIntegerFlag(flags, 'expected-version')
    if (flags.has('expected-version') && expectedVersion === undefined) {
      throw new RuntimeClientError(
        'invalid_argument',
        '--expected-version needs a positive integer.'
      )
    }
    await write(
      ctx,
      'bots.items.deliver',
      {
        item: itemId(flags),
        summary: await readTextOrFileFlag(flags, cwd, 'summary', true),
        ...(expectedVersion === undefined ? {} : { expectedVersion }),
        ...optional('ask', getOptionalStringFlag(flags, 'ask')),
        ...files(flags, cwd)
      },
      ACCEPTANCE_NEED
    )
  },
  'bot item comment': async (ctx) => {
    const { flags, cwd } = ctx
    const attached = files(flags, cwd)
    await write(ctx, 'bots.items.comment', {
      item: itemId(flags),
      // Files alone make a comment.
      text: (await readTextOrFileFlag(flags, cwd, 'text', !attached.files)) ?? '',
      ...attached
    })
  },
  'bot item done': async (ctx) => {
    const { flags, cwd } = ctx
    await write(ctx, 'bots.items.done', {
      item: itemId(flags),
      ...optional('note', await readTextOrFileFlag(flags, cwd, 'note', false)),
      ...(flags.has('force') ? { force: true } : {}),
      ...optional('reason', await readTextOrFileFlag(flags, cwd, 'reason', false))
    })
  },
  'bot item cancel': async (ctx) => {
    const { flags, cwd } = ctx
    await write(ctx, 'bots.items.cancel', {
      item: itemId(flags),
      reason: await readTextOrFileFlag(flags, cwd, 'reason', true),
      ...(flags.has('force') ? { force: true } : {})
    })
  },
  'bot item link': async (ctx) => {
    await write(ctx, 'bots.items.link', {
      item: itemId(ctx.flags),
      refs: await Promise.all(
        getRepeatedStringFlag(ctx.flags, 'ref').map((ref) => linkRefArg(ref, ctx.cwd))
      )
    })
  },
  'bot item reassign': async (ctx) => {
    const { flags, cwd } = ctx
    const expectedVersion = getOptionalPositiveIntegerFlag(flags, 'expected-version')
    if (flags.has('expected-version') && expectedVersion === undefined) {
      const msg = '--expected-version needs a positive integer.'
      throw new RuntimeClientError('invalid_argument', msg)
    }
    await write(ctx, 'bots.items.reassign', {
      item: itemId(flags),
      to: getRequiredStringFlag(flags, 'to'),
      ...optional('chat', getOptionalStringFlag(flags, 'chat')),
      ...optional('note', await readTextOrFileFlag(flags, cwd, 'note', false)),
      ...(expectedVersion === undefined ? {} : { expectedVersion })
    })
  },
  'bot item list': async ({ flags, client, json }) => {
    const selector = getOptionalStringFlag(flags, 'bot')
    const botId = selector ? (await findBot(client, selector)).id : undefined
    const status = getOptionalStringFlag(flags, 'status')
    const limit = getOptionalPositiveIntegerFlag(flags, 'limit')
    const result = await callBots<BotItemListView>(client, 'bots.items.list', {
      ...callerChat(),
      ...(botId ? { botId } : {}),
      ...(status ? { statuses: status.split(',').map(statusFlag) } : {}),
      ...(flags.has('all') ? { all: true } : {}),
      ...(flags.has('here') ? { here: true } : {}),
      ...(flags.has('everyone') ? { everyone: true } : {}),
      ...optional('chat', getOptionalStringFlag(flags, 'chat')),
      ...optional('link', getOptionalStringFlag(flags, 'link')),
      ...(limit !== undefined ? { limit } : {}),
      ...optional('cursor', getOptionalStringFlag(flags, 'cursor'))
    })
    print(result, json, (value) => formatBotItemList(value, Date.now()))
  },
  'bot item show': async ({ flags, client, json }) => {
    const result = await callBots<BotItemShowView>(client, 'bots.items.show', {
      ...callerChat(),
      item: itemId(flags),
      ...optional('after', getOptionalStringFlag(flags, 'after'))
    })
    print(result, json, formatBotItemShow)
  }
}
