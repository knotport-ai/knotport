// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { runPeopleAttempt } from '../../../../../../main/people/people-account-ops'
import { resultOf } from '../../../../../../main/people/people-run'
import { peopleSyncClient, type SyncAuth } from '../../../../../../main/people/people-sync-client'
import type { PeopleApi } from '../../../../../../preload/api/people/people-api'
import type {
  PeopleAccountSecurityOverview,
  PeopleSnapshot
} from '../../../../../../shared/conversations/people'
import type { KnotportProfileAuthStatus } from '../../../../../../shared/knotport-profiles/knotport-profiles'
import { KnotportSecurityDevicesCard } from './KnotportSecurityDevicesCard'

const auth: KnotportProfileAuthStatus = {
  activeProfileId: 'profile-fixture',
  configured: true,
  state: 'connected',
  persistence: 'memory-only',
  cloudApiBaseUrl: 'https://sync.example.test',
  cloud: {
    cloudProfileId: 'cloud-fixture',
    userId: 'user-fixture',
    email: 'mara@example.test',
    linkedAt: 0
  }
}
const pending: Extract<PeopleAccountSecurityOverview, { available: true }> = {
  available: true,
  canManageOtherSessions: false,
  deviceAuthorizationState: 'pending_review',
  email: { address: 'mara@example.test', verified: true },
  password: { set: true, updatedAt: null },
  providers: [],
  recentSignIn: true,
  sessions: [
    {
      id: 'session-fixture',
      deviceId: 'device-fixture',
      kind: 'app',
      createdAt: '',
      lastUsedAt: '',
      current: true,
      authorizationState: 'pending_review'
    }
  ]
}
const accountSecurity = vi.fn<PeopleApi['accountSecurity']>()
const requestDeviceConfirmationCode = vi.fn<PeopleApi['requestDeviceConfirmationCode']>()
const confirmDeviceWithProof = vi.fn<PeopleApi['confirmDeviceWithProof']>()
const refresh = vi.fn<PeopleApi['refresh']>()
const revokeAccountSession = vi.fn<PeopleApi['revokeAccountSession']>()
const confirmAccountDevice = vi.fn<NonNullable<PeopleApi['confirmAccountDevice']>>()
const listeners = new Set<(snapshot: PeopleSnapshot) => void>()

function accepted(verificationId = 'fixture-challenge') {
  return {
    ok: true,
    value: {
      status: 'accepted',
      verificationId,
      expiresAt: Date.now() + 600_000,
      retryAfterSeconds: 60
    }
  } as const
}

function httpJson(body: unknown, status = 200, retryAfter?: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      ...(retryAfter !== undefined ? { 'retry-after': String(retryAfter) } : {})
    }
  })
}

function httpChallenge(): Response {
  return httpJson({
    verificationId: 'fixture-challenge',
    expiresAt: new Date(Date.now() + 600_000).toISOString().replace('Z', '+00:00'),
    retryAfterSeconds: 60
  })
}

function httpRateLimit(seconds: number): Response {
  return httpJson(
    {
      errorCode: 'rate_limited',
      message: 'Too many attempts. Try again later.',
      retryAfterSeconds: seconds
    },
    429,
    seconds
  )
}

function useHttpFixtures(...replies: (Response | Promise<Response>)[]) {
  const fetch = vi.fn<typeof globalThis.fetch>()
  replies.forEach((reply) => fetch.mockImplementationOnce(() => Promise.resolve(reply)))
  const client = peopleSyncClient(fetch)
  const run = <T,>(call: (syncAuth: SyncAuth) => Promise<T>) =>
    runPeopleAttempt({
      withAuth: async (attempt) => ({
        status: 'ok',
        value: await attempt({
          baseUrl: 'https://sync.example.test',
          accessToken: 'synthetic'
        })
      }),
      call,
      onReached: () => {},
      onOff: () => {}
    }).then(resultOf)
  requestDeviceConfirmationCode.mockImplementation(() => run(client.requestDeviceConfirmationCode))
  confirmDeviceWithProof.mockImplementation((proof) =>
    run((syncAuth) => client.confirmDeviceWithProof(syncAuth, proof))
  )
  return fetch
}

function confirmation() {
  return within(document.querySelector<HTMLElement>('[data-current-device-pending-review]')!)
}

function sendButton() {
  return confirmation().getByRole<HTMLButtonElement>('button', {
    name: /email me a code|send a new code/i
  })
}

/** The sentence around a countdown, whose number sits in a slot of its own. */
function waitLine(wait: 'send' | 'confirm') {
  return document.querySelector(`[data-${wait}-wait]`)?.textContent
}

