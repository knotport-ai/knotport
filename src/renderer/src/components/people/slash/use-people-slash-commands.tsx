// What the People and group `/` commands do once chosen. Each one runs as itself or not at all: a
// discussion the server can't open is an error to read, never a quiet one-off question instead.
import { useCallback, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { botHostTarget } from '@/lib/bot-hosts'
import { useCollaborationCapabilities } from '@/lib/collaboration/use-collaboration-capabilities'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { ConversationOrigin } from '@/store/slices/ui/conversation-associated-tabs'
import type { ConversationId } from '../../../../../shared/conversations/chat-view'
import type { ConversationSummaryMessage } from '../../../../../shared/conversations/conversation-summary'
import type { AccountId } from '../../../../../shared/conversations/people'
import type {
  PeopleSlashChatKind,
  PeopleSlashContext
} from '../../../../../shared/conversations/people-slash-commands'
import { DelegateDialog, type DelegateTargetOption } from '../../conversations/DelegateDialog'
import { openGroupDocumentTab } from '../../conversations/shared/open-group-document-tab'
import { useConversationDelegations } from '../../conversations/use-conversation-delegations'
import { sharedSpacesApiFromWindow } from '../../shared-spaces/shared-spaces-api'
import { collaborationErrorMessage } from '../../shared-spaces/shared-spaces-errors'
import { ConversationSummaryCard } from './ConversationSummaryCard'
import { PeopleSlashPalette } from './PeopleSlashPalette'
import { useConversationSummary } from './use-conversation-summary'
import {
  usePeopleSlashMenu,
  type PeopleSlashDiscussPair,
  type PeopleSlashRun
} from './use-people-slash-menu'

export type PeopleSlashBots = Pick<
  PeopleSlashContext,
  'mentionableBots' | 'ownBotsHere' | 'peerBotsHere' | 'localBots'
>

/** Each of your Bots here with each other person's Bot here, the only pairs a discussion runs between. */
export function peopleSlashDiscussPairs(
  own: readonly PeopleSlashDiscussPair['from'][],
  peers: readonly PeopleSlashDiscussPair['to'][]
): PeopleSlashDiscussPair[] {
  return own.flatMap((from) => peers.map((to) => ({ key: `${from.botId}:${to.botId}`, from, to })))
}

async function openOrCreateDocument(
  accountId: AccountId,
  origin: ConversationOrigin & { conversationId: ConversationId },
  kind: PeopleSlashChatKind,
  title: string
): Promise<void> {
  const api = sharedSpacesApiFromWindow(accountId)
  if (!api) {
    throw new Error('Docs are not available in this window.')
  }
  const space = await api.ensureConversation(
    origin.conversationId,
    kind === 'group' ? 'group' : 'direct'
  )
  const wanted = title.toLocaleLowerCase()
  const existing = (await api.listDocuments(space.spaceId)).find(
    (document) => document.title.trim().toLocaleLowerCase() === wanted
  )
  openGroupDocumentTab(origin, existing ?? (await api.createDocument(space.spaceId, title)))
}

export function usePeopleSlashCommands({
  kind,
  accountId,
  origin,
  bots,
  privateMode = false,
  closed,
  pairs,
  delegateTargets,
  text,
  caret,
  disabled,
  write,
  summaryMessages,
  onAsk,
  onPrivate,
  onInvite,
  onPost
}: {
  kind: PeopleSlashChatKind
  accountId: AccountId
  origin: ConversationOrigin
  bots: PeopleSlashBots
  privateMode?: boolean
  closed: boolean
  pairs: readonly PeopleSlashDiscussPair[]
  delegateTargets: () => DelegateTargetOption[]
  text: string
  caret: number
  /** Another menu (the `@` list) has the keys. */
  disabled: boolean
  write: (text: string, caret: number) => void
  summaryMessages: () => ConversationSummaryMessage[]
  /** `/ask`: the draft becomes `@` and the rest, with the Bot list open on the `@`. */
  onAsk: (rest: string) => void
  onPrivate?: () => void
  onInvite?: () => void
  /** Sends text to the chat as your own message. */
  onPost: (text: string) => void
}) {
  const t = useTranslate()
  const conversationId = origin.conversationId ?? null
  const capabilities = useCollaborationCapabilities(accountId)
  const delegations = useConversationDelegations(conversationId)
  const summary = useConversationSummary(accountId, conversationId)
  const [delegating, setDelegating] = useState<{ subject: string } | null>(null)
  const busy = useRef(false)
  const { mentionableBots, ownBotsHere, peerBotsHere, localBots } = bots
  const documents = capabilities ? capabilities.spaces && capabilities.documents : null
  const context = useMemo<PeopleSlashContext>(
    () => ({
      kind,
      mentionableBots,
      ownBotsHere,
      peerBotsHere,
      localBots,
      privateMode,
      documents,
      closed: closed || conversationId === null,
      canInvite: onInvite !== undefined
    }),
    [
      closed,
      conversationId,
      documents,
      kind,
      localBots,
      mentionableBots,
      onInvite,
      ownBotsHere,
      peerBotsHere,
      privateMode
    ]
  )

  // Runs one at a time; a second Enter while a discussion or doc is opening does nothing.
  const once = useCallback(async (work: () => Promise<void>, failure: string) => {
    if (busy.current) {
      return
    }
    busy.current = true
    try {
      await work()
    } catch (error) {
      toast.error(failure, {
        description: error instanceof Error && error.message ? error.message : undefined
      })
    } finally {
      busy.current = false
    }
  }, [])

  const run = useCallback<PeopleSlashRun>(
    (id, argument, pair) => {
      const clear = () => write('', 0)
      switch (id) {
        case 'ask':
          onAsk(argument)
          return
        case 'delegate':
          clear()
          setDelegating({ subject: argument })
          return
        case 'discuss':
          if (!pair || !conversationId) {
            return
          }
          void once(
            async () => {
              await callRuntimeRpc(botHostTarget(pair.from.hostId), 'bots.discuss', {
                fromBotId: pair.from.botId,
                toBotId: pair.to.botId,
                conversationId,
                topic: argument
              })
              clear()
              toast.success(t('people.chat.slash.discussStarted', 'Discussion started'))
            },
            t('people.chat.slash.discussFailed', "Couldn't start the discussion")
          )
          return
        case 'summarize':
          clear()
          void summary.start(summaryMessages())
          return
        case 'doc':
          if (!origin.conversationId) {
            return
          }
          void once(
            async () => {
              await openOrCreateDocument(
                accountId,
                { ...origin, conversationId: origin.conversationId! },
                kind,
                argument
              ).catch((error: unknown) => {
                throw new Error(collaborationErrorMessage(error, t))
              })
              clear()
            },
            t('people.chat.slash.docFailed', "Couldn't open the document")
          )
          return
        case 'private':
          clear()
          onPrivate?.()
          return
        case 'invite':
          clear()
          onInvite?.()
      }
    },
    [
      accountId,
      conversationId,
      kind,
      onAsk,
      onInvite,
      onPrivate,
      once,
      origin,
      summary,
      summaryMessages,
      t,
      write
    ]
  )

  const menu = usePeopleSlashMenu({ kind, context, pairs, text, caret, disabled, write, run })

  const elements = (
    <>
      <PeopleSlashPalette menu={menu} />
      <ConversationSummaryCard summary={summary} disabled={context.closed} onPost={onPost} />
      {delegating ? (
        <DelegateDialog
          open
          onOpenChange={(open) => {
            if (!open) {
              setDelegating(null)
            }
          }}
          targets={delegateTargets()}
          initialSubject={delegating.subject}
          onSubmit={async (args) => (await delegations.createDelegation(args)) !== null}
        />
      ) : null}
    </>
  )

  return { menu, elements, handleKeyDown: menu.handleKeyDown }
}
