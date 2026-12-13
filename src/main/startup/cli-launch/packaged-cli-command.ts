import type { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { runProcessSync } from '@knotport/process-host'
import {
  MAC_FIXED_APP_EXECUTABLE_ENV,
  macPackagedCommandRuntime
} from '../../../shared/app-lifecycle/launch/macos-fixed-entry'
import { readPackagedPreviewMetadata } from '../profile-startup/packaged-preview-identity'

export const REDIRECT_ATTEMPT_ENV = 'KNOTPORT_CLI_LAUNCH_REDIRECTED'

export function runPackagedCliCommand(options: {
  platform: NodeJS.Platform
  resourcesPath: string
  execPath: string
  cliEntryPath: string
  cliArgs: string[]
  env: NodeJS.ProcessEnv
  exists: typeof existsSync
  run: typeof runProcessSync
}): number {
  const { resourcesPath, execPath, cliEntryPath, cliArgs, env, exists, run } = options
  if (env[REDIRECT_ATTEMPT_ENV] === '1') {
    process.stderr.write('Unable to start the bundled Knotport CLI.\n')
    return 1
  }
  if (!exists(cliEntryPath)) {
    process.stderr.write(`Unable to locate the Knotport CLI entrypoint at ${cliEntryPath}\n`)
    return 1
  }
  const fixedMacApp =
    options.platform === 'darwin' &&
    readPackagedPreviewMetadata(join(resourcesPath, 'app.asar')).macFixedEntry
  const interpreter = fixedMacApp ? macPackagedCommandRuntime(resourcesPath) : execPath
  const childEnv = buildElectronRunAsNodeEnv(env)
  if (fixedMacApp) {
    if (!exists(interpreter)) {
      process.stderr.write('The bundled Knotport command runtime is unavailable.\n')
      return 1
    }
    delete childEnv.ELECTRON_RUN_AS_NODE
    delete childEnv.KNOTPORT_CLI_ELECTRON_EXECUTABLE
    childEnv[MAC_FIXED_APP_EXECUTABLE_ENV] = execPath
  }
  try {
    return (
      run({
        program: interpreter,
        args: [cliEntryPath, ...cliArgs],
        env: childEnv,
        stdio: 'inherit',
        timeoutMs: null
      }).code ?? 1
    )
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    return 1
  }
}

export function buildElectronRunAsNodeEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const childEnv = { ...env }
  // Preserve user Node options while hiding them from Electron bootstrap.
  childEnv.KNOTPORT_NODE_OPTIONS = env.NODE_OPTIONS ?? ''
  childEnv.KNOTPORT_NODE_REPL_EXTERNAL_MODULE = env.NODE_REPL_EXTERNAL_MODULE ?? ''
  childEnv.ELECTRON_RUN_AS_NODE = '1'
  childEnv[REDIRECT_ATTEMPT_ENV] = '1'
  delete childEnv[MAC_FIXED_APP_EXECUTABLE_ENV]
  delete childEnv.NODE_OPTIONS
  delete childEnv.NODE_REPL_EXTERNAL_MODULE
  return childEnv
}
