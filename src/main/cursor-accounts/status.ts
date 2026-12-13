import type { CursorAccountStatus } from '../../shared/agent-usage/rate-limits/rate-limit-types'

export async function getCursorAccountStatus(): Promise<CursorAccountStatus> {
  return {
    signedIn: false,
    email: null,
    displayName: null,
    credentialSource: null,
    planType: null,
    tokenFresh: false,
    error: null
  }
}
