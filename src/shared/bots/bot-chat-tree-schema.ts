// The parse a client applies to a host's bots.chatTree, salvaging so a newer host's state, origin or
// note drops a row or a field, not the whole tree.
import * as z from 'zod'
import {
  hostUnionArms,
  openEnum,
  salvagedOptional,
  salvagingArray,
  salvagingRecord
} from '../validation/zod-salvage'
import type {
  BotChatOrigin,
  BotChatTreeChat,
  BotChatTreeRead,
  BotChatTreeWorker
} from './bot-chat-tree'
import type { BotChatSearchResult } from './bot-chat-search'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

const WORKER_STATES = hostUnionArms<BotChatTreeWorker['state']>({
  running: true,
  'needs-you': true,
  'asking-bot': true,
  unreachable: true,
  done: true,
  failed: true
})

const WORKER_NOTES = hostUnionArms<NonNullable<BotChatTreeWorker['note']>>({
  'handed-over': true,
  'from-closed-chat': true,
  'automation-terminal': true
})

const ORIGINS = hostUnionArms<BotChatOrigin>({
  home: true,
  slack: true,
  linear: true,
  github: true,
  automation: true,
  side: true
})

const LIVE = hostUnionArms<BotChatTreeChat['live']>({
  replying: true,
  'needs-you': true,
  idle: true
})

const whoseSchema = () =>
  z.union([z.literal('owner'), z.looseObject({ accountId: z.string(), name: z.string() })])

const workerSchema = lazyZodSchema(() =>
  z.looseObject({
    key: z.string(),
    title: z.string(),
    branch: salvagedOptional('branch', z.string()),
    state: z.enum(WORKER_STATES),
    startedAt: z.number(),
    settledAt: salvagedOptional('settledAt', z.number()),
    settledUndated: salvagedOptional('settledUndated', z.literal(true)),
    worktreeId: salvagedOptional('worktreeId', z.string()),
    placedWorktreeId: salvagedOptional('placedWorktreeId', z.string()),
    paneKey: salvagedOptional('paneKey', z.string()),
    note: salvagedOptional('note', z.enum(WORKER_NOTES)),
    waitsOnBackground: salvagedOptional('waitsOnBackground', z.literal(true)),
    idle: salvagedOptional('idle', z.literal(true)),
    dispatchId: salvagedOptional('dispatchId', z.string()),
    hostId: salvagedOptional('hostId', z.string()),
    agent: salvagedOptional('agent', z.string()),
    files: salvagedOptional('files', z.array(z.string())),
    summary: salvagedOptional('summary', z.string()),
    progressNote: salvagedOptional('progressNote', z.string()),
    whose: salvagedOptional('whose', whoseSchema())
  })
)

const botCounterpartSchema = () =>
  z.looseObject({ kind: z.literal('bot'), botId: z.string(), name: z.string() })

// A newer host's counterpart drops from the line; a newer activity drops the line.
const counterpartSchema = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.looseObject({
      kind: z.literal('worker'),
      key: z.string(),
      title: z.string(),
      agent: salvagedOptional('agent', z.string())
    }),
    botCounterpartSchema(),
    z.looseObject({ kind: z.literal('person'), accountId: z.string(), name: z.string() })
  ])
)

const activitySchema = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.looseObject({ kind: z.literal('waiting-on-you'), count: z.number() }),
    z.looseObject({
      kind: z.literal('working'),
      on: z.string().nullable(),
      with: salvagingArray(counterpartSchema)
    }),
    z.looseObject({
      kind: z.literal('handed'),
      to: salvagingArray(botCounterpartSchema()),
      questions: z.number(),
      tasks: z.number()
    }),
    z.looseObject({ kind: z.literal('talking'), with: salvagingArray(counterpartSchema) }),
    z.looseObject({ kind: z.literal('idle') })
  ])
)

// A task whose state a newer host added drops from the rows; a newer party leaves the chat in the
// bot's own list.
const taskFields = lazyZodSchema(() =>
  z.looseObject({
    uid: z.string(),
    mailEvent: salvagedOptional('mailEvent', z.number()),
    ownerEvent: salvagedOptional('ownerEvent', z.number()),
    number: z.number(),
    title: z.string(),
    state: z.discriminatedUnion('kind', [
      z.looseObject({ kind: z.literal('needs-you'), questions: z.number() }),
      z.looseObject({ kind: z.literal('working'), with: salvagingArray(counterpartSchema) }),
      z.looseObject({
        kind: z.literal('waiting'),
        on: z.string().nullable().catch(null),
        wakes: salvagedOptional(
          'wakes',
          salvagingArray(
            z.looseObject({
              name: z.string().nullable(),
              wakeAt: salvagedOptional('wakeAt', z.number()),
              on: salvagedOptional(
                'on',
                salvagingArray(
                  z.looseObject({
                    source: z.string(),
                    event: z.string(),
                    subject: z.string().optional()
                  })
                )
              )
            })
          )
        )
      })
    ]),
    workerKeys: z.array(z.string())
  })
)

