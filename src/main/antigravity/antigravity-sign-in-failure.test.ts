import { describe, expect, it } from 'vitest'
import {
  agyLoginAlreadySignedIn,
  agyLoginFailure,
  SIGN_IN_FAILED
} from './antigravity-sign-in-failure'

const SESSION_ACTIVE = "Error: unified Google session is active; run 'agy login' to sign in again"

describe('agy login refusals', () => {
  it('recognizes a refusal to sign in over an active Google login as already signed in', () => {
    expect(agyLoginAlreadySignedIn(`starting\n${SESSION_ACTIVE}\n`)).toBe(true)
    expect(agyLoginAlreadySignedIn(SIGN_IN_FAILED)).toBe(false)
    expect(agyLoginAlreadySignedIn('Error: access_denied')).toBe(false)
  })

  it('still words the failures it knew before', () => {
    expect(agyLoginFailure('oauth2: "invalid_grant" "Malformed auth code."')).toBe(
      "Google didn't accept that code. Sign in again to get a new one."
    )
    expect(agyLoginFailure('Error: access_denied')).toBe(
      'Google sign-in for Antigravity was not approved. Start sign-in again.'
    )
    expect(agyLoginFailure('')).toBe(SIGN_IN_FAILED)
  })
})
