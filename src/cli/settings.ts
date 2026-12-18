import {
  normalizeHolidayDecorations,
  type HolidayDecorations
} from '../shared/settings/holiday-decorations'
import type { CommandHandler } from './dispatch/dispatch'
import { rejectRemoteSelectionFlags } from './dispatch/remote-selection-flag-rejection'
import { printResult } from './output/command-result-output'
import { RuntimeClientError } from './runtime/connection/types'

export const SETTINGS_HANDLERS: Record<string, CommandHandler> = {
  'settings set': async ({ client, flags, json }) => {
    rejectRemoteSelectionFlags(flags, 'desktop appearance settings.')
    const key = flags.get('key')
    const value = normalizeHolidayDecorations(flags.get('value'))
    if (key !== 'appearance.holidayDecorations' || value !== flags.get('value')) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Expected appearance.holidayDecorations followed by auto, on or off.'
      )
    }
    const reply = await client.call<{ settings: { holidayDecorations: HolidayDecorations } }>(
      'settings.update',
      { holidayDecorations: value }
    )
    // Only return the requested preference, even in JSON output.
    printResult(
      { ...reply, result: { key, value: reply.result.settings.holidayDecorations } },
      json,
      (result) => `${result.key} = ${result.value}`
    )
  }
}
