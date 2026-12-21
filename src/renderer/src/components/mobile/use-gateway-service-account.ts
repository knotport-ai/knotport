import { useCallback, useEffect, useRef, useState } from 'react'
import type { GatewayServiceAccountResult } from '../../../../shared/gateway/gateway-service-account'

export type GatewayServiceAccountView = {
  loading: boolean
  result: GatewayServiceAccountResult | null
  refresh: () => void
}

/** The plan and usage of the saved gateway service, read while `enabled` and again on `refresh`. */
export function useGatewayServiceAccount(enabled: boolean): GatewayServiceAccountView {
  const [loading, setLoading] = useState(enabled)
  const [result, setResult] = useState<GatewayServiceAccountResult | null>(null)
  const request = useRef(0)

  const load = useCallback((): void => {
    const read = window.api.mobile.gatewayServiceAccount
    const id = ++request.current
    if (!read) {
      setLoading(false)
      setResult({ ok: false, reason: 'unreachable' })
      return
    }
    setLoading(true)
    void read()
      .catch((): GatewayServiceAccountResult => ({ ok: false, reason: 'unreachable' }))
      .then((answer) => {
        if (id === request.current) {
          setResult(answer)
          setLoading(false)
        }
      })
  }, [])

  useEffect(() => {
    if (enabled) {
      load()
      return
    }
    request.current += 1
    setLoading(false)
    setResult(null)
  }, [enabled, load])

  return { loading, result, refresh: load }
}
