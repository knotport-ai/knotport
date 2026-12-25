// The host side of an in-app agy sign-in: the agy it runs, what reads agy's login again once it
// changed, and the saved account an added login replaces.

import { isAbsolute } from 'node:path'
import type { KnotportRuntimeService } from '../../../knotport-runtime'
import { getAntigravityAccountService } from '../../../../antigravity/native-account-host'
import { forgetAntigravityHostAcpChecks } from '../../../../antigravity/antigravity-host-acp'
import { reconcileAgyLoginWatchAfterInAppSignIn } from '../../../../antigravity/agy-login-change-watch'
import type { AntigravityChatSignInHost } from '../../../../antigravity/antigravity-chat-sign-in'
import { resolveHostStructuredAgentLaunchEnvironment } from '../../../agent-session/launch/structured-agent-launch-support'
import { acpHostBackendInput } from '../../../../acp/launch/acp-launch-command'
import { ANTIGRAVITY_LAUNCH_SPEC } from '../../../../antigravity/antigravity-acp-launch-spec'
import { getProfileUserDataPath } from '../../../../knotport-profiles/profile-storage-paths'
import { agyGoogleSignInEnv } from '../../../../antigravity/antigravity-chat-credential'
import * as chatBackend from './antigravity-chat-backend'
import * as loginChange from './agy-login-change'

/** Signs agy in where chats on agy's own home run it, with their environment. */
export const agySignInHost = (runtime: KnotportRuntimeService): AntigravityChatSignInHost => ({
  agy: async () => {
    // A launch restore that began before this sign-in finishes writing before agy's login can.
    await (await getAntigravityAccountService({ runtime: 'host' })).settled()
    const settings = runtime.requireStore().getSettings()
    const shellEnv = await resolveHostStructuredAgentLaunchEnvironment('antigravity', settings)
    const input = await acpHostBackendInput(
      ANTIGRAVITY_LAUNCH_SPEC,
      shellEnv,
      getProfileUserDataPath(),
      settings
    )
    if (!input || !isAbsolute(input.command)) {
      throw new Error('agy is not installed on this host. Install it, then sign in again.')
    }
    return { command: input.command, env: agyGoogleSignInEnv(input.env, input.envToDelete) }
  },
  sessionsRun: async () => {
    // A cached answer may be the outage's.
    forgetAntigravityHostAcpChecks()
    return (await chatBackend.hostChatRoute(runtime)).agy === 'signedIn'
  },
  beforeSignedIn: () => {
    loginChange.forgetAgyLogin(runtime, { signedIn: true })
    // A new login with no new selection: idle chats start again on it.
    chatBackend.restartIdleAgyChats({ runtime: 'host' })
  },
  signedIn: async (intent) => {
    const outgoing = intent === 'changeAccount' ? (selectionSignedInOver?.replacing ?? null) : null
    if (intent === 'changeAccount') {
      await saveCurrentAgyLogin()
    }
    await reconcileAgyLoginWatchAfterInAppSignIn()
    void loginChange.refreshAntigravityUsageAfterSignIn(runtime, outgoing)
  }
})

// The selected account the accepted sign-in replaces in agy's login, which the new login takes over
// so launches don't restore the one signed in over.
let selectionSignedInOver: { flowId: string; replacing: string | null } | null = null

/** Keeps agy's current login among the saved accounts, so adding another can't lose it; a host
 *  signed out has nothing to save. */
async function saveCurrentAgyLogin(): Promise<void> {
  const replacing = selectionSignedInOver?.replacing ?? undefined
  selectionSignedInOver = null
  try {
    await (await getAntigravityAccountService({ runtime: 'host' })).addCurrentAccount({ replacing })
  } catch (error) {
    console.warn("[antigravity] agy's current login wasn't saved:", error)
  }
}

/** Records the saved account a started sign-in replaces; one that rejoins the running flow keeps
 *  its record. */
export function noteAgySignInReplacing(flowId: string, replacing: string | null): void {
  if (selectionSignedInOver?.flowId !== flowId) {
    selectionSignedInOver = { flowId, replacing }
  }
}
