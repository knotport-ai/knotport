import { useRef } from 'react'
import { ListTodo } from 'lucide-react'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import {
  BotItemLinkHomeContext,
  resetBotItemLinkResolutionCache
} from '@/components/bots/items/bot-item-link-resolution'
import { botMentionToken } from '../../../../../shared/bots/bot-mention-context'
import { NativeChatTranscriptColumn } from '../NativeChatTranscriptColumn'
import { ItemChip } from '../bot-items/NativeChatBotItemNoteRow'
import type { NativeChatComposerInput } from '../composer/editor/native-chat-composer-input'
import { NativeChatPromptEditor } from '../composer/editor/NativeChatPromptEditor'
import { NativeChatEventRow } from '../messages/events/NativeChatEventRow'
import { NativeChatMentionNamesContext } from '../native-chat-markdown-mentions'
import { NativeChatBotMentionTargetContext } from '../native-chat-room-context'
import { NativeChatApprovalRecord } from '../prompts/NativeChatApprovalRecord'
import { NativeChatMarkdown } from './NativeChatMarkdown'

const HOME = { bot: fixtureCos, group: false }
const NAMES = ['Nora']
const NORA = { id: '52fbc8b4-69a9-4cf9-89ef-72499d00c3d7', name: 'Nora' }

const STATUSES = ['done', 'working', 'needs_you', 'planned'] as const

const PROSE = `**[空心圈核对](item:1)：已完成，结论也回复给 Supershu 了**

[空心圈核对](item:1)：已完成，请 @Nora 看一下 \`src/app.ts\` 的改动

Typography gap: [Fix header copy](item:2) is ready, ping @Nora about \`page.tsx\`

### [需要你确认](item:3) 标题 Heading

- 列表 [计划中的任务](item:4) and gyp descenders

这一段会换行，用来确认带标签的行和没有标签的行高度相同，行距不会被 [空心圈核对](item:1) 撑开。The paragraph wraps so lines with [Fix header copy](item:2) and lines without a pill keep the same height, jumping quickly.`

function setup(): void {
  resetBotItemLinkResolutionCache()
  const runtime = window.api.runtime
  const fallback = runtime.call
  Reflect.set(window.api, 'runtime', {
    ...runtime,
    call: async (request: Parameters<typeof fallback>[0]) =>
      request.method === 'bots.items.owner.resolveLinks'
        ? {
            ok: true,
            result: {
              links: Object.fromEntries(
                STATUSES.map((status, index) => [
                  String(index + 1),
                  {
                    uid: `item-${index + 1}`,
                    number: index + 1,
                    title: status,
                    status,
                    ownerBotId: fixtureCos.id,
                    ownerBotName: fixtureCos.name
                  }
                ])
              )
            }
          }
        : fallback(request)
  })
}

async function waitForPills(frame: HTMLElement): Promise<void> {
  const deadline = Date.now() + 5000
  while (!frame.querySelector('.native-chat-markdown [data-bot-item-status]')) {
    if (Date.now() > deadline) {
      throw new Error('The item links never resolved')
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

/** Item links, mentions and code in Chinese and English prose, then the chat's other inline pills. */
export const prose = defineFixture({
  width: 560,
  setup,
  interact: waitForPills,
  render: () => (
    <div className="native-chat-appearance">
      <BotItemLinkHomeContext value={HOME}>
        <NativeChatMentionNamesContext value={NAMES}>
          <NativeChatTranscriptColumn>
            <NativeChatMarkdown content={PROSE} variant="document" className="text-sm" />
            <NativeChatApprovalRecord
              line={{
                tone: 'allowed',
                sentence: '已允许 <tool>{{tool}}</tool> 运行 and typing',
                values: { tool: 'Bash 命令' },
                detail: null,
                at: null
              }}
            />
            <NativeChatEventRow icon={<ListTodo className="size-3.5" aria-hidden />}>
              <span className="shrink-0">完成 Closed</span>
              <ItemChip
                item={{ uid: 'item-1', number: 1, title: '空心圈核对 gyp', status: 'done' }}
              />
            </NativeChatEventRow>
          </NativeChatTranscriptColumn>
        </NativeChatMentionNamesContext>
      </BotItemLinkHomeContext>
    </div>
  )
})

function Composer(): React.JSX.Element {
  const inputRef = useRef<NativeChatComposerInput>(null)
  return (
    <NativeChatBotMentionTargetContext value={() => undefined}>
      <div className="native-chat-appearance">
        <NativeChatPromptEditor
          inputRef={inputRef}
          initialValue={`请 ${botMentionToken(NORA)} 看一下这个改动 and typing`}
          disabled={false}
          placeholder=""
          onChange={() => {}}
          onSelect={() => {}}
          className="w-full bg-chat-composer-surface px-2 py-1 text-sm text-foreground outline-none"
        />
      </div>
    </NativeChatBotMentionTargetContext>
  )
}

/** The composer's pills, in the text being written. */
export const composer = defineFixture({ width: 560, render: () => <Composer /> })
