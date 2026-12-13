import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

/** Settings, UI-state and onboarding patches the Tauri desktop shell writes to its own profile, as Electron's renderer does. */
export const LocalDesktopPreferencesUpdate = lazyZodSchema(() =>
  z
    .object({
      settings: z.record(z.string(), z.unknown()).optional(),
      ui: z.record(z.string(), z.unknown()).optional(),
      onboarding: z.record(z.string(), z.unknown()).optional()
    })
    .strict()
)
