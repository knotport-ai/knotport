import { hasCustomTitleBar } from './app-window-chrome'

const TOP_CHROME_HEIGHT = 36
const STATUS_BAR_HEIGHT = 24
/** Matches --shell-card-inset in main.css. */
const SHELL_CARD_INSET = 10

/** Board sheets portal to document.body, so they inset themselves to cover the pane card below its tab strip.
 *  With the list open the status bar is in the sidebar; closed, it is a row under the card. */
export function workspaceDrawerInsets({
  sidebarOpen,
  statusBarVisible
}: {
  sidebarOpen: boolean
  statusBarVisible: boolean
}): { top: number; bottom: number } {
  const cardMeetsWindowTop = hasCustomTitleBar || !sidebarOpen
  return {
    top: TOP_CHROME_HEIGHT + (cardMeetsWindowTop ? 0 : SHELL_CARD_INSET),
    bottom: SHELL_CARD_INSET + (statusBarVisible && !sidebarOpen ? STATUS_BAR_HEIGHT : 0)
  }
}
