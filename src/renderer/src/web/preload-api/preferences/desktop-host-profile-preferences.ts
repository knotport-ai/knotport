import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import type { PersistedUIState } from '../../../../../shared/knotport-profiles/persisted-ui-state-types'
import type {
  OnboardingState,
  OnboardingUpdate
} from '../../../../../shared/onboarding/onboarding-state-types'
import { callRuntimeResult } from '../../runtime/client/web-runtime-calls'
import { readDesktopHostCapability } from '@/app-shell/platform/desktop-host-capability'
import {
  ONBOARDING_STORAGE_KEY,
  SETTINGS_STORAGE_KEY,
  UI_STORAGE_KEY,
  readJson,
  writeJson
} from '../web-storage'
import { stripBrowserLocalRuntimeSettings } from './web-preference-normalization'

type LocalProfilePreferences = {
  settings: Partial<GlobalSettings>
  ui: Partial<PersistedUIState> | null
  onboarding?: OnboardingState | null
}

// Never written to the profile: Electron's renderer cannot write the first, and the web client forces the second off.
const UNWRITABLE_SETTING_KEYS = [
  'activeRuntimeEnvironmentId',
  'floatingTerminalEnabled'
] as const satisfies readonly (keyof GlobalSettings)[]

// Not cached from the profile: the web client reads these from the host on every settings.get.
const HOST_READ_SETTING_KEYS = [
  ...UNWRITABLE_SETTING_KEYS,
  'nativeChatAutoContinueAfterUsageLimit',
  'zcodePlanSite',
  'artifactSharingEnabled',
  'agentSkillSharingEnabled'
] as const satisfies readonly (keyof GlobalSettings)[]

// Pairing-local UI fields the profile owns; host-relative ids (host filters, pane keys) stay per client.
const PROFILE_UI_KEYS = [
  'sidebarOpen',
  'uiZoomLevel',
  'activityBarPosition',
  'activityBarOrder',
  'activityBarBotOrder',
  'activityBarHidden',
  'showAgentModels',
  'agentsHideAutomationGeneratedWorkspaces',
  'agentsHideCliCreatedWorkspaces',
  'hideBotCreatedWorkspaces',
  'botSidebarView',
  'botChatFolds',
  'agentsShowChildAgents',
  'agentsCompactMode',
  'agentsShowSearch',
  'agentsReadFilter',
  'agentsGroupBy'
] as const satisfies readonly (keyof PersistedUIState)[]

const PREFERENCES_TIMEOUT_MS = 15_000

let profileRead: Promise<LocalProfilePreferences | null> | null = null
let settingsSeeded = false
let uiSeeded = false
let onboardingSeeded = false

/** A desktop host (the Tauri shell on its own knotportd) keeps this computer's preferences in its profile. */
export function isDesktopHostProfile(): boolean {
  return readDesktopHostCapability() === true
}

function readLocalProfile(): Promise<LocalProfilePreferences | null> {
  profileRead ??= callRuntimeResult<LocalProfilePreferences>(
    'localDesktop.preferences.get',
    undefined,
    PREFERENCES_TIMEOUT_MS
  ).catch(() => {
    // An older knotportd lacks the method; retry on the next read rather than caching the miss.
    profileRead = null
    return null
  })
  return profileRead
}

function withoutKeys(
  settings: Partial<GlobalSettings>,
  keys: readonly (keyof GlobalSettings)[]
): Partial<GlobalSettings> {
  const kept = { ...settings }
  for (const key of keys) {
    Reflect.deleteProperty(kept, key)
  }
  return kept
}

/** Host-owned settings reach the web client through their own host reads, so the cache skips them. */
export function profileSettingsForWebStorage(
  settings: Partial<GlobalSettings>
): Partial<GlobalSettings> {
  return withoutKeys(stripBrowserLocalRuntimeSettings(settings), HOST_READ_SETTING_KEYS)
}

export function pickProfileUiFields(ui: Partial<PersistedUIState>): Partial<PersistedUIState> {
  const picked: Partial<PersistedUIState> = {}
  for (const key of PROFILE_UI_KEYS) {
    if (ui[key] !== undefined) {
      Object.assign(picked, { [key]: ui[key] })
    }
  }
  return picked
}

/** Once per launch, replaces the cached settings with the profile's, as Electron reads its profile on start. */
export async function seedSettingsFromLocalProfile(): Promise<void> {
  if (settingsSeeded || !isDesktopHostProfile()) {
    return
  }
  const profile = await readLocalProfile()
  if (!profile || settingsSeeded) {
    return
  }
  settingsSeeded = true
  const stored = readJson<Partial<GlobalSettings>>(SETTINGS_STORAGE_KEY, {})
  writeJson(SETTINGS_STORAGE_KEY, { ...stored, ...profileSettingsForWebStorage(profile.settings) })
}

/** Once per launch, replaces the cached window layout (sidebar, rail, zoom) with the profile's. */
export async function seedUiFromLocalProfile(): Promise<void> {
  if (uiSeeded || !isDesktopHostProfile()) {
    return
  }
  const profile = await readLocalProfile()
  if (!profile || uiSeeded) {
    return
  }
  uiSeeded = true
  if (!profile.ui) {
    return
  }
  const stored = readJson<Partial<PersistedUIState>>(UI_STORAGE_KEY, {})
  writeJson(UI_STORAGE_KEY, { ...stored, ...pickProfileUiFields(profile.ui) })
}

/** Once per launch, replaces the cached onboarding and quick-tips progress with the profile's. */
export async function seedOnboardingFromLocalProfile(): Promise<void> {
  if (onboardingSeeded || !isDesktopHostProfile()) {
    return
  }
  const profile = await readLocalProfile()
  if (!profile || onboardingSeeded) {
    return
  }
  onboardingSeeded = true
  if (profile.onboarding) {
    writeJson(ONBOARDING_STORAGE_KEY, profile.onboarding)
  }
}

function writeLocalProfile(update: {
  settings?: Partial<GlobalSettings>
  ui?: Partial<PersistedUIState>
  onboarding?: OnboardingUpdate
}): void {
  void callRuntimeResult('localDesktop.preferences.update', update, PREFERENCES_TIMEOUT_MS).catch(
    () => {
      // This patch remains in the browser cache if the profile is unavailable.
    }
  )
}

/** Writes a settings change through to the profile, as Electron's settings:set does. */
export function writeSettingsToLocalProfile(updates: Partial<GlobalSettings>): void {
  if (!isDesktopHostProfile()) {
    return
  }
  const settings = withoutKeys(updates, UNWRITABLE_SETTING_KEYS)
  if (Object.keys(settings).length > 0) {
    writeLocalProfile({ settings })
  }
}

/** Writes the profile-owned window layout fields that ui.set strips as pairing-local. */
export function writeUiToLocalProfile(updates: Partial<PersistedUIState>): void {
  if (!isDesktopHostProfile()) {
    return
  }
  const ui = pickProfileUiFields(updates)
  if (Object.keys(ui).length > 0) {
    writeLocalProfile({ ui })
  }
}

/** Writes an onboarding change through to the profile, as Electron's onboarding:update does. */
export function writeOnboardingToLocalProfile(updates: OnboardingUpdate): void {
  if (isDesktopHostProfile()) {
    writeLocalProfile({ onboarding: updates })
  }
}
