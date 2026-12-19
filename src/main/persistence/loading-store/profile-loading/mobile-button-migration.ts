import type { PersistedState } from '../../../../shared/knotport-profiles/persisted-state-types'
import { isTelemetryOnlyProfile } from './new-profile-cohort-seeds'

/**
 * Recover desktop profiles stamped with showMobileButton=false by an older rollout while
 * preserving explicit opt-outs made after the one-shot recovery stamp is written.
 */
export function migrateMobileButtonForExistingProfile(
  state: PersistedState,
  savedProfile: unknown
): { state: PersistedState; changed: boolean } {
  if (!isRecord(savedProfile) || isTelemetryOnlyProfile(savedProfile)) {
    return { state, changed: false }
  }
  const saved = isRecord(savedProfile.settings) ? savedProfile.settings : undefined
  if (
    saved?.showMobileButtonDefaultedOnForAllUsers === true &&
    typeof saved.showMobileButton === 'boolean'
  ) {
    return { state, changed: false }
  }
  return {
    changed: true,
    state: {
      ...state,
      settings: {
        ...state.settings,
        showMobileButton: true,
        showMobileButtonDefaultedOnForAllUsers: true
      }
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
