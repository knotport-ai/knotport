import { ipcRenderer } from 'electron'
import type { ChatUiLaunchTipVariant } from '../../../shared/feature-education/chat-ui-launch-tip-audience'
import type {
  OnboardingState,
  OnboardingUpdate
} from '../../../shared/onboarding/onboarding-state-types'
import type { PreloadApi } from '../../api-types'

export const onboardingApi = {
  get: (): Promise<OnboardingState> => ipcRenderer.invoke('onboarding:get'),
  update: (updates: OnboardingUpdate): Promise<OnboardingState> =>
    ipcRenderer.invoke('onboarding:update', updates),
  getChatUiLaunchTipVariant: (): Promise<ChatUiLaunchTipVariant> =>
    ipcRenderer.invoke('onboarding:getChatUiLaunchTipVariant')
} satisfies PreloadApi['onboarding']
