import { useAppStore } from '@/store'
import type { ShortcutDispatchInput } from './app-command-handlers'

export function closeContactTabFromShortcut(input: ShortcutDispatchInput): boolean {
  const { activeView, activeContactChat, closeContactChatTab, activeGroupChat, closeGroupChatTab } =
    useAppStore.getState()
  if (activeView === 'contact-chat' && activeContactChat) {
    input.preventDefault()
    closeContactChatTab(activeContactChat)
    return true
  }
  if (activeView === 'group-chat' && activeGroupChat) {
    input.preventDefault()
    closeGroupChatTab(activeGroupChat)
    return true
  }
  return false
}
