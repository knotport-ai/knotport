// Owner-only RPC methods for managing the local Tailnet-Lock Owner Device Key Authority
// (`security.deviceAuthority.list`, `security.deviceAuthority.pin`, `security.deviceAuthority.revoke`).
import { hasAppEnvironment } from '../../../../../shared/app-lifecycle/app-environment'
import {
  SecurityDeviceAuthorityListParams,
  SecurityDeviceAuthorityPinParams,
  SecurityDeviceAuthorityRevokeParams
} from '../../../../../shared/rpc-contract/security-device-authority-params'
import { getActivePeopleService } from '../../../../people/chat/chat-service-slot'
import { getDesktopOwnerCommandSigner } from '../../../../security/owner-command-signer'
import { getDesktopOwnerDeviceAuthorityStore } from '../../../../security/owner-device-authority-store'
import { defineMethod } from '../../core'

function resolveAuthorityAccountId(explicit?: string): string | null {
  const trimmed = explicit?.trim()
  if (trimmed) {
    return trimmed
  }
  return getActivePeopleService()?.currentAccount() ?? null
}

async function safeLocalDeviceInfo() {
  if (!hasAppEnvironment()) {
    return null
  }
  try {
    const signer = getDesktopOwnerCommandSigner()
    await signer.ensurePersisted()
    return signer.getOrCreateDeviceSigningKeyInfo()
  } catch {
    return null
  }
}

export const SECURITY_DEVICE_AUTHORITY_METHODS = [
  defineMethod({
    name: 'security.deviceAuthority.list',
    // Owner-only: paired clients, bots, and relayed callers never hold pairing-admin.
    permission: 'pairing-admin',
    share: 'not-shared',
    params: SecurityDeviceAuthorityListParams,
    handler: async (params) => {
      const localDevice = await safeLocalDeviceInfo()
      const store = getDesktopOwnerDeviceAuthorityStore()
      const accountId = resolveAuthorityAccountId(params.accountId)
      const pinnedDevices = store.listPinnedOwnerDevices(accountId ?? undefined)
      const activePinnedKeys = store.getActivePinnedKeys(accountId ?? undefined)
      return {
        accountId,
        localDevice,
        pinnedDevices,
        activePinnedKeys
      }
    }
  }),
  defineMethod({
    name: 'security.deviceAuthority.pin',
    permission: 'pairing-admin',
    share: 'not-shared',
    params: SecurityDeviceAuthorityPinParams,
    handler: async (params) => {
      const accountId = resolveAuthorityAccountId(params.accountId)
      if (!accountId) {
        throw new Error('account_id_required')
      }
      const store = getDesktopOwnerDeviceAuthorityStore()
      const device = store.pinOwnerDeviceKey({
        accountId,
        deviceId: params.deviceId,
        ed25519Pub: params.ed25519Pub,
        label: params.label,
        pinnedByDeviceId: params.pinnedByDeviceId
      })
      await store.flush()
      return {
        accountId,
        device,
        activePinnedKeys: store.getActivePinnedKeys(accountId)
      }
    }
  }),
  defineMethod({
    name: 'security.deviceAuthority.revoke',
    permission: 'pairing-admin',
    share: 'not-shared',
    params: SecurityDeviceAuthorityRevokeParams,
    handler: async (params) => {
      const accountId = resolveAuthorityAccountId(params.accountId)
      const store = getDesktopOwnerDeviceAuthorityStore()
      const device = store.revokeOwnerDeviceKey(params.deviceId, accountId ?? undefined)
      await store.flush()
      return {
        accountId,
        revoked: device !== null,
        device,
        activePinnedKeys: store.getActivePinnedKeys(accountId ?? undefined)
      }
    }
  })
] as const
