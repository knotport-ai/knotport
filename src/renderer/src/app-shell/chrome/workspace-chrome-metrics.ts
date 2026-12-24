import { hasCustomTitleBar } from './app-window-chrome'

const TOP_CHROME_HEIGHT = 36
/** Matches --shell-card-inset in main.css. */
const SHELL_CARD_INSET = 10

/** Board sheets portal to document.body, so they inset themselves to cover the pane card below its tab strip. */
export function workspaceDrawerInsets({ sidebarOpen }: { sidebarOpen: boolean }): {
  top: number
  bottom: number
} {
  const cardMeetsWindowTop = hasCustomTitleBar || !sidebarOpen
  return {
    top: TOP_CHROME_HEIGHT + (cardMeetsWindowTop ? 0 : SHELL_CARD_INSET),
    bottom: SHELL_CARD_INSET
  }
}
