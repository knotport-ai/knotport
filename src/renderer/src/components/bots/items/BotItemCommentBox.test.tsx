// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { useRef, useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { botRefKey } from '@/lib/bot-hosts'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import {
  COMPOSER_CARD_PADDING,
  COMPOSER_CARD_RADIUS,
  COMPOSER_DOCK_VERTICAL_PADDING,
  COMPOSER_EDITOR_MIN_HEIGHT,
  COMPOSER_FOOTER_ROW_GEOMETRY,
  COMPOSER_TOOLBAR_ROW_OFFSET,
  NativeChatComposerCard,
  NativeChatComposerColumn
} from '../../native-chat/composer/editor/NativeChatComposerCard'
import { NativeChatComposerFooter } from '../../native-chat/composer/controls/NativeChatComposerFooter'
import { PrivateModeComposer } from '../../people/private-mode/PrivateModeComposer'
import { updateNativeChatComposerDraft } from '../../native-chat/drafts/native-chat-composer-draft-store'
import { BotItemCommentBox } from './BotItemCommentBox'
import { BotItemStepper } from './BotItemStepper'

const item = makeTestBotItem(7, { title: 'Polish right-sidebar Item detail panel' })
const scopeKey = `bot-item-comment:${botRefKey(fixtureCos)}:${item.uid}`

afterEach(() => {
  cleanup()
  updateNativeChatComposerDraft(scopeKey, { text: '', images: [] }, 'immediate')
})

function ComposerWithStepper({ showNav = true }: { showNav?: boolean }): React.JSX.Element {
  const pane = useRef<HTMLDivElement | null>(null)
  return (
    <TooltipProvider>
      <div ref={pane} className="@container/item-pane flex flex-col">
        <BotItemCommentBox
          bot={fixtureCos}
          item={item}
          attachTo={{
            worktreeId: folderWorkspaceKey(fixtureCos.folderWorkspaceId),
            runtimeEnvironmentId: null
          }}
          nav={
            showNav ? (
              <BotItemStepper
                pane={pane}
                place={{ index: 2, total: 4 }}
                loading={false}
                offline={false}
                canStep={() => true}
                onStep={() => {}}
              />
            ) : undefined
          }
          onSend={() => null}
        />
      </div>
    </TooltipProvider>
  )
}

it('renders a mirrored two-row composer card above an aligned outer footer strip with item number and stepper', () => {
  const { container } = render(<ComposerWithStepper />)

  const card = container.querySelector<HTMLElement>('[data-native-chat-composer-scope]')
  const attachments = container.querySelector('[data-bot-item-composer-attachments]')
  const editorRow = container.querySelector<HTMLElement>('[data-bot-item-composer-editor]')
  const toolbarRow = container.querySelector<HTMLElement>('[data-bot-item-composer-toolbar]')
  const footerRow = container.querySelector<HTMLElement>('[data-bot-item-composer-footer]')

  expect(attachments).toBeNull()
  expect(card).not.toBeNull()
  expect(editorRow).not.toBeNull()
  expect(toolbarRow).not.toBeNull()
  expect(footerRow).not.toBeNull()

  // Card matches NativeChatComposerCard M1 geometry (rounded-[22px], 11/12/9/15 padding) inside pt-2 pb-[21px] column.
  expect(card?.className).toContain('rounded-[22px]')
  expect(card?.className).toContain('pt-[11px]')
  expect(card?.parentElement?.className).toContain('pt-2')
  expect(card?.parentElement?.className).toContain('pb-[21px]')
  expect(editorRow?.className).toContain('w-full')
  expect(editorRow?.parentElement).toBe(card)
  expect(editorRow?.nextElementSibling).toBe(toolbarRow)

  // Inner toolbar mirrors the left chat composer (mic + default round send button, no stepper clutter).
  const submitButton = screen.getByRole('button', { name: 'Comment' })
  const prevButton = screen.getByRole('button', { name: 'Previous item' })
  const nextButton = screen.getByRole('button', { name: 'Next item' })
  expect(toolbarRow?.contains(submitButton)).toBe(true)
  expect(submitButton.getAttribute('data-size')).toBe('icon-round')
  expect(toolbarRow?.contains(prevButton)).toBe(false)
  expect(toolbarRow?.contains(nextButton)).toBe(false)

  // Outer footer strip sits immediately below the card with matching h-5.5 height, Item #<n>, and stepper.
  expect(card?.nextElementSibling).toBe(footerRow)
  expect(footerRow?.className).toContain('h-5.5')
  expect(footerRow?.textContent).toContain('Item #7')
  expect(footerRow?.textContent).toContain('2 / 4')
  expect(footerRow?.contains(prevButton)).toBe(true)
  expect(footerRow?.contains(nextButton)).toBe(true)
})

