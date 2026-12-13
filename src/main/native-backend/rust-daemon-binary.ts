import { constants } from 'node:fs'
import { access, lstat, stat } from 'node:fs/promises'
import * as path from 'node:path'
import { desktopResourcesPath, isPackagedDesktop } from '../host/desktop-resource-directory'
import { RUST_DAEMON_BIN_ENV_VAR } from './rust-backend-flags'

const BINARY_BASE_NAME = 'knotportd-rs'
let loggedMissingPackagedDaemon = false

function rustDaemonBinaryName(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? `${BINARY_BASE_NAME}.exe` : BINARY_BASE_NAME
}

export function checkPackagedRustDaemon(): void {
  if (isPackagedDesktop()) {
    void resolveRustDaemonBinaryPath()
  }
}

async function isExistingFile(candidatePath: string): Promise<boolean> {
  try {
    return (await stat(candidatePath)).isFile()
  } catch {
    return false
  }
}

async function findWorkspaceRoot(startDir: string): Promise<string | null> {
  let current = path.resolve(startDir)
  for (let depth = 0; depth < 8; depth += 1) {
    if (await isExistingFile(path.join(current, 'native', 'Cargo.toml'))) {
      return current
    }
    const parent = path.dirname(current)
    if (parent === current) {
      break
    }
    current = parent
  }
  return null
}

/**
 * Locates the `knotportd-rs` binary asynchronously across explicit override, packaged Electron
 * resources, and dev Cargo build output directories. Returns null when unavailable so callers
 * fall back safely without blocking the Electron main thread.
 */
export async function resolveRustDaemonBinaryPath(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): Promise<string | null> {
  const binName = rustDaemonBinaryName(platform)
  const resourcesPath = desktopResourcesPath()
  if (isPackagedDesktop()) {
    const packagedPath = resourcesPath && path.join(resourcesPath, 'bin', binName)
    if (packagedPath) {
      try {
        if ((await lstat(packagedPath)).isFile()) {
          await access(packagedPath, platform === 'win32' ? constants.F_OK : constants.X_OK)
          return packagedPath
        }
      } catch {
        // The Node backend remains available even when the app bundle is incomplete.
      }
    }
    if (!loggedMissingPackagedDaemon) {
      loggedMissingPackagedDaemon = true
      console.warn(`[native-backend] Packaged ${binName} is unavailable. Using the Node backend.`)
    }
    return null
  }

  const override = env[RUST_DAEMON_BIN_ENV_VAR]?.trim()
  if (override) {
    return (await isExistingFile(override)) ? override : null
  }

  const candidates: string[] = []

  if (typeof resourcesPath === 'string' && resourcesPath.length > 0) {
    candidates.push(path.join(resourcesPath, 'bin', binName), path.join(resourcesPath, binName))
  }

  const roots = new Set<string>()
  const fromDirname = await findWorkspaceRoot(__dirname)
  if (fromDirname) {
    roots.add(fromDirname)
  }
  const fromCwd = await findWorkspaceRoot(process.cwd())
  if (fromCwd) {
    roots.add(fromCwd)
  }
  for (const root of roots) {
    candidates.push(
      path.join(root, 'native', 'target', 'release', binName),
      path.join(root, 'native', 'target', 'debug', binName)
    )
  }

  const sharedTargetDir = env.CARGO_TARGET_DIR?.trim()
  if (sharedTargetDir) {
    candidates.push(
      path.join(sharedTargetDir, 'release', binName),
      path.join(sharedTargetDir, 'debug', binName)
    )
  }

  for (const candidate of candidates) {
    if (await isExistingFile(candidate)) {
      return candidate
    }
  }
  return null
}
