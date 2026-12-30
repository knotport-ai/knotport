// Settings sections whose reads tests/component-fixtures/settings-failed-answers.spec.ts refuses, each on the
// late-loading page settings-async.spec.ts uses, with the toaster their failures may speak through.
import { useEffect, useState } from 'react'
import { Toaster } from '@/components/ui/sonner'
import { i18n, loadRendererUiLanguage } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import type { UiLanguage } from '../../../../shared/i18n/ui-language'
import { MobilePairedDevicesSection } from './mobile/pairing/MobilePairedDevicesSection'
import { useMobilePanePairedDevices } from './mobile/use-mobile-pane-paired-devices'
import { FIXTURE_TIME, page, stubApi } from './settings-async-page-fixtures'
import { EphemeralVmsPane } from './virtual-machines/recipes/EphemeralVmsPane'

/** The event the spec sends for main's devices-changed push, which makes the phone list read again. */
const DEVICES_CHANGED_EVENT = 'fixture-devices-changed'
/** The event the spec sends with `true` or `false` for a pairing QR code on the page, or none. */
const QR_CODE_EVENT = 'fixture-qr-code'

export const recipes = page(
  () => (
    <>
      <EphemeralVmsPane />
      <Toaster />
    </>
  ),
  () =>
    stubApi('ephemeralVm', {
      listRecipeCatalog: async () => [
        {
          repoId: 'website',
          repoName: 'website',
          repoPath: '/home/fixture/website',
          recipes: [
            { id: 'dev', name: 'Dev box', create: './create.sh' },
            { id: 'gpu', name: 'GPU box', create: './create-gpu.sh' }
          ],
          diagnostics: []
        }
      ],
      listCredentialEnvNames: async () => []
    })
)

/** The paired phones as the Mobile page wires them: read once a visit, and again on the push. */
function PairedPhones(): React.JSX.Element {
  const paired = useMobilePanePairedDevices()
  const { devicesLoaded, loadDevices } = paired
  useEffect(() => {
    if (!devicesLoaded) {
      void loadDevices()
    }
  }, [devicesLoaded, loadDevices])
  // With a QR code on the page, the empty sentence says to scan it.
  const [hasQrCode, setHasQrCode] = useState(false)
  useEffect(() => {
    const onQrCode = (event: Event): void => {
      if (event instanceof CustomEvent) {
        setHasQrCode(event.detail === true)
      }
    }
    window.addEventListener(QR_CODE_EVENT, onQrCode)
    return () => window.removeEventListener(QR_CODE_EVENT, onQrCode)
  }, [])
  return (
    <MobilePairedDevicesSection
      devices={paired.devices}
      loading={!devicesLoaded && !paired.devicesLoadError}
      loadError={paired.devicesLoadError}
      retrying={paired.retryingDevices}
      onRetry={paired.retryLoadDevices}
      hasQrCode={hasQrCode}
      onRevokeDevice={(deviceId) => void paired.revokeDevice(deviceId)}
    />
  )
}

function stubPhones(names: readonly string[]): void {
  stubApi('mobile', {
    listDevices: async () => ({
      devices: names.map((name, index) => ({
        deviceId: `phone-${index + 1}`,
        name,
        pairedAt: FIXTURE_TIME,
        lastSeenAt: 0
      }))
    }),
    onDevicesChanged: (listener: () => void) => {
      window.addEventListener(DEVICES_CHANGED_EVENT, listener)
      return () => window.removeEventListener(DEVICES_CHANGED_EVENT, listener)
    }
  })
}

const pairedPhonesPage = (names: readonly string[]) =>
  page(
    () => (
      <>
        <PairedPhones />
        <Toaster />
      </>
    ),
    () => stubPhones(names)
  )

export const phones = pairedPhonesPage(['Test phone'])
export const noPhones = pairedPhonesPage([])

/** No phones paired, in one of the languages whose failed line is longest beside Try again. */
const noPhonesIn = (uiLanguage: UiLanguage): typeof noPhones => ({
  ...noPhones,
  setup: () => {
    noPhones.setup?.()
    useAppStore.setState(({ settings }) => ({ settings: settings && { ...settings, uiLanguage } }))
  },
  interact: async () => {
    await i18n.changeLanguage(await loadRendererUiLanguage(uiLanguage))
  }
})

export const noPhonesRussian = noPhonesIn('ru')
export const noPhonesGerman = noPhonesIn('de')
export const noPhonesPortuguese = noPhonesIn('pt')