async function openSettings() {
  const view = render(<KnotportSecurityDevicesCard />)
  await act(async () => {})
  return view
}

async function click(button: HTMLButtonElement) {
  await act(async () => {
    fireEvent.click(button)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  accountSecurity.mockReset().mockResolvedValue({ ok: true, value: pending })
  requestDeviceConfirmationCode.mockReset().mockImplementation(async () => accepted())
  confirmDeviceWithProof
    .mockReset()
    .mockResolvedValue({ ok: true, value: { status: 'invalid-code' } })
  refresh.mockReset().mockResolvedValue(undefined)
  revokeAccountSession.mockReset().mockResolvedValue({ ok: true, value: { available: true } })
  confirmAccountDevice
    .mockReset()
    .mockResolvedValue({ ok: true, value: { available: true, confirmed: true } })
  useAppStore.setState({ knotportProfileAuthStatus: auth })
  vi.stubGlobal('api', {
    people: {
      accountSecurity,
      requestDeviceConfirmationCode,
      confirmDeviceWithProof,
      refresh,
      revokeAccountSession,
      confirmAccountDevice,
      onChanged: (listener: (snapshot: PeopleSnapshot) => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      }
    }
  })
})

afterEach(() => {
  cleanup()
  useAppStore.setState({ knotportProfileAuthStatus: null })
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('keeps the pending challenge and normal cooldown across reopen while clearing typed proof', async () => {
  const fetch = useHttpFixtures(
    httpChallenge(),
    httpJson(
      { errorCode: 'invalid_verification_code', message: 'The email code is invalid or expired.' },
      400
    )
  )
  const first = await openSettings()
  await click(sendButton())
  expect(confirmation().getByRole('status').textContent).toMatch(
    /code requested for m•••@example.test/i
  )
  expect(confirmation().queryByText(/mara@example.test/)).toBeNull()
  expect(confirmation().getByText(/already trusted device/i)).toBeTruthy()
  fireEvent.change(confirmation().getByLabelText('Email code'), { target: { value: '012345' } })
  fireEvent.change(confirmation().getByLabelText('Account password'), {
    target: { value: 'fixture' }
  })
  first.unmount()

  vi.advanceTimersByTime(15_000)
  await openSettings()
  const code = confirmation().getByLabelText<HTMLInputElement>('Email code')
  const password = confirmation().getByLabelText<HTMLInputElement>('Account password')
  expect(code.value).toBe('')
  expect(password.value).toBe('')
  expect(waitLine('send')).toBe('Next code request in 45 s.')
  expect(sendButton().disabled).toBe(true)
  await click(sendButton())
  expect(requestDeviceConfirmationCode).toHaveBeenCalledTimes(1)

  fireEvent.change(code, { target: { value: '012345' } })
  fireEvent.change(password, { target: { value: 'fixture' } })
  await click(confirmation().getByRole('button', { name: 'Confirm this device' }))
  expect(confirmDeviceWithProof).toHaveBeenCalledWith({
    verificationId: 'fixture-challenge',
    verificationCode: '012345',
    currentPassword: 'fixture'
  })
  expect(fetch).toHaveBeenNthCalledWith(
    1,
    'https://sync.example.test/v1/cloud/account/security/devices/confirm/code',
    expect.objectContaining({ method: 'POST', body: '{}' })
  )
  expect(fetch).toHaveBeenNthCalledWith(
    2,
    'https://sync.example.test/v1/cloud/account/security/devices/confirm-with-proof',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        verificationId: 'fixture-challenge',
        verificationCode: '012345',
        currentPassword: 'fixture'
      })
    })
  )
  expect(confirmation().getByRole('status').textContent).toMatch(/check the newest email/i)
  act(() => vi.advanceTimersByTime(45_000))
  expect(sendButton().disabled).toBe(false)
})

it('keeps an in-flight request and first-send 429 across two reopens', async () => {
  const delayed = Promise.withResolvers<Response>()
  useHttpFixtures(delayed.promise, httpChallenge())
  const first = await openSettings()
  await click(sendButton())
  first.unmount()

  const second = await openSettings()
  expect(sendButton().disabled).toBe(true)
  await click(sendButton())
  expect(requestDeviceConfirmationCode).toHaveBeenCalledTimes(1)
  await act(async () => delayed.resolve(httpRateLimit(120)))
  expect(confirmation().getByRole('status').textContent).toMatch(/too many attempts/i)
  second.unmount()

  vi.advanceTimersByTime(119_000)
  await openSettings()
  expect(sendButton().disabled).toBe(true)
  act(() => vi.advanceTimersByTime(1_000))
  expect(sendButton().disabled).toBe(false)
  await click(sendButton())
  expect(requestDeviceConfirmationCode).toHaveBeenCalledTimes(2)
  expect(confirmation().getByLabelText('Email code')).toBeTruthy()
})

