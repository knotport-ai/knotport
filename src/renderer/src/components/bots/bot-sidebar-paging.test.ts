// @vitest-environment happy-dom
import { act, renderHook, cleanup } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { useBotSidebarPaging, pruneBotSidebarPaging } from './bot-sidebar-paging'

afterEach(() => {
  cleanup()
  localStorage.clear()
  pruneBotSidebarPaging(new Set())
})
it('restores expansion after memory is pruned and isolates viewer, host and bot', () => {
  const create = () =>
    renderHook(({ viewer, key }) => useBotSidebarPaging(key, viewer), {
      initialProps: { viewer: 'one', key: 'local/b' }
    })
  const first = create()
  act(() => first.result.current.toggleOlderChats())
  first.unmount()
  pruneBotSidebarPaging(new Set())
  const second = create()
  expect(second.result.current.showOlderChats).toBe(true)
  for (const [viewer, key] of [
    ['two', 'local/b'],
    ['one', 'local/c'],
    ['one', 'remote/b']
  ]) {
    second.rerender({ viewer, key })
    expect(second.result.current.showOlderChats).toBe(false)
  }
  second.rerender({ viewer: 'one', key: 'local/b' })
  act(() => second.result.current.toggleOlderChats())
  second.unmount()
  expect(create().result.current.showOlderChats).toBe(false)
})
