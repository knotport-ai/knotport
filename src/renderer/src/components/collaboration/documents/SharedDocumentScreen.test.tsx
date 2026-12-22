// @vitest-environment happy-dom
import { useEffect, useRef } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { CollaborationApi } from '../../../../../preload/api/collaboration/collaboration-bridge'
import type { DocumentEditorBinding, DocumentSelection } from './document-monaco-binding'
import { DocumentReplica } from './document-replica'
import {
  TEST_ACCOUNT,
  TEST_TARGET,
  TestDocumentService,
  TestDrafts,
  testDocument
} from './document-replica-test-service'
import type * as SuggestionBotsModule from './document-suggestion-bots'
import { rememberSuggestionBot, type SuggestionBot } from './document-suggestion-bots'
import { documentAnchor, reviseDocumentText } from './document-yjs'
import { SharedDocumentScreen } from './SharedDocumentScreen'

let mockBots: SuggestionBot[] = []
let capturedBinding: {
  onSelection: (next: DocumentSelection | null) => void
  text: DocumentReplica['markdown']
  undo: DocumentReplica['undo']
  inlineZoneNode: HTMLDivElement
  selectionWidgetNode: HTMLDivElement
} | null = null

function MockMonacoEditor({
  readOnly,
  bindModel
}: {
  readOnly: boolean
  bindModel?: (editor: unknown) => (() => void) | void
}) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!hostRef.current || !bindModel) {
      return
    }
    const cleanupFn = bindModel({ __host: hostRef.current })
    return () => {
      if (typeof cleanupFn === 'function') {
        cleanupFn()
      }
    }
  }, [bindModel])
  return (
    <div data-mock-monaco="" ref={hostRef}>
      <textarea aria-label="Editor" readOnly={readOnly} />
    </div>
  )
}

vi.mock('@/components/editor/monaco/MonacoEditor', () => ({
  default: MockMonacoEditor
}))

vi.mock('./document-monaco-binding', () => ({
  bindDocumentMonaco: ({
    editor,
    text,
    undo,
    onSelection
  }: {
    editor: { __host?: HTMLDivElement }
    text: DocumentReplica['markdown']
    undo: DocumentReplica['undo']
    onSelection: (selection: DocumentSelection | null) => void
  }): DocumentEditorBinding => {
    const inlineZoneNode = document.createElement('div')
    const selectionWidgetNode = document.createElement('div')
    editor.__host?.append(inlineZoneNode, selectionWidgetNode)
    capturedBinding = { onSelection, text, undo, inlineZoneNode, selectionWidgetNode }
    const pickParagraph = (): DocumentSelection | null => {
      const value = text.toString()
      const idx = value.indexOf('We will ship')
      if (idx === -1) {
        return null
      }
      const end = value.indexOf('\n', idx)
      const sliceEnd = end === -1 ? value.length : end
      return {
        anchor: documentAnchor(text, idx, sliceEnd),
        text: value.slice(idx, sliceEnd),
        startLine: 1,
        endLine: 1
      }
    }
    return {
      dispose: () => {
        inlineZoneNode.remove()
        selectionWidgetNode.remove()
      },
      showPresence: () => {},
      showMarks: () => {},
      reveal: () => {},
      selectCurrentParagraph: () => pickParagraph(),
      getParagraphEndLine: () => (pickParagraph() ? 1 : null),
      setInlineZone: () => {},
      setSelectionWidget: () => {},
      anchorEndLine: () => 1,
      inlineZoneNode,
      selectionWidgetNode
    }
  }
}))

vi.mock('@/lib/editor/monaco/monaco-setup', () => ({ monaco: {} }))
vi.mock('./document-people', () => ({
  useDocumentPersonFace: () => (seed: string) => ({ kind: 'generated', seed })
}))
vi.mock('./document-suggestion-bots', async (importOriginal) => {
  const actual = await importOriginal<typeof SuggestionBotsModule>()
  return {
    ...actual,
    useSuggestionBots: () => mockBots
  }
})