it('lets the user retry a failed security overview', async () => {
  accountSecurity.mockRejectedValueOnce(new Error('fixture unavailable'))
  await openSettings()
  expect(screen.getByText('Could not load sign-in methods and active devices.')).toBeTruthy()
  await click(screen.getByRole('button', { name: 'Retry' }))
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  expect(sendButton().disabled).toBe(false)
})

it('drops a challenge at expiry while retaining the server send deadline', async () => {
  useHttpFixtures(httpChallenge(), httpRateLimit(600))
  await openSettings()
  await click(sendButton())
  expect(confirmation().getByLabelText('Email code')).toBeTruthy()
  act(() => vi.advanceTimersByTime(60_000))
  await click(sendButton())
  act(() => vi.advanceTimersByTime(540_000))
  expect(confirmation().queryByLabelText('Email code')).toBeNull()
  expect(confirmation().getByRole('status').textContent).toMatch(/has expired/i)
  expect(sendButton().disabled).toBe(true)
})

it('keeps the prior challenge on a resend 429 and replaces it on an accepted resend', async () => {
  requestDeviceConfirmationCode
    .mockResolvedValueOnce(accepted('first'))
    .mockResolvedValueOnce({ ok: false, error: { kind: 'rate-limited', retryAfterSeconds: 5 } })
    .mockResolvedValueOnce(accepted('next'))
  await openSettings()
  await click(sendButton())
  act(() => vi.advanceTimersByTime(60_000))
  await click(sendButton())
  expect(confirmation().getByLabelText('Email code')).toBeTruthy()
  const code = confirmation().getByLabelText<HTMLInputElement>('Email code')
  fireEvent.change(code, { target: { value: '012345' } })
  expect(sendButton().disabled).toBe(true)
  act(() => vi.advanceTimersByTime(5_000))
  await click(sendButton())
  expect(confirmation().getByLabelText<HTMLInputElement>('Email code').value).toBe('')
})

it.each(['session', 'device', 'email', 'host'] as const)(
  'drops the pending challenge after a %s change',
  async (change) => {
    const first = await openSettings()
    await click(sendButton())
    first.unmount()
    if (change === 'host') {
      useAppStore.setState({
        knotportProfileAuthStatus: { ...auth, cloudApiBaseUrl: 'https://different.example.test' }
      })
    } else {
      accountSecurity.mockResolvedValue({
        ok: true,
        value: {
          ...pending,
          email:
            change === 'email' ? { address: 'other@example.test', verified: true } : pending.email,
          sessions: pending.sessions.map((session) => ({
            ...session,
            ...(change === 'session' ? { id: 'replacement-session' } : {}),
            ...(change === 'device' ? { deviceId: 'replacement-device' } : {})
          }))
        }
      })
    }
    await openSettings()
    expect(confirmation().queryByLabelText('Email code')).toBeNull()
    expect(sendButton().disabled).toBe(false)
  }
)

it('ignores a late send result after People withdraws the session, even for the same account', async () => {
  const delayed =
    Promise.withResolvers<Awaited<ReturnType<PeopleApi['requestDeviceConfirmationCode']>>>()
  requestDeviceConfirmationCode.mockReturnValueOnce(delayed.promise)
  const first = await openSettings()
  await click(sendButton())
  first.unmount()
  listeners.forEach((listener) => listener({ status: 'off' }))
  await openSettings()
  await act(async () => delayed.resolve(accepted('stale')))
  expect(confirmation().queryByLabelText('Email code')).toBeNull()
  expect(sendButton().disabled).toBe(false)
})

it.each([
  [200, {}, /request.*new/i],
  [
    409,
    {
      errorCode: 'verification_challenge_superseded',
      message: 'This email verification request is no longer active. Request a new code.'
    },
    /no longer valid/i
  ],
  [
    503,
    {
      errorCode: 'email_delivery_unavailable',
      message: 'Email codes are temporarily unavailable. Try again later.'
    },
    /email codes are unavailable/i
  ]
] as const)(
  'discards the previous proof after a %s resend response',
  async (status, body, feedback) => {
    useHttpFixtures(httpChallenge(), httpJson(body, status))
    await openSettings()
    await click(sendButton())
    act(() => vi.advanceTimersByTime(60_000))
    await click(sendButton())

    expect(confirmation().queryByLabelText('Email code')).toBeNull()
    expect(confirmation().getByRole('status').textContent).toMatch(feedback)
    expect(sendButton().disabled).toBe(status === 200)
  }
)

