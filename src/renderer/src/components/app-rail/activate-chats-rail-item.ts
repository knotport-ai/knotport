import { jumpToNextUnreadChat } from '@/attention/unread/jump-to-unread-chat'
import { useAppStore } from '@/store/index'
import { activateListRailItem } from './app-rail-navigation'

let pressesJumped = false

/**
 * A press on the Chats icon. With a chat already in front it opens the next unread conversation; coming from
 * a page like Settings or Tasks, or with nothing unread, it does what the rail's list item always does.
 * `clickCount` is the click event's `detail`: the second click of a double-click that opened the last unread
 * must not go on to fold the list away.
 */
export function activateChatsRailItem(clickCount = 0): void {
  if (clickCount <= 1) {
    pressesJumped = false
  }
  const { activeView } = useAppStore.getState()
  const inChats =
    activeView === 'terminal' || activeView === 'contact-chat' || activeView === 'group-chat'
  if (inChats && jumpToNextUnreadChat()) {
    pressesJumped = true
    return
  }
  if (!pressesJumped) {
    activateListRailItem(useAppStore, 'workspaces')
  }
}
