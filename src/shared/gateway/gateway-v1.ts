import * as z from 'zod'
import { BotLaunchSchema } from '../bots/bot-launch'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const GATEWAY_SCHEMA_VERSION = 1
export const GATEWAY_INITIAL_AUTHORITY_EPOCH = 1

const id = () => z.string().min(1).max(512)
const time = () => z.number().int().nonnegative().safe()
const epoch = () => z.number().int().positive().safe()
const actor = () =>
  z.object({ accountId: id(), deviceId: id(), deviceLabel: z.string().max(160).optional() })
export const GatewayActorSchema = lazyZodSchema(actor)
const cursor = () =>
  z.object({
    schemaVersion: z.literal(GATEWAY_SCHEMA_VERSION),
    sourceGatewayId: id(),
    sequence: time()
  })

export const GatewayCursorSchema = lazyZodSchema(cursor)
export type GatewayCursor = z.infer<typeof GatewayCursorSchema>

const task = () =>
  z.object({
    id: id(),
    title: z.string().max(160),
    status: z.enum(['pending', 'ready', 'running', 'blocked', 'completed', 'failed', 'cancelled']),
    createdAt: time(),
    completedAt: time().optional(),
    botId: id().optional(),
    // Display metadata only. A desktop item is addressed by its host-scoped bot-item:<uid>.
    number: z.number().int().positive().optional(),
    itemStatus: z
      .enum(['planned', 'working', 'waiting', 'needs_you', 'done', 'canceled'])
      .optional(),
    itemVersion: time().optional(),
    // The bot chat this task is; a follow-up message names it to stay in that chat.
    conversationId: id().optional()
  })

export const GatewayTaskSchema = lazyZodSchema(task)
export type GatewayTask = z.infer<typeof GatewayTaskSchema>

const attentionBase = () => ({
  id: id(),
  taskId: id().optional(),
  summary: z.string().max(240),
  occurredAt: time()
})

const choice = () =>
  z.object({ id: id(), label: z.string().max(160), recommended: z.boolean().optional() })
const commandStatus = () =>
  z.enum([
    'pending',
    'accepted',
    'applied',
    'cancelled',
    'conflict',
    'expired',
    'refused',
    'outcomeUnknown'
  ])

// What a `botItem` decision proposes, when it carries a proposal from one of the bot's goals. Display
// facts only: the item stays what is answered, with one of `answers` sent as text or dismissed. Words
// of the owner's own reach the bot and settle nothing. Codes stay open strings, so a newer host's
// still parse.
const proposal = () =>
  z.object({
    proposalId: id(),
    goalId: id(),
    goalTitle: z.string().max(80),
    urgency: z.string().max(60),
    evidenceCount: z.number().int().nonnegative(),
    /** Its draft is ready to look at. */
    prepared: z.boolean(),
    /** Present and true when the host brought it without an alert: its goal is in its first week or
     *  told not to alert, or another proposal of the same digest alerts for them all. A client lists
     *  and counts it like any other and posts no notification of its own. */
    quiet: z.boolean().optional(),
    blastRadius: z.object({
      where: z.object({ kind: z.string().max(60), label: z.string().max(240).optional() }),
      reach: z.string().max(60),
      onAccept: z.string().max(60)
    }),
    answers: z
      .array(z.object({ response: z.string().max(60), text: z.string().min(1).max(160) }))
      .max(8)
  })
export type GatewayProposal = z.infer<ReturnType<typeof proposal>>

const attention = () =>
  z.discriminatedUnion('kind', [
    z.object({
      ...attentionBase(),
      kind: z.literal('decision'),
      decisionType: z.enum(['approval', 'question', 'needsYou']),
      conversationId: id().optional(),
      botName: z.string().max(160).optional(),
      status: z.enum(['open', 'snoozed', 'resolved', 'expired', 'unavailable']),
      sourceRevision: id(),
      choices: z.array(choice()).max(64).optional(),
      questions: z
        .array(
          z.object({
            id: id(),
            summary: z.string().max(240),
            choices: z.array(choice()).max(64),
            multiSelect: z.boolean(),
            freeText: z.boolean()
          })
        )
        .max(4)
        .optional(),
      recordedResolution: resolution().optional(),
      target: z
        .discriminatedUnion('kind', [
          z.object({ kind: z.literal('worker'), dispatchId: id(), promptId: id() }),
          z.object({ kind: z.literal('structured'), sessionId: id(), itemId: id() }),
          z.object({
            kind: z.literal('sharedBotApproval'),
            sessionId: id(),
            promptId: id(),
            conversationId: id().optional()
          }),
          z.object({
            kind: z.literal('botItem'),
            botId: id(),
            itemUid: id(),
            questionId: id(),
            questionLine: z.number().int().nonnegative().optional()
          }),
          z.object({ kind: z.literal('gate'), gateId: id() }),
          z.object({ kind: z.literal('mail'), messageId: id() }),
          z.object({ kind: z.literal('chat'), botId: id(), sessionId: id() })
        ])
        .optional(),
      expiresAt: time().optional(),
      proposal: proposal().optional()
    }),
    z.object({
      ...attentionBase(),
      kind: z.literal('information'),
      outcome: z.enum(['completed', 'failed'])
    })
  ])

export type GatewayAttention = z.infer<ReturnType<typeof attention>>

