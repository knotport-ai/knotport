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

// Check each operation, even when a sidecar started before the user turned access off.
function withComputerUse<P, R>(run: (params: P) => Promise<R>) {
  return async (params: P, { runtime }: RpcContext): Promise<R> => {
    if (runtime.requireStore().getSettings().agentComputerUseEnabled === false) {
      throw new RuntimeClientError(
        'computer_use_disabled',
        'Computer Use is turned off in Settings.'
      )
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
    handler: withComputerUse((params) => callComputerSidecarLaunchApp(params))
  }),
  defineMethod({
    name: 'computer.listWindows',
    permission: 'desktop-control',
    share: 'not-shared',
    params: ListWindows,
    handler: withComputerUse((params) => callComputerSidecarListWindows(params))
  }),
  defineMethod({
    name: 'computer.getAppState',
    permission: 'desktop-control',
    share: 'not-shared',
    params: ComputerObserveTarget,
    handler: withComputerUse((params) => callComputerSidecarSnapshot(params))
  }),
  defineMethod({
    name: 'computer.click',
    permission: 'desktop-control',
    share: 'not-shared',
    params: Click,
    handler: withComputerUse((params) => callComputerSidecarAction('click', params))
  }),
  defineMethod({
    name: 'computer.performSecondaryAction',
    permission: 'desktop-control',
    share: 'not-shared',
    params: PerformSecondaryAction,
    handler: withComputerUse((params) =>
      callComputerSidecarAction('performSecondaryAction', params)
    )
  }),
  defineMethod({
    name: 'computer.scroll',
    permission: 'desktop-control',
    share: 'not-shared',
    params: Scroll,
    handler: withComputerUse((params) => callComputerSidecarAction('scroll', params))
  }),
  defineMethod({
    name: 'computer.drag',
    permission: 'desktop-control',
    share: 'not-shared',
    params: Drag,
    handler: withComputerUse((params) => callComputerSidecarAction('drag', params))
  }),
  defineMethod({
    name: 'computer.typeText',
    permission: 'desktop-control',
    share: 'not-shared',
    params: TypeText,
    handler: withComputerUse((params) => callComputerSidecarAction('typeText', params))
  }),
  defineMethod({
    name: 'computer.pressKey',
    permission: 'desktop-control',
    share: 'not-shared',
    params: PressKey,
    handler: withComputerUse((params) => callComputerSidecarAction('pressKey', params))
  }),
  defineMethod({
    name: 'computer.hotkey',
    permission: 'desktop-control',
    share: 'not-shared',
    params: Hotkey,
    handler: withComputerUse((params) => callComputerSidecarAction('hotkey', params))
  }),
  defineMethod({
    name: 'computer.pasteText',
    permission: 'desktop-control',
    share: 'not-shared',
    params: PasteText,
    handler: withComputerUse((params) => callComputerSidecarAction('pasteText', params))
  }),
  defineMethod({
    name: 'computer.setValue',
    permission: 'desktop-control',
    share: 'not-shared',
    params: SetValue,
    handler: withComputerUse((params) => callComputerSidecarAction('setValue', params))
  })
]
