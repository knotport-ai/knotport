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
      <WarpThemeImportModal {...warp} />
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

  it('offers one way to choose a failed file or folder again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const preview = stubPreview(
      new Error('EACCES /home/fixture/dusk.yaml'),
      new Error('EACCES /home/fixture/themes'),
      found
    )
    render(<Harness />)

    await press('Import YAML')
    // Try again reopens the file picker, so Choose file keeps its place unseen.
    expect(screen.getByRole('button', { name: 'Choose file' }).closest('.invisible')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Choose folder' }).closest('.invisible')).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1)

    await press('Choose folder')
    expect(
      screen.getByRole('button', { name: 'Choose folder' }).closest('.invisible')
    ).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Choose file' }).closest('.invisible')).toBeNull()

    await press('Try again')
    expect(preview.mock.calls.map(([source]) => source.kind)).toEqual([
      'chooseFile',
      'chooseFolder',
      'chooseFolder'
    ])
    expect(screen.getByRole('button', { name: 'Choose folder' }).closest('.invisible')).toBeNull()
  })
})
