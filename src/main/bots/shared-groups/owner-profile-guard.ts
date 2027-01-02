// Hands a turn the owner's profile, and keeps its reply back unless everything handed over is still
// shared when the reply goes out. Both ask the service, and no answer counts as a no.
import { setTimeout as delay } from 'node:timers/promises'
import {
  stillShowsProfile,
  type ContactProfileRead,
  type ContactVisibleProfile
} from '../../people/contact-visible-profile'
import type { DirectOwnerProfile } from './direct-owner-profile'
import {
  PUBLISH_RETRY_DELAYS_MS,
  type ReplyWithheldReason
} from './shared-group-bot-reply-publication'

export type OwnerProfileGuard = {
  /** The profile for the turn about to run; null where a turn is given none. */
  forTurn: () => Promise<DirectOwnerProfile | null>
  /** Why the finished reply may not go out now; null when it may. */
  withholds: () => Promise<ReplyWithheldReason | null>
  /** The run is over. */
  release: () => void
}

type ReadProfile = () => Promise<ContactProfileRead | null>

/** What the overlapping runs of one session were given. A later message can join the turn an earlier
 *  one opened: the earlier run then ends quietly, and the reply that the later one sends may hold what
 *  only the earlier one was given. */
type GivenProfiles = {
  runs: number
  profiles: ContactVisibleProfile[]
  /** Asks again on behalf of a run that was given one. */
  read: ReadProfile | null
}

const givenBySession = new Map<string, GivenProfiles>()

export function createOwnerProfileGuard(args: {
  sessionId: string
  read: ReadProfile
  signal: AbortSignal
}): OwnerProfileGuard {
  const { sessionId, read, signal } = args
  const given = givenBySession.get(sessionId) ?? { runs: 0, profiles: [], read: null }
  givenBySession.set(sessionId, given)
  given.runs += 1
  let released = false
  return {
    forTurn: async () => {
      let current = await read()
      for (const wait of PUBLISH_RETRY_DELAYS_MS) {
        if (current?.status !== 'unverified') {
          break
        }
        await delay(wait, undefined, { signal })
        current = await read()
      }
      if (current?.status !== 'shared') {
        return current && { shared: false }
      }
      given.profiles.push(current.profile)
      given.read = read
      return { shared: true, profile: current.profile }
    },
    withholds: async () => {
      if (!given.read) {
        return null
      }
      const current = await given.read()
      if (current?.status === 'unverified') {
        return 'profile_unverified'
      }
      return current?.status === 'shared' &&
        given.profiles.every((profile) => stillShowsProfile(profile, current.profile))
        ? null
        : 'profile_changed'
    },
    release: () => {
      if (released) {
        return
      }
      released = true
      given.runs -= 1
      if (given.runs === 0) {
        givenBySession.delete(sessionId)
      }
    }
  }
}
