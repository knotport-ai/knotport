// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../../shared/knotport-profiles/constants'
import type {
  WarpThemeImportPreview,
  WarpThemeImportSource
} from '../../../../../../shared/terminal-themes/terminal-custom-themes'
import { useWarpThemeImport } from './useWarpThemeImport'
import { WarpThemeImportModal } from './WarpThemeImportModal'

const found: WarpThemeImportPreview = {
  found: true,
  themes: [
    {
      id: 'warp-dusk',
      name: 'Dusk',
      source: 'warp',
      mode: 'dark',
      terminal: { background: '#1d1b22', foreground: '#e8e4ef' },
      importedAt: '2026-12-20T09:30:00.000Z',
      selectionValue: 'custom:warp-dusk'
    }
  ],
  skippedFiles: [],
  sourceLabel: 'dusk.yaml'
}

function stubPreview(...answers: (WarpThemeImportPreview | Error)[]) {
  const preview = vi.fn(async (_source: WarpThemeImportSource) => {
    const answer = answers.shift()
    if (!answer || answer instanceof Error) {
      throw answer ?? new Error('no answer left')
    }
    return answer
  })
  vi.stubGlobal('api', { settings: { previewWarpThemeImport: preview } })
  return preview
}

function Harness(): React.JSX.Element {
  const warp = useWarpThemeImport(vi.fn(), getDefaultSettings('/home'))
  return (
    <>
      <button type="button" onClick={() => void warp.handleImportYamlClick()}>
        Import YAML
      </button>
      <button type="button" onClick={() => void warp.handleClick()}>
        Import from Warp
      </button>
      <WarpThemeImportModal {...warp} />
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

describe('WarpThemeImportModal', () => {
  it('shows only the failure after a second chosen file fails, with import off', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    stubPreview(found, new Error('service busy'))
    render(<Harness />)

    await press('Import YAML')
    expect(screen.getByRole('button', { name: /Dusk/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Import 1 Theme' })).toHaveProperty('disabled', false)
    await press('Choose file')

    expect(screen.queryByRole('button', { name: /Dusk/ })).toBeNull()
    expect(screen.getByText('Couldn’t load Warp themes')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Import themes' })).toHaveProperty('disabled', true)
  })

  it('chooses a failed file or folder again with its own button, which the card leaves to it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const preview = stubPreview(new Error('service busy'), new Error('service busy'), found)
    render(<Harness />)

    await press('Import YAML')
    expect(screen.getByText('Couldn’t load Warp themes')).toBeTruthy()
    // Both ways to choose stay where they were, and no Try again stands beside them: the card says to
    // choose the file again rather than to try again in a moment.
    expect(screen.getByRole('button', { name: 'Choose file' }).closest('.invisible')).toBeNull()
    expect(screen.getByRole('button', { name: 'Choose folder' }).closest('.invisible')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    expect(screen.getByText('Nothing was lost. Choose the file again.')).toBeTruthy()
    expect(screen.queryByText('Nothing was lost; try again in a moment.')).toBeNull()

    await press('Choose folder')
    expect(screen.getByText('Couldn’t load Warp themes')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    expect(screen.getByText('Nothing was lost. Choose the folder again.')).toBeTruthy()
    expect(screen.queryByText('Nothing was lost. Choose the file again.')).toBeNull()

    await press('Choose folder')
    expect(preview.mock.calls.map(([source]) => source.kind)).toEqual([
      'chooseFile',
      'chooseFolder',
      'chooseFolder'
    ])
    expect(screen.getByRole('button', { name: /Dusk/ })).toBeTruthy()
  })

  it('holds back a refused file’s words while the next choice is picked, and says them again after', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const picks = [
      held<WarpThemeImportPreview>(),
      held<WarpThemeImportPreview>(),
      held<WarpThemeImportPreview>()
    ]
    const answers: (() => Promise<WarpThemeImportPreview>)[] = [
      () => Promise.reject(new Error('service busy')),
      () => picks[0].promise,
      () => picks[1].promise,
      () => picks[2].promise
    ]
    vi.stubGlobal('api', {
      settings: {
        previewWarpThemeImport: vi.fn(async (_source: WarpThemeImportSource) => {
          const answer = answers.shift()
          if (!answer) {
            throw new Error('no answer left')
          }
          return answer()
        })
      }
    })
    render(<Harness />)
    const again = 'Nothing was lost. Choose the file again.'
    const said = (): { again: boolean; loading: boolean; held: boolean } => ({
      again: screen.queryByText(again) !== null,
      loading: screen.queryByText('Loading Warp themes...') !== null,
      held: screen.getByRole('button', { name: 'Choose file' }).hasAttribute('disabled')
    })

    await press('Import YAML')
    expect(said()).toEqual({ again: true, loading: false, held: false })

    // While the next file is picked and read, the buttons are held and the loading line takes the
    // failure's place.
    await press('Choose file')
    expect(said()).toEqual({ again: false, loading: true, held: true })
    // The picker is dismissed: the failure is said again as it was.
    await act(async () =>
      picks[0].resolve({ canceled: true, found: false, themes: [], skippedFiles: [] })
    )
    expect(said()).toEqual({ again: true, loading: false, held: false })

    await press('Choose file')
    expect(said()).toEqual({ again: false, loading: true, held: true })
    // Refused again: said again, with the button to choose once more.
    await act(async () => picks[1].reject(new Error('service busy')))
    expect(said()).toEqual({ again: true, loading: false, held: false })

    await press('Choose file')
    expect(said()).toEqual({ again: false, loading: true, held: true })
    await act(async () => picks[2].resolve(found))
    expect(said()).toEqual({ again: false, loading: false, held: false })
    expect(screen.getByRole('button', { name: /Dusk/ })).toBeTruthy()
  })

  it('offers Try again when the search for Warp themes fails, which searches again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const preview = stubPreview(new Error('service busy'), found)
    render(<Harness />)

    await press('Import from Warp')
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1)
    expect(screen.getByText('Nothing was lost; try again in a moment.')).toBeTruthy()
    await press('Try again')
    expect(preview.mock.calls.map(([source]) => source.kind)).toEqual(['auto', 'auto'])
    expect(screen.getByRole('button', { name: /Dusk/ })).toBeTruthy()
  })
})
