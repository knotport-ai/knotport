// Bot settings: how this bot's owner signs what it agrees with each person's bots. The timeline of one
// discussion changes the same settings; this lists them all, with those that hold for a single chat.
import { useCallback, useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import type { ChatApi } from '../../../../../preload/api/chat/chat-api'
import type { Bot } from '../../../../../shared/bot-types'
import type { ChatResult } from '../../../../../shared/conversations/chat-view'
import {
  discussionSignoffTierOf,
  type DiscussionSignoffPolicyView
} from '../../../../../shared/conversations/discussion-signoff-policy'
import {
  signoffFullAccessNote,
  signoffTierChoices
} from '../../conversations/discussion/signoff-tier-words'
import { discussionRefusal } from '../../conversations/discussion/use-discussion-decisions'
import { getChatClientStore } from '../../people/chat-client-store'
import { contactDisplayName } from '../../people/people-view-model'
import { useChatStoreSelection } from '../../people/use-chat-store-selection'
import { usePeople } from '../../people/use-people'
import { SettingsInsetGroup, SettingsInsetRow } from './BotSettingsRows'

export function BotDiscussionSignoffGroup({ bot }: { bot: Bot }): React.JSX.Element | null {
  const { ready } = useChatStoreSelection((snapshot) => ({ ready: snapshot.status === 'ready' }))
  return ready && !bot.shareViewer ? <SignoffPolicies key={bot.id} bot={bot} /> : null
}

function useSignoffPolicies(botId: string) {
  const t = useTranslate()
  const { revision } = useChatStoreSelection((snapshot) => ({
    revision: snapshot.status === 'ready' ? (snapshot.signoffPolicyRevision ?? 0) : 0
  }))
  const [policies, setPolicies] = useState<readonly DiscussionSignoffPolicyView[] | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let stopped = false
    void getChatClientStore()
      .api?.listSignoffPolicies({ botId })
      .then(
        (result) => {
          if (!stopped && result.ok) {
            setPolicies(result.value)
          }
        },
        () => undefined
      )
    return () => {
      stopped = true
    }
  }, [botId, revision, attempt])
  const save = useCallback(
    async (call: (api: ChatApi) => Promise<ChatResult<unknown>>): Promise<void> => {
      const { api } = getChatClientStore()
      if (!api) {
        return
      }
      setBusy(true)
      try {
        const result = await call(api)
        const message = result.ok ? null : discussionRefusal(result.error, t)
        if (message) {
          toast(message)
        }
        setAttempt((count) => count + 1)
      } catch {
        toast(t('people.discussion.signoff.failed', "Couldn't change the sign-off. Try again."))
      } finally {
        setBusy(false)
      }
    },
    [t]
  )
  return { policies, busy, save }
}

function SignoffPolicies({ bot }: { bot: Bot }): React.JSX.Element | null {
  const t = useTranslate()
  const { policies, busy, save } = useSignoffPolicies(bot.id)
  const { snapshot } = usePeople()
  const { groups } = useChatStoreSelection((chat) => ({
    groups: chat.status === 'ready' ? chat.groups : undefined
  }))
  const contacts = snapshot.kind === 'ready' ? snapshot.contacts : []
  // A server without sign-off tiers answers nothing, and there is nothing to set.
  if (!policies) {
    return null
  }
  const nameOf = (accountId: string): string => {
    const contact = contacts.find(({ id }) => id === accountId)
    return (
      (contact && contactDisplayName(contact)) ||
      groups?.flatMap(({ members }) => members).find((member) => member.accountId === accountId)
        ?.displayName ||
      t('people.discussion.unknownPerson', 'Someone')
    )
  }
  const choices = signoffTierChoices(t)
  const unset = contacts.filter(
    ({ id }) =>
      !policies.some(({ peerAccountId, conversationId }) => peerAccountId === id && !conversationId)
  )
  const addLabel = t('bots.settingsView.discussions.add', 'Choose a person')
  return (
    <SettingsInsetGroup
      title={t('bots.settingsView.discussions.title', 'Discussion sign-off')}
      foot={
        policies.some(({ tier }) => tier === 'full_access')
          ? t('bots.settingsView.discussions.fullAccessFoot', 'Full access: {{note}}', {
              note: signoffFullAccessNote(t)
            })
          : undefined
      }
    >
      {policies.map((policy) => {
        const { botId, peerAccountId, conversationId } = policy
        const name = nameOf(peerAccountId)
        const key = { botId, peerAccountId, conversationId }
        const removeLabel = t(
          'bots.settingsView.discussions.remove',
          'Remove setting for {{name}}',
          {
            name
          }
        )
        return (
          <SettingsInsetRow
            key={policy.id}
            title={t('bots.settingsView.discussions.person', "{{name}}'s Bots", { name })}
            detail={
              conversationId
                ? (groups?.find(({ id }) => id === conversationId)?.title ??
                  t('people.discussion.signoff.thisChatOnly', 'In one chat only'))
                : undefined
            }
            wrapEnd
            end={
              <>
                <Select
                  value={policy.tier}
                  disabled={busy}
                  onValueChange={(value) =>
                    void save((api) =>
                      api.putSignoffPolicy({
                        ...key,
                        tier: discussionSignoffTierOf(value),
                        expectedVersion: policy.version
                      })
                    )
                  }
                >
                  <SelectTrigger
                    size="xs"
                    data-signoff-policy={policy.id}
                    aria-label={t(
                      'bots.settingsView.discussions.tierFor',
                      'Sign-off with {{name}}',
                      {
                        name
                      }
                    )}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {choices.map(({ tier, name: tierName }) => (
                      <SelectItem key={tier} value={tier}>
                        {tierName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  variant="muted-field-icon"
                  size="icon-xs"
                  aria-label={removeLabel}
                  title={removeLabel}
                  disabled={busy}
                  onClick={() => void save((api) => api.deleteSignoffPolicy(key))}
                >
                  <X />
                </Button>
              </>
            }
          />
        )
      })}
      <SettingsInsetRow
        title={
          policies.length === 0
            ? t('people.discussion.signoff.askEveryTime', 'Ask every time')
            : t('bots.settingsView.discussions.everyoneElse', 'Everyone else: ask every time')
        }
        detail={t(
          'bots.settingsView.discussions.detail',
          "You approve each final draft this Bot agrees with another person's Bot."
        )}
        wrapDetail
        wrapEnd
        end={
          unset.length > 0 ? (
            <Select
              // Never holds a choice: the person picked gets a row of their own.
              value=""
              disabled={busy}
              onValueChange={(accountId) =>
                void save((api) =>
                  api.putSignoffPolicy({
                    botId: bot.id,
                    peerAccountId: accountId,
                    tier: 'ask_every_time'
                  })
                )
              }
            >
              <SelectTrigger size="xs" aria-label={addLabel}>
                <SelectValue placeholder={addLabel} />
              </SelectTrigger>
              <SelectContent>
                {unset.map((contact) => (
                  <SelectItem key={contact.id} value={contact.id}>
                    {contactDisplayName(contact)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : undefined
        }
      />
    </SettingsInsetGroup>
  )
}
