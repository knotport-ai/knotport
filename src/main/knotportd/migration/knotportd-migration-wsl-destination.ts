// In-place WSL moves require the desktop-launched knotportd in the source distro to own the unchanged paths.
import type { KnotportdMigrationManifestSource } from '../../../shared/knotportd-migration/knotportd-migration-manifest'
import { isKnotportdMigrationLocalWslSource } from '../../../shared/knotportd-migration/knotportd-migration-source-kind'
import { isWslHostKnotportdProcess } from '../../wsl/filesystem/wsl-guest-windows-drive-path'
import { KNOTPORTD_WSL_DISTRO_GUID_ENV } from '../../../shared/remote-runtime/serve-supervisor/knotportd-server-launch-env'

export const KNOTPORTD_MIGRATION_SOURCE_NOT_THIS_HOST = 'knotportd_migration_source_not_this_host'

export function servesLocalWslMigrationSource(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): boolean {
  return isWslHostKnotportdProcess(env, platform)
}

// E2E hosts stand in for a WSL host's knotportd; a real one is identified by isWslHostKnotportdProcess.
export const KNOTPORT_E2E_WSL_MOVE_DESTINATION_ENV = 'KNOTPORT_E2E_WSL_MOVE_DESTINATION'

/**
 * Whether this host is a WSL move's destination: it installs moved panes' terminal history and
 * serves their stored scrollback. Every other host keeps that wire surface off.
 */
export function servesWslMovedPaneHistory(env: NodeJS.ProcessEnv = process.env): boolean {
  return isWslHostKnotportdProcess(env) || env[KNOTPORT_E2E_WSL_MOVE_DESTINATION_ENV] === '1'
}

export function assertKnotportdMigrationSourceServedHere(
  source: KnotportdMigrationManifestSource,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): void {
  if (!isKnotportdMigrationLocalWslSource(source)) {
    return
  }
  // WSL distro names and their UNC forms are case-insensitive.
  const distro = env.WSL_DISTRO_NAME?.trim().toLowerCase()
  if (!servesLocalWslMigrationSource(env, platform) || distro !== source.distro.toLowerCase()) {
    throw new Error(KNOTPORTD_MIGRATION_SOURCE_NOT_THIS_HOST)
  }
  // Re-registering a distro reuses its name, not its files; require its registry ID when supplied.
  const guid = env[KNOTPORTD_WSL_DISTRO_GUID_ENV]?.trim().toLowerCase()
  if (source.distroGuid !== undefined && guid !== source.distroGuid.toLowerCase()) {
    throw new Error(KNOTPORTD_MIGRATION_SOURCE_NOT_THIS_HOST)
  }
}
