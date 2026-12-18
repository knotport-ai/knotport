import {
  DEVICE_CONFIRMATION_RESEND_SECONDS,
  type DeviceConfirmationCodeResult,
  type DeviceConfirmationProof,
  type DeviceProofConfirmationResult,
  type PeopleResult
} from '../../../../../../shared/conversations/people'

export type DeviceSelfConfirmationRequests = {
  requestCode: () => Promise<PeopleResult<DeviceConfirmationCodeResult>>
  confirm: (proof: DeviceConfirmationProof) => Promise<PeopleResult<DeviceProofConfirmationResult>>
}

type Challenge = { verificationId: string; expiresAt: number }

type Feedback =
  | DeviceConfirmationCodeResult['status']
  | DeviceProofConfirmationResult['status']
  | 'request-failed'
  | 'confirm-failed'
  | 'rate-limited'
  | 'expired'

export type DeviceConfirmationSnapshot = {
  challenge: Challenge | null
  busy: 'sending' | 'confirming' | null
  feedback: Feedback | null
  sendWaitSeconds: number
  confirmWaitSeconds: number
}

const INITIAL: DeviceConfirmationSnapshot = {
  challenge: null,
  busy: null,
  feedback: null,
  sendWaitSeconds: 0,
  confirmWaitSeconds: 0
}

function secondsLeft(deadline: number, now: number): number {
  return Math.max(0, Math.ceil((deadline - now) / 1_000))
}

/** Keeps challenge and retry state for one security context without retaining entered proof. */
export function createDeviceConfirmationFlow(
  requests: DeviceSelfConfirmationRequests,
  initialChallenge: Challenge | null = null
) {
  let snapshot = { ...INITIAL, challenge: initialChallenge }
  let sendAfter = 0
  let confirmAfter = 0
  let disposed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const listeners = new Set<() => void>()

  function update(patch: Partial<DeviceConfirmationSnapshot> = {}): void {
    clearTimeout(timer)
    const now = Date.now()
    const next = { ...snapshot, ...patch }
    if (next.challenge && next.challenge.expiresAt <= now) {
      next.challenge = null
      next.feedback = 'expired'
    }
    next.sendWaitSeconds = secondsLeft(sendAfter, now)
    next.confirmWaitSeconds = secondsLeft(confirmAfter, now)
    if (next.feedback === 'rate-limited' && !next.sendWaitSeconds && !next.confirmWaitSeconds) {
      next.feedback = null
    }
    snapshot = next

    const nextRetry = Math.min(
      sendAfter > now ? sendAfter : Infinity,
      confirmAfter > now ? confirmAfter : Infinity
    )
    const wakeAt = Math.min(
      next.challenge?.expiresAt ?? Infinity,
      nextRetry !== Infinity && listeners.size > 0 ? Math.min(nextRetry, now + 1_000) : Infinity
    )
    if (Number.isFinite(wakeAt)) {
      timer = setTimeout(update, Math.min(wakeAt - now, 2_147_483_647))
    }
    listeners.forEach((listener) => listener())
  }

  function canRun(): boolean {
    return !disposed && !snapshot.busy && snapshot.feedback !== 'confirmed'
  }

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      if (!disposed) {
        update()
      }
      return () => {
        listeners.delete(listener)
        if (!disposed) {
          update()
        }
      }
    },
    dispose: () => {
      disposed = true
      sendAfter = 0
      confirmAfter = 0
      snapshot = { ...INITIAL, feedback: 'account-changed' }
      clearTimeout(timer)
      listeners.forEach((listener) => listener())
      listeners.clear()
    },
    async send(): Promise<void> {
      if (!canRun() || Date.now() < sendAfter) {
        return
      }
      update({ busy: 'sending', feedback: null })
      const result = await Promise.resolve()
        .then(() => (disposed ? null : requests.requestCode()))
        .catch(() => null)
      if (disposed) {
        return
      }
      const idle = { busy: null } as const
      if (!result?.ok) {
        if (result?.error.kind === 'rate-limited') {
          sendAfter = Date.now() + result.error.retryAfterSeconds * 1_000
          update({ ...idle, feedback: 'rate-limited' })
        } else if (result?.error.kind === 'off') {
          sendAfter = 0
          confirmAfter = 0
          update({ ...idle, challenge: null, feedback: 'account-changed' })
        } else {
          update({ ...idle, feedback: 'request-failed' })
        }
        return
      }
      const value = result.value
      switch (value.status) {
        case 'accepted':
          sendAfter = Date.now() + value.retryAfterSeconds * 1_000
          update({ ...idle, challenge: value, feedback: 'accepted' })
          break
        case 'already-confirmed':
          update({ ...idle, challenge: null, feedback: 'confirmed' })
          break
        case 'invalid-response':
          // A 2xx can replace the old challenge even if its body cannot be used.
          sendAfter = Date.now() + DEVICE_CONFIRMATION_RESEND_SECONDS * 1_000
          update({ ...idle, challenge: null, feedback: 'request-failed' })
          break
        case 'superseded':
        case 'email-missing':
        case 'email-unavailable':
          // A resend can replace the previous challenge before SMTP rejects it.
          update({ ...idle, challenge: null, feedback: value.status })
          break
        case 'unavailable':
          update({ ...idle, feedback: value.status })
      }
    },
    async confirm(proof: DeviceConfirmationProof): Promise<void> {
      const challenge = snapshot.challenge
      const now = Date.now()
      if (
        !canRun() ||
        !challenge ||
        challenge.verificationId !== proof.verificationId ||
        challenge.expiresAt <= now ||
        now < confirmAfter
      ) {
        return
      }
      update({ busy: 'confirming', feedback: null })
      const result = await Promise.resolve()
        .then(() => (disposed ? null : requests.confirm(proof)))
        .catch(() => null)
      if (disposed) {
        return
      }
      let feedback: Feedback = 'confirm-failed'
      if (result?.ok) {
        feedback =
          result.value.status === 'invalid-response' ? 'confirm-failed' : result.value.status
      } else if (result?.error.kind === 'rate-limited') {
        confirmAfter = Date.now() + result.error.retryAfterSeconds * 1_000
        feedback = 'rate-limited'
      } else if (result?.error.kind === 'off') {
        sendAfter = 0
        confirmAfter = 0
        feedback = 'account-changed'
      }
      const finished = feedback === 'confirmed' || feedback === 'account-changed'
      update({
        busy: null,
        challenge: finished ? null : snapshot.challenge,
        feedback: finished || snapshot.challenge ? feedback : 'expired'
      })
    }
  }
}

export type DeviceConfirmationFlow = ReturnType<typeof createDeviceConfirmationFlow>
