// Registry of ephemeral VM environment drivers supported by Knotport.
import { SHELL_RECIPE_DRIVER_ID } from '../environment-providers/shell-recipe-driver'
import {
  APPLE_CONTAINER_DRIVER_ID,
  AppleContainerDriver,
  detectAppleContainerCli,
  type AppleContainerAvailability,
  type AppleContainerCommandRunner,
  type AppleContainerDriverOptions
} from './apple-container-driver'

export {
  APPLE_CONTAINER_DRIVER_ID,
  AppleContainerDriver,
  detectAppleContainerCli,
  type AppleContainerAvailability,
  type AppleContainerDriverOptions
}

export type EphemeralVmDriverAvailability = {
  id: string
  displayName: string
  description: string
  available: boolean
  version?: string
  reason?: string
}

export type EphemeralVmDriverRegistration = {
  readonly id: string
  readonly displayName: string
  readonly description: string
  readonly supportedPlatforms: readonly NodeJS.Platform[]
  detectAvailability: (options?: {
    platform?: NodeJS.Platform
    runner?: AppleContainerCommandRunner
    signal?: AbortSignal
  }) => Promise<EphemeralVmDriverAvailability>
}

const builtinDrivers: EphemeralVmDriverRegistration[] = [
  {
    id: SHELL_RECIPE_DRIVER_ID,
    displayName: 'Shell recipe VM',
    description: 'User-defined knotport.yaml or plugin lifecycle scripts.',
    supportedPlatforms: ['darwin', 'linux', 'win32'],
    detectAvailability: async () => ({
      id: SHELL_RECIPE_DRIVER_ID,
      displayName: 'Shell recipe VM',
      description: 'User-defined knotport.yaml or plugin lifecycle scripts.',
      available: true
    })
  },
  {
    id: APPLE_CONTAINER_DRIVER_ID,
    displayName: 'Apple Container microVM',
    description:
      'Hardware-isolated Linux microVMs via macOS Virtualization Framework (apple/container).',
    supportedPlatforms: ['darwin'],
    detectAvailability: async (options) => {
      const result: AppleContainerAvailability = await detectAppleContainerCli({
        platform: options?.platform,
        runner: options?.runner,
        signal: options?.signal
      })
      return {
        id: APPLE_CONTAINER_DRIVER_ID,
        displayName: 'Apple Container microVM',
        description:
          'Hardware-isolated Linux microVMs via macOS Virtualization Framework (apple/container).',
        available: result.available,
        ...(result.available ? { version: result.version } : { reason: result.reason })
      }
    }
  }
]

const registeredDrivers = new Map<string, EphemeralVmDriverRegistration>(
  builtinDrivers.map((driver) => [driver.id, driver])
)

export function listRegisteredEphemeralVmDrivers(): EphemeralVmDriverRegistration[] {
  return [...registeredDrivers.values()]
}

export function getEphemeralVmDriverRegistration(
  driverId: string
): EphemeralVmDriverRegistration | undefined {
  return registeredDrivers.get(driverId)
}

export function registerEphemeralVmDriver(registration: EphemeralVmDriverRegistration): void {
  registeredDrivers.set(registration.id, registration)
}

export function createAppleContainerDriver(
  options: AppleContainerDriverOptions
): AppleContainerDriver {
  return new AppleContainerDriver(options)
}

export async function detectAvailableEphemeralVmDrivers(options?: {
  platform?: NodeJS.Platform
  runner?: AppleContainerCommandRunner
  signal?: AbortSignal
}): Promise<EphemeralVmDriverAvailability[]> {
  return Promise.all(
    listRegisteredEphemeralVmDrivers().map((driver) => driver.detectAvailability(options))
  )
}
