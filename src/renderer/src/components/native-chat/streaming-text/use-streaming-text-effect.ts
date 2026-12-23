import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { useAppStore } from '@/store/index'
import {
  resolveNativeChatAppearanceSettings,
  type NativeChatStreamingTextEffect
} from '../../../../../shared/native-chat/settings/native-chat-appearance-settings'

/** How this chat's new text appears: the reader's choice, and nothing at all with reduced motion. */
export function useStreamingTextEffect(): NativeChatStreamingTextEffect {
  const chosen = useAppStore(
    (state) =>
      resolveNativeChatAppearanceSettings(state.settings?.nativeChatAppearance).streamingText
  )
  return usePrefersReducedMotion() ? 'off' : chosen
}