let service: TestDocumentService
let drafts: TestDrafts
let suggestMock: ReturnType<typeof vi.fn>
let cancelSuggestionMock: ReturnType<typeof vi.fn>

function bridge(): CollaborationApi {
  const page = async () => ({ ok: true, value: { items: [], nextCursor: null } })
  const present = async () => ({
    ok: true,
    value: {
      items: [
        {
          accountId: 'acct_test_2',
          sessionId: '00000000-0000-4000-8000-000000000010',
          displayName: 'Test Nora',
          cursor: null,
          expiresAt: '2026-01-01T00:00:00.000Z'
        }
      ]
    }
  })
  const documents = {
    ...service.api(drafts),
    comments: page,
    revisions: page,
    listPresence: present,
    publishPresence: present,
    suggest: suggestMock,
    cancelSuggestion: cancelSuggestionMock
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the screen reaches the service only through these doc operations.
  return { documents } as unknown as CollaborationApi
}

async function open(onClose = vi.fn(), onTitle = vi.fn()) {
  const api = bridge()
  const rendered = render(
    <TooltipProvider>
      <SharedDocumentScreen
        api={api}
        target={TEST_TARGET}
        account={TEST_ACCOUNT}
        onClose={onClose}
        onTitle={onTitle}
      />
    </TooltipProvider>
  )
  await act(async () => vi.advanceTimersByTimeAsync(1_500))
  return { ...rendered, api, onClose, onTitle }
}

const syncLine = (): string | null | undefined =>
  document.querySelector('[data-document-sync]')?.textContent

beforeEach(() => {
  vi.useFakeTimers()
  service = new TestDocumentService()
  drafts = new TestDrafts()
  mockBots = []
  capturedBinding = null
  suggestMock = vi.fn(async () => ({ ok: true, value: { text: 'We ship on Friday morning.' } }))
  cancelSuggestionMock = vi.fn(async () => ({ ok: true, value: undefined }))
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('says how synced it is and what this person may do, and who else is here', async () => {
  const { onTitle } = await open()
  expect(syncLine()).toBe('Up to date · Can edit')
  expect(screen.getByRole('img', { name: 'Test Nora' })).toBeTruthy()
  expect(onTitle).toHaveBeenCalledWith('Launch spec')
})

it('gives a viewer no editing or Ask Bot controls at all', async () => {
  mockBots = [{ botId: 'bot-spec', name: 'Spec Editor', bot: null }]
  service.record = testDocument({ role: 'viewer', write: false, comment: false })
  await open()
  expect(syncLine()).toBe('Up to date · View only')
  expect(screen.getByRole('textbox', { name: 'Editor' }).hasAttribute('readonly')).toBe(true)
  expect(screen.queryByRole('button', { name: 'Doc access' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Ask Bot' })).toBeNull()
})

it('blanks the doc when access is withdrawn and offers only to close it', async () => {
  const { onClose } = await open()
  service.failure = { code: 'NOT_FOUND', status: 404 }
  act(() => service.notify(['documents', 'activity']))
  await act(async () => vi.advanceTimersByTimeAsync(500))
  expect(syncLine()).toBe('You no longer have access to this doc')
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(screen.queryByRole('tab')).toBeNull()
  const buttons = screen.getAllByRole('button')
  expect(buttons.map((button) => button.textContent)).toEqual(['Close tab'])
  act(() => buttons[0]?.click())
  expect(onClose).toHaveBeenCalledTimes(1)
})

it('makes Ask Bot discoverable before selection without sending anything, and preserves both Comment actions', async () => {
  mockBots = [
    { botId: 'bot-spec', name: 'Spec Editor', bot: null },
    { botId: 'bot-copy', name: 'Copy Reviewer', bot: null }
  ]
  service.writeAsPeer((text) => text.insert(0, 'We will ship it soon.'))
  await open()

  const toolbarAsk = screen.getByRole('button', { name: 'Ask Bot' })
  expect(toolbarAsk).toBeTruthy()
  expect(toolbarAsk.hasAttribute('disabled')).toBe(false)

  // Clicking Ask Bot before selecting text opens discovery guidance and calls suggest 0 times.
  fireEvent.click(toolbarAsk)
  expect(screen.getByText('Select text to draft a change')).toBeTruthy()
  expect(suggestMock).not.toHaveBeenCalled()

  // Selecting text shows both toolbar Comment and contextual selection pill (Ask Bot | Comment).
  act(() => {
    const text = capturedBinding!.text
    capturedBinding!.onSelection({
      anchor: documentAnchor(text, 0, text.length),
      text: text.toString(),
      startLine: 1,
      endLine: 1
    })
  })
  expect(screen.getAllByRole('button', { name: 'Comment' }).length).toBe(2)
  expect(document.querySelector('[data-pill-ask-bot]')).toBeTruthy()
  expect(document.querySelector('[data-pill-comment]')).toBeTruthy()
})

it('syncs zero peer edits before Accept and exactly one peer edit after Accept, with conflict detection', async () => {
  mockBots = [{ botId: 'bot-spec', name: 'Spec Editor', bot: null }]
  service.writeAsPeer((text) => text.insert(0, 'We will ship it soon.'))

  // Two isolated synthetic collaborators sharing the same Yjs document service.
  const peerDrafts = new TestDrafts()
  const peerReplica = new DocumentReplica(service.api(peerDrafts), TEST_TARGET, TEST_ACCOUNT)
  peerReplica.start()
  const peerTexts: string[] = []
  peerReplica.markdown.observe(() => peerTexts.push(peerReplica.markdown.toString()))
  await act(async () => vi.advanceTimersByTimeAsync(1_500))

  await open()
  peerTexts.length = 0

  // Open discover -> select current paragraph -> ask -> review -> refine -> reject (0 peer edits).
  fireEvent.click(document.querySelector('[data-toolbar-ask-bot]')!)
  fireEvent.click(document.querySelector('[data-select-paragraph]')!)
  const input = screen.getByRole('textbox', { name: 'What should change?' })
  fireEvent.change(input, { target: { value: 'Name the exact day' } })
  // IME Enter during composition must not submit.
  fireEvent.keyDown(input, { key: 'Enter', metaKey: true, keyCode: 229 })
  expect(suggestMock).not.toHaveBeenCalled()

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }))
    await vi.advanceTimersByTimeAsync(500)
  })
  expect(suggestMock).toHaveBeenCalledTimes(1)
  expect(screen.getByText('We ship on Friday morning.').tagName).toBe('INS')
  expect(peerTexts).toEqual([])
  expect(peerReplica.markdown.toString()).toBe('We will ship it soon.')

  // Refine does not mutate shared text.
  suggestMock.mockResolvedValueOnce({ ok: true, value: { text: 'We ship on Friday at 10am.' } })
  fireEvent.click(screen.getByRole('button', { name: 'Refine' }))
  const refineInput = screen.getByRole('textbox', { name: 'How should this draft change?' })
  fireEvent.change(refineInput, { target: { value: 'Add 10am' } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Update' }))
    await vi.advanceTimersByTimeAsync(500)
  })
  expect(screen.getByText('We ship on Friday at 10am.').tagName).toBe('INS')
  expect(peerTexts).toEqual([])

  // Reject leaves peer completely unchanged.
  fireEvent.click(screen.getByRole('button', { name: 'Reject' }))
  await act(async () => vi.advanceTimersByTimeAsync(500))
  expect(peerTexts).toEqual([])
  expect(peerReplica.markdown.toString()).toBe('We will ship it soon.')

  // Ask again and Accept -> peer receives exactly one update!
  suggestMock.mockResolvedValueOnce({ ok: true, value: { text: 'We ship on Friday at 10am.' } })
  fireEvent.click(document.querySelector('[data-pill-ask-bot]')!)
  const secondAsk = screen.getByRole('textbox', { name: 'What should change?' })
  fireEvent.change(secondAsk, { target: { value: 'Name Friday 10am' } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }))
    await vi.advanceTimersByTimeAsync(500)
  })
  expect(peerTexts).toEqual([])

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }))
    await vi.advanceTimersByTimeAsync(1_500)
    service.notify(['documents'])
    await vi.advanceTimersByTimeAsync(1_500)
  })
  expect(peerTexts).toEqual(['We ship on Friday at 10am.'])
  expect(peerReplica.markdown.toString()).toBe('We ship on Friday at 10am.')

  // Concurrent peer edit while reviewing blocks Accept immediately.
  suggestMock.mockResolvedValueOnce({ ok: true, value: { text: 'We ship on Monday.' } })
  act(() => {
    const text = capturedBinding!.text
    capturedBinding!.onSelection({
      anchor: documentAnchor(text, 0, text.length),
      text: text.toString(),
      startLine: 1,
      endLine: 1
    })
  })
  fireEvent.click(document.querySelector('[data-pill-ask-bot]')!)
  fireEvent.change(screen.getByRole('textbox', { name: 'What should change?' }), {
    target: { value: 'Move to Monday' }
  })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }))
    await vi.advanceTimersByTimeAsync(500)
  })
  expect(screen.getByRole('button', { name: 'Accept' })).toBeTruthy()

  // Peer B edits the shared text concurrently!
  await act(async () => {
    reviseDocumentText(peerReplica.markdown, 0, 'We ship on Friday at 10am.', 'We ship on Tuesday.')
    await vi.advanceTimersByTimeAsync(1_500)
    service.notify(['documents'])
    await vi.advanceTimersByTimeAsync(1_500)
  })
  expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull()
  expect(screen.getByRole('alert').textContent).toContain('The selected text changed.')

  peerReplica.dispose()
})

