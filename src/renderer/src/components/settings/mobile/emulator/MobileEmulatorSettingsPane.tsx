import { useCallback, useEffect, useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { Button } from '../../../ui/button'
import { Label } from '../../../ui/label'
import { EmulatorOpeningSettings } from './EmulatorOpeningSettings'
import { MobileEmulatorAgentControlRow } from './MobileEmulatorAgentControlRow'
import { MobileEmulatorAvailabilityDetails } from './MobileEmulatorAvailabilityDetails'
import { MobileEmulatorAvailabilityBadge } from './MobileEmulatorAvailabilityBadge'
import { SearchableSetting } from '../../section-layout/SearchableSetting'
import { SettingsConditional } from '../../section-layout/SettingsConditional'
import { SettingsGroup } from '../../section-layout/SettingsGroup'
import { SettingsSwitchRow } from '../../form-controls/SettingsFormControls'
import {
  getMobileEmulatorSearchEntries,
  MOBILE_EMULATOR_SETTING_ANCHORS
} from './mobile-emulator-search'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { emulatorErrorText, emulatorMessageText } from '@/lib/simulator/launch/emulator-error-copy'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'

type SimulatorDeviceRow = {
  name: string
  udid: string
  state: string
  runtime?: string
  isAvailable?: boolean
}

type CodedMessage = { message?: string; messageCode?: unknown; messageParams?: unknown }

type EmulatorAvailability = CodedMessage & {
  platform: string
  available: boolean
  devices: SimulatorDeviceRow[]
  simctl: { ok: boolean } & CodedMessage
  serveSim: { ok: boolean } & CodedMessage
  android: { sdkFound: boolean; sdkPath?: string } & CodedMessage
}

type MobileEmulatorSettingsPaneProps = {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => Promise<void>
}

function availabilityDetail(
  availability: EmulatorAvailability | null,
  enabled: boolean,
  t: Translate = translate
): string {
  if (!enabled) {
    return emulatorMessageText({ messageCode: 'disabled' })
  }
  if (!availability) {
    return t(
      'auto.components.settings.MobileEmulatorSettingsPane.06b06429c6',
      'Checking Android SDK and iOS Simulator support.'
    )
  }
  if (availability.available) {
    return availability.devices.length === 1
      ? t(
          'auto.components.settings.MobileEmulatorSettingsPane.6d1483d4a0',
          '1 emulator device detected.'
        )
      : t(
          'auto.components.settings.MobileEmulatorSettingsPane.0a452d4d3b',
          '{{value0}} emulator devices detected.',
          { value0: availability.devices.length }
        )
  }
  const source = [availability.simctl, availability.serveSim].find((check) => check.message)
  return emulatorMessageText(source ?? availability)
}

export function MobileEmulatorSettingsPane({
  settings,
  updateSettings
}: MobileEmulatorSettingsPaneProps): React.JSX.Element {
  const t = useTranslate()
  useUiLanguageRevision()
  const [availability, setAvailability] = useState<EmulatorAvailability | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const enabled = settings.mobileEmulatorEnabled !== false

  const refreshAvailability = useCallback(async (): Promise<void> => {
    setRefreshing(true)
    try {
      const result = (await callRuntimeRpc(
        { kind: 'local' },
        'emulator.availability',
        {}
      )) as EmulatorAvailability
      setAvailability(result)
    } catch (error) {
      setAvailability({
        platform: '',
        available: false,
        devices: [],
        simctl: { ok: false },
        serveSim: { ok: false },
        android: { sdkFound: false, message: '' },
        message: emulatorErrorText(
          error,
          translate(
            'emulator.settings.availabilityCheckFailed',
            'Could not check emulator availability.'
          )
        )
      })
    } finally {
      setRefreshing(false)
    }
  }, [])

  // Probing runs adb, which can start the adb server, so check only while enabled.
  useEffect(() => {
    if (enabled) {
      void refreshAvailability()
    }
  }, [enabled, refreshAvailability])

  const devices = availability?.devices ?? []
  return (
    <div>
      <SettingsGroup>
        <SearchableSetting
          title={t(
            'auto.components.settings.MobileEmulatorSettingsPane.d2d8632e0d',
            'Mobile emulator'
          )}
          description={t(
            'auto.components.settings.MobileEmulatorSettingsPane.bc39d0f115',
            'Choose a device and set agent access.'
          )}
          keywords={getMobileEmulatorSearchEntries().flatMap((entry) => entry.keywords ?? [])}
          className="divide-y divide-settings-divider"
        >
          <SettingsSwitchRow
            label={t(
              'auto.components.settings.MobileEmulatorSettingsPane.b1e5af97e9',
              'Enable mobile emulator'
            )}
            description={t(
              'auto.components.settings.MobileEmulatorSettingsPane.f9af91ea26',
              'Shows the New Mobile Emulator action and allows agents to attach to the active emulator.'
            )}
            checked={enabled}
            onChange={() => updateSettings({ mobileEmulatorEnabled: !enabled })}
          />

          <div id={MOBILE_EMULATOR_SETTING_ANCHORS.availability} className="py-3">
            <div className="flex items-start gap-4">
              <div className="min-w-0 flex-1 space-y-0.5">
                <Label>
                  {t(
                    'auto.components.settings.MobileEmulatorSettingsPane.ae1612c58c',
                    'Availability'
                  )}
                </Label>
                <p className="text-xs text-muted-foreground">
                  {availabilityDetail(availability, enabled, t)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <MobileEmulatorAvailabilityBadge
                  enabled={enabled}
                  available={availability ? availability.available : null}
                  refreshing={refreshing}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon-xs"
                  aria-label={t(
                    'auto.components.settings.MobileEmulatorSettingsPane.8aec2f99a0',
                    'Refresh emulator availability'
                  )}
                  onClick={() => void refreshAvailability()}
                  disabled={refreshing || !enabled}
                >
                  {refreshing ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="size-3.5" />
                  )}
                </Button>
              </div>
            </div>

            <SettingsConditional open={enabled}>
              <MobileEmulatorAvailabilityDetails
                availability={availability}
                configuredPath={settings.androidSdkPath ?? null}
                onSetAndroidSdkPath={async (path) => {
                  await updateSettings({ androidSdkPath: path })
                  await refreshAvailability()
                }}
              />
            </SettingsConditional>
          </div>

          <EmulatorOpeningSettings
            settings={settings}
            devices={devices}
            enabled={enabled}
            updateSettings={updateSettings}
          />
        </SearchableSetting>
      </SettingsGroup>

      <SettingsConditional open={enabled}>
        <div className="pt-7">
          <SearchableSetting
            id={MOBILE_EMULATOR_SETTING_ANCHORS.agentControl}
            title={t(
              'auto.components.settings.MobileEmulatorSettingsPane.fd698d2d47',
              'Agent mobile emulator control'
            )}
            description={t(
              'auto.components.settings.MobileEmulatorSettingsPane.19d39113b6',
              'Let coding agents control the active mobile emulator with Knotport CLI commands.'
            )}
            keywords={getMobileEmulatorSearchEntries()[3]?.keywords}
          >
            <MobileEmulatorAgentControlRow />
          </SearchableSetting>
        </div>
      </SettingsConditional>
    </div>
  )
}