it('preserves the outer h-5.5 footer strip height with item number when stepper nav is absent', () => {
  const { container } = render(<ComposerWithStepper showNav={false} />)

  const card = container.querySelector<HTMLElement>('[data-native-chat-composer-scope]')
  const footerRow = container.querySelector<HTMLElement>('[data-bot-item-composer-footer]')

  expect(card?.nextElementSibling).toBe(footerRow)
  expect(footerRow?.className).toContain('h-5.5')
  expect(footerRow?.textContent).toContain('Item #7')
  expect(screen.queryByRole('button', { name: 'Previous item' })).toBeNull()
})

it('renders the attachment strip above the full-width editor when images are attached', () => {
  updateNativeChatComposerDraft(
    scopeKey,
    {
      text: 'Check this spacing',
      images: [
        {
          id: 'img-1',
          path: '/tmp/screenshot.png'
        }
      ]
    },
    'immediate'
  )

  const { container } = render(<ComposerWithStepper />)

  const attachments = container.querySelector<HTMLElement>('[data-bot-item-composer-attachments]')
  const editorRow = container.querySelector<HTMLElement>('[data-bot-item-composer-editor]')
  const toolbarRow = container.querySelector<HTMLElement>('[data-bot-item-composer-toolbar]')

  expect(attachments).not.toBeNull()
  expect(attachments?.nextElementSibling).toBe(editorRow)
  expect(editorRow?.nextElementSibling).toBe(toolbarRow)
  expect(attachments?.textContent).toContain('#1')
  expect(screen.getByRole('button', { name: 'Remove attachment' })).toBeTruthy()
})

it('highlights the bottom composer for open-ended questions, submits answers, and toggles plain-comment mode', () => {
  const onSend = vi.fn(() => null)
  const question = { id: 'e22', eventId: 'e22', line: 'Ready for verification?', replies: false }
  updateNativeChatComposerDraft(scopeKey, { text: 'Verified and looks great' }, 'immediate')

  function AnsweringBox(): React.JSX.Element {
    const [hidden, setHidden] = useState(false)
    return (
      <TooltipProvider>
        <BotItemCommentBox
          bot={fixtureCos}
          item={item}
          attachTo={null}
          question={question}
          replyMark={{
            hidden,
            hide: () => setHidden(true),
            show: () => setHidden(false)
          }}
          onSend={onSend}
        />
      </TooltipProvider>
    )
  }

  const { container } = render(<AnsweringBox />)
  const card = container.querySelector<HTMLElement>('[data-native-chat-composer-scope]')
  expect(card?.getAttribute('data-bot-item-composer-mode')).toBe('answer-open')

  const sendAnswer = screen.getByRole('button', { name: 'Send answer' })
  fireEvent.click(sendAnswer)
  expect(onSend).toHaveBeenCalledExactlyOnceWith('Verified and looks great', [], 'e22', [])

  // Switching to plain comment mode and back to answering stays reversible from the composer toolbar.
  fireEvent.click(screen.getByRole('button', { name: 'Add a comment…' }))
  expect(card?.getAttribute('data-bot-item-composer-mode')).toBe('comment')
  expect(screen.getByRole('button', { name: 'Comment' })).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Your answer…' }))
  expect(card?.getAttribute('data-bot-item-composer-mode')).toBe('answer-open')
  expect(screen.getByRole('button', { name: 'Send answer' })).toBeTruthy()
})

it('submits bottom-composer answers cleanly when an item also has quick-reply options', () => {
  const onSend = vi.fn(() => null)
  const question = { id: 'q1:0', eventId: 'q1', line: 'Merge now?', replies: true }
  updateNativeChatComposerDraft(scopeKey, { text: 'Merge after rebase' }, 'immediate')

  const { container } = render(
    <TooltipProvider>
      <BotItemCommentBox
        bot={fixtureCos}
        item={item}
        attachTo={null}
        question={question}
        onSend={onSend}
      />
    </TooltipProvider>
  )
  const card = container.querySelector<HTMLElement>('[data-native-chat-composer-scope]')
  expect(card?.getAttribute('data-bot-item-composer-mode')).toBe('answer')

  fireEvent.click(screen.getByRole('button', { name: 'Send answer' }))
  expect(onSend).toHaveBeenCalledExactlyOnceWith('Merge after rebase', [], 'q1:0', [])
})

