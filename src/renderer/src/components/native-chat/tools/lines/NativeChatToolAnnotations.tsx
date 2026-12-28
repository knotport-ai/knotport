import { useTranslate } from '@/i18n/use-translate'
import type { NativeChatToolCallBlock } from '../../../../../../shared/native-chat/native-chat-types'
import { useNativeChatLinkClick } from '../../links/actions/native-chat-link-click-context'
import {
  type NativeChatMcpIdentity,
  mcpToolIdentity,
  toolWebSearchResults
} from '../../../../../../shared/native-chat/tools/native-chat-tool-identity'

export function NativeChatToolName({
  name,
  mcpIdentity
}: {
  name: string
  mcpIdentity?: NativeChatMcpIdentity
}): React.JSX.Element {
  const identity = mcpToolIdentity(name, mcpIdentity)
  return identity ? (
    <span title={name} className="inline-flex min-w-0 items-center gap-1.5">
      <span className="truncate">{identity.server}</span>
      <span>/</span>
      <span className="truncate">{identity.tool}</span>
    </span>
  ) : (
    <>{name}</>
  )
}

/** The code a failed step exited with. */
export function NativeChatStepExitCode({ code }: { code: number }): React.JSX.Element {
  const t = useTranslate()
  return (
    <span className="shrink-0 rounded-full bg-chat-process-failed-pill px-1.5 font-mono text-xs leading-4 tabular-nums text-chat-process-failed">
      {t('components.native-chat.tool.exitCode', 'exit {{value0}}', { value0: code })}
    </span>
  )
}

/** Lines an edit added and removed, in muted sage and rose. */
export function NativeChatStepLineCounts({
  added,
  removed
}: {
  added: number
  removed: number
}): React.JSX.Element | null {
  return added === 0 && removed === 0 ? null : (
    <span
      className="ml-0.5 shrink-0 font-mono text-xs tabular-nums"
      data-native-chat-step-line-counts
    >
      {added > 0 ? <span className="text-chat-process-added">+{added}</span> : null}
      {added > 0 && removed > 0 ? ' ' : null}
      {removed > 0 ? <span className="text-chat-process-failed">−{removed}</span> : null}
    </span>
  )
}

export function NativeChatSearchResults({
  results
}: {
  results: NativeChatToolCallBlock['webSearchResults']
}): React.JSX.Element | null {
  const onLinkClick = useNativeChatLinkClick()
  const hits = toolWebSearchResults(results)
  if (hits.length === 0) {
    return null
  }
  return (
    <ul className="space-y-0.5 rounded-lg bg-chat-process-surface px-3.25 py-2.5 font-mono text-xs">
      {hits.map((hit) => (
        <li key={hit.url} className="min-w-0">
          <a
            href={hit.url}
            target="_blank"
            rel="noreferrer"
            className="block truncate text-chat-process-strong underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={(event) => {
              event.stopPropagation()
              onLinkClick?.(event, hit.url)
            }}
            onAuxClick={(event) => {
              if (event.button === 1) {
                event.stopPropagation()
                onLinkClick?.(event, hit.url)
              }
            }}
          >
            {hit.title}
            {hit.title !== hit.url ? (
              <span className="ml-1.5 text-chat-process">{hit.url}</span>
            ) : null}
          </a>
        </li>
      ))}
    </ul>
  )
}
