// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { useStreamingTextEffect } from './use-streaming-text-effect'

const reader = vi.hoisted((): { reduced: boolean; appearance?: unknown } => ({ reduced: false }))

vi.mock('@/hooks/theme/usePrefersReducedMotion', () => ({
  usePrefersReducedMotion: () => reader.reduced
}))
vi.mock('@/store/index', () => ({
  useAppStore: (select: (state: unknown) => unknown) =>
    select({ settings: { nativeChatAppearance: reader.appearance } })
}))

const effect = () => renderHook(() => useStreamingTextEffect()).result.current

it('is the soft edge unless the reader chose another, and nothing with reduced motion', () => {
  expect(effect()).toBe('soft-edge')
  reader.appearance = { streamingText: 'blur-in' }
  expect(effect()).toBe('blur-in')
  reader.reduced = true
  expect(effect()).toBe('off')
})
