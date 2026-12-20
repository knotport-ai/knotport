import {
  callComputerSidecarAction,
  callComputerSidecarCapabilities,
  callComputerSidecarLaunchApp,
  callComputerSidecarListApps,
  callComputerSidecarListWindows,
  callComputerSidecarSnapshot
} from '../../../../computer/sidecar-transport/sidecar-client'
import type { RpcContext } from '../../core'
import { RuntimeClientError } from '../../../../computer/runtime-client-error'
import { assertTeamAllowsComputerUse } from '../../../../computer/computer-team-policy'
import { computerUsePermissionStatusAsSetupResult } from '../../../../../shared/computer/computer-use-permissions-types'
import { defineMethod } from '../../core'
import { isAgentRpcCaller } from '../../callers/rpc-caller-identity'
import {
  Click,
  ComputerObserveTarget,
  ComputerPermissions,
  Drag,
  Hotkey,
  LaunchApp,
  ListApps,
  ListWindows,
  PasteText,
  PerformSecondaryAction,
  PressKey,
  Scroll,
  SetValue,
  TypeText
} from '../../../../../shared/rpc-contract/computer/computer-schemas-params'
import {
  ComputerCapabilitiesParams,
  ComputerPermissionsStatusParams
} from '../../../../../shared/rpc-contract/computer/computer-params'

export const HOST_COMPUTER_USE_GUARD_MS = 60_000

let lastHostComputerUseActivityAt: number | null = null

export function noteHostComputerUseActivity(now: number = Date.now()): void {
  lastHostComputerUseActivityAt = now
}

export function getHostComputerUseGuardRemainingMs(now: number = Date.now()): number {
  if (lastHostComputerUseActivityAt === null) {
    return 0
  }
  const elapsed = now - lastHostComputerUseActivityAt
  if (elapsed < 0 || elapsed >= HOST_COMPUTER_USE_GUARD_MS) {
    return 0
  }
  return HOST_COMPUTER_USE_GUARD_MS - elapsed
}

export function isHostComputerUseActive(now: number = Date.now()): boolean {
  return getHostComputerUseGuardRemainingMs(now) > 0
}

export function resetHostComputerUseActivityForTest(): void {
  lastHostComputerUseActivityAt = null
}

function targetsHostWindow(params: unknown): boolean {
  if (!params || typeof params !== 'object' || !('app' in params)) {
    return true
  }
  const appTarget = params.app
  if (typeof appTarget !== 'string' || appTarget.trim().length === 0) {
    return true
  }
  const normalized = appTarget.trim().toLowerCase()
  return (
    normalized === String(process.pid) ||
    normalized.includes('knotport') ||
    normalized === 'electron'
  )
}

// Check each operation, even when a sidecar started before the user turned access off.
function withComputerUse<P, R>(
  run: (params: P) => Promise<R>,
  options: { trackHostActivity?: boolean } = {}
) {
  return async (params: P, { runtime }: RpcContext): Promise<R> => {
    if (runtime.requireStore().getSettings().agentComputerUseEnabled === false) {
      throw new RuntimeClientError(
        'computer_use_disabled',
        'Computer Use is turned off in Settings.'
      )
    }
    if (options.trackHostActivity && targetsHostWindow(params)) {
      noteHostComputerUseActivity()
    }
    return run(params)
  }
}

