// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { resolveZoomTarget } from './resolve-zoom-target'

describe('resolveZoomTarget', () => {
  it('routes zoom to chat when focus is inside a People 1:1 DM or Group chat root', () => {
    const root = document.createElement('div')
    root.setAttribute('data-native-chat-root', 'true')
    const input = document.createElement('textarea')
    root.appendChild(input)

    expect(
      resolveZoomTarget({
        activeView: 'contact-chat',
        activeTabType: 'terminal',
        activeElement: input
      })
    ).toBe('chat')

    expect(
      resolveZoomTarget({
        activeView: 'group-chat',
        activeTabType: 'terminal',
        activeElement: input
      })
    ).toBe('chat')
  })

  it('falls back to ui zoom when focus leaves the chat root in People DM or Group chat', () => {
    const outside = document.createElement('button')

    expect(
      resolveZoomTarget({
        activeView: 'contact-chat',
        activeTabType: 'terminal',
        activeElement: outside
      })
    ).toBe('ui')

    expect(
      resolveZoomTarget({
        activeView: 'group-chat',
        activeTabType: 'terminal',
        activeElement: outside
      })
    ).toBe('ui')
  })
})
