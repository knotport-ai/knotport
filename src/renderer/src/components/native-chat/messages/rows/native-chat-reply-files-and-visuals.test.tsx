// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { MessageRow } from './NativeChatMessageRow'

afterEach(cleanup)

it('draws a visual block below an attached file, whose own line is not shown', () => {
  const message: NativeChatMessage = {
    id: 'reply',
    role: 'assistant',
    source: 'transcript',
    timestamp: 1,
    blocks: [
      {
        type: 'text',
        text: 'Done.\n\n@/work/REPORT.md\n\n```kp-ui\n<Text>Two figures fixed</Text>\n```\n'
      }
    ]
  }
  const { container } = render(
    <TooltipProvider>
      <MessageRow
        message={message}
        expandSignal={false}
        onScrollMessageToTop={() => {}}
        structuredAttachments
      />
    </TooltipProvider>
  )
  expect(container.querySelector('[data-kp-ui-block]')?.textContent).toContain('Two figures fixed')
  expect(container.querySelector('[data-native-chat-code-block]')).toBeNull()
  expect(container.querySelectorAll('[data-file-attachment="embedded"]')).toHaveLength(1)
  expect(container.textContent).not.toContain('/work/')
})
