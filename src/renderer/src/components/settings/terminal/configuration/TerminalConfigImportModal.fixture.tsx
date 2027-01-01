import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { applyAddressLanguage } from '../../../../component-fixtures/fixture-address-language'
import { useAppStore } from '../../../../store'
import { TerminalConfigImportModal } from './TerminalConfigImportModal'
import { useTerminalConfigImport } from './useTerminalConfigImport'

function GhosttyImportFixture(): React.JSX.Element {
  const settings = useAppStore((state) => state.settings)
  const updateSettings = useAppStore((state) => state.updateSettings)
  const config = useTerminalConfigImport(updateSettings, settings)
  return (
    <>
      <button type="button" data-open-import onClick={() => void config.handleClick('ghostty')}>
        Import from Ghostty
      </button>
      <TerminalConfigImportModal
        format={config.format}
        open={config.open}
        onOpenChange={config.handleOpenChange}
        preview={config.preview}
        loading={config.loading}
        choosingFile={config.choosingFile}
        retrySource={config.retrySource}
        onApply={config.handleApply}
        onChooseFile={config.handleChooseFile}
        onRetryPreview={config.handleRetryPreview}
        applied={config.applied}
        applyError={config.applyError}
      />
    </>
  )
}

// The Ghostty import on a computer with no Ghostty config of its own, so a config file is chosen, in the
// language the address may name after the fixture's own (`&language=de`).
export const nothingFound = defineFixture({
  width: 840,
  setup: () => {
    window.api.settings.previewGhosttyImport = async () => ({
      found: false,
      diff: {},
      unsupportedKeys: []
    })
    applyAddressLanguage()
  },
  render: () => <GhosttyImportFixture />
})
