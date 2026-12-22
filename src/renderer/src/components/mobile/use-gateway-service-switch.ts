import { useState } from 'react'
import { useAppStore } from '@/store'
import { KNOTPORT_GATEWAY_SERVICE } from '../../../../shared/gateway/gateway-service-address'
import { rereadGatewayAccount } from './gateway-service-account-store'
import { gatewayFailureKind, type GatewayServiceHealthKind } from './use-gateway-service-health'

export type GatewayServiceSwitch = {
  working: boolean
  /** Saves a service address, with its key when a new one was entered. False when the key was refused. */
  save: (address: string, key: string | undefined) => Promise<boolean>
  /** Turns Knotport Gateway on once it has answered; otherwise says what stood in the way. */
  turnOn: () => Promise<GatewayServiceHealthKind | null>
  turnOff: () => Promise<void>
}

export function useGatewayServiceSwitch(): GatewayServiceSwitch {
  const updateSettings = useAppStore((s) => s.updateSettings)
  const [working, setWorking] = useState(false)

  const store = async (address: string | null, key?: string | null): Promise<boolean> => {
    if (key !== undefined) {
      const answer = await window.api.mobile.setGatewayServiceKey?.({ key })
      if (key !== null && answer && !answer.saved) {
        return false
      }
    }
    await updateSettings({ mobileGatewayServiceUrl: address })
    if (address !== null) {
      rereadGatewayAccount()
    }
    return true
  }
  const during = async <T>(work: () => Promise<T>): Promise<T> => {
    setWorking(true)
    try {
      return await work()
    } finally {
      setWorking(false)
    }
  }

  return {
    working,
    save: (address, key) => during(() => store(address, key)),
    turnOn: () =>
      during(async () => {
        const trial = await window.api.mobile
          .gatewayServiceAccount?.({ trying: KNOTPORT_GATEWAY_SERVICE })
          .catch(() => ({ ok: false as const, reason: 'unreachable' as const }))
        if (trial && !trial.ok) {
          return gatewayFailureKind(trial.reason, true)
        }
        await store(KNOTPORT_GATEWAY_SERVICE, null)
        return null
      }),
    turnOff: () => during(async () => void (await store(null, null)))
  }
}