it('disables Ask Bot while offline and clears active drafts if write permission is revoked', async () => {
  mockBots = [{ botId: 'bot-spec', name: 'Spec Editor', bot: null }]
  service.writeAsPeer((text) => text.insert(0, 'We will ship it soon.'))
  await open()

  // Simulate offline transition.
  service.failure = { code: 'NETWORK_ERROR', status: 503 }
  act(() => {
    reviseDocumentText(capturedBinding!.text, 0, 'We', 'We all')
  })
  await act(async () => vi.advanceTimersByTimeAsync(1_500))
  const toolbarAsk = screen.getByRole('button', { name: 'Ask Bot' })
  expect(toolbarAsk.hasAttribute('disabled')).toBe(true)
  expect(toolbarAsk.getAttribute('title')).toBe('Reconnect to ask a Bot')

  // Reconnect and verify permission revocation clears an open Ask zone immediately.
  service.failure = null
  act(() => service.notify(['documents']))
  await act(async () => vi.advanceTimersByTimeAsync(2_000))
  expect(screen.getByRole('button', { name: 'Ask Bot' }).hasAttribute('disabled')).toBe(false)
  fireEvent.click(document.querySelector('[data-toolbar-ask-bot]')!)
  expect(screen.getByText('Select text to draft a change')).toBeTruthy()

  service.record = testDocument({ role: 'commenter', write: false, comment: true })
  act(() => service.notify(['documents', 'activity']))
  await act(async () => vi.advanceTimersByTimeAsync(1_000))
  expect(document.querySelector('[data-toolbar-ask-bot]')).toBeNull()
  expect(screen.queryByText('Select text to draft a change')).toBeNull()
})

