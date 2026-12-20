import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { AppleAccess, AppleJobSchema, type AppleJob } from '../../shared/bots/apple-events'
import type { Validate } from './apple-broker'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'

type Run = (job: AppleJob, validate: Validate) => Promise<unknown>
const routes = new WeakMap<KnotportRuntimeService, Run>()
export function installAppleRoute(runtime: KnotportRuntimeService, run: Run) {
  routes.set(runtime, run)
  return () => {
    if (routes.get(runtime) === run) {
      routes.delete(runtime)
    }
  }
}
export function appleRoute(runtime: KnotportRuntimeService) {
  return routes.get(runtime)
}
export function eligibleAppleBot(runtime: KnotportRuntimeService, params: unknown) {
  const request = AppleAccess.parse(params)
  return (
    runtime.bots.enabled() &&
    runtime.bots
      .list()
      .some(
        (bot) =>
          bot.id === request.botId &&
          !bot.shareViewer &&
          (!bot.shares?.length || request.action === 'disconnect')
      )
  )
}
export const AppleWindowEvent = lazyZodSchema(() =>
  z.strictObject({ type: z.literal('appleOperation'), id: z.uuid(), job: AppleJobSchema })
)
const Answer = lazyZodSchema(() =>
  z.strictObject({ id: z.uuid(), check: z.literal(true).optional(), value: z.unknown().optional() })
)

/** Only the enrolled native window answers its own outstanding jobs, over its authenticated lease. */
export class AppleWindowRelay {
  private readonly pending = new Map<
    string,
    { validate: Validate; finish: (value?: unknown) => void }
  >()
  private remove?: () => void
  attach(
    runtime: KnotportRuntimeService,
    emit: (event: z.infer<typeof AppleWindowEvent>) => void,
    current: () => void
  ) {
    if (appleRoute(runtime)) {
      throw new Error('An owner desktop is already attached.')
    }
    this.remove = installAppleRoute(
      runtime,
      (job, validate) =>
        new Promise((resolve, reject) => {
          current()
          if (this.pending.size >= 8) {
            reject(new Error('Apple requests are busy.'))
            return
          }
          const id = randomUUID()
          const timeout = setTimeout(() => finish(), 50000)
          const finish = (value?: unknown) => {
            clearTimeout(timeout)
            this.pending.delete(id)
            if (value === undefined) {
              reject(new Error('Apple request canceled or unavailable.'))
            } else {
              resolve(value)
            }
          }
          this.pending.set(id, { validate, finish })
          try {
            emit({ type: 'appleOperation', id, job })
          } catch {
            finish()
          }
        })
    )
  }
  async answer(params: unknown) {
    const reply = Answer.parse(params)
    const pending = this.pending.get(reply.id)
    if (!pending) {
      throw new Error('Apple request expired.')
    }
    await pending.validate()
    if (this.pending.get(reply.id) !== pending) {
      throw new Error('Apple request expired.')
    }
    if (!reply.check) {
      pending.finish(reply.value)
    }
    return true
  }
  close() {
    this.remove?.()
    for (const entry of this.pending.values()) {
      entry.finish()
    }
  }
}
