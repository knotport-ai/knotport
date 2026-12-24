// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  type MessageView
} from '../../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import { ContactChatMessageRow } from '../../people/ContactChatMessageRow'

const ME = AccountIdSchema.parse('acct_self')
const REVISION = '20000000-0000-4000-9000-000000000002'
const document = {
  kind: 'document',
  fileId: '20000000-0000-4000-9000-000000000001',
  revisionId: REVISION,
  name: 'REPORT.md',
  sizeBytes: 18_000
}

function message(patch: Partial<MessageView>): MessageView {
  return {
    clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-446655440101'),
    conversationId: ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334466'),
    serverId: null,
    serverSeq: 1,
    senderId: ME,
    body: '',
    createdAt: '2026-12-22T12:00:00.000Z',
    state: 'read',
    failureReason: null,
    ...patch
  }
}

function row(
  view: MessageView,
  props: Partial<React.ComponentProps<typeof ContactChatMessageRow>> = {}
) {
  return render(
    <TooltipProvider>
      <ContactChatMessageRow
        message={view}
        isOwn
        showHeader
        person={{ name: 'Sam York', face: { kind: 'generated', seed: 'sam' } }}
        onRetry={vi.fn()}
        onDiscard={vi.fn()}
        {...props}
      />
    </TooltipProvider>
  )
}

const list = (layout: string): Element | null =>
  window.document.querySelector(`[data-file-attachment-list="${layout}"]`)

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'api')
})

it.each([true, false])('puts files inside the bubble under its words (own: %s)', (isOwn) => {
  row(message({ body: 'Here it is.', metadata: { attachments: [document] } }), { isOwn })
  const bubble = list('embedded')?.closest('[data-chat-bubble]')
  expect(bubble?.textContent).toMatch(/^Here it is\..*REPORT\.md18 KB$/)
  expect(list('standalone')).toBeNull()
})

it('draws files sent on their own as cards, without a bubble', () => {
  row(message({ metadata: { attachments: [document, { ...document, sizeBytes: undefined }] } }))
  expect(window.document.querySelector('[data-chat-bubble]')).toBeNull()
  expect(list('standalone')?.children).toHaveLength(2)
  expect(list('standalone')?.textContent).toBe('REPORT.mdMD · 18 KBREPORT.mdMD')
})

it('retries a message whose files did not go out from the file itself', () => {
  const onRetry = vi.fn()
  const failed = message({
    body: 'Here it is.',
    state: 'failed',
    localDocuments: [{ name: 'REPORT.md', sizeBytes: 18_000 }]
  })
  row(failed, { onRetry })
  fireEvent.click(screen.getByRole('button', { name: 'Retry sending REPORT.md' }))
  expect(onRetry).toHaveBeenCalledWith(failed.clientId)
})

it('leaves files alone while messages are being selected', () => {
  Reflect.set(window, 'api', { collaboration: { files: { download: vi.fn() } } })
  row(message({ metadata: { attachments: [document] } }), { selectionMode: true })
  expect(screen.queryByRole('button', { name: /REPORT\.md/ })).toBeNull()
})

it('shows how much of a download has come, then that the file is gone', async () => {
  let report: (progress: object) => void = () => {}
  let finish: (result: object) => void = () => {}
  const download = vi.fn(() => new Promise((resolve) => (finish = resolve)))
  Reflect.set(window, 'api', {
    collaboration: {
      files: {
        download,
        onProgress: (listener: typeof report) => {
          report = listener
          return () => {}
        }
      }
    }
  })
  row(message({ metadata: { attachments: [document] } }))
  fireEvent.click(screen.getByRole('button', { name: 'Save REPORT.md' }))
  expect(download).toHaveBeenCalledOnce()
  act(() =>
    report({ transferId: REVISION, direction: 'download', transferredBytes: 35, totalBytes: 100 })
  )
  expect(list('standalone')?.textContent).toContain('Downloading · 35%')
  await act(async () => {
    finish({ ok: false, error: { code: 'FILE_DOWNLOAD_FAILED', status: 404 } })
  })
  await waitFor(() => expect(list('standalone')?.textContent).toBe('REPORT.mdUnavailable'))
})
