// Tells when the signed-in account, its session or its organization's policy changed. A managed policy
// whose offline grace runs out is told too: nothing else happens at that moment.
import {
  getActiveManagedOfflineGraceExpiryAt,
  onTeamCapabilitiesInvalidated
} from './active-team-capabilities'

/** A computer that slept runs its timers late, so a deadline further away is looked at in between. */
const LONGEST_WAIT_MS = 60_000

export function watchTeamPolicy(review: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const awaitGraceEnd = (): void => {
    clearTimeout(timer)
    const endsAt = getActiveManagedOfflineGraceExpiryAt()
    if (endsAt === undefined) {
      return
    }
    // The grace still holds in its last millisecond.
    const wait = Math.max(endsAt - Date.now() + 1, 1)
    timer = setTimeout(
      () => {
        if (getActiveManagedOfflineGraceExpiryAt() === undefined) {
          review()
        }
        awaitGraceEnd()
      },
      Math.min(wait, LONGEST_WAIT_MS)
    )
    timer.unref?.()
  }
  const stopListening = onTeamCapabilitiesInvalidated(() => {
    review()
    awaitGraceEnd()
  })
  awaitGraceEnd()
  return () => {
    stopListening()
    clearTimeout(timer)
  }
}
