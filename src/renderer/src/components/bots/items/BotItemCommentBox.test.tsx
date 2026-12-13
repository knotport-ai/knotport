// @vitest-environment happy-dom
import { useRef } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { botRefKey } from '@/lib/bot-hosts'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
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

  // Card matches NativeChatComposerCard M1 geometry (rounded-[22px], 11/12/9/15 padding) inside pt-2 pb-4 column.
  expect(card?.className).toContain('rounded-[22px]')
  expect(card?.className).toContain('pt-[11px]')
  expect(card?.parentElement?.className).toContain('pt-2')
  expect(card?.parentElement?.className).toContain('pb-4')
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
