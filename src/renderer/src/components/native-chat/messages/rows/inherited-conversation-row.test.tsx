// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  CONTEXT_FOOTER,
  EMPTY_CONTEXT
} from '../../../../../../shared/conversations/inherited-context'
import { clearNativeChatComposerDraftsForTests } from '../../drafts/native-chat-draft-reset'
import { hydrateNativeChatComposerDrafts } from '../../drafts/native-chat-composer-draft-load'
import { readNativeChatComposerDraft } from '../../drafts/native-chat-composer-draft-store'
import {
  createMemoryNativeChatComposerDraftStorage,
  setNativeChatComposerDraftStorageForTests
} from '../../drafts/native-chat-composer-draft-storage'
import { MessageRow } from './NativeChatMessageRow'

afterEach(cleanup)

const header = 'Inherited context from People DM with Lee:'
const context = [
  header,
  '',
  '```text',
  'Lee: Check this snippet',
  '```ts',
  'const a = 1',
  '```',
  '```',
  '',
  CONTEXT_FOOTER
].join('\n')

function renderRow(text: string) {
  return render(
    <MessageRow
      message={{
        id: 'sent',
        role: 'user',
        blocks: [{ type: 'text', text }],
        source: 'transcript',
        timestamp: 1
      }}
      expandSignal={false}
      onScrollMessageToTop={() => {}}
    />,
    { wrapper: TooltipProvider }
  ).container
}

it.each([
  context,
  `${header}\n${EMPTY_CONTEXT}`,
  'Inherited context from Group "Review".',
  'Inherited context from Group "Review":\n```text\nLee: Hello\n```'
])('shows only the request after a legacy prefix %#', (prefix) => {
  const row = renderRow(`${prefix}\n\nCheck the release date.`)
  expect(row.textContent).toContain('Check the release date.')
  expect(row.textContent).not.toContain('Inherited context')
  expect(row.textContent).not.toContain('Lee')
  expect(row.querySelector('pre')).toBeNull()
})

it('omits a context-only turn and keeps ordinary words mentioning the header', () => {
  expect(renderRow(context).querySelector('[data-native-chat-message-id]')).toBeNull()
  expect(renderRow(`Explain ${header}`).textContent).toContain(header)
})

it('restores only the typed words from a persisted launch draft and discards the old editor document', async () => {
  clearNativeChatComposerDraftsForTests()
  const storage = createMemoryNativeChatComposerDraftStorage()
  const scope = 'agent-session:review'
  storage.drafts.set(scope, {
    text: `${context}\n\nWhat changed?`,
    document: { type: 'doc', content: [{ type: 'text', text: context }] },
    images: [],
    savedAt: 1
  })
  setNativeChatComposerDraftStorageForTests(storage)
  try {
    await hydrateNativeChatComposerDrafts()
    const draft = readNativeChatComposerDraft(scope)
    expect(draft.text).toBe('What changed?')
    expect(draft.document).toBeUndefined()
  } finally {
    clearNativeChatComposerDraftsForTests()
  }
})
