import { createContext, useContext } from 'react'

/**
 * `card` groups editable rows on a raised fill. `open` sets rows straight on the canvas between
 * hairlines, where statuses are a dot with text and row actions are text or a switch.
 */
export type SettingsSurface = 'card' | 'open'

const SettingsSurfaceContext = createContext<SettingsSurface>('card')

export const SettingsSurfaceProvider = SettingsSurfaceContext.Provider

export function useSettingsSurface(): SettingsSurface {
  return useContext(SettingsSurfaceContext)
}
