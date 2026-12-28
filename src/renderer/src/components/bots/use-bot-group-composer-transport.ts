import {
  retainNativeChatAttachmentPreview,
  releaseNativeChatAttachmentPreview
} from '../native-chat/attachments/chips/native-chat-attachment-preview-lease'
// The group composer's structured transport: routes sends and attachment uploads to the room's host
// using a stable member session id, and falls back to text-only on older paired servers.
import { botErrorMessage } from './bot-presentation'
import { useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { botTarget, callBotRpc } from '@/lib/bot-hosts'
import { useStructuredAgentSessionHostCapabilityState } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { BOTS_GROUP_ATTACHMENTS_RUNTIME_CAPABILITY } from '../../../../shared/bot-runtime-capabilities'
import type { BotGroup, BotGroupMessage } from '../../../../shared/bots/bot-group'
import { createNonSecureContextUuid as createBrowserUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { NativeChatStructuredComposerTransport } from '../native-chat/composer/submit/native-chat-structured-composer-transport'
import type { BotGroupSession } from './BotGroupSessionReader'
import { useBotHostLabel } from './use-bot-host-label'

const NO_OPTIONS: NativeChatStructuredComposerTransport['optionsSurface'] = {
  getSnapshot: () => [],
  subscribe: () => () => {},
  setOption: async () => ({ snapshot: [] }),
  invokeAction: async () => ({ snapshot: [] })
}

async function sendBotGroupPost({
  group,
  threadId,
  message,
  imagePaths,
  text,
  onSent,
  onError
}: {
  group: BotGroup
  threadId: string | undefined
  message: BotGroupMessage
  imagePaths: readonly string[]
  text: string
  onSent: (message: BotGroupMessage) => void
  onError: (error: string | null) => void
}): Promise<boolean> {
  try {
    const { message: recorded } = await callBotRpc<{ message: BotGroupMessage }>(
      group,
      'bots.groups.send',
      {
        groupId: group.id,
        threadId,
        revision: group.revision,
        messageId: message.id,
        text,
        ...(imagePaths.length > 0 ? { images: imagePaths } : {})
      }
    )
    onSent(recorded)
    onError(null)
    return true
  } catch (error) {
    onError(botErrorMessage(error))
    return false
  }
}

export function useBotGroupComposerTransport({
  roomId,
  threadId,
  group,
  chosen,
  onSent,
  onError,
  onSubmitted
}: {
  roomId: string
  threadId: string | undefined
  group: BotGroup | undefined
  chosen: BotGroupSession | undefined
  onSent: (message: BotGroupMessage) => void
  onError: (error: string | null) => void
  onSubmitted?: () => void
}): NativeChatStructuredComposerTransport & {
  optimistic: BotGroupMessage | null
  optimisticPreviews?: readonly string[]
} {
  const t = useTranslate()
  const [pending, setPending] = useState<{
    message: BotGroupMessage
    previews: readonly string[]
  } | null>(null)
  const inFlight = useRef(false)
  const target = group ? botTarget(group) : null
  const runtimeEnvironmentId = target ? runtimeTargetEnvironmentId(target) : null
  const hostLabel = useBotHostLabel(group?.hostId ?? 'local')
  const remoteCapability = useStructuredAgentSessionHostCapabilityState(
    runtimeEnvironmentId !== null ? target : null,
    BOTS_GROUP_ATTACHMENTS_RUNTIME_CAPABILITY
  )
  // An unknown paired-host capability is treated as unsupported so older servers never see `images`.
  const hostTakesAttachments = runtimeEnvironmentId === null || remoteCapability === 'supported'
  const hostTooOldNotice = t(
    'bots.groups.attachmentsHostTooOld',
    '{{host}} needs an update to attach files in group chats.',
    { host: hostLabel ?? t('bots.items.comment.thisServer', 'This server') }
  )
  // Pick a stable member session so typing `@Bot` never changes the composer target mid-upload.
  const uploadSessionId = group?.members[0]?.sessionId ?? null
  const acceptsImages = Boolean(group && hostTakesAttachments && uploadSessionId)

  return {
    runtime: runtimeEnvironmentId ? 'remote' : 'local',
    sessionId: uploadSessionId ?? `bot-group:${roomId}`,
    runtimeEnvironmentId,
    ...(runtimeEnvironmentId !== null && !hostTakesAttachments
      ? { sessionPending: true, sessionPendingNotice: hostTooOldNotice }
      : {}),
    capturePresentation: chosen?.capturePresentation ?? (() => () => true),
    acceptsImages,
    worktreeId: group && folderWorkspaceKey(group.folderWorkspaceId),
    optionsSurface: chosen?.optionSurface ?? NO_OPTIONS,
    optionSnapshot: chosen?.optionSnapshot ?? [],
    optimistic:
      pending?.message.groupId === group?.id && pending?.message.threadId === threadId
        ? (pending?.message ?? null)
        : null,
    optimisticPreviews: pending?.previews,
    onSubmitted,
    sendOut: pending !== null,
    takesPendingAttachments: true,
    send: (text, attachments, request) => {
      if (!group || inFlight.current || (!text.trim() && !attachments.length)) {
        return false
      }
      if (attachments.length > 0 && !hostTakesAttachments) {
        onError(hostTooOldNotice)
        return false
      }
      const message: BotGroupMessage = {
        id: createBrowserUuid(),
        groupId: group.id,
        threadId,
        sequence: Number.MAX_SAFE_INTEGER,
        author: { kind: 'owner' },
        text,
        images: attachments.map(({ path }) => ({
          path,
          name: path.split(/[\\/]/).at(-1) ?? path,
          bytes: 0
        })),
        createdAt: Date.now(),
        turns: []
      }
      const previews = attachments.map(({ previewUrl }) => previewUrl ?? '')
      previews.forEach(retainNativeChatAttachmentPreview)
      inFlight.current = true
      setPending({ message, previews })
      request?.onCreated?.(message.id)
      const delivery = Promise.resolve()
        .then(async () => {
          const ready = request?.prepareAttachments
            ? await request.prepareAttachments(
                {
                  text,
                  attachments: attachments.map(({ path, previewUrl }) => ({
                    path,
                    previewUri: previewUrl ?? ''
                  }))
                },
                () => inFlight.current
              )
            : { text, attachments }
          return sendBotGroupPost({
            group,
            threadId,
            message,
            text: ready.text,
            imagePaths: ready.attachments?.map(({ path }) => path) ?? [],
            onSent,
            onError
          })
        })
        .catch((error: unknown) => {
          onError(botErrorMessage(error))
          return false
        })
      const settled = delivery
        .then((accepted) => {
          if (!accepted) {
            request?.restorePreparation?.()
          }
          request?.onSettled?.(accepted ? 'recorded' : 'returned')
          return accepted
        })
        .finally(() => {
          inFlight.current = false
          setPending(null)
          previews.forEach(releaseNativeChatAttachmentPreview)
        })
      return request?.restorePreparation ? true : settled
    },
    dispatchCommand: async (text) =>
      text.startsWith('/')
        ? {
            handled: true,
            accepted: false,
            error: t(
              'bots.groups.useEachBotSNativeSessionForCommands',
              'Use each bot’s native session for commands.'
            )
          }
        : { handled: false, accepted: false, error: null },
    onError
  }
}