it('treats an already-confirmed 409 as success and refreshes Security', async () => {
  useHttpFixtures(
    httpJson(
      { errorCode: 'device_already_confirmed', message: 'This device is already confirmed.' },
      409
    )
  )
  await openSettings()
  await click(sendButton())
  expect(confirmation().getByRole('status').textContent).toMatch(/device confirmed/i)
  expect(confirmation().queryByRole('button')).toBeNull()
  expect(accountSecurity).toHaveBeenCalledTimes(2)
  expect(confirmDeviceWithProof).not.toHaveBeenCalled()
})

it('waits out a proof rate limit and refreshes Settings after confirmed proof', async () => {
  confirmDeviceWithProof
    .mockResolvedValueOnce({ ok: false, error: { kind: 'rate-limited', retryAfterSeconds: 10 } })
    .mockResolvedValueOnce({ ok: true, value: { status: 'confirmed' } })
  accountSecurity.mockResolvedValueOnce({ ok: true, value: pending }).mockResolvedValue({
    ok: true,
    value: {
      ...pending,
      canManageOtherSessions: true,
      deviceAuthorizationState: 'confirmed',
      sessions: pending.sessions.map((session) => ({ ...session, authorizationState: 'confirmed' }))
    }
  })
  await openSettings()
  await click(sendButton())
  fireEvent.change(confirmation().getByLabelText('Email code'), { target: { value: '012345' } })
  fireEvent.change(confirmation().getByLabelText('Account password'), {
    target: { value: 'fixture' }
  })
  const confirmButton = confirmation().getByRole<HTMLButtonElement>('button', {
    name: 'Confirm this device'
  })
  await click(confirmButton)
  expect(confirmButton.disabled).toBe(true)
  expect(waitLine('confirm')).toBe('Try confirming again in 10 s.')
  act(() => vi.advanceTimersByTime(10_000))
  expect(confirmButton.disabled).toBe(false)
  await click(confirmButton)
  expect(screen.queryByRole('button', { name: 'Confirm this device' })).toBeNull()
  expect(refresh).toHaveBeenCalledTimes(1)
})

it('shows trusted-device instructions when the account has no email', async () => {
  accountSecurity.mockResolvedValueOnce({
    ok: true,
    value: { ...pending, email: { address: null, verified: false } }
  })
  await openSettings()
  expect(confirmation().getByText(/already trusted device/i)).toBeTruthy()
  expect(confirmation().queryByRole('button')).toBeNull()
})

it('ignores a stale overview after switching accounts', async () => {
  const delayed = Promise.withResolvers<Awaited<ReturnType<PeopleApi['accountSecurity']>>>()
  accountSecurity.mockReturnValueOnce(delayed.promise).mockResolvedValueOnce({
    ok: true,
    value: { ...pending, email: { address: 'other@example.test', verified: true } }
  })
  await openSettings()
  await act(async () => {
    useAppStore.setState({
      knotportProfileAuthStatus: {
        ...auth,
        cloud: { ...auth.cloud!, userId: 'other-fixture-user', email: 'other@example.test' }
      }
    })
  })
  expect(confirmation().getByText('Email address: o•••@example.test')).toBeTruthy()
  await act(async () => delayed.resolve({ ok: true, value: pending }))
  expect(confirmation().queryByText('Email address: m•••@example.test')).toBeNull()
})

type Overview = Extract<PeopleAccountSecurityOverview, { available: true }>

/** This device is trusted, and a phone on the same account waits for its confirmation. */
const trusted: Overview = {
  ...pending,
  canManageOtherSessions: true,
  deviceAuthorizationState: 'confirmed',
  sessions: [
    { ...pending.sessions[0], authorizationState: 'confirmed' },
    {
      ...pending.sessions[0],
      id: 'phone-session',
      deviceId: 'phone-device',
      deviceName: 'Phone',
      current: false
    }
  ]
}

function answer(value: PeopleAccountSecurityOverview) {
  return { ok: true, value } as const
}

function heldSecurity() {
  const held = Promise.withResolvers<Awaited<ReturnType<PeopleApi['accountSecurity']>>>()
  accountSecurity.mockReturnValueOnce(held.promise)
  return held
}

function phoneButton(name: 'Confirm' | 'Sign out') {
  return screen.getByRole<HTMLButtonElement>('button', { name })
}