it('locks shared composer geometry and fixed 4px spacing across left chat, private mode, and right item panes', () => {
  const appearanceCss = readFileSync(
    join(import.meta.dirname, '../../native-chat/appearance/native-chat-appearance.css'),
    'utf8'
  )
  // Both left docked composers and right item columns must stay on the fixed 0.25rem spacing grid
  // so chat font-size zoom (e.g. 12px) never drifts their top/bottom/footer alignment.
  expect(appearanceCss).toMatch(
    /\[data-composer-field\],\s*\[data-bot-item-composer-column\]\s*\{[^}]*--spacing:\s*0\.25rem;/
  )
  expect(appearanceCss).toMatch(
    /\[data-composer-field\]\s+\[data-composer-footer\]\s*\{[^}]*--text-2xs:\s*0\.6875rem;/
  )

  const { container } = render(
    <TooltipProvider>
      <div className="flex">
        <div data-left-pane="">
          <NativeChatComposerColumn>
            <NativeChatComposerCard>
              <div className={COMPOSER_EDITOR_MIN_HEIGHT} />
              <div className={COMPOSER_TOOLBAR_ROW_OFFSET} />
            </NativeChatComposerCard>
            <NativeChatComposerFooter>
              <span>host</span>
            </NativeChatComposerFooter>
          </NativeChatComposerColumn>
        </div>
        <div data-right-pane="">
          <ComposerWithStepper />
        </div>
        <div data-private-pane="">
          <PrivateModeComposer
            peerName="Alex"
            draft=""
            canSend={false}
            keyChanged={false}
            activeTransport="stateless_relay"
            onDraftChange={() => {}}
            onSend={() => {}}
            onFileSelected={() => {}}
          />
        </div>
      </div>
    </TooltipProvider>
  )

  const leftField = container.querySelector<HTMLElement>('[data-left-pane] [data-composer-field]')!
  const leftGutter = leftField.firstElementChild!
  const leftCard = container.querySelector<HTMLElement>(
    '[data-left-pane] [data-native-chat-dock-pinned]'
  )!
  const leftFooter = container.querySelector<HTMLElement>(
    '[data-left-pane] [data-composer-footer]'
  )!

  const rightColumn = container.querySelector<HTMLElement>(
    '[data-right-pane] [data-bot-item-composer-column]'
  )!
  const rightCard = container.querySelector<HTMLElement>(
    '[data-right-pane] [data-native-chat-composer-scope]'
  )!
  const rightEditor = container.querySelector<HTMLElement>(
    '[data-right-pane] [data-native-chat-prompt-editor]'
  )!
  const rightToolbar = container.querySelector<HTMLElement>(
    '[data-right-pane] [data-bot-item-composer-toolbar]'
  )!
  const rightFooter = container.querySelector<HTMLElement>(
    '[data-right-pane] [data-bot-item-composer-footer]'
  )!

  const privateGutter = container.querySelector<HTMLElement>(
    '[data-private-pane] [data-composer-field]'
  )!.firstElementChild!
  const privateCard = container.querySelector<HTMLElement>(
    '[data-private-pane] [data-native-chat-dock-pinned]'
  )!

  for (const token of COMPOSER_DOCK_VERTICAL_PADDING.split(' ')) {
    expect(leftGutter.className).toContain(token)
    expect(rightColumn.className).toContain(token)
  }
  for (const token of `${COMPOSER_CARD_RADIUS} ${COMPOSER_CARD_PADDING}`.split(' ')) {
    expect(leftCard.className).toContain(token)
    expect(rightCard.className).toContain(token)
  }
  for (const token of COMPOSER_EDITOR_MIN_HEIGHT.split(' ')) {
    expect(rightEditor.className).toContain(token)
  }
  for (const token of COMPOSER_TOOLBAR_ROW_OFFSET.split(' ')) {
    expect(rightToolbar.className).toContain(token)
  }
  for (const token of COMPOSER_FOOTER_ROW_GEOMETRY.split(' ')) {
    expect(leftFooter.className).toContain(token)
    expect(rightFooter.className).toContain(token)
  }

  // One line across every pane: the context row's center, 21 + 22 / 2, and the tool row's center where nothing sits
  // under the card, 12 + 6 + 28 / 2, are both 32px above the pane's bottom edge, as is the 40px status strip's, 12 + 20.
  expect(container.querySelector('[data-private-pane] [data-composer-footer]')).toBeNull()
  expect(leftGutter.className).toContain('pb-[21px]')
  expect(privateGutter.className).toContain('pb-3')
  expect(privateCard.className).toContain('pb-[6px]')
  expect(privateCard.querySelector('[data-composer-holiday-tool]')?.getAttribute('data-size')).toBe(
    'composer-icon'
  )
})
