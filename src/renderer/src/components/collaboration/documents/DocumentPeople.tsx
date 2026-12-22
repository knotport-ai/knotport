import { PersonAvatar } from '@/components/people/PersonAvatar'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import type { CollaborationDocumentPresence } from '../../../../../shared/conversations/collaboration-document-wire'
import { useDocumentPersonFace } from './document-people'

const SHOWN_PEOPLE = 5

/** Everyone else who has the doc open right now. */
export function DocumentPeople({
  peers,
  conversationId
}: {
  peers: readonly CollaborationDocumentPresence[] | null
  conversationId: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const faceOf = useDocumentPersonFace(conversationId)
  const people = [...new Map((peers ?? []).map((peer) => [peer.accountId, peer])).values()]
  if (people.length === 0) {
    return null
  }
  return (
    <div
      role="group"
      aria-label={t('collaboration.documents.activePeople', 'People in this doc')}
      className="flex items-center gap-1 ps-1"
    >
      {people.slice(0, SHOWN_PEOPLE).map((peer) => {
        const name = peer.displayName ?? t('collaboration.documents.someone', 'Someone')
        return (
          <Tooltip key={peer.accountId}>
            <TooltipTrigger asChild>
              <span role="img" aria-label={name} data-document-person={peer.accountId}>
                <PersonAvatar
                  className="size-5 rounded-[5px] text-3xs"
                  name={name}
                  face={faceOf(peer.accountId)}
                />
              </span>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={4}>
              {name}
            </TooltipContent>
          </Tooltip>
        )
      })}
    </div>
  )
}
