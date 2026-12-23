import { useLayoutEffect } from 'react'
import { defineFixture } from '@/component-fixtures/component-fixture'
import { FixturePeople, readySnapshot } from '@/component-fixtures/fixture-people'
import { useAppStore } from '@/store'
import { ChatWorkspaceFixture } from '../native-chat/ChatWorkspaceFixture'
import { resetChatClientStoreForTest } from '../people/chat-client-store'
import { createBenchChatApi } from '../people/conversation-transcript-memory-bench-api'
import { BENCH_ME_ID, buildBenchDataset } from '../people/conversation-transcript-memory-bench-data'
import { ChatMessageAttachments } from '../people/composer/ChatMessageAttachments'
import { ForwardBatchDialog } from './ForwardBatchDialog'
import { forwardUnits } from './message-batch'

const SENT_AT = Date.parse('2026-12-22T19:51:00')

const REPLY = `四个仓库的本地现在都在 \`main\` 上，和远程 \`main\` 完全一致，没有冲突。

| 仓库 | 本地分支 | 结果 |
|---|---|---|
| \`app-gateway\` | \`main\` | 本来就是最新，没动 |
| \`app-mobile\` | \`main\` | 快进 39 个提交 |
| \`app-server\` | \`main\` | 切到 \`main\`，快进 12 个提交 |

有两处我没有照常规合并，需要你知道：

- **电脑端的远程 main 被强推改写过历史。** 旧分支 \`gateway/public-relay\` 原样保留，备份在 \`backup/main-before-rewrite\`。
- **服务端那批未提交的改动存进了 stash。** 原分支 \`gateway/account-routes\` 也还在。

工作项已交付，等你验收。`

const RECORD = [
  { authorName: 'Maya Chen', body: '现在把所有端的 main 最新的代码拉到我本地，如果有冲突先告诉我' },
  { authorName: 'Robin', body: REPLY },
  { authorName: 'Maya Chen', body: '是拉取 main 合入到我本地分支，不是切换' },
  {
    authorName: 'Robin',
    body: `抱歉，上一轮理解错了。现在已改回来：\n\n${REPLY}\n\n最后一条消息完整显示。`
  }
]

const [data] = buildBenchDataset(4, 1)
data!.contact.name = 'Maya Chen'
data!.contact.handle = '@mayachen'
const batch = {
  source: 'Robin',
  messages: RECORD.map((message, index) => ({
    ...message,
    id: String(index),
    timestamp: SENT_AT + index * 120_000
  }))
}
const unit = forwardUnits(batch, false, '')![0]!
for (const message of data!.directMessages) {
  message.senderKind = 'person'
  message.senderBotId = null
  message.kind = 'text'
  message.body = '收到，我看一下合并结果。'
  delete message.metadata
}
Object.assign(data!.directMessages.at(-1)!, { body: unit.text, metadata: unit.metadata })

const snapshot = { ...readySnapshot([data!.contact]), accountId: BENCH_ME_ID }

function Workspace(): React.JSX.Element {
  useLayoutEffect(() => {
    useAppStore.getState().openContactChat({ accountId: BENCH_ME_ID, personId: data!.contact.id })
  }, [])
  return (
    <FixturePeople snapshot={snapshot}>
      <ChatWorkspaceFixture />
    </FixturePeople>
  )
}

function setup(): void {
  Reflect.set(window.api.people, 'nearby', undefined)
  resetChatClientStoreForTest()
  Reflect.set(window.api, 'chat', createBenchChatApi([structuredClone(data!)]).api)
}

/** A record taller than the window, opened from a direct chat's virtualized transcript. */
export const directChat = defineFixture({
  width: 1240,
  store: { workspaceSessionReady: true, persistedUIReady: true, sidebarOpen: true },
  setup,
  render: () => <Workspace />
})

export const forwardBatch = defineFixture({
  width: 560,
  setup,
  render: () => (
    <FixturePeople snapshot={snapshot}>
      <ForwardBatchDialog batch={batch} close={() => {}} complete={() => {}} />
    </FixturePeople>
  )
})

const PORTRAIT = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="2400"><rect width="900" height="2400" fill="slategray"/></svg>'
)}`

/** The sender's side of an attached portrait screenshot; clicking it opens the preview. */
export const imagePreview = defineFixture({
  width: 560,
  render: () => (
    <ChatMessageAttachments
      attachments={[
        {
          id: 'portrait',
          kind: 'image',
          name: 'portrait.png',
          mimeType: 'image/png',
          dataUrl: PORTRAIT,
          width: 900,
          height: 2400,
          sizeBytes: 1024
        }
      ]}
    />
  )
})
