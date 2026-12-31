import { defineFixture } from '../../component-fixtures/component-fixture'
import { AgentLaunchSetupPanel } from './AgentLaunchSetupPanel'
import { CURSOR_SESSION_OPTION_CATALOG } from '../../../../shared/agent-session/options/catalog-providers/agent-session-option-catalog-gemini-cursor'
import type {
  AgentPickerDraft,
  AgentPickerEntry
} from '../../../../shared/agent-launch/picker/agent-launch-picker'

const model = (id: string) => ({ id, label: id, isDefault: false, efforts: [] })
const ENTRY: AgentPickerEntry = {
  agent: 'antigravity',
  label: 'Antigravity',
  rows: [{ kind: 'cli', agent: 'antigravity', chat: true }],
  surfaces: ['chat', 'terminal'],
  defaultSurface: 'chat',
  terminal: {},
  structured: {},
  catalog: { origin: 'probe', fetchedAt: 1, models: [model('gemini-4-neon'), model('gpt-oss')] },
  catalogRead: 'settled',
  ownerKey: 'fixture-keys'
}
const DRAFT: AgentPickerDraft = {
  agent: 'antigravity',
  surface: 'chat',
  choices: { model: 'gemini-4-neon' }
}

async function focusSearch(frame: HTMLElement): Promise<void> {
  frame.querySelector<HTMLInputElement>('[cmdk-input]')?.focus()
  await new Promise((resolve) => setTimeout(resolve, 250))
}

async function typeSearch(frame: HTMLElement): Promise<void> {
  const input = frame.querySelector<HTMLInputElement>('[cmdk-input]')
  if (!input) {
    return
  }
  input.focus()
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  set?.call(input, 'gem')
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await new Promise((resolve) => setTimeout(resolve, 250))
}

function panel(interact?: (frame: HTMLElement) => Promise<void>) {
  return defineFixture({
    width: 340,
    render: () => (
      <div className="rounded-md border bg-popover p-1 text-popover-foreground">
        <AgentLaunchSetupPanel
          entry={ENTRY}
          draft={DRAFT}
          getDraft={() => DRAFT}
          onDraftChange={() => {}}
          onUse={() => {}}
          composerMenu
          autoFocus={false}
        />
      </div>
    ),
    ...(interact ? { interact } : {})
  })
}

export const searchIdle = panel()
export const searchFocused = panel(focusSearch)
export const searchTyping = panel(typeSearch)

// The one agent whose launch options include a switch of their own, as a row under its models.
const THINKING_MODEL =
  CURSOR_SESSION_OPTION_CATALOG.models.find(({ options }) =>
    options.some((option) => option.id === 'thinking')
  )?.id ?? ''
const LONG_ENTRY: AgentPickerEntry = {
  ...ENTRY,
  agent: 'cursor',
  label: 'Cursor',
  rows: [{ kind: 'cli', agent: 'cursor', chat: true }],
  surfaces: ['terminal'],
  defaultSurface: 'terminal',
  catalog: {
    origin: 'probe',
    fetchedAt: 1,
    models: [THINKING_MODEL, ...Array.from({ length: 8 }, (_, index) => `model-${index + 2}`)].map(
      model
    )
  }
}
const LONG_DRAFT: AgentPickerDraft = {
  agent: 'cursor',
  surface: 'terminal',
  choices: { model: THINKING_MODEL }
}

/** The launch menu's card in less height than it wants: a long list with an option row under it. */
export const shortWithOptionRow = defineFixture({
  width: 440,
  render: () => (
    <div
      data-short-menu=""
      className="scrollbar-sleek flex h-120 flex-col overflow-y-auto bg-popover text-popover-foreground"
    >
      <AgentLaunchSetupPanel
        entry={LONG_ENTRY}
        draft={LONG_DRAFT}
        getDraft={() => LONG_DRAFT}
        onDraftChange={() => {}}
        onUse={() => {}}
        autoFocus={false}
      />
    </div>
  )
})
