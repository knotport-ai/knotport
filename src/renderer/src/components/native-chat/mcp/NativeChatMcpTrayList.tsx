import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  groupAgentSessionMcpServers,
  KNOTPORT_MCP_SOURCE
} from '../../../../../shared/agent-session/view/agent-session-mcp-server-presentation'
import { isTrayAtRest, mcpSourceLabel } from './native-chat-mcp-server-text'
import { NativeChatMcpServerRow } from './NativeChatMcpServerRow'
import type { McpTrayViewProps } from './NativeChatMcpTray'

export function McpTrayList({
  state,
  agentLabel,
  runtime,
  hostName,
  signInWithKnotport,
  run,
  dismissSignIn,
  openUrl
}: McpTrayViewProps): React.JSX.Element {
  const t = useTranslate()
  const pending = state.pending
  const atRest = isTrayAtRest(state)
  const groups = groupAgentSessionMcpServers(state.servers)
  // Knotport's group sits above the agent's own, so the list grows to keep them in view.
  const tall = groups.some((group) => group.source === KNOTPORT_MCP_SOURCE)
  return (
    <div
      className={cn(
        'scrollbar-sleek overflow-y-auto border-t border-border py-1',
        tall ? 'max-h-80' : 'max-h-52'
      )}
    >
      {groups.map((group) => {
        // Servers the agent reports no source for are its own; under Knotport's, say whose.
        const label =
          group.source !== null ? mcpSourceLabel(group.source, t) : tall ? agentLabel : undefined
        return (
          <div key={group.source ?? ''}>
            {label ? (
              <p className="px-3 pt-1.5 pb-0.5 font-mono text-3xs font-semibold text-muted-foreground">
                {label}
              </p>
            ) : null}
            <ul role="list" aria-label={label}>
              {group.servers.map((server) => (
                <NativeChatMcpServerRow
                  key={server.name}
                  server={server}
                  runtime={runtime}
                  hostName={hostName}
                  {...(signInWithKnotport &&
                  server.knotport?.signsIn &&
                  server.knotport.url !== null
                    ? { signInWithKnotport: () => signInWithKnotport(server) }
                    : {})}
                  signIn={state.signIn?.server === server.name ? state.signIn : null}
                  pending={pending?.server === server.name ? pending : null}
                  busy={pending !== null}
                  failure={state.failure}
                  run={run}
                  dismissSignIn={dismissSignIn}
                  openUrl={openUrl}
                  atRest={atRest}
                />
              ))}
            </ul>
          </div>
        )
      })}
    </div>
  )
}
