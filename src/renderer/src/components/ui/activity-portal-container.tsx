import { useLayoutEffect, useState } from 'react'
import { VISIBLE_ACTIVITY_PORTAL_CONTAINER } from '@/lib/overlay-interaction/body-overlay-attributes'
import { PortalContainerContext } from './portal-container-context'

/** Why: a hidden Activity skips portals under an already-hidden host, so open overlays stay on
 *  screen with no anchor. Overlays inside portal here, and this container hides with the pane. */
export function ActivityPortalContainer({
  visible,
  children
}: {
  visible: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    const node = document.createElement('div')
    node.dataset.activityPortalContainer = 'hidden'
    document.body.append(node)
    setContainer(node)
    return () => node.remove()
  }, [])
  useLayoutEffect(() => {
    if (!container) {
      return
    }
    // `contents` keeps body-level stacking for the overlays inside; body-overlay-attributes.ts
    // counts a modal in here only while the pane shows.
    container.style.setProperty('display', visible ? 'contents' : 'none')
    container.dataset.activityPortalContainer = visible
      ? VISIBLE_ACTIVITY_PORTAL_CONTAINER
      : 'hidden'
  }, [container, visible])
  return <PortalContainerContext value={container ?? undefined}>{children}</PortalContainerContext>
}
