import { createElement } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, expect, it, vi } from 'vitest'
import { MobileNativeChatComposerField } from './MobileNativeChatComposerField'

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: unknown) => styles },
  Text: 'Text',
  TextInput: 'TextInput',
  View: 'View'
}))
vi.mock('../../../../theme/themed-styles', () => ({
  themedStyleSheet: () => ({}),
  useThemedStyles: () => ({})
}))
vi.mock('./MobileNativeChatComposerFieldCopy', () => ({
  MobileNativeChatComposerFieldCopy: 'Copy'
}))

let tree: ReactTestRenderer
afterEach(() => {
  act(() => tree.unmount())
})

function mount() {
  const steerHead = vi.fn()
  const submit = vi.fn()
  const onChangeText = vi.fn()
  act(() => {
    tree = create(
      createElement(MobileNativeChatComposerField, {
        value: 'still writing',
        skillToken: null,
        onChangeText,
        onKeyboardSubmit: submit,
        onKeyboardSteerHead: steerHead
      })
    )
  })
  const input = tree.root.find((node) => String(node.type) === 'TextInput')
  const key = (type: 'onKeyDown' | 'onKeyUp', name: string, extra: object = {}) => {
    const preventDefault = vi.fn()
    act(() =>
      input.props[type]({
        nativeEvent: {
          key: name,
          code: name,
          metaKey: true,
          ctrlKey: false,
          shiftKey: true,
          altKey: false,
          ...extra
        },
        preventDefault
      })
    )
    return preventDefault.mock.calls.length > 0
  }
  return { input, key, steerHead, submit, onChangeText }
}

it('steers the first queued message once for a held Cmd+Shift+Enter, keeping the draft', () => {
  const { input, key, steerHead, submit, onChangeText } = mount()
  expect(key('onKeyDown', 'Enter')).toBe(true)
  expect(key('onKeyDown', 'Enter')).toBe(true)
  expect(steerHead).toHaveBeenCalledTimes(1)
  key('onKeyUp', 'Enter')
  key('onKeyDown', 'Enter')
  expect(steerHead).toHaveBeenCalledTimes(2)
  // A key-up the platform never reported must not swallow the next chord.
  key('onKeyDown', 'Shift')
  key('onKeyDown', 'Enter')
  expect(steerHead).toHaveBeenCalledTimes(3)
  expect(submit).not.toHaveBeenCalled()
  expect(onChangeText).not.toHaveBeenCalled()
  expect(input.props.value).toBe('still writing')
})

it('submits on Cmd+Enter and leaves every other key to the field', () => {
  const { key, steerHead, submit } = mount()
  expect(key('onKeyDown', 'Enter', { shiftKey: false })).toBe(true)
  expect(submit).toHaveBeenCalledTimes(1)
  key('onKeyUp', 'Enter')
  expect(key('onKeyDown', 'Enter', { metaKey: false })).toBe(false)
  expect(key('onKeyDown', 'Enter', { ctrlKey: true })).toBe(false)
  expect(key('onKeyDown', 'a')).toBe(false)
  expect(submit).toHaveBeenCalledTimes(1)
  expect(steerHead).not.toHaveBeenCalled()
})
