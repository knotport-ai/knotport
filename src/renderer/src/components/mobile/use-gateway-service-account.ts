import { useCallback, useEffect } from 'react'
import { useAppStore } from '@/store'
import type { GatewayServiceAccountResult } from '../../../../shared/gateway/gateway-service-account'
import { readGatewayAccount, useGatewayServiceAccountEntry } from './gateway-service-account-store'

export type GatewayServiceAccountView = {
  loading: boolean
  result: GatewayServiceAccountResult | null
  refresh: () => void
}

/** The plan and usage of the saved gateway service, shared by every surface that shows it. */
export function useGatewayServiceAccount(enabled: boolean): GatewayServiceAccountView {
  const service = useAppStore((s) => s.settings?.mobileGatewayServiceUrl ?? '')
  const account = useAppStore((s) => s.knotportProfileAuthStatus?.cloud?.userId ?? '')
  const key = enabled ? `${service}|${account}` : null
  const entry = useGatewayServiceAccountEntry()

  useEffect(() => {
    if (key !== null) {
      readGatewayAccount(key)
    }
  }, [key])

  const refresh = useCallback((): void => {
    if (key !== null) {
      readGatewayAccount(key, { force: true })
    }
  }, [key])

  const current = key !== null && entry.key === key ? entry : null
  return {
    loading: key !== null && (current === null || current.loading),
    result: current?.result ?? null,
    refresh
  }
}
