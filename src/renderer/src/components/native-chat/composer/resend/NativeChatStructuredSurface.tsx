import { rowsBesideStreamedText } from '../../../../../../shared/agent-session/view/structured-agent-session-streamed-text-rows'
import { NativeChatSurface } from '../../NativeChatSurface'
import type { NativeChatSurfaceState } from '../../use-native-chat-surface'
import { useMemo, type ReactNode } from 'react'
import { useAppStore } from '@/store'
import { useNativeChatViewGuard } from '../../pane/ownership/native-chat-view-memory'
import { useNativeChatSlackMirrorContext } from '../../slack-mirror/native-chat-slack-mirror'
import type { useStructuredAgentSession } from '../../session/structured/use-structured-agent-session'
import { nativeChatResendTargets, type ResendTarget } from './native-chat-resend-targets'
import {
  NativeChatResendActions,
  NativeChatResendSession,
  type ResendSession
} from './native-chat-resend-context'

type Props = Pick<ResendSession, 'transport' | 'agent'> & {
  controller: Pick<
    ReturnType<typeof useStructuredAgentSession>,
    'journalItems' | 'submissions' | 'epoch' | 'isWorking'
  >
  surface: NativeChatSurfaceState
  enabled: boolean
  children: ReactNode
}

export function NativeChatStructuredSurface({
  controller,
  surface,
  transport,
  agent,
  enabled,
  children
}: Props) {
  const viewer = useAppStore((s) => s.knotportProfileAuthStatus?.cloud?.userId)
  const { journalItems, submissions, epoch } = controller
  const rows = rowsBesideStreamedText(journalItems)
  const mirrored = useNativeChatSlackMirrorContext()?.link.mirrorPosts
  const scope = JSON.stringify([viewer, transport.runtimeEnvironmentId, transport.sessionId, epoch])
  const [edit, setEdit, readEdit] = useNativeChatViewGuard<{
    scope: string
    target: ResendTarget
  } | null>(`resend:${scope}`, null, 8)
  const target = edit?.scope === scope ? edit.target : undefined
  const targets = useMemo(
    () => nativeChatResendTargets(rows, submissions, viewer, mirrored),
    [rows, submissions, viewer, mirrored]
  )
  const actions = useMemo(
    () =>
      enabled
        ? {
            targetId: target?.messageId,
            targets,
            start: (next: ResendTarget) => {
              if (!readEdit() && targets.get(next.messageId) === next) {
                setEdit({ scope, target: next })
              }
            }
          }
        : null,
    [enabled, target, targets, readEdit, setEdit, scope]
  )
  const session = useMemo(
    () =>
      target
        ? {
            scope,
            target,
            agent,
            transport,
            available: enabled && targets.get(target.messageId)?.original === target.original,
            close: () => setEdit((current) => (current?.target === target ? null : current))
          }
        : null,
    [scope, target, agent, transport, enabled, targets, setEdit]
  )
  return (
    <NativeChatResendActions.Provider value={actions}>
      <NativeChatResendSession.Provider value={session}>
        <NativeChatSurface
          surface={surface}
          working={controller.isWorking}
          className="relative [container:native-chat-pane/size]"
        >
          {children}
        </NativeChatSurface>
      </NativeChatResendSession.Provider>
    </NativeChatResendActions.Provider>
  )
}
