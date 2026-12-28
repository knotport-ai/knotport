// @vitest-environment happy-dom
import { cleanup, fireEvent, render, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { BotTidyUpLine } from '@/components/bots/BotTidyUpLine'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import {
  orchestrationMailFixture,
  workerMailFixture
} from '../../../../../../shared/agent-session/orchestration-mail.test-fixture'
import { projectStructuredAgentStartItem } from '../../../../../../shared/native-chat/transcript/messages/structured-agent-start-projection'
import { NativeChatWorkingStatus } from '../../conversation/turns/NativeChatWorkingStatus'
import { NativeChatMarkdown } from '../../markdown/NativeChatMarkdown'
import { NativeChatAgentMessageCard } from './NativeChatAgentMessageCard'
import { NativeChatBotUpdateFold } from './NativeChatBotUpdateFold'

afterEach(cleanup)

const TASK_MARKDOWN = [
  '# Task: Item 141 — Bi-Directional Keychain & `SecretStore` Migration Bridge (`v10`)',
  '',
  '## Goal',
  '',
  'Implement **PR-2** from `docs/progressive-migration-plan.md` so encrypted credentials sync cleanly.',
  '',
  '```ts',
  'export const KEY_VERSION = "v10"',
  '```'
].join('\n')

function startedWorkerMessage(): NativeChatMessage {
  return projectStructuredAgentStartItem({
    itemId: 'started-item-141',
    revision: 1,
    sequence: 1,
    observedAt: 1_800_000_000_000,
    body: {
      kind: 'agent-start',
      dispatchId: 'ctx_item_141',
      task: TASK_MARKDOWN,
      worker: {
        party: {
          address: 'term_worker_141',
          terminalHandle: 'term_worker_141',
          knotportSessionId: null
        },
        name: 'Keychain worker'
      }
    }
  })!
}

function foldedMailWithMarkdownBodies(): NativeChatMessage & {
  from: NonNullable<NativeChatMessage['from']>
} {
  const firstBody = TASK_MARKDOWN
  const secondBody = '## Follow-up\n\nVerified `SecretStore` round-trip.'
  const header1 = '──── From: WORKER_A (term_a) (worker_done) ────\nSubject: PR-2 complete\n'
  const footer1 = '\n────────────────────────────────────────────────────────────\n'
  const header2 = '──── From: WORKER_B (term_b) (status) ────\nSubject: Verification note\n'
  const footer2 = '\n────────────────────────────────────────────────────────────'
  const text = `${header1}${firstBody}${footer1}${header2}${secondBody}${footer2}`
  const subject1Start = header1.indexOf('PR-2 complete')
  const body1Start = header1.length
  const body1End = body1Start + firstBody.length
  const msg2Offset = header1.length + firstBody.length + footer1.length
  const subject2Start = msg2Offset + header2.indexOf('Verification note')
  const body2Start = msg2Offset + header2.length
  const body2End = body2Start + secondBody.length

  const base = workerMailFixture(2)
  return {
    ...base,
    id: 'folded-mail-md',
    blocks: [{ type: 'text', text }],
    from: {
      kind: 'agent',
      senders: [
        {
          name: 'Worker A',
          agent: 'codex',
          relation: 'worker',
          party: { address: 'term_a', terminalHandle: 'term_a', knotportSessionId: null }
        },
        {
          name: 'Worker B',
          agent: 'codex',
          relation: 'worker',
          party: { address: 'term_b', terminalHandle: 'term_b', knotportSessionId: null }
        }
      ],
      orchestration: {
        message: 'mail-notice',
        mailbox: 'run:run_review',
        dispatchId: null,
        messages: [
          {
            messageId: 'folded-msg-1',
            runId: 'run_review',
            from: 'term_a',
            content: {
              subject: [subject1Start, subject1Start + 'PR-2 complete'.length] as const,
              body: [body1Start, body1End] as const
            }
          },
          {
            messageId: 'folded-msg-2',
            runId: 'run_review',
            from: 'term_b',
            content: {
              subject: [subject2Start, subject2Start + 'Verification note'.length] as const,
              body: [body2Start, body2End] as const
            }
          }
        ]
      }
    }
  }
}

describe('Option T3 chat activity & expanded detail card typography', () => {
  it('unifies collapsed rows at 12px (text-xs leading-[1.42]) across update fold, mail, started, and tidy-up rows', () => {
    const started = startedWorkerMessage()
    const folded = foldedMailWithMarkdownBodies()
    const singleMail = orchestrationMailFixture({ body: TASK_MARKDOWN })

    const { container } = render(
      <TooltipProvider>
        <div data-testid="worked-for">
          <NativeChatWorkingStatus startedAt={1} workedSeconds={43} onToggleExpanded={() => {}} />
        </div>
        <div data-testid="bot-fold">
          <NativeChatBotUpdateFold
            updates={[singleMail, started]}
            renderUpdate={(msg) => <span>{msg.id}</span>}
          />
        </div>
        <div data-testid="tidy-up">
          <BotTidyUpLine note={{ botId: 'bot-1', changes: 29 }} />
        </div>
        <div data-testid="folded-mail">
          <NativeChatAgentMessageCard message={folded} from={folded.from} onRefolded={() => {}} />
        </div>
        <div data-testid="started-card">
          <NativeChatAgentMessageCard
            message={started}
            from={started.from!}
            onRefolded={() => {}}
          />
        </div>
      </TooltipProvider>
    )

    const workedRow = container.querySelector('[data-testid="worked-for"] button')!
    const foldRow = container.querySelector(
      '[data-testid="bot-fold"] [data-native-chat-bot-fold] > div'
    )!
    const tidyRow = container.querySelector('[data-testid="tidy-up"] p')!
    const foldedMailRow = container.querySelector('[data-testid="folded-mail"] .group\\/agent-row')!
    const startedRow = container.querySelector('[data-testid="started-card"] .group\\/agent-row')!

    for (const row of [foldRow, tidyRow, foldedMailRow, startedRow]) {
      expect(row.className).toContain('text-xs')
      expect(row.className).toContain('leading-[1.42]')
      expect(row.className).not.toContain('text-sm')
    }
    // The turn's time heads the reply, so it takes the steps' size and quiet ink rather than a note's.
    expect(workedRow.className).toContain('text-sm')
    expect(workedRow.className).toContain('text-chat-process')
  })

  it('renders expanded NativeChatAgentMessageCard with compact T3 container and activity Markdown scale', () => {
    const started = startedWorkerMessage()
    const { container, getByRole } = render(
      <TooltipProvider>
        <NativeChatAgentMessageCard message={started} from={started.from!} onRefolded={() => {}} />
      </TooltipProvider>
    )

    fireEvent.click(getByRole('button', { expanded: false }))

    const markdownRoot = container.querySelector<HTMLElement>('.native-chat-markdown')!
    expect(markdownRoot).not.toBeNull()
    expect(markdownRoot.getAttribute('data-markdown-variant')).toBe('activity')
    expect(markdownRoot.className).toContain('text-xs')
    expect(markdownRoot.className).toContain('leading-normal')
    expect(markdownRoot.className).not.toContain('text-sm')

    const detailBox = markdownRoot.closest<HTMLElement>('[id]')!
    expect(detailBox.className).toContain('px-2.5')
    expect(detailBox.className).toContain('py-1.75')

    const h1 = markdownRoot.querySelector('h1')!
    expect(h1).not.toBeNull()
    expect(h1.className).toContain('text-[12.5px]')
    expect(h1.className).toContain('font-semibold')
    expect(h1.className).toContain('leading-[1.35]')
    expect(h1.className).toContain('mb-1')
    expect(h1.className).not.toContain('text-[18px]')

    const h2 = markdownRoot.querySelector('h2')!
    expect(h2).not.toBeNull()
    expect(h2.className).toContain('text-[12px]')
    expect(h2.className).toContain('font-semibold')
    expect(h2.className).toContain('leading-[1.35]')
    expect(h2.className).not.toContain('text-[16px]')

    const h1Code = h1.querySelector('code')!
    const paragraphCode = markdownRoot.querySelector('p code')!
    for (const inlineCode of [h1Code, paragraphCode]) {
      expect(inlineCode).not.toBeNull()
      expect(inlineCode.className).toContain('text-[11px]')
      expect(inlineCode.className).toContain('py-[0.5px]')
      expect(inlineCode.className).toContain('px-1')
      expect(inlineCode.className).not.toContain('text-[0.92em]')
    }

    const pre = markdownRoot.querySelector('pre[data-native-chat-code-content]')!
    expect(pre).not.toBeNull()
    expect(pre.className).toContain('text-2xs')
    expect(pre.className).toContain('leading-[1.45]')
  })

  it('renders expanded NativeChatFoldedMailCard items with T3 row and activity Markdown typography', () => {
    const folded = foldedMailWithMarkdownBodies()
    const { container, getByRole } = render(
      <TooltipProvider>
        <NativeChatAgentMessageCard message={folded} from={folded.from} onRefolded={() => {}} />
      </TooltipProvider>
    )

    // Open the folded mail burst.
    fireEvent.click(getByRole('button', { expanded: false }))

    const items = container.querySelectorAll<HTMLElement>('[data-testid="folded-mail-item"]')
    expect(items.length).toBe(2)

    const firstItemHeader = items[0]!.firstElementChild as HTMLElement
    expect(firstItemHeader.className).toContain('text-xs')
    expect(firstItemHeader.className).toContain('leading-[1.42]')
    expect(firstItemHeader.className).not.toContain('text-sm')

    // Open the first mail item's Markdown body.
    fireEvent.click(within(items[0]!).getByRole('button', { expanded: false }))

    const markdownRoot = items[0]!.querySelector<HTMLElement>('.native-chat-markdown')!
    expect(markdownRoot).not.toBeNull()
    expect(markdownRoot.getAttribute('data-markdown-variant')).toBe('activity')
    expect(markdownRoot.className).toContain('text-xs')
    expect(markdownRoot.className).not.toContain('text-sm')

    const bodyBox = markdownRoot.parentElement!
    expect(bodyBox.className).toContain('px-2.5')
    expect(bodyBox.className).toContain('py-1.75')
    expect(bodyBox.className).toContain('text-xs')
    expect(bodyBox.className).toContain('leading-normal')

    const h1 = markdownRoot.querySelector('h1')!
    const h2 = markdownRoot.querySelector('h2')!
    const h1Code = h1.querySelector('code')!
    expect(h1.className).toContain('text-[12.5px]')
    expect(h2.className).toContain('text-[12px]')
    expect(h1Code.className).toContain('text-[11px]')
  })

  it('preserves the compact document heading scale for normal assistant messages', () => {
    const { container } = render(
      <NativeChatMarkdown content={TASK_MARKDOWN} variant="document" className="text-sm" />
    )
    const markdownRoot = container.querySelector<HTMLElement>('.native-chat-markdown')!
    expect(markdownRoot.getAttribute('data-markdown-variant')).toBe('document')
    expect(markdownRoot.querySelector('h1')?.className).toContain('text-[15px]')
    expect(markdownRoot.querySelector('h2')?.className).toContain('text-[14px]')
    expect(markdownRoot.querySelector('h1 code')?.className).toContain('text-[0.92em]')
  })
})
