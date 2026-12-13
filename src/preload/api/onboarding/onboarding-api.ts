import type { ChatUiLaunchTipVariant } from '../../../shared/feature-education/chat-ui-launch-tip-audience'
import type {
  OnboardingState,
  OnboardingUpdate
} from '../../../shared/onboarding/onboarding-state-types'

export type OnboardingApi = {
  get: () => Promise<OnboardingState>
  // Main merges checklist fields individually.
  update: (updates: OnboardingUpdate) => Promise<OnboardingState>
  /** Fixed from the profile saved before Chat UI left Experimental. */
  getChatUiLaunchTipVariant: () => Promise<ChatUiLaunchTipVariant>
}
