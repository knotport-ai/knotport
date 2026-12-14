import type { ProviderProcessExit } from '../../provider-process/managed-provider-process'
import type { AcpPeerOptions } from '../transport/acp-peer-limits'
import type { AcpSessionRuntimeOptions } from '../protocol/acp-session-runtime-options'
import type { AcpRelayedProcess } from './acp-kept-session'
export type AcpSignInWatch = {
  /** Returns a valid link, null for a malformed sign-in line, or undefined for other output. */
  read(line: string, source: 'stdout' | 'stderr'): string | null | undefined
  answered?(signedIn: boolean): void
  /** Keeps the connection open for sign-in instead of closing it signed out. */
  link?(link: string): void
}

// Allow full sign-in links while keeping the diagnostic tail smaller.
export const SIGN_IN_LINE_MAX_CHARS = 32_768

export type AcpAgentConnectionOptions = Omit<AcpSessionRuntimeOptions, 'peer'> & {
  /** The agent the terminal daemon runs for this chat, launched or kept from before a restart. */
  relayed?: AcpRelayedProcess
  peer?: Omit<AcpPeerOptions, 'closeOnInputEnd'>
  /** Process exit evidence, including expected closes and processless spawn failures. */
  onExit?: (error: Error, context: { expected: boolean; exit: ProviderProcessExit }) => void
  onOutput?: () => void
  signIn?: AcpSignInWatch
}

export type AcpConnectionLifecycle = {
  closing: boolean
  error?: Error
  /** The process's own failure, such as its spawn; it is no refusal by Knotport. */
  processError?: Error
  /** Why the connection closed before the process exited, unless Knotport closed it or the process
   *  itself failed. Taken when it closed. */
  lost?: Error
  finishExit?: () => void
  outputEndTimer?: ReturnType<typeof setTimeout>
}

export function createSignInReader(
  signIn: AcpSignInWatch | undefined,
  signedOut: () => void,
  unreadable: () => void
) {
  // Never retain sign-in links in diagnostics.
  return (line: string, source: 'stdout' | 'stderr', cut = false): boolean => {
    const link = signIn?.read(line, source)
    if (link === undefined) {
      return false
    }
    if (link !== null && !cut) {
      if (signIn?.link) {
        signIn.link(link)
      } else {
        signedOut()
      }
    } else if (source === 'stdout') {
      unreadable()
    }
    return true
  }
}
