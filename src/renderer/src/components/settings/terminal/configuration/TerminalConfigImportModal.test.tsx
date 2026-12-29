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

/** A promise held until the test settles it. */
function held<T>() {
  let resolve: (value: T) => void = () => undefined
  let reject: (error: Error) => void = () => undefined
  const promise = new Promise<T>((settle, fail) => {
    resolve = settle
    reject = fail
  })
  return { promise, resolve, reject }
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
  it('chooses a failed config file again with its own button, held while its picker is open', async () => {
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
    await press('Choose config file')
    expect(screen.getByText('Couldn’t import settings')).toBeTruthy()
    // Choose config file stays where it was as the one way to try again.
    const choose = screen.getByRole('button', { name: 'Choose config file' })
    expect(choose.closest('.invisible')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()

    await press('Choose config file')
    // The picker is open: pressing it again can't open a second one.
    expect(choose).toHaveProperty('disabled', true)
    expect(preview.mock.calls.map(([source]) => source.kind)).toEqual([
      'auto',
      'chooseFile',
      'chooseFile'
    ])

    await act(async () =>
      answer({ found: true, diff: { terminalFontSize: 14 }, unsupportedKeys: [] })
    )
    expect(screen.getByText('Settings to update')).toBeTruthy()
  })

  it('says to choose a refused config file again, with no Try again beside it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const preview = vi
      .fn()
      .mockResolvedValueOnce({ found: false, diff: {}, unsupportedKeys: [] })
      .mockRejectedValueOnce(new Error('service busy'))
    vi.stubGlobal('api', { settings: { previewGhosttyImport: preview } })
    render(<Harness />)

    await press('Import Ghostty')
    await press('Choose config file')
    expect(screen.getByText('Couldn’t import settings')).toBeTruthy()
    expect(screen.getByText('Nothing was lost. Choose the file again.')).toBeTruthy()
    expect(screen.queryByText('Nothing was lost; try again in a moment.')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('holds back a refused file’s words while the next choice is picked, and says them again after', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const picks = [
      held<TerminalConfigImportPreview>(),
      held<TerminalConfigImportPreview>(),
      held<TerminalConfigImportPreview>()
    ]
    const preview = vi
      .fn()
      .mockResolvedValueOnce({ found: false, diff: {}, unsupportedKeys: [] })
      .mockRejectedValueOnce(new Error('service busy'))
      .mockImplementationOnce(() => picks[0].promise)
      .mockImplementationOnce(() => picks[1].promise)
      .mockImplementationOnce(() => picks[2].promise)
    vi.stubGlobal('api', { settings: { previewGhosttyImport: preview } })
    render(<Harness />)
    const again = 'Nothing was lost. Choose the file again.'
    const said = (): { again: boolean; loading: boolean; held: boolean } => ({
      again: screen.queryByText(again) !== null,
      loading: screen.queryByText('Loading preview…') !== null,
      held: screen.getByRole('button', { name: 'Choose config file' }).hasAttribute('disabled')
    })

    await press('Import Ghostty')
    await press('Choose config file')
    expect(said()).toEqual({ again: true, loading: false, held: false })

    // While the next file is picked and read, the button is held and the words that point at it give
    // way to the loading line.
    await press('Choose config file')
    expect(said()).toEqual({ again: false, loading: true, held: true })
    // The picker is dismissed: the failure is said again as it was.
    await act(async () =>
      picks[0].resolve({ canceled: true, found: false, diff: {}, unsupportedKeys: [] })
    )
    expect(said()).toEqual({ again: true, loading: false, held: false })

    await press('Choose config file')
    expect(said()).toEqual({ again: false, loading: true, held: true })
    // Refused again: said again, with the button to choose once more.
    await act(async () => picks[1].reject(new Error('service busy')))
    expect(said()).toEqual({ again: true, loading: false, held: false })

    await press('Choose config file')
    expect(said()).toEqual({ again: false, loading: true, held: true })
    await act(async () =>
      picks[2].resolve({ found: true, diff: { terminalFontSize: 14 }, unsupportedKeys: [] })
    )
    expect(said()).toEqual({ again: false, loading: false, held: false })
    expect(screen.getByText('Settings to update')).toBeTruthy()
  })

  it('offers Try again when the search for the config fails, which searches again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const preview = vi
      .fn()
      .mockRejectedValueOnce(new Error('service busy'))
      .mockResolvedValueOnce({ found: true, diff: { terminalFontSize: 14 }, unsupportedKeys: [] })
    vi.stubGlobal('api', { settings: { previewGhosttyImport: preview } })
    render(<Harness />)

    await press('Import Ghostty')
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1)
    // The search is tried again in a moment, so its card still says so.
    expect(screen.getByText('Nothing was lost; try again in a moment.')).toBeTruthy()
    await press('Try again')
    expect(preview.mock.calls.map(([source]) => source.kind)).toEqual(['auto', 'auto'])
    expect(screen.getByText('Settings to update')).toBeTruthy()
  })
})
