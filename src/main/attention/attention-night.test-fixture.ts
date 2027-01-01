// An attention host over a real store in a real profile folder, with the clock, the owner's presence
// and their choices in a test's hands. It starts in the middle of a night with holding on.
import { rmSync } from 'node:fs'
import { BLOCKING_OF } from '../../shared/attention/attention-router'
import {
  ATTENTION_SETTINGS_DEFAULTS,
  type AttentionSettings
} from '../../shared/attention/attention-settings'
import { at, dayAfter, steadyDays } from '../../shared/attention/rhythm.test-fixture'
import type { OwnerNotice } from '../runtime/push/notifications/owner-notice'
import type { MobilePushRegistrar } from '../runtime/push/notifications/phone-fan-out'
import type { AlertChannel, AlertOutcome, AttentionAlert, HeldAlert } from './attention-alert'
import { ownerProfile } from './attention.test-fixture'
import { AttentionHost } from './attention-host'
import { AttentionStore } from './attention-store'
import {
  ATTENTION_STORE_OPS,
  callAttentionStoreOp,
  type AttentionStoreRemote
} from './attention-store-ops'

export const ZONE = 'Asia/Riyadh'
export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
/** A Wednesday, after six weeks of days from 08:00 to 23:30. */
export const DAY = '2026-02-18'
export const NIGHT = at(ZONE, DAY, '03:00')
/** When the learned night ends. */
export const MORNING = at(ZONE, DAY, '07:45')
export const NOON = at(ZONE, DAY, '12:00')

export type AttentionNight = ReturnType<typeof attentionNight>

