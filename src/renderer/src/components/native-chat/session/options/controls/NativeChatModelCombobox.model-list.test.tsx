// @vitest-environment happy-dom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { NativeChatModelCombobox } from './NativeChatModelCombobox'
import { nativeChatSessionOptionDescriptors } from '../../../../../../../shared/native-chat/input/session-options/native-chat-session-option-snapshot'
import { CLAUDE_SESSION_OPTION_CATALOG } from '../../../../../../../shared/agent-session/options/catalog-providers/agent-session-option-catalog-claude-codex'

afterEach(cleanup)

it("lists every model of a chat's host at once, newest first, with no fold", () => {
  const ids = [
    'claude-opus-5-6',
    'claude-sonnet-5-6',
    'claude-haiku-4-5',
    'claude-opus-4-8',
    'claude-sonnet-5',
    'claude-opus-5-5'
  ]
  const [descriptor] = nativeChatSessionOptionDescriptors({
    agent: 'claude',
    catalog: CLAUDE_SESSION_OPTION_CATALOG,
    models: ids.map((id) => ({ id, label: id, options: [] })),
    mode: 'live',
    modelLabel: 'Model',
    liveTransport: 'agent-session',
    model: { currentId: 'claude-opus-5-6', valueSource: 'reported', tracked: undefined },
    controls: [],
    values: {},
    modelIsCliDefault: false
  })
  if (descriptor.kind.type !== 'select') {
    throw new Error('expected a model list')
  }
  render(
    <NativeChatModelCombobox
      choices={descriptor.kind.choices}
      currentValue={descriptor.kind.currentValue}
      readOnly={false}
      readOnlyReason={null}
      busy={false}
      onSelect={() => {}}
    />
  )
  const shown = [...document.querySelectorAll('[cmdk-item]')].map((row) =>
    row.getAttribute('data-value')
  )
  expect(shown).toEqual([
    'claude-opus-5-6',
    'claude-sonnet-5-6',
    'claude-opus-5-5',
    'claude-sonnet-5',
    'claude-opus-4-8',
    'claude-haiku-4-5'
  ])
  expect(screen.queryByText(/More models/)).toBe(null)
})
