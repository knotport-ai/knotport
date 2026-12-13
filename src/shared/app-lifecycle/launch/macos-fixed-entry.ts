import { dirname, join } from 'node:path'

export const MAC_FIXED_APP_EXECUTABLE_ENV = 'KNOTPORT_CLI_FIXED_APP_EXECUTABLE'

export function macPackagedCommandRuntime(resourcesPath: string): string {
  return join(
    dirname(resourcesPath),
    'Helpers',
    'Knotport Agents.app',
    'Contents',
    'MacOS',
    'Knotport Agents'
  )
}
