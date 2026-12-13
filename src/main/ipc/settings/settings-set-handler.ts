import { nativeTheme, type IpcMainInvokeEvent } from 'electron'
import type { Store } from '../../persistence/loading-store/store'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import type { AgentAwakeService } from '../../power/agent-awake-service'
import { applySettingsUpdateSideEffects } from './settings-update-side-effects'
import { sanitizeDesktopSettingsUpdate } from './desktop-settings-update-sanitization'
import { resolveNativeThemeSource } from '../../window/presentation/window-material-options'

export async function handleSettingsSet(
  store: Store,
  agentAwakeService: AgentAwakeService | undefined,
  event: IpcMainInvokeEvent,
  args: Partial<GlobalSettings>
): Promise<{
  sanitizedArgs: Partial<GlobalSettings>
  before: GlobalSettings
  result: GlobalSettings
}> {
  const sanitizedArgs = await sanitizeDesktopSettingsUpdate(store, args)
  if (args.theme) {
    nativeTheme.themeSource = resolveNativeThemeSource(args.theme)
  }
  if (sanitizedArgs.browserPasswordsFillRequiresReauth === false) {
    const { confirmBrowserPasswordOwner } =
      await import('../../browser-passwords/browser-password-reauth')
    if (
      store.getSettings().browserPasswordsFillRequiresReauth !== true ||
      !(await confirmBrowserPasswordOwner('turn off saved password fill authentication', {
        always: true
      }))
    ) {
      delete sanitizedArgs.browserPasswordsFillRequiresReauth
    }
  }
  // No-op UI saves must not inflate settings_changed adoption telemetry.
  const before = store.getSettings()
  const updateOptions = {
    notifyListeners: true,
    originWebContentsId: event.sender.id
  }
  const result =
    'alwaysForceDeleteWorktrees' in sanitizedArgs ||
    'alwaysForceDeletePreservedBranches' in sanitizedArgs
      ? await store.updateSettingsAndFlush(sanitizedArgs, updateOptions)
      : store.updateSettings(sanitizedArgs, updateOptions)
  // Enter side effects synchronously after persisting so proxy request barriers activate before yielding.
  await applySettingsUpdateSideEffects({
    store,
    agentAwakeService,
    sanitizedArgs,
    before,
    result
  })
  return { sanitizedArgs, before, result }
}
