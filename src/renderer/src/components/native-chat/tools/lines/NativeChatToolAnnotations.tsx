import { useTranslate } from '@/i18n/use-translate'
import type { NativeChatToolCallBlock } from '../../../../../../shared/native-chat/native-chat-types'
import { useNativeChatLinkClick } from '../../links/actions/native-chat-link-click-context'
import {
  nativeChatCallSeconds,
  nativeChatStepSeconds
} from '../../../../../../shared/native-chat/transcript/turns/native-chat-live-steps'
import { formatNativeChatDuration } from '../../../../../../shared/native-chat/transcript/turns/native-chat-duration'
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
      <span className="font-normal text-chat-foreground-faint">/</span>
      <span className="truncate font-normal">{identity.tool}</span>
    </span>
  ) : (
    <>{name}</>
  )
}

/** A step's seconds: the same number, in the same words, as the status line last showed. */
export function NativeChatStepSeconds({
  seconds
}: {
  seconds: number | null
}): React.JSX.Element | null {
  return seconds === null ? null : (
    <span
      data-native-chat-step-seconds
      className="shrink-0 font-sans text-xs tabular-nums text-chat-foreground-faint"
    >
      {formatNativeChatDuration(seconds)}
    </span>
  )
}

/** What a printed call says after its words: a failing exit code, then how long it took. */
export function NativeChatStepMetadata({
  block
}: {
  block: NativeChatToolCallBlock
}): React.JSX.Element | null {
  const t = useTranslate()
  const exitCode = Number.isSafeInteger(block.exitCode) ? block.exitCode : undefined
  const seconds = nativeChatCallSeconds(block)
  return (
    <>
      {exitCode ? (
        <span className="shrink-0 font-sans text-xs tabular-nums text-destructive">
          {t('components.native-chat.tool.exitCode', 'exit {{value0}}', { value0: exitCode })}
        </span>
      ) : null}
      {seconds === null && block.durationMs !== undefined ? (
        // A provider's own duration, for a call whose start or end the host did not see.
        <NativeChatStepSeconds seconds={nativeChatStepSeconds(0, block.durationMs)} />
      ) : (
        <NativeChatStepSeconds seconds={seconds} />
      )}
    </>
  )
}

/** Lines an edit added and removed, in muted green and red. */
export function NativeChatStepLineCounts({
  added,
  removed
}: {
  added: number
  removed: number
}): React.JSX.Element | null {
  return added === 0 && removed === 0 ? null : (
    <span className="shrink-0 text-xs tabular-nums" data-native-chat-step-line-counts>
      {added > 0 ? <span className="text-badge-success">+{added}</span> : null}
      {added > 0 && removed > 0 ? ' ' : null}
      {removed > 0 ? <span className="text-badge-error">−{removed}</span> : null}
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
    <ul className="space-y-0.5 rounded-lg bg-chat-code-surface p-2 font-mono text-xs text-chat-foreground">
      {hits.map((hit) => (
        <li key={hit.url} className="min-w-0">
          <a
            href={hit.url}
            target="_blank"
            rel="noreferrer"
            className="block truncate text-chat-foreground underline underline-offset-2 hover:text-chat-foreground-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
              <span className="ml-1.5 text-xs text-chat-foreground-faint">{hit.url}</span>
            ) : null}
          </a>
        </li>
      ))}
    </ul>
  )
}