const record = () =>
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('task'), revision: epoch(), task: task() }),
    z.object({
      kind: z.literal('attention'),
      revision: epoch(),
      attentionEventId: z.uuid(),
      attention: attention()
    })
  ])

export const GatewayRecordSchema = lazyZodSchema(record)
export type GatewayRecord = z.infer<typeof GatewayRecordSchema>

const change = () =>
  z.discriminatedUnion('type', [
    z.object({ type: z.literal('upsert'), record: record() }),
    z.object({ type: z.literal('remove'), kind: z.enum(['task', 'attention']), id: id() }),
    z.object({
      type: z.literal('commandReceipt'),
      clientOperationKey: z.uuid(),
      deviceId: id(),
      status: commandStatus(),
      resourceId: id().optional(),
      appliedEventId: z.uuid().optional()
    }),
    z.object({
      type: z.literal('commandApplied'),
      clientOperationKey: z.uuid(),
      command: z.enum([
        'startTask',
        'answerDecision',
        'dismissDecision',
        'messageBot',
        'cancelPendingCommand'
      ]),
      resourceId: id(),
      actor: actor()
    })
  ])

export type GatewayChange = z.infer<ReturnType<typeof change>>

export const GatewayEventSchema = lazyZodSchema(() =>
  cursor().extend({
    eventId: z.uuid(),
    authorityEpoch: epoch(),
    change: change()
  })
)
export type GatewayEvent = z.infer<typeof GatewayEventSchema>

export const GatewaySnapshotSchema = lazyZodSchema(() =>
  z.object({
    cursor: cursor(),
    authorityEpoch: epoch(),
    records: z.array(record())
  })
)
export type GatewaySnapshot = z.infer<typeof GatewaySnapshotSchema>

// A consumer that sees a gap resumes from its last applied cursor. A reset means it needs a snapshot.
export type GatewayEventFrame =
  | { type: 'event'; event: GatewayEvent }
  | {
      type: 'reset'
      reason: 'cursorExpired' | 'invalidCursor' | 'historyGap'
      cursor: GatewayCursor
    }

const commandEnvelope = () => ({
  schemaVersion: z.literal(GATEWAY_SCHEMA_VERSION),
  clientOperationKey: z.uuid(),
  targetGatewayId: id(),
  authorityEpoch: epoch(),
  expiresAt: time()
})

// People and groups use the account chat protocol. Cancelling a queued command leaves a running task alone.
const decisionAnswer = () =>
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('text'), text: z.string().min(1).max(16_000) }),
    z.object({
      kind: z.literal('choice'),
      choiceId: id(),
      reason: z.string().max(16_000).optional()
    }),
    z.object({
      kind: z.literal('questions'),
      answers: z
        .array(
          z.object({
            questionId: id(),
            values: z.array(z.string().max(1024)).max(32),
            other: z.string().max(16_000).optional()
          })
        )
        .min(1)
        .max(32)
    })
  ])

export const GatewayCommandSchema = lazyZodSchema(() =>
  z.discriminatedUnion('type', [
    z.object({
      ...commandEnvelope(),
      type: z.literal('startTask'),
      botId: id(),
      instruction: z.string().min(1).max(16_000),
      launch: BotLaunchSchema.optional()
    }),
    z.object({
      ...commandEnvelope(),
      type: z.literal('answerDecision'),
      attentionId: id(),
      expectedRevision: epoch(),
      answer: decisionAnswer()
    }),
    // Ends an open decision whose target is a `botItem`, unanswered and without telling the bot; any
    // other target refuses it. A host that takes it lists `bots.item-dismiss.v1` in `status.get`.
    z.object({
      ...commandEnvelope(),
      type: z.literal('dismissDecision'),
      attentionId: id(),
      expectedRevision: epoch()
    }),
    z.object({
      ...commandEnvelope(),
      type: z.literal('messageBot'),
      botTurnEpoch: id().optional(),
      steerIntoTurnItemId: z.string().min(1).max(8192).optional(),
      botId: id(),
      conversationId: id().optional(),
      text: z.string().min(1).max(16_000)
    }),
    z.object({
      ...commandEnvelope(),
      type: z.literal('cancelPendingCommand'),
      pendingOperationKey: z.uuid()
    })
  ])
)
export type GatewayCommand = z.infer<typeof GatewayCommandSchema>

const resolution = () => z.object({ actor: actor().optional(), answer: decisionAnswer() })
export type GatewayActor = z.infer<ReturnType<typeof actor>>
export type GatewayDecisionResolution = z.infer<ReturnType<typeof resolution>>

export const GatewayCommandReceiptSchema = lazyZodSchema(() =>
  z.object({
    schemaVersion: z.literal(GATEWAY_SCHEMA_VERSION),
    clientOperationKey: z.uuid(),
    targetGatewayId: id(),
    authorityEpoch: epoch(),
    expiresAt: time(),
    actor: actor(),
    admittedAt: time().optional(),
    deliverySessionId: id().optional(),
    status: commandStatus(),
    eventId: z.uuid().optional(),
    currentRevision: epoch().optional(),
    resourceId: id().optional(),
    resolution: resolution().optional(),
    workerApproval: z
      .object({
        approvalId: id(),
        dispatchId: id(),
        decision: z.enum(['allow', 'deny']),
        option: z.string(),
        reasonMessageId: id().nullable()
      })
      .optional()
  })
)
export type GatewayCommandReceipt = z.infer<typeof GatewayCommandReceiptSchema>
