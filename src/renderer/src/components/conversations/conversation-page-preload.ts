import { lazyWithPreload } from '@/app-shell/startup/lazy-with-retry'
import { usePreloadAfterInputQuiet } from '@/app-shell/startup/use-preload-after-input-quiet'

// Preloaded so opening a person or group renders in the click's own commit instead of after the
// chunk load and React's Suspense reveal throttle, which left the chat pane blank.
export const ContactChatPage = lazyWithPreload(() => import('../people/ContactChatPage'))
export const UnifiedGroupChatPage = lazyWithPreload(() => import('../bots/UnifiedGroupChatPage'))

export function preloadContactChatPage(): void {
  ContactChatPage.preload()
}

export function preloadGroupChatPage(): void {
  UnifiedGroupChatPage.preload()
}

function preloadConversationPages(): void {
  preloadContactChatPage()
  preloadGroupChatPage()
}

/** Loads the People and group chat pages once startup input settles. */
export function usePreloadConversationPages(enabled: boolean): void {
  usePreloadAfterInputQuiet(preloadConversationPages, enabled)
}
