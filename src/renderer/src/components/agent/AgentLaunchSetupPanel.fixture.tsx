import { defineFixture } from '../../component-fixtures/component-fixture'
import { AgentLaunchSetupPanel } from './AgentLaunchSetupPanel'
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
