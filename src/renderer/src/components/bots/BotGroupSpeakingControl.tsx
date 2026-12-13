// When a group's agents speak: the room's own setting in its title row, each member's exception in
// Manage members, and the default for new groups in Settings.
import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { callBotGroupRpc } from '@/lib/bot-group-rpc'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import {
  BOT_GROUP_SPEAKING,
  normalizeBotGroupSpeaking,
  sameBotGroupMemberSpeaking,
  type BotGroupMemberSpeaking,
  type BotGroupSpeaking
} from '../../../../shared/bots/bot-group-speaking'
import { botFailureMessage } from './bot-presentation'
import { speakingMemberId } from './bot-group-members-dialog-roster'

/** A member's choice in Manage members: one of the modes, or the group's setting. */
export type BotGroupMemberSpeakingChoice = BotGroupSpeaking | 'conversation'

export function botGroupSpeakingLabel(t: Translate, speaking: BotGroupSpeaking): string {
  return speaking === 'join_in'
    ? t('bots.speaking.joinIn', 'Can join in')
    : speaking === 'muted'
      ? t('bots.speaking.muted', 'Muted')
      : t('bots.speaking.whenMentioned', 'When mentioned')
}

function speakingDetail(t: Translate, speaking: BotGroupSpeaking): string {
  return speaking === 'join_in'
    ? t(
        'bots.speaking.joinInDetail',
        'Read every message and answer when they have something to add'
      )
    : speaking === 'muted'
      ? t('bots.speaking.mutedDetail', 'Read along but never answer')
      : t('bots.speaking.whenMentionedDetail', 'Answer when you @mention them')
}

function isSpeaking(value: string): value is BotGroupSpeaking {
  return BOT_GROUP_SPEAKING.some((speaking) => speaking === value)
}

/** The room's title-row control. Members with their own setting keep it; the menu says how many. */
export function BotGroupSpeakingPicker({
  group,
  onChange,
  onManageMembers
}: {
  group: BotGroup
  onChange: (group: BotGroup) => void
  onManageMembers: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const value = botGroupSpeakingLabel(t, group.speaking)
  const exceptions = Object.keys(group.memberSpeaking ?? {}).length
  const choose = async (speaking: BotGroupSpeaking): Promise<void> => {
    try {
      const result = await callBotGroupRpc<{ group: BotGroup }>(group, 'bots.groups.update', {
        groupId: group.id,
        revision: group.revision,
        speaking
      })
      // The room takes the result now so its next send carries the new revision.
      onChange(result.group)
    } catch (error) {
      toast.error(botFailureMessage(error) ?? String(error))
    }
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="xs-compact"
          aria-label={t('bots.speaking.agentsSpeakValue', 'Agents speak: {{value}}', { value })}
          className="max-w-64"
        >
          <span className="text-muted-foreground">
            {t('bots.speaking.agentsSpeak', 'Agents speak:')}
          </span>
          <span className="truncate text-foreground">{value}</span>
          <ChevronDown className="size-3 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuLabel>{t('bots.speaking.title', 'When agents speak here')}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={group.speaking}
          onValueChange={(next) => {
            if (isSpeaking(next) && next !== group.speaking) {
              void choose(next)
            }
          }}
        >
          {BOT_GROUP_SPEAKING.map((speaking) => (
            <DropdownMenuRadioItem key={speaking} value={speaking} indicator="check">
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{botGroupSpeakingLabel(t, speaking)}</span>
                <span className="text-xs text-muted-foreground">{speakingDetail(t, speaking)}</span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onManageMembers}>
          <span className="flex-1">{t('bots.speaking.perMember', 'Set for each member…')}</span>
          {exceptions > 0 ? (
            <span className="text-xs text-muted-foreground">
              {t('bots.speaking.ownSettingCount', '{{count}} set', { count: exceptions })}
            </span>
          ) : null}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A member row's exception: its own mode, or the group's setting, named with what it is now. */
export function BotGroupMemberSpeakingSelect({
  name,
  value,
  conversation,
  disabled,
  onChange
}: {
  name: string
  value: BotGroupMemberSpeakingChoice
  conversation: BotGroupSpeaking
  disabled: boolean
  onChange: (value: BotGroupMemberSpeakingChoice) => void
}): React.JSX.Element {
  const t = useTranslate()
  const label =
    value === 'conversation'
      ? botGroupSpeakingLabel(t, conversation)
      : botGroupSpeakingLabel(t, value)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost-muted"
          size="xs-compact"
          disabled={disabled}
          aria-label={t('bots.speaking.memberLabel', 'When {{name}} speaks', { name })}
          className="max-w-36"
        >
          <span className="truncate text-xs">{label}</span>
          <ChevronDown className="size-3 shrink-0" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => {
            if (next === 'conversation' || isSpeaking(next)) {
              onChange(next)
            }
          }}
        >
          <DropdownMenuRadioItem value="conversation" indicator="check">
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-xs">
                {t('bots.speaking.useConversation', 'Use conversation setting')}
              </span>
              <span className="text-[11px] text-muted-foreground">
                {botGroupSpeakingLabel(t, conversation)}
              </span>
            </span>
          </DropdownMenuRadioItem>
          <DropdownMenuSeparator />
          {BOT_GROUP_SPEAKING.map((speaking) => (
            <DropdownMenuRadioItem key={speaking} value={speaking} indicator="check">
              <span className="truncate text-xs">{botGroupSpeakingLabel(t, speaking)}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Manage members' speaking: a new group's from Settings, and each member's own while editing,
 *  sent with the roster on Save. */
export function useBotGroupMemberSpeakingDraft(group: BotGroup | undefined, saving: boolean) {
  const forNewGroup = normalizeBotGroupSpeaking(
    useAppStore((state) => state.settings?.botGroupSpeaking)
  )
  const [draft, setDraft] = useState<BotGroupMemberSpeaking>(() => group?.memberSpeaking ?? {})
  const changed = group !== undefined && !sameBotGroupMemberSpeaking(draft, group.memberSpeaking)
  const control = (bot: Bot): React.ReactNode => {
    if (!group) {
      return undefined
    }
    const memberId = speakingMemberId(bot, group)
    return (
      <BotGroupMemberSpeakingSelect
        name={bot.name}
        value={draft[memberId] ?? 'conversation'}
        conversation={group.speaking}
        disabled={saving}
        onChange={(value) =>
          setDraft((current) => {
            const rest = Object.fromEntries(
              Object.entries(current).filter(([id]) => id !== memberId)
            )
            return value === 'conversation' ? rest : { ...rest, [memberId]: value }
          })
        }
      />
    )
  }
  return { forNewGroup, draft, changed, control }
}

/** The Settings row: how agents speak in a group made from now on. */
export function BotGroupSpeakingDefaultSelect({
  value,
  onChange
}: {
  value: BotGroupSpeaking
  onChange: (value: BotGroupSpeaking) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        if (isSpeaking(next)) {
          onChange(next)
        }
      }}
    >
      <SelectTrigger
        size="sm"
        className="w-44"
        aria-label={t('bots.speaking.settingTitle', 'Agents in conversations')}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {BOT_GROUP_SPEAKING.map((speaking) => (
          <SelectItem key={speaking} value={speaking}>
            {botGroupSpeakingLabel(t, speaking)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