it('upgrades from default fallback to authorized or remembered Bot after late hydration, and never silently redirects on revocation', async () => {
  localStorage.clear()
  const defaultAgent: SuggestionBot = { botId: null, name: 'My default agent', bot: null }
  const specBot: SuggestionBot = { botId: 'bot-spec', name: 'Spec Editor', bot: null }
  const copyBot: SuggestionBot = { botId: 'bot-copy', name: 'Copy Reviewer', bot: null }

  // 1. Mount before Group/Bots hydrate (only My default agent exists initially).
  mockBots = [defaultAgent]
  service.writeAsPeer((text) => text.insert(0, 'We will ship it soon.'))
  const { rerender, api, onClose, onTitle } = await open()
  expect(screen.getByRole('button', { name: 'Ask Bot' }).getAttribute('title')).toBe(
    'Ask My default agent to revise selection'
  )

  // 2. Group Bots finish loading asynchronously -> upgrades to Spec Editor (failing-before, passing-after regression!).
  mockBots = [specBot, copyBot, defaultAgent]
  rerender(
    <TooltipProvider>
      <SharedDocumentScreen
        api={api}
        target={TEST_TARGET}
        account={TEST_ACCOUNT}
        onClose={onClose}
        onTitle={onTitle}
      />
    </TooltipProvider>
  )
  await act(async () => vi.advanceTimersByTimeAsync(500))
  expect(screen.getByRole('button', { name: 'Ask Bot' }).getAttribute('title')).toBe(
    'Ask Spec Editor to revise selection'
  )

  // 3. Remembered preference survives late loading without overwriting localStorage.
  cleanup()
  rememberSuggestionBot(TEST_TARGET.spaceId, 'bot-copy')
  mockBots = [defaultAgent]
  const second = await open()
  expect(screen.getByRole('button', { name: 'Ask Bot' }).getAttribute('title')).toBe(
    'Ask My default agent to revise selection'
  )
  mockBots = [specBot, copyBot, defaultAgent]
  second.rerender(
    <TooltipProvider>
      <SharedDocumentScreen
        api={second.api}
        target={TEST_TARGET}
        account={TEST_ACCOUNT}
        onClose={second.onClose}
        onTitle={second.onTitle}
      />
    </TooltipProvider>
  )
  await act(async () => vi.advanceTimersByTimeAsync(500))
  expect(screen.getByRole('button', { name: 'Ask Bot' }).getAttribute('title')).toBe(
    'Ask Copy Reviewer to revise selection'
  )

  // 4. Open Ask for Copy Reviewer, then revoke Copy Reviewer -> alert shown, Ask disabled, NEVER silently redirected to Spec Editor!
  fireEvent.click(document.querySelector('[data-toolbar-ask-bot]')!)
  fireEvent.click(document.querySelector('[data-select-paragraph]')!)
  fireEvent.change(screen.getByRole('textbox', { name: 'What should change?' }), {
    target: { value: 'Name Friday' }
  })
  mockBots = [specBot, defaultAgent]
  second.rerender(
    <TooltipProvider>
      <SharedDocumentScreen
        api={second.api}
        target={TEST_TARGET}
        account={TEST_ACCOUNT}
        onClose={second.onClose}
        onTitle={second.onTitle}
      />
    </TooltipProvider>
  )
  await act(async () => vi.advanceTimersByTimeAsync(200))
  expect(screen.getByRole('alert').textContent).toContain('Copy Reviewer is no longer available')
  expect(screen.getByRole('button', { name: 'Ask' }).hasAttribute('disabled')).toBe(true)
  expect(suggestMock).not.toHaveBeenCalled()

  // 5. Genuine no-Bot case hides Ask Bot cleanly.
  mockBots = []
  second.rerender(
    <TooltipProvider>
      <SharedDocumentScreen
        api={second.api}
        target={TEST_TARGET}
        account={TEST_ACCOUNT}
        onClose={second.onClose}
        onTitle={second.onTitle}
      />
    </TooltipProvider>
  )
  await act(async () => vi.advanceTimersByTimeAsync(200))
  expect(document.querySelector('[data-toolbar-ask-bot]')).toBeNull()
})
