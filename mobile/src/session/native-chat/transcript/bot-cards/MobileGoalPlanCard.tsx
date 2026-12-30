// What the Superagent understood from its owner's words, as the desktop's card: one line for each
// proposal it would answer. The host holds Confirm to it: every line is answered as shown, or none is.
import { Text, View } from 'react-native'
import {
  goalExecutorName,
  type GoalPlanCard
} from '../../../../../../src/shared/bots/bot-goal-rollup-cards'
import { useHostBotsEntry } from '../../../../bots/host-bot-store'
import { formatPhoneSnoozeTime } from '../../../../bots/items/bot-item-snooze-time'
import { useNow } from '../../../../hooks/use-now'
import { intlLocaleFor } from '../../../../i18n/ui-intl-locale'
import { useMobileTranslation, useMobileUiLocale } from '../../../../i18n/use-mobile-translation'
import { typography } from '../../../../theme/mobile-theme'
import { useThemedStyles } from '../../../../theme/themed-styles'
import { scaledType } from '../messages/mobile-native-chat-message-styles'
import { MobileNativeChatNoticePill } from '../notices/MobileNativeChatNoticePill'
import { useMobileBotCardHost } from './mobile-bot-card-host'
import {
  mobilePlanLineStanding,
  mobilePlanOver,
  mobileProposalReach,
  mobileProposalStarted
} from './mobile-goal-card-copy'
import {
  goalCardStyles,
  MobileGoalAsk,
  MobileGoalCard,
  MobileGoalCardEntry,
  MobileGoalMates,
  MobileGoalUnread
} from './MobileGoalCardParts'
import { useMobileAnswering, useMobileHostReach } from './use-mobile-answering'
import { useMobileGoalPlan } from './use-mobile-goal-plan'

export function MobileGoalPlanCard({
  card,
  fontScale
}: {
  card: GoalPlanCard
  fontScale: number
}): React.JSX.Element {
  const t = useMobileTranslation()
  const styles = useThemedStyles(goalCardStyles)
  const intlLocale = intlLocaleFor(useMobileUiLocale())
  const host = useMobileBotCardHost()
  const client = host?.client ?? null
  const now = useNow(60_000)
  const { plan, failed, canConfirm, confirm, retry } = useMobileGoalPlan(
    client,
    card.botId,
    card.planId
  )
  const { reachable, offline } = useMobileHostReach(client)
  const blocked = !reachable || !canConfirm
  const answering = useMobileAnswering(blocked)
  const bots = useHostBotsEntry(host?.hostKey ?? null)?.bots
  const botOf = (id: string) => bots?.find((bot) => bot.id === id)
  const words = {
    accept: t('chat.botCards.goals.goAhead', 'Go ahead'),
    not_now: t('chat.botCards.offer.notNow', 'Not now'),
    snooze: t('chat.botCards.goals.snoozeUntil', 'Snooze until {{when}}', {
      when: formatPhoneSnoozeTime(card.snoozeUntil ?? 0, now, intlLocale)
    })
  }
  const meta = scaledType(typography.metaSize, fontScale, 4)
  const over = mobilePlanOver(plan, botOf(card.botId)?.name ?? 'Superagent', t)
  const waits = plan === undefined || plan?.standing === 'waiting'
  // Once confirmed, only a line that did not start needs its reason: with a lost answer nothing is wrong.
  const saysWhy = waits || plan?.lines.some((line) => line.standing === 'unstarted') === true
  return (
    <MobileGoalCard
      heading={
        waits
          ? t('chat.botCards.goals.plan', 'Confirm these answers')
          : plan?.standing === 'confirmed'
            ? t('chat.botCards.goals.planAnswered', 'Your answers')
            : t('chat.botCards.goals.planOver', 'Not confirmed')
      }
      fontScale={fontScale}
      testID={`goal-plan-card:${card.planId}`}
    >
      {card.actions.map(({ id, botId, botName, title, action, assignee, also = [] }) => {
        const line = plan?.lines.find((entry) => entry.id === id)
        const proposal = line?.proposal
        const standing = mobilePlanLineStanding(line, now, t)
        const starts = action === 'accept' && standing === null ? proposal : undefined
        const executor = goalExecutorName({ botId, botName, assignee }, (of) => botOf(of)?.name)
        return (
          <MobileGoalCardEntry
            key={id}
            bot={botOf(botId)}
            botName={botName}
            lead={words[action]}
            about={(starts && mobileProposalReach(starts, executor, t)) ?? undefined}
            standing={standing}
            started={standing !== null && mobileProposalStarted(proposal)}
            title={proposal?.title ?? title}
            settled={standing !== null}
            fontScale={fontScale}
          >
            {starts ? <MobileGoalAsk proposal={starts} fontScale={fontScale} /> : null}
            {standing === null || line?.standing === 'applied' ? (
              <MobileGoalMates
                mates={also.map((mate) => ({
                  id: mate.id,
                  title: mate.title,
                  botName: botOf(mate.botId)?.name ?? mate.botName,
                  outcome: null
                }))}
                fontScale={fontScale}
              />
            ) : null}
          </MobileGoalCardEntry>
        )
      })}
      {answering.error && saysWhy ? (
        <Text style={[styles.error, meta]}>{answering.error}</Text>
      ) : null}
      {plan?.standing === 'waiting' || (plan === undefined && failed) ? (
        <View style={styles.actions}>
          <MobileNativeChatNoticePill
            label={t('chat.botCards.goals.confirm', 'Confirm')}
            primary
            disabled={blocked || answering.busy}
            onPress={() => answering.run(confirm)}
          />
          <Text style={[styles.muted, meta]}>
            {t('chat.botCards.goals.confirmLine', 'Nothing changes until you confirm.')}
          </Text>
        </View>
      ) : null}
      {over ? <Text style={[styles.muted, styles.footText, meta]}>{over}</Text> : null}
      {host ? (
        <MobileGoalUnread
          hostLabel={host.hostLabel}
          offline={offline}
          failed={failed}
          onRetry={retry}
          fontScale={fontScale}
        />
      ) : null}
    </MobileGoalCard>
  )
}
