import { basename } from 'node:path'
import { RuntimeClientError } from '../../runtime/connection/types'

// A packaged launcher and a shared tool process publish KNOTPORT_CLI_COMMAND as their executable's path.
function compatibilityCommand(
  raw: string | undefined
): 'knotport' | 'knotport-ide' | 'knotport-dev' | undefined {
  const name = basename((raw ?? '').trim().replaceAll('\\', '/'))
    .replace(/\.(exe|cmd)$/i, '')
    .toLowerCase()
  return name === 'knotport' || name === 'knotport-ide' || name === 'knotport-dev'
    ? name
    : undefined
}

export function resolveCompatibilityCliCommand(): 'knotport' | 'knotport-ide' | 'knotport-dev' {
  return (
    compatibilityCommand(process.env.KNOTPORT_CLI_COMMAND) ??
    (process.platform === 'linux' ? 'knotport-ide' : 'knotport')
  )
}

export function resolvePackagedWindowsCompatibilityCommand():
  | 'knotport'
  | 'knotport-ide'
  | undefined {
  if (process.env.KNOTPORT_WINDOWS_PACKAGED_CLI_LAUNCHER !== '1') {
    return undefined
  }
  const command = compatibilityCommand(process.env.KNOTPORT_CLI_COMMAND)
  if (command === 'knotport' || command === 'knotport-ide') {
    return command
  }
  throw new RuntimeClientError(
    'invalid_argument',
    'The packaged Knotport launcher did not provide a valid resume command. No question was created.'
  )
}

export async function flushOrchestrationStdout(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    process.stdout.write('', (error) => {
      if (error) {
        reject(error)
      } else {
        resolve()
      }
    })
  })
}

export function isDevCliInvocation(): boolean {
  return (
    process.env.KNOTPORT_DEV_CLI_INVOCATION === '1' ||
    (process.env.KNOTPORT_USER_DATA_PATH?.includes('knotport-dev') ?? false)
  )
}

// Linux desktop installs the app CLI as `knotport-ide` (GNOME's screen reader owns `knotport`), while
// Knotport terminals advertise their shim via KNOTPORT_CLI_COMMAND, dev launchers are `knotport-dev`, and
// SSH/headless Node CLIs stay `knotport`.
export function resolveInvokedCliCommand(): string {
  if (process.platform !== 'linux') {
    return 'knotport'
  }
  const configured = process.env.KNOTPORT_CLI_COMMAND?.trim()
  if (configured) {
    return basename(configured)
  }
  if (isDevCliInvocation()) {
    return 'knotport-dev'
  }
  return process.env.ELECTRON_RUN_AS_NODE === '1' ? 'knotport-ide' : 'knotport'
}