export function attentionNight() {
  const profile = ownerProfile()
  const settings: AttentionSettings = { ...ATTENTION_SETTINGS_DEFAULTS, holding: true }
  const sent: OwnerNotice[] = []
  const pushed: OwnerNotice[] = []
  const answered: string[] = []
  const before: Partial<Record<string, () => void | Promise<void>>> = {}
  const after: Partial<Record<string, () => void | Promise<void>>> = {}
  const heldUp: Partial<Record<string, (() => Promise<void>)[]>> = {}
  const night = {
    profile,
    store: AttentionStore.open(profile.goals),
    /** The file of the profile that is active. */
    path: profile.goals,
    now: NIGHT,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only widens it, as a test may leave presence unknown.
    away: true as boolean | undefined,
    /** Asking whether the owner is here fails. */
    failing: false,
    settings,
    /** What the host gave out here, */
    sent,
    /** and to phones, which each show one of those under the same id. */
    pushed,
    send: (
      notices: readonly OwnerNotice[],
      by: AlertChannel,
      _took: (notice: OwnerNotice, at: number) => void
    ): AlertOutcome | Promise<AlertOutcome> => {
      night.gaveOut(notices, by)
      return 'sent'
    },
    /** Since when one phone has this while another is still to have it. */
    pushedSince: (_notice: Pick<OwnerNotice, 'tryOf'>): number | undefined => undefined,
    gaveOut: (notices: readonly OwnerNotice[], by: AlertChannel): void => {
      const told = by === 'desktop' ? sent : pushed
      told.push(...notices)
    },
    /** Alerts the owner answered somewhere. */
    answered,
    answers: (alerts: readonly HeldAlert[]): HeldAlert[] =>
      alerts.filter(({ id }) => answered.includes(id)),
    /** Asking anew what was answered. */
    refresh: (_alerts: readonly HeldAlert[]): Promise<void> => Promise.resolve(),
    /** Calls to the store that fail, by name. */
    broken: new Set<string>(),
    /** What happens as a call to the store, by its name, is about to reach it, and right after, before it
     *  is answered. */
    before,
    after,
    /** Holds up the next call of this name until `go` or `fail`, or the one after those held up already. */
    holdsUp(op: string): { reached: Promise<void>; go: () => void; fail: () => void } {
      const gate = Promise.withResolvers<void>()
      const call = Promise.withResolvers<void>()
      // It may fail before its call is made.
      gate.promise.catch(() => undefined)
      const calls = (heldUp[op] ??= [])
      calls.push(() => {
        call.resolve()
        return gate.promise
      })
      before[op] = () => calls.shift()?.()
      return {
        reached: call.promise,
        go: gate.resolve,
        fail: () => gate.reject(new Error('The disk is full'))
      }
    },
    /** This many of the next calls of this name are done, and fail all the same. */
    losesAnswers(op: string, times = 1): void {
      after[op] = () => {
        if (--times === 0) {
          delete after[op]
        }
        throw new Error('The answer was lost')
      }
    },
    /** Calls to the store after which the app is gone: they are done, and nobody hears of it. */
    lastWords: new Set<string>(),
    start: (): AttentionHost =>
      new AttentionHost({
        store: () => ({ path: night.path, calls: remote(night.store) }),
        files: () => profile.files,
        settings: () => night.settings,
        desktopAway: () => {
          if (night.failing) {
            throw new Error('No desktop')
          }
          return night.away
        },
        timeZone: () => ZONE,
        now: () => night.now,
        send: async (notices, by, took) => {
          let says = false
          const outcome = await night.send(notices, by, (...taken) => {
            says = true
            took(...taken)
          })
          // A way out that a test made up and that took them took all, unless it says which.
          if (outcome === 'sent' && !says) {
            notices.forEach((notice) => took(notice, night.now))
          }
          return outcome
        },
        pushedSince: (notice) => night.pushedSince(notice),
        answered: (alerts) => night.answers(alerts),
        refresh: (alerts) => night.refresh(alerts),
        changed: () => undefined
      }),
    /** The app is gone, however far it was, and starts again on what it had written. */
    restart(): AttentionHost {
      night.store.dispose()
      night.store = AttentionStore.open(profile.goals)
      night.lastWords.clear()
      night.broken.clear()
      return night.start()
    },
    /** Makes another profile the active one, with nothing in it. What it answers with goes back. */
    switchProfile(): () => void {
      const { store, path } = night
      const other = ownerProfile()
      night.path = other.goals
      night.store = AttentionStore.open(other.goals)
      return () => {
        night.store.dispose()
        rmSync(other.folder, { recursive: true, force: true })
        Object.assign(night, { store, path })
      }
    },
    livedHere(days: number, hours = { wake: '08:00', sleep: '23:30' }): void {
      profile.typed(
        steadyDays({
          timeZone: ZONE,
          from: dayAfter(DAY, -days),
          days,
          ...hours
        }).map((moment) => moment.at)
      )
    },
    /** A host that has read that many of its owner's days. */
    async knowing(days = 42, hours?: { wake: string; sleep: string }): Promise<AttentionHost> {
      night.livedHere(days, hours)
      const host = night.start()
      await host.tick()
      return host
    },
    /** The banners here for what waited. */
    wakes: (): OwnerNotice[] => sent.filter(({ id }) => id.startsWith('attention-wake:')),
    dispose(): void {
      night.store.dispose()
      rmSync(profile.folder, { recursive: true, force: true })
    }
  }

  /** The store as the worker answers for it: every call a turn later, with copies both ways. */
  function remote(store: AttentionStore): AttentionStoreRemote {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: one async function per listed op, which is what AttentionStoreRemote is.
    return Object.fromEntries(
      ATTENTION_STORE_OPS.map((op) => [
        op,
        async (...args: unknown[]) => {
          await night.before[op]?.()
          if (night.broken.has(op)) {
            throw new Error('The disk is full')
          }
          const answer = structuredClone(callAttentionStoreOp(store, op, structuredClone(args)))
          const answers = night.after[op]?.()
          if (answers) {
            await answers
          }
          return night.lastWords.has(op) ? new Promise(() => undefined) : answer
        }
      ])
    ) as unknown as AttentionStoreRemote
  }
  return night
}

/** Every call to the store that was made and is not held up has been answered. */
export const answered = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

/** The push service, as far as an alert goes through it. */
export const pushService = (push: MobilePushRegistrar['push']): MobilePushRegistrar => ({
  push,
  test: async () => ({ accepted: false, reason: 'unavailable' }),
  register: async () => ({ registered: false, reason: 'gateway_unreachable' }),
  unregister: async () => ({ unregistered: false }),
  coveredTokenDigests: async () => []
})

export const question = (id = 'q', over: Partial<AttentionAlert> = {}): AttentionAlert => ({
  id,
  category: 'questions',
  blocking: BLOCKING_OF[over.category ?? 'questions'],
  to: { desktop: true, phone: true },
  title: `Which one for ${id}?`,
  target: { notificationId: id },
  ...over
})

export const cardIds = async (host: AttentionHost): Promise<string[]> =>
  (await host.card())?.alerts.map(({ id }) => id) ?? []
