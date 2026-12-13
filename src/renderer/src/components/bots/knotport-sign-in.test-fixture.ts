// This window's Knotport account, signed in or out, for tests and screenshots of what waits on sign-in.
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import type { KnotportProfileAuthStatus } from '../../../../shared/knotport-profiles/knotport-profiles'
import type { NativeChatBotKickoffView } from '../native-chat/native-chat-bot-kickoff-view'

export const KNOTPORT_CONNECTED: KnotportProfileAuthStatus = {
  activeProfileId: 'p1',
  configured: true,
  state: 'connected',
  persistence: 'encrypted'
}
export const KNOTPORT_SIGNED_OUT: KnotportProfileAuthStatus = {
  ...KNOTPORT_CONNECTED,
  state: 'local'
}

/** Sign in as the browser would finish it: `before` runs, then the window is signed in. */
export function knotportSignIn(before?: () => unknown): AppState['connectCurrentKnotportProfile'] {
  return async () => {
    await before?.()
    useAppStore.setState({ knotportProfileAuthStatus: KNOTPORT_CONNECTED })
    return { status: 'connected', auth: KNOTPORT_CONNECTED, activeProfileId: 'p1', profiles: [] }
  }
}

/** A bot chat that takes every send. */
export function chatTakingSends(
  send: (text: string) => Promise<boolean>
): NativeChatBotKickoffView {
  return {
    live: false,
    send,
    sendBlockedReason: () => undefined,
    bot: null,
    sessionId: 'chat-1',
    firstScreen: null,
    firstKickoffId: null
  }
}
