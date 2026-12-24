import { hasCustomTitleBar } from './app-window-chrome'

const TOP_CHROME_HEIGHT = 36
/** Matches --shell-card-inset in main.css. */
const SHELL_CARD_INSET = 10

/** Board sheets portal to document.body, so they inset themselves to cover the pane card below its tab strip. */
export const WORKSPACE_DRAWER_INSETS = {
  // The card's own top (--shell-card-top; zero under custom window controls) plus its tab strip.
  top: (hasCustomTitleBar ? 0 : TOP_CHROME_HEIGHT) + TOP_CHROME_HEIGHT,
  bottom: SHELL_CARD_INSET
} as const
