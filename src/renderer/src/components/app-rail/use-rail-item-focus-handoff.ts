import { useLayoutEffect, type RefObject } from 'react'
import { APP_RAIL_ITEM_ATTRIBUTE } from './AppRailButton'

/** A rail button that can disappear while focused hands focus to the account button below it. */
export function useRailItemFocusHandoff(buttonRef: RefObject<HTMLButtonElement | null>): void {
  useLayoutEffect(() => {
    const button = buttonRef.current
    return () => {
      if (!button || document.activeElement !== button) {
        return
      }
      button
        .closest('[role="toolbar"]')
        ?.querySelector<HTMLElement>(`[${APP_RAIL_ITEM_ATTRIBUTE}="account"]`)
        ?.focus({ preventScroll: true })
    }
  }, [buttonRef])
}