it('keeps remembered devices out of reach until the account answers again', async () => {
  accountSecurity.mockResolvedValueOnce(answer(trusted))
  const first = await openSettings()
  expect(phoneButton('Sign out').disabled).toBe(false)
  first.unmount()

  const again = heldSecurity()
  await openSettings()
  expect(screen.getByText('Phone')).toBeTruthy()
  expect(phoneButton('Confirm').disabled).toBe(true)
  expect(phoneButton('Sign out').disabled).toBe(true)
  await click(phoneButton('Sign out'))
  expect(revokeAccountSession).not.toHaveBeenCalled()
  await act(async () => again.reject(new Error('fixture unavailable')))
  expect(phoneButton('Sign out').disabled).toBe(true)

  accountSecurity.mockResolvedValueOnce(answer(trusted))
  await click(screen.getByRole('button', { name: 'Retry' }))
  expect(phoneButton('Confirm').disabled).toBe(false)
  expect(phoneButton('Sign out').disabled).toBe(false)
})

it.each(['sign-out', 'withdrawn session'] as const)(
  'remembers no devices after a %s, even when the same account returns',
  async (end) => {
    act(() => listeners.forEach((listener) => listener({ status: 'loading', reachable: true })))
    accountSecurity.mockResolvedValueOnce(answer(trusted))
    const first = await openSettings()
    expect(screen.getByText('Phone')).toBeTruthy()
    const late = heldSecurity()
    first.unmount()
    const second = await openSettings()
    second.unmount()
    if (end === 'sign-out') {
      useAppStore.setState({ knotportProfileAuthStatus: { ...auth, state: 'local' } })
      useAppStore.setState({ knotportProfileAuthStatus: auth })
    } else {
      listeners.forEach((listener) => listener({ status: 'off' }))
    }

    const live = heldSecurity()
    await openSettings()
    expect(screen.queryByText('Phone')).toBeNull()
    await act(async () => late.resolve(answer(trusted)))
    expect(screen.queryByText('Phone')).toBeNull()
    await act(async () => live.resolve(answer({ ...trusted, canManageOtherSessions: false })))
    expect(screen.getByText('Phone')).toBeTruthy()
    expect(phoneButton('Sign out').disabled).toBe(true)
  }
)

it('takes the devices off an open page when their session is withdrawn', async () => {
  act(() => listeners.forEach((listener) => listener({ status: 'loading', reachable: true })))
  accountSecurity.mockResolvedValueOnce(answer(trusted))
  await openSettings()
  expect(screen.getByText('Phone')).toBeTruthy()
  accountSecurity.mockResolvedValueOnce({ ok: false, error: { kind: 'off' } })
  await act(async () => listeners.forEach((listener) => listener({ status: 'off' })))
  expect(screen.queryByText('Phone')).toBeNull()
  expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()

  // The next sign-in reads for itself.
  accountSecurity.mockResolvedValueOnce(answer(trusted))
  await act(async () =>
    listeners.forEach((listener) => listener({ status: 'loading', reachable: true }))
  )
  expect(phoneButton('Sign out').disabled).toBe(false)
})

it.each(['Confirm', 'Sign out'] as const)(
  'keeps the result of %s when an older read answers after it',
  async (action) => {
    const changed: Overview = {
      ...trusted,
      sessions:
        action === 'Sign out'
          ? trusted.sessions.slice(0, 1)
          : trusted.sessions.map((session) => ({ ...session, authorizationState: 'confirmed' }))
    }
    const showsResult = (): void => {
      if (action === 'Sign out') {
        expect(screen.queryByText('Phone')).toBeNull()
      } else {
        expect(screen.getByText('Phone')).toBeTruthy()
        expect(screen.queryByText('Pending review')).toBeNull()
      }
    }
    accountSecurity.mockResolvedValueOnce(answer(trusted))
    const first = await openSettings()
    const acting = Promise.withResolvers<void>()
    revokeAccountSession.mockImplementationOnce(async () => {
      await acting.promise
      return { ok: true, value: { available: true } }
    })
    confirmAccountDevice.mockImplementationOnce(async () => {
      await acting.promise
      return { ok: true, value: { available: true, confirmed: true } }
    })
    await click(phoneButton(action))
    first.unmount()

    // Settings opens again and reads the account before the action has gone through.
    const older = heldSecurity()
    await openSettings()
    const newer = heldSecurity()
    await act(async () => acting.resolve())
    showsResult()
    await act(async () => older.resolve(answer(trusted)))
    showsResult()
    await act(async () => newer.resolve(answer(changed)))
    showsResult()
    expect(accountSecurity).toHaveBeenCalledTimes(3)
  }
)
