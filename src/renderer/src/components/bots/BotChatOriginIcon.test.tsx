// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { BotChatStatusSlot } from './BotChatOriginIcon'

afterEach(cleanup)

describe('BotChatStatusSlot', () => {
  it.each(['idle', 'needs-you', 'replying'] satisfies BotChatTreeChat['live'][])(
    'keeps the leading glyph clean in the %s state',
    (live) => {
      const { container } = render(
        <TooltipProvider>
          <BotChatStatusSlot chat={{ origin: 'side', live }} />
        </TooltipProvider>
      )
      expect(container.querySelector('svg.lucide-message-square')).toBeTruthy()
      expect(
        container.querySelector('[style*="mask"], [data-glyph-unread-dot], [data-agent-spinner]')
      ).toBeNull()
    }
  )
})