const taskSchema = lazyZodSchema(() =>
  taskFields.extend({
    handoffs: salvagedOptional(
      'handoffs',
      salvagingArray(
        z.looseObject({
          bot: botCounterpartSchema(),
          task: taskFields,
          workers: salvagingArray(workerSchema)
        })
      )
    ),
    from: salvagedOptional('from', botCounterpartSchema())
  })
)

const requestSchema = lazyZodSchema(() =>
  z.looseObject({
    messageId: z.string(),
    canRoute: salvagedOptional('canRoute', z.boolean()),
    from: botCounterpartSchema(),
    purpose: z.enum(['question', 'handoff']),
    subject: z.string()
  })
)

const negotiationSchema = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.looseObject({
      kind: z.literal('thread'),
      origin: z.enum(['slack', 'linear', 'github']),
      place: z.string().nullable()
    }),
    z.looseObject({
      kind: z.literal('person'),
      name: z.string(),
      accountId: salvagedOptional('accountId', z.string())
    })
  ])
)

const groupSchema = lazyZodSchema(() =>
  z.looseObject({
    groupId: z.string(),
    name: z.string(),
    lastActiveAt: z.number(),
    live: openEnum(LIVE, 'idle'),
    activity: activitySchema,
    workingWorkspaces: z
      .array(z.object({ id: z.string(), hostId: z.string().optional() }))
      .optional()
  })
)

const chatSchema = lazyZodSchema(() =>
  z.looseObject({
    chatId: z.string(),
    title: z.string(),
    // A newer origin draws as a side chat.
    origin: openEnum(ORIGINS, 'side'),
    originLabel: salvagedOptional('originLabel', z.string()),
    live: openEnum(LIVE, 'idle'),
    lastActiveAt: z.number(),
    unread: z.boolean(),
    replyHistory: salvagedOptional(
      'replyHistory',
      z.object({
        paneKey: z.string(),
        sequence: z.number().int().nonnegative().optional(),
        baseline: z.number().int().nonnegative().optional(),
        seenThrough: z.number().int().nonnegative().optional(),
        turns: z.array(
          z.object({
            id: z.string(),
            at: z.number(),
            quiet: salvagedOptional('quiet', z.literal(true))
          })
        ),
        quiet: salvagedOptional('quiet', z.array(z.object({ id: z.string(), at: z.number() }))),
        quietSeenAt: salvagedOptional('quietSeenAt', z.number())
      })
    ),
    turnDone: salvagedOptional('turnDone', z.looseObject({ paneKey: z.string(), at: z.number() })),
    closed: z.boolean(),
    closedAt: salvagedOptional('closedAt', z.number()),
    formerHomeAt: salvagedOptional('formerHomeAt', z.number().int().nonnegative()),
    tab: salvagedOptional('tab', z.boolean()),
    unseen: salvagedOptional('unseen', z.boolean()),
    run: salvagedOptional(
      'run',
      z.looseObject({
        automationId: z.string(),
        runId: z.string(),
        worktreeId: z.string().optional(),
        paneKey: z.string().optional()
      })
    ),
    preview: salvagedOptional('preview', z.string()),
    person: salvagedOptional('person', z.looseObject({ accountId: z.string(), name: z.string() })),
    workPeople: salvagedOptional('workPeople', z.array(whoseSchema())),
    running: salvagingArray(workerSchema),
    runningTotal: z.number(),
    finished: salvagingArray(workerSchema),
    finishedTotal: z.number(),
    failedTotal: z.number(),
    activity: salvagedOptional('activity', activitySchema),
    tasks: salvagedOptional('tasks', salvagingArray(taskSchema)),
    requests: salvagedOptional('requests', salvagingArray(requestSchema)),
    negotiation: salvagedOptional('negotiation', negotiationSchema)
  })
)

export const BotChatTreeReadSchema: z.ZodType<BotChatTreeRead, unknown> = z.looseObject({
  chats: salvagingArray(chatSchema),
  workspaceChats: salvagingRecord(z.string(), z.string()),
  workspacesWithoutWorkers: salvagedOptional('workspacesWithoutWorkers', z.array(z.string())),
  groups: salvagedOptional('groups', salvagingArray(groupSchema))
})

/** `bots.chats.search`'s answer; a newer host's chat shape drops a row, not the answer. */
export const BotChatSearchResultSchema: z.ZodType<BotChatSearchResult, unknown> = z.looseObject({
  chats: salvagingArray(chatSchema),
  matches: salvagingArray(
    z.looseObject({ chatId: z.string(), workerKeys: z.array(z.string()).nullable() })
  ),
  more: z.number()
})
