// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { SessionOptionDescriptor } from '../../../../../../../shared/native-chat/input/native-chat-session-options'
import { NativeChatSessionOptionRows } from './NativeChatSessionOptionRows'

afterEach(cleanup)

const base = { transport: 'agent-session', settable: true, valueSource: 'applied' } as const
const effort = (choices: string[]): SessionOptionDescriptor => ({
  ...base,
  id: 'effort',
  label: 'Effort',
  category: 'thought_level',
  kind: {
    type: 'select',
    currentValue: choices[0],
    choices: choices.map((value) => ({ value, label: value }))
  }
})
const FAST: SessionOptionDescriptor = {
  ...base,
  id: 'fastMode',
  label: 'Fast mode',
  kind: { type: 'boolean', currentValue: false }
}
const TIERS: SessionOptionDescriptor = {
  ...base,
  id: 'serviceTier',
  label: 'Speed',
  kind: {
    type: 'select',
    currentValue: 'default',
    choices: [
      { value: 'default', label: 'Standard' },
      { value: 'priority', label: 'Fast' },
      { value: 'flex', label: 'Flex' }
    ]
  }
}

it('hides completely (renders null) when options are empty or effort has <= 1 level', () => {
  for (const layout of ['inline', 'menu'] as const) {
    for (const options of [[], [effort(['low'])]]) {
      const { container } = render(
        <NativeChatSessionOptionRows
          options={options}
          shownReason={null}
          pendingIds={new Set()}
          divided
          layout={layout}
          onSet={() => {}}
          onAction={() => {}}
        />
      )
      expect(container.firstChild).toBeNull()
      cleanup()
    }
  }
})

it('renders segmented effort pills alongside Ultracode and speed chips when >= 2 levels exist', () => {
  for (const layout of ['inline', 'menu'] as const) {
    render(
      <NativeChatSessionOptionRows
        options={[effort(['low', 'medium', 'high', 'xhigh', 'max', 'ultracode']), FAST]}
        shownReason={null}
        pendingIds={new Set()}
        divided={false}
        layout={layout}
        onSet={() => {}}
        onAction={() => {}}
      />
    )
    expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual([
      'Low',
      'Med',
      'High',
      'XHigh',
      'Max'
    ])
    expect(screen.getByRole('button', { name: 'Ultracode' })).not.toBeNull()
    expect(screen.getByRole('button', { name: /Fast/ })).not.toBeNull()
    cleanup()

    render(
      <NativeChatSessionOptionRows
        options={[effort(['low', 'medium', 'high']), TIERS]}
        shownReason={null}
        pendingIds={new Set()}
        divided={false}
        layout={layout}
        onSet={() => {}}
        onAction={() => {}}
      />
    )
    expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual(['Low', 'Med', 'High'])
    expect(document.querySelector('[data-option-id="serviceTier"]')).not.toBeNull()
    cleanup()
  }
})

it("selects Default on a launch draft's sentinel stop and leaves unreported live effort unchecked", () => {
  const levels = (choices: string[]): SessionOptionDescriptor => {
    const descriptor = effort(choices)
    return descriptor.kind.type === 'select'
      ? {
          ...descriptor,
          valueSource: 'unknown',
          kind: { ...descriptor.kind, currentValue: undefined }
        }
      : descriptor
  }

  render(
    <NativeChatSessionOptionRows
      options={[levels(['__text_action_default__', 'low', 'high'])]}
      shownReason={null}
      pendingIds={new Set()}
      divided={false}
      layout="inline"
      onSet={() => {}}
      onAction={() => {}}
    />
  )
  expect(screen.getAllByRole('radio').map((r) => r.getAttribute('aria-checked'))).toEqual([
    'true',
    'false',
    'false'
  ])
  cleanup()

  render(
    <NativeChatSessionOptionRows
      options={[levels(['default', 'low', 'high'])]}
      shownReason={null}
      pendingIds={new Set()}
      divided={false}
      layout="inline"
      onSet={() => {}}
      onAction={() => {}}
    />
  )
  expect(
    screen.getAllByRole('radio').every((r) => r.getAttribute('aria-checked') === 'false')
  ).toBe(true)
})
