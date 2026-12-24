// The viewer's own sign-off tier for this pair, from the discussion's header: which tier, and whether it
// holds for every chat with that person or for this one alone. Only the owner ever sees it.
import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import type { ChatApi } from '../../../../../preload/api/chat/chat-api'
import type { ChatResult } from '../../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import type {
  DiscussionSignoffChange,
  DiscussionSignoffScope,
  DiscussionSignoffView
} from '../../../../../shared/conversations/discussion-signoff-policy'
import { getChatClientStore } from '../../people/chat-client-store'
import { signoffTierChoices, signoffTierName } from './signoff-tier-words'
import { discussionRefusal } from './use-discussion-decisions'

export function DiscussionSignoffMenu({
  delegation,
  signoff,
  ownBotId,
  peer,
  onChanged
}: {
  delegation: DelegationView
  signoff: DiscussionSignoffView
  ownBotId: string
  /** The owner of the other bot. */
  peer: { accountId: string; name: string }
  onChanged: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [saving, setSaving] = useState(false)
  // Shown at once; the timeline read after the change replaces it.
  const [chosen, setChosen] = useState<{
    from: DiscussionSignoffView
    to: DiscussionSignoffView
  } | null>(null)
  const current = chosen?.from === signoff ? chosen.to : signoff
  const scope: DiscussionSignoffScope = current.source === 'conversation' ? 'conversation' : 'pair'

  const save = async (
    call: (api: ChatApi) => Promise<ChatResult<DiscussionSignoffChange>>
  ): Promise<void> => {
    const { api } = getChatClientStore()
    if (!api) {
      return
    }
    setSaving(true)
    try {
      const result = await call(api)
      if (result.ok) {
        setChosen({ from: signoff, to: result.value.effective })
      } else {
        const message = discussionRefusal(result.error, t)
        if (message) {
          toast(message)
        }
      }
      onChanged()
    } catch {
      toast(t('people.discussion.signoff.failed', "Couldn't change the sign-off. Try again."))
    } finally {
      setSaving(false)
    }
  }

  const choices = signoffTierChoices(t)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="composer-pill"
          size="composer-pill"
          disabled={saving}
          data-discussion-signoff={current.tier}
          aria-label={t('people.discussion.signoff.label', 'Your sign-off: {{tier}}', {
            tier: signoffTierName(current.tier, t)
          })}
        >
          {signoffTierName(current.tier, t)}
          <ChevronDown aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" collisionPadding={12} className="w-72">
        <DropdownMenuLabel>
          {t('people.discussion.signoff.title', 'When a final draft is ready')}
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={current.tier}
          onValueChange={(value) => {
            const choice = choices.find(({ tier }) => tier === value)
            if (choice && choice.tier !== current.tier) {
              void save((api) =>
                api.setDiscussionSignoff({
                  delegationId: delegation.id,
                  tier: choice.tier,
                  scope
                })
              )
            }
          }}
        >
          {choices.map(({ tier, name, detail }) => (
            <DropdownMenuRadioItem
              key={tier}
              value={tier}
              indicator="check"
              data-signoff-tier={tier}
              className="items-start"
            >
              <span className="flex min-w-0 flex-col gap-0.5">
                <span>{name}</span>
                <span className="text-2xs leading-[15px] whitespace-normal text-muted-foreground">
                  {detail}
                </span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup
          value={scope}
          onValueChange={(value) => {
            if (value === scope) {
              return
            }
            void save((api) =>
              value === 'conversation'
                ? api.setDiscussionSignoff({
                    delegationId: delegation.id,
                    tier: current.tier,
                    scope: 'conversation'
                  })
                : // Without its own setting this chat follows the one for the person again.
                  api.deleteSignoffPolicy({
                    botId: ownBotId,
                    peerAccountId: peer.accountId,
                    conversationId: delegation.conversationId
                  })
            )
          }}
        >
          <DropdownMenuRadioItem value="pair" indicator="check" data-signoff-scope="pair">
            {t('people.discussion.signoff.allChats', 'All chats with {{name}}', {
              name: peer.name
            })}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem
            value="conversation"
            indicator="check"
            data-signoff-scope="conversation"
          >
            {t('people.discussion.signoff.thisChat', 'This chat only')}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