export const COMPUTER_METHODS = [
  defineMethod({
    name: 'computer.capabilities',
    permission: 'workspace',
    share: 'not-shared',
    params: ComputerCapabilitiesParams,
    handler: withComputerUse(() => callComputerSidecarCapabilities())
  }),
  defineMethod({
    name: 'computer.listApps',
    permission: 'desktop-control',
    share: 'not-shared',
    params: ListApps,
    handler: withComputerUse(() => callComputerSidecarListApps())
  }),
  defineMethod({
    name: 'computer.permissions',
    permission: 'desktop-control',
    share: 'not-shared',
    params: ComputerPermissions,
    handler: async (params, { caller }) => {
      assertTeamAllowsComputerUse()
      if (params.openSetup !== true) {
        // Older CLI builds use this method for checks and permission-error recovery.
        const { computerUsePermissionStatusGate } =
          await import('../../../../computer/macos-permissions/macos-computer-use-permission-status-gate')
        return computerUsePermissionStatusAsSetupResult(
          await computerUsePermissionStatusGate.read(),
          params.id
        )
      }
      const { openComputerUsePermissions } =
        await import('../../../../computer/macos-permissions/macos-computer-use-permissions')
      return openComputerUsePermissions(params.id, {
        fromSettings: caller !== undefined && !isAgentRpcCaller(caller),
        skipGranted: params.skipGranted === true
      })
    }
  }),
  defineMethod({
    name: 'computer.permissionsStatus',
    permission: 'workspace',
    share: 'not-shared',
    params: ComputerPermissionsStatusParams,
    handler: async () => {
      const { computerUsePermissionStatusGate } =
        await import('../../../../computer/macos-permissions/macos-computer-use-permission-status-gate')
      return computerUsePermissionStatusGate.read()
    }
  }),
  defineMethod({
    name: 'computer.launchApp',
    permission: 'desktop-control',
    share: 'not-shared',
    params: LaunchApp,
    handler: withComputerUse((params) => callComputerSidecarLaunchApp(params), {
      trackHostActivity: true
    })
  }),
  defineMethod({
    name: 'computer.listWindows',
    permission: 'desktop-control',
    share: 'not-shared',
    params: ListWindows,
    handler: withComputerUse((params) => callComputerSidecarListWindows(params), {
      trackHostActivity: true
    })
  }),
  defineMethod({
    name: 'computer.getAppState',
    permission: 'desktop-control',
    share: 'not-shared',
    params: ComputerObserveTarget,
    handler: withComputerUse((params) => callComputerSidecarSnapshot(params), {
      trackHostActivity: true
    })
  }),
  defineMethod({
    name: 'computer.click',
    permission: 'desktop-control',
    share: 'not-shared',
    params: Click,
    handler: withComputerUse((params) => callComputerSidecarAction('click', params), {
      trackHostActivity: true
    })
  }),
  defineMethod({
    name: 'computer.performSecondaryAction',
    permission: 'desktop-control',
    share: 'not-shared',
    params: PerformSecondaryAction,
    handler: withComputerUse(
      (params) => callComputerSidecarAction('performSecondaryAction', params),
      { trackHostActivity: true }
    )
  }),
  defineMethod({
    name: 'computer.scroll',
    permission: 'desktop-control',
    share: 'not-shared',
    params: Scroll,
    handler: withComputerUse((params) => callComputerSidecarAction('scroll', params), {
      trackHostActivity: true
    })
  }),
  defineMethod({
    name: 'computer.drag',
    permission: 'desktop-control',
    share: 'not-shared',
    params: Drag,
    handler: withComputerUse((params) => callComputerSidecarAction('drag', params), {
      trackHostActivity: true
    })
  }),
  defineMethod({
    name: 'computer.typeText',
    permission: 'desktop-control',
    share: 'not-shared',
    params: TypeText,
    handler: withComputerUse((params) => callComputerSidecarAction('typeText', params), {
      trackHostActivity: true
    })
  }),
  defineMethod({
    name: 'computer.pressKey',
    permission: 'desktop-control',
    share: 'not-shared',
    params: PressKey,
    handler: withComputerUse((params) => callComputerSidecarAction('pressKey', params), {
      trackHostActivity: true
    })
  }),
  defineMethod({
    name: 'computer.hotkey',
    permission: 'desktop-control',
    share: 'not-shared',
    params: Hotkey,
    handler: withComputerUse((params) => callComputerSidecarAction('hotkey', params), {
      trackHostActivity: true
    })
  }),
  defineMethod({
    name: 'computer.pasteText',
    permission: 'desktop-control',
    share: 'not-shared',
    params: PasteText,
    handler: withComputerUse((params) => callComputerSidecarAction('pasteText', params), {
      trackHostActivity: true
    })
  }),
  defineMethod({
    name: 'computer.setValue',
    permission: 'desktop-control',
    share: 'not-shared',
    params: SetValue,
    handler: withComputerUse((params) => callComputerSidecarAction('setValue', params), {
      trackHostActivity: true
    })
  })
]
