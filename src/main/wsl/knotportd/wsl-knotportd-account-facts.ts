/** The Linux account a WSL host runs as, its knotportd key, and any other account's knotportd in the distro (#49180). */
import { KnotportdHostUnsupportedError } from '../../knotportd/diagnostics/knotportd-host-unavailable'
import { execCommand } from '../../ssh/remote-exec/remote-exec-command'
import { createWslKnotportdHostTransport } from './wsl-knotportd-host-transport'
import { pinnedWslHostLinuxUser } from './wsl-knotportd-host-user'
import { knotportdPublicKeyCommand } from '../host-lifecycle/wsl-host-ssh-knotportd-conflict'
import type { WslKnotportdHostTarget } from './wsl-knotportd-host-target'

const USER_MARKER = '__KNOTPORT_WSL_USER__ '
const KEY_MARKER = '__KNOTPORT_WSL_KEY__ '
const PEER_MARKER = '__KNOTPORT_WSL_PEER__ '
// Every managed knotportd's argv names its entry this way; the probe's own argv runs as this account.
const KNOTPORTD_ARGV = '/knotportd.js --json --bind '

/** Test seam: where the probe reads the process list. */
type FactsSources = { processes: string }

/** Account and key lines, then the first other account running a managed knotportd here, if any. */
export function wslAccountFactsCommand(
  sources: FactsSources = { processes: 'ps -eo uid=,args= 2>/dev/null' }
): string {
  return [
    `_knotport_me=$(id -u); printf '${USER_MARKER}%s %s\\n' "$_knotport_me" "$(id -un 2>/dev/null)";`,
    `printf '${KEY_MARKER}%s\\n' "$(${knotportdPublicKeyCommand('$HOME')})";`,
    `_knotport_peer=$(${sources.processes} | awk -v me="$_knotport_me" '$1 != me && index($0, "${KNOTPORTD_ARGV}") { print $1; exit }');`,
    `printf '${PEER_MARKER}%s %s\\n' "$_knotport_peer" "$([ -n "$_knotport_peer" ] && getent passwd "$_knotport_peer" | cut -d: -f1)"`
  ].join(' ')
}

export const WSL_ACCOUNT_FACTS_COMMAND = wslAccountFactsCommand()

/** `name` is null when the account has no passwd entry, so nothing may pin it. */
export type WslLinuxAccount = { uid: string; name: string | null }

export type WslAccountFacts = {
  account?: WslLinuxAccount
  /** This account's knotportd host key, or null when it has none yet. */
  ownKey?: string | null
  /** Another account whose managed knotportd also runs in this distro (on its own port). */
  otherServerAccount?: WslLinuxAccount
}

function readAccount(line: string, marker: string): WslLinuxAccount | null | undefined {
  if (!line.startsWith(marker)) {
    return undefined
  }
  const [uid = '', name = ''] = line.slice(marker.length).trim().split(/\s+/)
  return /^\d+$/.test(uid) ? { uid, name: name || null } : null
}

/** Null when the lines aren't the command's two lines; otherwise whatever they proved. */
export function readWslAccountFacts(
  userLine: string,
  keyLine: string,
  peerLine: string
): WslAccountFacts | null {
  const account = readAccount(userLine, USER_MARKER)
  const peer = readAccount(peerLine, PEER_MARKER)
  if (account === undefined || peer === undefined || !keyLine.startsWith(KEY_MARKER)) {
    return null
  }
  const ownKey = keyLine.slice(KEY_MARKER.length).trim() || null
  return {
    ...(account ? { account, ownKey } : {}),
    ...(peer && peer.uid !== account?.uid ? { otherServerAccount: peer } : {})
  }
}

const warnedPeers = new Set<string>()

/** Each account's knotportd binds its own port, so they coexist; say once that two run here. */
export function noteWslOtherAccountServer(distro: string, other: WslLinuxAccount): void {
  const key = `${distro}\0${other.uid}`
  if (!warnedPeers.has(key)) {
    warnedPeers.add(key)
    console.warn(
      `[wsl-hosts] ${distro} also runs Knotport’s server for the Linux user ${accountName(other)}; this host keeps its own account’s server and port.`
    )
  }
}

/** The distro's default account when the host is pinned to another; null when it's the same or unread. */
export async function readWslDefaultUserBesidePin(
  target: WslKnotportdHostTarget,
  signal: AbortSignal
): Promise<string | null> {
  const pinned = pinnedWslHostLinuxUser(target.distro)
  if (!pinned) {
    return null
  }
  // Its own wsl.exe, unpinned: only the default user's shell can say who that is.
  const transport = createWslKnotportdHostTransport({
    target,
    user: null,
    commandLoops: false,
    signal
  })
  try {
    const name = (await execCommand(transport, 'id -un', { signal })).trim()
    return name && name !== pinned ? name : null
  } catch {
    return null
  } finally {
    transport.dispose()
  }
}

function accountName(account: WslLinuxAccount): string {
  return account.name ?? `uid ${account.uid}`
}

/** Final until the user's Connect: an unpinned host's default account isn't the paired server's. */
export class WslHostAccountChangedError extends KnotportdHostUnsupportedError {
  readonly code = 'wsl_host_account_changed'
  constructor(
    readonly distro: string,
    readonly account: WslLinuxAccount
  ) {
    // Neutral: a reset identity looks the same; only Connect's search can tell the user changed.
    super(
      `The Knotport server for ${distro}’s default Linux user (${accountName(account)}) isn’t the one ` +
        'this desktop paired with. Click Connect to look for it under the distro’s other Linux ' +
        'users, or remove the WSL host and add it again to use this one.'
    )
    this.name = 'WslHostAccountChangedError'
  }
}

/** Final: no Linux user in the distro holds the paired server, so only a fresh Add helps. */
export class WslHostPairedAccountMissingError extends KnotportdHostUnsupportedError {
  readonly code = 'wsl_host_paired_account_missing'
  constructor(distro: string) {
    super(
      `No Linux user in ${distro} runs the Knotport server this desktop paired with (it was ` +
        'reinstalled, its identity was reset, or Knotport couldn’t look as root). Remove the WSL host ' +
        'and add it again.'
    )
    this.name = 'WslHostPairedAccountMissingError'
  }
}
