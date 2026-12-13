import type { ChildProcess } from 'node:child_process'
import { spawnProcess } from '@knotport/process-host'
import { forkProcess, type ForkSpec } from '@knotport/process-host/fork-process'
import { basename, dirname, isAbsolute } from 'node:path'
import { getAppEnvironment, hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { macPackagedCommandRuntime } from '../../shared/app-lifecycle/launch/macos-fixed-entry'
import { deleteEnvKeys } from '../../shared/runtime/install-sibling-require'
import { readPackagedPreviewMetadata } from '../startup/profile-startup/packaged-preview-identity'

/** Keep scripts on the bundle's separate Node interpreter when Electron cannot run as Node. */
export function forkedChildRuntime(env: NodeJS.ProcessEnv): {
  env: NodeJS.ProcessEnv
  execPath?: string
} {
  if (process.platform !== 'darwin' || !hasAppEnvironment()) {
    return { env }
  }
  const app = getAppEnvironment()
  if (!app.isPackaged()) {
    return { env }
  }
  const appPath = app.getAppPath()
  if (!readPackagedPreviewMetadata(appPath).macFixedEntry) {
    return { env }
  }
  const resourcesPath = dirname(appPath)
  if (
    !isAbsolute(appPath) ||
    basename(appPath) !== 'app.asar' ||
    basename(resourcesPath) !== 'Resources'
  ) {
    throw new Error('The fixed macOS app is missing its bundled Node runtime layout.')
  }
  const childEnv = { ...env }
  deleteEnvKeys(childEnv, [
    'ELECTRON_RUN_AS_NODE',
    'NODE_OPTIONS',
    'NODE_PATH',
    'NODE_REPL_EXTERNAL_MODULE',
    'NODE_CHANNEL_FD',
    'NODE_CHANNEL_SERIALIZATION_MODE',
    'NODE_UNIQUE_ID'
  ])
  return { execPath: macPackagedCommandRuntime(resourcesPath), env: childEnv }
}

/** Electron rejects fork() with RunAsNode disabled, including forks with an explicit execPath. */
export function spawnBundledNodeScript(
  executable: string,
  spec: Omit<ForkSpec, 'execPath'>
): ChildProcess {
  return spawnProcess({
    program: executable,
    args: [...(spec.execArgv ?? []), spec.modulePath, ...(spec.args ?? [])],
    cwd: spec.cwd,
    env: spec.env,
    detached: spec.detached,
    stdio: spec.stdio ?? ['inherit', 'inherit', 'inherit', 'ipc'],
    serialization: spec.serialization
  })
}

export function launchDesktopScriptProcess(spec: Omit<ForkSpec, 'execPath'>): ChildProcess {
  const { execPath, env } = forkedChildRuntime(spec.env ?? process.env)
  return execPath ? spawnBundledNodeScript(execPath, { ...spec, env }) : forkProcess(spec)
}
