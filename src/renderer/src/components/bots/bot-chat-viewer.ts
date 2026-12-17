import type { AppState } from '@/store/types'

/** A profile may sign in to a different account or organization without reloading the window. */
export function botChatViewer(
  state: Pick<AppState, 'knotportProfileAuthStatus' | 'activeKnotportProfileId'>
): string {
  const auth = state.knotportProfileAuthStatus
  return JSON.stringify([
    auth?.activeProfileId ?? state.activeKnotportProfileId,
    auth?.state,
    auth?.cloud?.userId,
    auth?.cloud?.cloudProfileId,
    auth?.cloud?.activeOrgId
  ])
}
