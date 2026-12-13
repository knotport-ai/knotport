// @vitest-environment happy-dom
import React, { Suspense } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { RecoverableRenderErrorBoundary } from './RecoverableRenderErrorBoundary'

describe('RecoverableRenderErrorBoundary chunk error containment and recovery', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.sessionStorage.clear()
    delete (window as { api?: unknown }).api
  })

  it('records boundary_contained_chunk_error breadcrumb and recovers a failed lazyWithRetry chunk on Retry', async () => {
    const recordBreadcrumb = vi.fn()
    const recordRendererError = vi.fn()
    ;(window as unknown as { api: unknown }).api = {
      crashReports: { recordBreadcrumb, recordRendererError }
    }
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    let shouldFail = true
    let mountCount = 0
    function RecoveredPanel(): React.JSX.Element {
      React.useEffect(() => {
        mountCount += 1
      }, [])
      return <div>Recovered surface content</div>
    }

    const factory = vi.fn(async () => {
      if (shouldFail) {
        throw new TypeError('Failed to fetch dynamically imported module: /assets/panel.js')
      }
      return { default: RecoveredPanel }
    })

    const LazyPanel = lazyWithRetry(factory, {
      retries: 1,
      baseDelayMs: 0,
      reloadKey: 'test-panel',
      canRecover: () => false
    })

    render(
      <RecoverableRenderErrorBoundary boundaryId="panel.test" surface="terminal-workbench">
        <Suspense fallback={<div>Loading panel...</div>}>
          <LazyPanel />
        </Suspense>
      </RecoverableRenderErrorBoundary>
    )

    const retryButton = await screen.findByRole('button', { name: 'Retry' })
    expect(factory).toHaveBeenCalledTimes(2)
    expect(recordRendererError).not.toHaveBeenCalled()
    expect(recordBreadcrumb).toHaveBeenCalledWith({
      name: 'boundary_contained_chunk_error',
      data: {
        boundaryId: 'panel.test',
        surface: 'terminal-workbench',
        reloadKey: 'test-panel',
        causeMessage: 'Failed to fetch dynamically imported module: /assets/panel.js'
      }
    })

    // Chunk becomes available; clicking Retry must clear React.lazy's cached rejection and remount.
    shouldFail = false
    fireEvent.click(retryButton)

    await waitFor(() => {
      expect(screen.getByText('Recovered surface content')).toBeTruthy()
    })
    expect(factory).toHaveBeenCalledTimes(3)
    expect(mountCount).toBe(1)
  })

  it('recovers a failed lazyWithRetry chunk when resetKey changes', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    let shouldFail = true
    const factory = vi.fn(async () => {
      if (shouldFail) {
        throw new TypeError('Failed to fetch dynamically imported module: /assets/tab.js')
      }
      return { default: () => <div>Recovered after resetKey</div> }
    })

    const LazyTab = lazyWithRetry(factory, {
      retries: 0,
      baseDelayMs: 0,
      reloadKey: 'test-tab',
      canRecover: () => false
    })

    const { rerender } = render(
      <RecoverableRenderErrorBoundary
        boundaryId="tab.test"
        surface="terminal-workbench"
        resetKey="tab-a"
      >
        <Suspense fallback={<div>Loading...</div>}>
          <LazyTab />
        </Suspense>
      </RecoverableRenderErrorBoundary>
    )

    await screen.findByRole('button', { name: 'Retry' })
    expect(factory).toHaveBeenCalledTimes(1)

    shouldFail = false
    rerender(
      <RecoverableRenderErrorBoundary
        boundaryId="tab.test"
        surface="terminal-workbench"
        resetKey="tab-b"
      >
        <Suspense fallback={<div>Loading...</div>}>
          <LazyTab />
        </Suspense>
      </RecoverableRenderErrorBoundary>
    )

    await waitFor(() => {
      expect(screen.getByText('Recovered after resetKey')).toBeTruthy()
    })
    expect(factory).toHaveBeenCalledTimes(2)
  })
})
