import type { PreloadApi } from '../../../../../preload/api-types'
import {
  ONBOARDING_FLOW_VERSION,
  getDefaultOnboardingState
} from '../../../../../shared/onboarding/onboarding-defaults'
import type { OnboardingState } from '../../../../../shared/onboarding/onboarding-state-types'
import { ONBOARDING_STORAGE_KEY, readJson, writeJson } from '../web-storage'
import {
  isDesktopHostProfile,
  seedOnboardingFromLocalProfile,
  writeOnboardingToLocalProfile
} from '../preferences/desktop-host-profile-preferences'

// A desktop host keeps the profile's onboarding as is; only a paired browser skips first-run onboarding.
function readOnboarding(): OnboardingState {
  return isDesktopHostProfile()
    ? readJson(ONBOARDING_STORAGE_KEY, getDefaultOnboardingState())
    : getStoredOnboarding()
}

export function getStoredOnboarding(): OnboardingState {
  const storedRaw = window.localStorage.getItem(ONBOARDING_STORAGE_KEY)
  if (storedRaw) {
    const stored = readJson(ONBOARDING_STORAGE_KEY, getDefaultOnboardingState())
    if (stored.checklist.dismissed) {
      return stored
    }
    const closed = closeWebOnboarding(stored)
    writeJson(ONBOARDING_STORAGE_KEY, closed)
    return closed
  }
  const closed = closeWebOnboarding(getDefaultOnboardingState())
  // Why: paired clients already have a Knotport server; skip desktop first-run onboarding that would probe browser-local tools.
  writeJson(ONBOARDING_STORAGE_KEY, closed)
  return closed
}

export function closeWebOnboarding(base: OnboardingState): OnboardingState {
  return {
    ...base,
    flowVersion: ONBOARDING_FLOW_VERSION,
    closedAt: Date.now(),
    outcome: 'dismissed',
    checklist: {
      ...base.checklist,
      dismissed: true
    }
  }
}

export function createWebOnboardingApi(): Partial<PreloadApi> {
  return {
    onboarding: {
      get: async () => {
        await seedOnboardingFromLocalProfile()
        return readOnboarding()
      },
      update: async (updates) => {
        await seedOnboardingFromLocalProfile()
        const current = readOnboarding()
        const next: OnboardingState = {
          ...current,
          ...updates,
          flowVersion: ONBOARDING_FLOW_VERSION,
          checklist: {
            ...current.checklist,
            ...updates.checklist
          }
        }
        writeJson(ONBOARDING_STORAGE_KEY, next)
        writeOnboardingToLocalProfile(updates)
        return next
      },
      // Why: the browser client has no profile from before Chat UI left Experimental.
      getChatUiLaunchTipVariant: () => Promise.resolve('none')
    }
  }
}
