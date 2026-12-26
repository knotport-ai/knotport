// The confirmed device of the active profile's cloud session, as a `kp-ucp-mandate/v1` signer.
// The session names the device the server confirmed; the installation key that registered it
// signs. Without a confirmed session there is nothing the server would accept, so this refuses.
import {
  getKnotportCloudAuthConfig,
  isKnotportCloudDevAuthEnabled
} from '../knotport-profiles/cloud-auth/profile-cloud-auth-config'
import { readConfirmedDesktopSession } from '../knotport-profiles/cloud-session/profile-cloud-session-exchange'
import { runWithFreshKnotportCloudSession } from '../knotport-profiles/cloud-session/profile-cloud-session-refresh'
import { ensureActiveKnotportProfile } from '../knotport-profiles/profile-index-store'
import { getProfileUserDataPath } from '../knotport-profiles/profile-storage-paths'
import { getDesktopOwnerCommandSigner } from '../security/owner-command-signer'
import { MandateDeviceUnavailableError, type MandateDevice } from './ucp-mandate-signer'

export async function resolveDesktopMandateDevice(): Promise<MandateDevice> {
  const configState = getKnotportCloudAuthConfig()
  if (!configState.configured || isKnotportCloudDevAuthEnabled()) {
    throw new MandateDeviceUnavailableError()
  }
  const userDataPath = getProfileUserDataPath()
  const active = ensureActiveKnotportProfile(userDataPath)
  const result = await runWithFreshKnotportCloudSession(
    configState.config,
    active,
    userDataPath,
    async (session) =>
      readConfirmedDesktopSession(session.confirmedSession, session.identity?.userId)?.deviceId ??
      null
  )
  if (result.status !== 'ok' || !result.value) {
    throw new MandateDeviceUnavailableError()
  }
  const signer = getDesktopOwnerCommandSigner()
  await signer.ensurePersisted()
  return { deviceId: result.value, sign: (message) => signer.signUcpMandate(message) }
}
