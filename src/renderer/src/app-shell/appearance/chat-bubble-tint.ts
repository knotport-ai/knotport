/** The neutral outgoing-bubble depth per scheme, the level the theme contrast check judges
 *  (--chat-user-message in plugin-theme-css-fallbacks.ts). */
const NEUTRAL_CHAT_USER_MIX = { light: 4, dark: 7 } as const

/**
 * Turns off the accent tint on outgoing chat bubbles, for a custom app theme or terminal palette.
 * Those colors were only checked against the neutral bubble, so a tint could cost readable text.
 */
export function neutralChatUserBubbleTokens(base: 'light' | 'dark'): Record<string, string> {
  return {
    '--chat-user-tint-mix': '0%',
    '--chat-user-base-mix': `${NEUTRAL_CHAT_USER_MIX[base]}%`
  }
}
