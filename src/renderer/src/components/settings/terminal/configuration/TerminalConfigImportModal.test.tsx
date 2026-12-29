// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../../shared/knotport-profiles/constants'
import type { TerminalConfigImportPreview } from '../../../../../../shared/terminal/appearance/terminal-config-import-preview'
import { TerminalConfigImportModal } from './TerminalConfigImportModal'
import { useTerminalConfigImport } from './useTerminalConfigImport'

function Harness(): React.JSX.Element {
  const config = useTerminalConfigImport(vi.fn(), getDefaultSettings('/home'))
  return (
    <>
      <button type="button" onClick={() => void config.handleClick('ghostty')}>
        Import Ghostty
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

async function press(name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }))
  })
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('TerminalConfigImportModal', () => {
  it('offers one way to choose a failed config file again, held while its picker is open', async () => {
    let answer: (preview: TerminalConfigImportPreview) => void = () => undefined
    const preview = vi
      .fn()
      .mockResolvedValueOnce({ found: false, diff: {}, unsupportedKeys: [] })
      .mockRejectedValueOnce(new Error('ENOENT /home/fixture/ghostty/config'))
      .mockImplementationOnce(
        () =>
          new Promise<TerminalConfigImportPreview>((resolve) => {
            answer = resolve
          })
      )
    vi.stubGlobal('api', { settings: { previewGhosttyImport: preview } })
    render(<Harness />)

    await press('Import Ghostty')
    expect(
      screen.getByRole('button', { name: 'Choose config file' }).closest('.invisible')
    ).toBeNull()
    await press('Choose config file')

    // Try again reopens the file picker, so Choose config file keeps its place unseen.
    expect(
      screen.getByRole('button', { name: 'Choose config file' }).closest('.invisible')
    ).not.toBeNull()
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1)

    await press('Try again')
    // The picker is open: pressing Try again again can't open a second one.
    expect(screen.getByRole('button', { name: 'Try again' })).toHaveProperty('disabled', true)
    expect(preview.mock.calls.map(([source]) => source.kind)).toEqual([
      'auto',
      'chooseFile',
      'chooseFile'
    ])

    await act(async () =>
      answer({ found: true, diff: { terminalFontSize: 14 }, unsupportedKeys: [] })
    )
    expect(
      screen.getByRole('button', { name: 'Choose config file' }).closest('.invisible')
    ).toBeNull()
  })
})
