// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../../shared/knotport-profiles/constants'
import type {
  WarpThemeImportPreview,
  WarpThemeImportSource
} from '../../../../../../shared/terminal-themes/terminal-custom-themes'
import { useTerminalConfigImport } from '../configuration/useTerminalConfigImport'
import { useWarpThemeImport } from './useWarpThemeImport'

const theme: WarpThemeImportPreview['themes'][number] = {
  id: 'warp-dusk',
  name: 'Dusk',
  source: 'warp',
  mode: 'dark',
  terminal: { background: '#1d1b22', foreground: '#e8e4ef' },
  importedAt: '2026-12-20T09:30:00.000Z',
  selectionValue: 'custom:warp-dusk'
}

const found: WarpThemeImportPreview = { found: true, themes: [theme], skippedFiles: [] }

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

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('useWarpThemeImport', () => {
  it('tries a failed folder again by opening the folder picker again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const preview = stubPreview(new Error('EACCES /home/fixture/themes'), found)
    const { result } = renderHook(() => useWarpThemeImport(vi.fn(), getDefaultSettings('/home')))

    await act(() => result.current.handlePreviewSource({ kind: 'chooseFolder' }))
    expect(result.current.preview?.error).toBeTruthy()
    await act(() => result.current.handleRetryPreview())

    expect(preview.mock.calls.map(([source]) => source.kind)).toEqual([
      'chooseFolder',
      'chooseFolder'
    ])
    expect(result.current.preview?.themes).toHaveLength(1)
  })

  it('keeps the themes and selection a source gave when reading it again fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    stubPreview(found, new Error('service busy'))
    const { result } = renderHook(() => useWarpThemeImport(vi.fn(), getDefaultSettings('/home')))

    await act(() => result.current.handleClick())
    expect(result.current.selectedThemeIds.has('warp-dusk')).toBe(true)
    await act(() => result.current.handleRetryPreview())

    expect(result.current.previewFailed).toBe(true)
    expect(result.current.preview?.themes).toHaveLength(1)
    expect(result.current.selectedThemeIds.has('warp-dusk')).toBe(true)
  })

  it('drops a chosen file’s themes when the next choice fails, so they can’t be imported as the new one', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    stubPreview(found, new Error('EACCES /home/fixture/other.yaml'))
    const update = vi.fn()
    const { result } = renderHook(() => useWarpThemeImport(update, getDefaultSettings('/home')))

    await act(() => result.current.handleImportYamlClick())
    expect(result.current.selectedThemeIds.has('warp-dusk')).toBe(true)
    await act(() => result.current.handlePreviewSource({ kind: 'chooseFile' }))

    expect(result.current.previewFailed).toBe(false)
    expect(result.current.preview?.found).toBe(false)
    expect(result.current.preview?.themes).toEqual([])
    expect(result.current.selectedThemeIds.size).toBe(0)
    expect(result.current.retrySource).toBe('chooseFile')
    await act(() => result.current.handleApply())
    expect(update).not.toHaveBeenCalled()
  })

  it('says a failed import in plain words and logs why', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    stubPreview(found)
    const cause = new Error('EROFS: read-only file system, open /home/fixture/settings.json')
    const update = vi.fn(async () => {
      throw cause
    })
    const { result } = renderHook(() => useWarpThemeImport(update, getDefaultSettings('/home')))

    await act(() => result.current.handleClick())
    await act(() => result.current.handleApply())

    expect(result.current.applyError).toBe('Failed to import themes')
    expect(logged).toHaveBeenCalledWith('[terminal-themes] Warp theme import failed', cause)
  })
})

describe('useTerminalConfigImport', () => {
  it('tries a failed chosen file again by opening the file picker again', async () => {
    const preview = vi
      .fn()
      .mockRejectedValueOnce(new Error('ENOENT /home/fixture/ghostty/config'))
      .mockResolvedValueOnce({ found: true, diff: { terminalFontSize: 14 }, unsupportedKeys: [] })
    vi.stubGlobal('api', { settings: { previewGhosttyImport: preview } })
    const { result } = renderHook(() =>
      useTerminalConfigImport(vi.fn(), getDefaultSettings('/home'))
    )

    await act(() => result.current.handleChooseFile())
    expect(result.current.preview?.error).toBeTruthy()
    await act(async () => result.current.handleRetryPreview?.())

    expect(preview.mock.calls.map(([source]) => source.kind)).toEqual(['chooseFile', 'chooseFile'])
    expect(result.current.preview?.found).toBe(true)
  })
})
