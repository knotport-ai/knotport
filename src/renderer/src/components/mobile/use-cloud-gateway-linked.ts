import { useEffect, useState } from 'react'

/** True while this computer is linked to a cloud gateway, which carries phones on any network. */
export function useCloudGatewayLinked(): boolean {
  const [linked, setLinked] = useState(false)
  useEffect(() => {
    let live = true
    const refresh = (): void => {
      void window.api.mobile
        .gatewayLink({ action: 'status' })
        .then((result) => live && setLinked(result.ok && result.link != null))
        .catch(() => undefined)
    }
    refresh()
    const timer = window.setInterval(refresh, 15_000)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [])
  return linked
}
