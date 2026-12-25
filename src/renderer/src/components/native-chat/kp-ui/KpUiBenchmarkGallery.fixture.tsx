// The kp-ui benchmark drawn as a gallery in the Quiet theme: the reference blocks, and the answers a
// live run saved under benchmark/live/<agent>/. Photos stay placeholders, since no service answers.
import { useMemo } from 'react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import manifest from '../../../../../shared/kp-ui/benchmark/kp-ui-benchmark-prompts.json'
import {
  readKpUiBenchmarkPrompts,
  scoreKpUiBenchmarkAnswer
} from '../../../../../shared/kp-ui/benchmark/kp-ui-benchmark-score'
import { NativeChatMarkdown } from '../markdown/NativeChatMarkdown'
import {
  NativeChatBotKickoffContext,
  type NativeChatBotKickoffView
} from '../native-chat-bot-kickoff-view'
import { NativeChatInSubagentSheet } from '../subagents/native-chat-subagent-sheet-context'
import { KpUiMessageScope } from './KpUiMessageScope'
import { KpUiReplyCodeBlock } from './KpUiReplyCodeBlock'

const reference = import.meta.glob<string>(
  '../../../../../shared/kp-ui/benchmark/fixtures/*.kp-ui',
  {
    query: '?raw',
    import: 'default',
    eager: true
  }
)
const live = import.meta.glob<string>('../../../../../shared/kp-ui/benchmark/live/*/*.kp-ui', {
  query: '?raw',
  import: 'default',
  eager: true
})
const prompts = new Map(readKpUiBenchmarkPrompts(manifest).map((prompt) => [prompt.id, prompt]))

type Entry = {
  readonly key: string
  readonly agent: string | null
  readonly id: string
  readonly source: string
}

function entriesOf(files: Record<string, string>): Entry[] {
  return Object.entries(files)
    .map(([file, source]) => {
      const [, agent = null, id = ''] = /(?:live\/([^/]+)\/)?([^/]+)\.kp-ui$/.exec(file) ?? []
      return { key: file, agent, id, source }
    })
    .sort((a, b) => `${a.agent ?? ''}/${a.id}`.localeCompare(`${b.agent ?? ''}/${b.id}`))
}

function Block({ entry }: { entry: Entry }): React.JSX.Element {
  const content = `\`\`\`kp-ui\n${entry.source}\n\`\`\`\n`
  const chat = useMemo(
    (): NativeChatBotKickoffView => ({
      live: false,
      send: () => Promise.resolve(true),
      sendBlockedReason: () => undefined,
      bot: null,
      sessionId: 'gallery',
      firstScreen: null,
      firstKickoffId: null
    }),
    []
  )
  const prompt = prompts.get(entry.id)
  const passed = prompt ? scoreKpUiBenchmarkAnswer(prompt, content).passed : false
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3 text-xs">
        <span className="font-semibold text-chat-foreground-strong">
          {entry.agent ? `${entry.agent} · ` : ''}
          {prompt?.title ?? entry.id}
        </span>
        <span className={passed ? 'text-chat-foreground-faint' : 'font-semibold text-destructive'}>
          {passed ? 'Passes' : 'Fails'}
        </span>
      </div>
      <NativeChatBotKickoffContext.Provider value={chat}>
        <NativeChatInSubagentSheet value={false}>
          <KpUiMessageScope messageId={entry.key} content={content}>
            <NativeChatMarkdown
              rowKey={entry.key}
              content={content}
              streaming={false}
              variant="document"
              renderCodeBlock={KpUiReplyCodeBlock}
            />
          </KpUiMessageScope>
        </NativeChatInSubagentSheet>
      </NativeChatBotKickoffContext.Provider>
    </section>
  )
}

/** Rows of one block, or two side by side when wide; each row is shot as an image of its own. */
function Gallery({ entries, wide }: { entries: Entry[]; wide: boolean }): React.JSX.Element {
  const across = wide ? 2 : 1
  const rows = Array.from({ length: Math.ceil(entries.length / across) }, (_, row) =>
    entries.slice(row * across, row * across + across)
  )
  return (
    <TooltipProvider>
      <div className="flex flex-col bg-chat-canvas text-chat-foreground">
        {rows.length === 0 ? (
          <p className="p-4 text-sm text-chat-foreground-faint">No answers saved yet.</p>
        ) : (
          rows.map((row) => (
            <div
              key={row[0]?.key}
              data-kp-ui-gallery-row
              className={cn(
                'grid items-start gap-x-10 p-4 pb-8',
                wide ? 'grid-cols-2' : 'grid-cols-1'
              )}
            >
              {row.map((entry) => (
                <Block key={entry.key} entry={entry} />
              ))}
            </div>
          ))
        )}
      </div>
    </TooltipProvider>
  )
}

/** The Quiet theme, and a photo search that finds nothing, as when offline. */
function setup(): void {
  document.documentElement.dataset.appIcon = 'quiet'
  Object.assign(window.api.people, {
    searchImage: () =>
      Promise.resolve({ ok: true, value: { found: false, reason: 'upstream_unavailable' } })
  })
}

const galleryOf = (files: Record<string, string>, width: number) =>
  defineFixture({
    width,
    setup,
    render: () => <Gallery entries={entriesOf(files)} wide={width > 900} />
  })

export const reference390 = galleryOf(reference, 390)
export const reference1280 = galleryOf(reference, 1280)
export const live390 = galleryOf(live, 390)
export const live1280 = galleryOf(live, 1280)
