import { createContext } from 'react'

export const StartSetupContext = createContext<(() => void) | null>(null)

// Keep manual setup available without consuming first-run progress.
export const automaticGuidanceEnabled = false
