import { AtSign, MessagesSquare, VolumeX } from 'lucide-react-native'
import { botFailureMessage } from './bot-failure-message'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import type { Translate } from '../i18n/mobile-i18n'
import { ActionSheetModal } from '../components/sheets/ActionSheetModal'
import { botGroupRoom, type BotGroup } from '../../../src/shared/bots/bot-group'
import type { BotGroupSpeaking } from '../../../src/shared/bots/bot-group-speaking'
import type { BotGroupTranscriptAction } from '../../../src/shared/bots/bot-group-transcript'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { groupUpdate } from './bot-group-operations'

export function mobileBotGroupSpeakingLabel(t: Translate, speaking: BotGroupSpeaking): string {
  return speaking === 'join_in'
    ? t('bots.speaking.joinIn', 'Can join in')
    : speaking === 'muted'
      ? t('bots.speaking.muted', 'Muted')
      : t('bots.speaking.whenMentioned', 'When mentioned')
}

/** When the group's agents speak. Members with their own setting keep it; the sheet says how many. */
export function MobileBotGroupSpeakingSheet({
  visible,
  group,
  threadId,
  client,
  apply,
  onError,
  onClose
}: {
  visible: boolean
  group: BotGroup
  /** The room the sheet opened in, whose members the saved group is read for. */
  threadId: string | undefined
  client: RpcClient
  apply: (action: BotGroupTranscriptAction) => void
  onError: (message: string) => void
  onClose: () => void
}) {
  const t = useMobileTranslation()
  const exceptions = Object.keys(group.memberSpeaking ?? {}).length
  const choose = async (speaking: BotGroupSpeaking) => {
    try {
      const result = groupUpdate.interpret(
        await groupUpdate.request(client, {
          groupId: group.id,
          revision: group.revision,
          speaking
        })
      )
      apply({ kind: 'group', group: botGroupRoom(result.group, threadId) })
      onClose()
    } catch (error) {
      onError(botFailureMessage(error) ?? String(error))
    }
  }
  const choice = (speaking: BotGroupSpeaking, icon: typeof AtSign, hint: string) => ({
    label: mobileBotGroupSpeakingLabel(t, speaking),
    icon,
    hint,
    checked: group.speaking === speaking,
    onPress: () => void choose(speaking),
    skipAutoClose: true
  })
  return (
    <ActionSheetModal
      visible={visible}
      title={t('bots.speaking.title', 'When agents speak here')}
      message={
        exceptions > 0
          ? t('bots.speaking.ownSettingNote', '{{count}} members have their own setting.', {
              count: exceptions,
              defaultValue_one: '1 member has its own setting.'
            })
          : undefined
      }
      actions={[
        choice(
          'when_mentioned',
          AtSign,
          t('bots.speaking.whenMentionedDetail', 'Answer when you @mention them')
        ),
        choice(
          'join_in',
          MessagesSquare,
          t(
            'bots.speaking.joinInDetail',
            'Read every message and answer when they have something to add'
          )
        ),
        choice('muted', VolumeX, t('bots.speaking.mutedDetail', 'Read along but never answer'))
      ]}
      onClose={onClose}
    />
  )
}
