/** Matches --app-header-height in main.css. */
const TOP_CHROME_HEIGHT = 40
/** Matches --shell-card-inset in main.css. */
const SHELL_CARD_INSET = 10

/** Board sheets portal to document.body, so they inset themselves to cover the pane card, which starts below the tabs. */
export const WORKSPACE_DRAWER_INSETS = {
  top: TOP_CHROME_HEIGHT,
  bottom: SHELL_CARD_INSET
} as const
