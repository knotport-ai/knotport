import { runProcess } from '@knotport/process-host'
import { app } from 'electron'
import { bundlePathOf } from '../../daemon/permissions/tcc-denial-signature-checks'
import { compiledBuildIdentity } from '../../startup/profile-startup/release-user-data-guard'
import { compiledSigningTeam } from './release-signing-team'

const CODESIGN_TIMEOUT_MS = 5_000
/** Knotport's bundle, signed by our own team with an Apple-issued Developer ID Application certificate. */
function releaseRequirement(team: string): string {
  return [
    'identifier "ai.knotport.app"',
    'anchor apple generic',
    'certificate 1[field.1.2.840.113635.100.6.2.6] exists',
    'certificate leaf[field.1.2.840.113635.100.6.1.13] exists',
    `certificate leaf[subject.OU] = "${team}"`
  ].join(' and ')
}

let signedStableBuild: Promise<boolean> | null = null

/**
 * Whether the running app is a stable release that still carries its release signature. Updates
 * install by themselves only here: a dev, nightly, unsigned or re-signed copy must never replace
 * itself. Read once per launch, and any doubt means no.
 */
export function isSignedStableBuild(run: typeof runProcess = runProcess): Promise<boolean> {
  signedStableBuild ??= readSignedStableBuild(run)
  return signedStableBuild
}

export async function readSignedStableBuild(run: typeof runProcess): Promise<boolean> {
  const bundle = bundlePathOf(process.execPath)
  const team = compiledSigningTeam()
  if (
    process.platform !== 'darwin' ||
    !app.isPackaged ||
    compiledBuildIdentity() !== 'stable' ||
    !team ||
    !bundle
  ) {
    return false
  }
  try {
    const result = await run({
      program: '/usr/bin/codesign',
      // Squirrel verifies the update's whole seal; hashing every file of this app at launch adds nothing.
      args: ['--verify', '--ignore-resources', `-R=${releaseRequirement(team)}`, bundle],
      timeoutMs: CODESIGN_TIMEOUT_MS,
      maxOutputBytes: 64 * 1024,
      killOnOutputLimit: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    return result.code === 0 && !result.timedOut
  } catch {
    return false
  }
}
