// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { resetLocalImageCacheState } from '@/components/editor/document-images/local-image-src-cache'
import { readLocalImagePreview } from '@/components/editor/document-images/local-image-src-reader'
import { NativeChatMarkdownImage } from './NativeChatMarkdownImage'
import { NativeChatMarkdownImageOwnerContext } from './native-chat-markdown-image-owner'

vi.mock('@/components/editor/document-images/local-image-src-reader', () => ({
  readLocalImagePreview: vi.fn()
}))
vi.mock('@/diagnostics/crash-reporting/crash-breadcrumb-recorder', () => ({
  recordRendererCrashBreadcrumb: vi.fn()
}))

beforeEach(() => {
  // No observer: every picture counts as near the viewport.
  vi.stubGlobal('IntersectionObserver', undefined)
  vi.mocked(readLocalImagePreview).mockResolvedValue({
    content: 'AAAA',
    isBinary: true,
    mimeType: 'image/png'
  })
})

afterEach(() => {
  cleanup()
  resetLocalImageCacheState()
  vi.unstubAllGlobals()
})

const picture = (): HTMLImageElement => document.querySelector('img')!

async function show(executionHostId: 'local' | `ssh:${string}`): Promise<() => void> {
  let unmount = (): void => {}
  await act(async () => {
    unmount = render(
      <NativeChatMarkdownImageOwnerContext
        value={{
          fileLinkContext: {
            worktreeId: 'w',
            worktreePath: '/w',
            runtimeEnvironmentId: null,
            sourceTabId: 'tab'
          },
          runtimeContext: {
            target: { kind: 'local' },
            worktreeId: 'w',
            worktreePath: '/w',
            expectedExecutionHostId: executionHostId
          },
          isVisible: true,
          sessionId: 'session'
        }}
      >
        <NativeChatMarkdownImage src="/w/shot.png" alt="Shot" />
      </NativeChatMarkdownImageOwnerContext>
    ).unmount
  })
  return unmount
}

it("does not draw one host's picture at the size of another host's file", async () => {
  const close = await show('local')
  Object.defineProperties(picture(), {
    naturalWidth: { configurable: true, value: 200 },
    naturalHeight: { configurable: true, value: 100 }
  })
  fireEvent.load(picture())
  expect(picture().style.width).toBe('200px')
  close()

  const closeOther = await show('ssh:studio')
  expect(picture().style.width).toBe('')
  closeOther()

  await show('local')
  expect(picture().style.width).toBe('200px')
})
