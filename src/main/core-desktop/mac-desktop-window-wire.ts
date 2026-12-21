import { AppleWindowEvent } from '../apple-events/apple-route'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'

const sourceField = lazyZodSchema(() => z.string().min(1).max(256))
export const WindowRuntimeSource = lazyZodSchema(() =>
  z.strictObject({
    sourceId: sourceField,
    runtimeId: sourceField
  })
)
export const WindowOwnerProof = lazyZodSchema(() =>
  WindowRuntimeSource.extend({
    publicKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/)
  })
)
export const WindowResumeScope = lazyZodSchema(() =>
  z.strictObject({
    signIn: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    epoch: z.string().regex(/^[1-9][0-9]{0,19}$/)
  })
)
export type WindowResumeScope = z.infer<typeof WindowResumeScope>
export const WindowLeaseExpiry = lazyZodSchema(() =>
  z.strictObject({ expiresAt: z.int().positive(), resume: WindowResumeScope.optional() })
)

const requestId = lazyZodSchema(() => z.string().regex(/^knotport-[1-9][0-9]{0,15}$/))
const Request = lazyZodSchema(() => z.strictObject({ id: requestId }))
export const WindowRequest = lazyZodSchema(() =>
  z.discriminatedUnion('type', [
    Request.extend({ type: z.literal('prove'), nonce: z.string().regex(/^[a-f0-9]{64}$/) }),
    Request.extend({
      type: z.literal('open'),
      source: WindowRuntimeSource,
      attach: z.literal(true).optional(),
      signIn: z.literal(true).optional(),
      resume: z.union([z.literal('initial'), WindowResumeScope]).optional()
    }),
    Request.extend({ type: z.literal('needsSignIn'), source: WindowRuntimeSource }),
    Request.extend({ type: z.literal('detachSignIn'), source: WindowRuntimeSource }),
    Request.extend({ type: z.literal('renew') }),
    Request.extend({
      type: z.literal('read'),
      page: z.enum(['startup', 'workspaces', 'home', 'runtime'])
    }),
    Request.extend({
      type: z.literal('call'),
      method: z.enum([
        'bots.list',
        'agentSession.history',
        'people.invoke',
        'apple.attach',
        'apple.eligible',
        'apple.answer'
      ]),
      params: z.unknown().optional()
    })
  ])
)

export const WindowTransportEvent = lazyZodSchema(() =>
  z.strictObject({
    type: z.literal('windowEvent'),
    event: z.discriminatedUnion('type', [
      AppleWindowEvent,
      z.strictObject({ type: z.literal('activityMarksChanged') }),
      z.strictObject({ type: z.literal('botsChanged'), kinds: z.tuple([z.literal('bot')]) }),
      z.strictObject({ type: z.literal('peopleChanged'), snapshot: z.object({}).passthrough() }),
      z.strictObject({ type: z.literal('chatChanged'), event: z.object({}).passthrough() })
    ])
  })
)

export const windowWireLimits = {
  maxLineBytes: 4 * 1024 * 1024,
  maxQueuedWriteBytes: 8 * 1024 * 1024,
  maxPendingRequests: 16,
  requestTimeoutMs: 10_000
}

export const WINDOW_SIGN_IN_TIMEOUT_MS = 6 * 60 * 1000
export const WINDOW_RESUME_DENIED = 'The original window sign-in is no longer available.'
