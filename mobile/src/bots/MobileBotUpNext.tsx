import { botCodedText } from '../../../src/shared/bots/bot-failure-copy'
import { Pressable, Text, View } from 'react-native'
import { ArrowUpRight, X } from 'lucide-react-native'
import {
  suggestionExecutorId,
  suggestionLinkLabel,
  type BotUpNext,
  type Suggestion
} from '../../../src/shared/bots/bot-look-around'
import { MobilePendingButton } from '../components/controls/MobilePendingButton'
import { LIST_LEADING_INSET, ListGroup, ListRow, SectionHeader } from '../components/list/ListGroup'
import { SwipeRowActions } from '../components/list/SwipeRowActions'
import { intlLocaleFor } from '../i18n/ui-intl-locale'
import { useMobileTranslation, useMobileUiLocale } from '../i18n/use-mobile-translation'
import { openExternalLink } from '../platform/external-links/external-link'
import { MobileGoalAsk } from '../session/native-chat/transcript/bot-cards/MobileGoalCardParts'
import { SettingsNote } from '../settings/settings-screen-frame'
import { pressedStyle, radii, spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { lookedText } from './bot-up-next-copy'
import { useHostBotsEntry } from './host-bot-store'
import { MobileConnectorSourceIcon } from './MobileConnectorSourceIcon'

export type UpNextActions = {
  /** Null while no chat shows to put the request in. */
  start: ((item: Suggestion) => void) | null
  dismiss: (suggestionId: string) => void
  /** Off while one runs or the host is offline. */
  busy: boolean
  /** The suggestion whose Start is on its way to the host. */
  starting?: string | null
  /** Dismissed here, before the host's next read drops them. */
  dismissed?: readonly string[]
}

function UpNextRow({
  item,
  executor,
  actions
}: {
  item: Suggestion
  /** The bot that starts on it. `other`: it is not the one whose list this is. */
  executor: { name: string; other: boolean }
  actions: UpNextActions
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(upNextStylesSheet)
  const { link, source } = item
  const { start } = actions
  const linkLabel = link ? suggestionLinkLabel(link) : null
  const startLabel = t('bots.upNext.start', 'Start')
  const startsText = t('chat.botCards.goals.accept.starts', '{{bot}} starts on it', {
    bot: executor.name
  })
  const dismissLabel = t('bots.upNext.dismissTitle', 'Dismiss {{title}}', { title: item.title })
  const openLabel = linkLabel
    ? t('bots.upNext.openSource', 'Open {{source}}', { source: linkLabel })
    : null
  return (
    <SwipeRowActions
      enabled={!actions.busy}
      trailing={{
        label: t('bots.upNext.dismiss', 'Dismiss'),
        accessibilityLabel: dismissLabel,
        icon: X,
        background: colors.statusRed,
        foreground: colors.onStatusRed,
        onPress: () => actions.dismiss(item.id)
      }}
    >
      {(guardPress, guardDragRelease) => (
        <ListRow
          title={item.title}
          emphasis="content"
          subtitle={item.why}
          leading={source ? <MobileConnectorSourceIcon source={source} /> : <View />}
          leadingAlign="firstLine"
          accessory={
            link && linkLabel ? (
              <Pressable
                style={({ pressed }) => [styles.link, pressed && pressedStyle]}
                onPress={guardDragRelease(() => openExternalLink(link))}
                accessibilityRole="link"
                accessibilityLabel={openLabel ?? undefined}
              >
                <Text style={styles.linkText} numberOfLines={1}>
                  {linkLabel}
                </Text>
                <ArrowUpRight size={12} color={colors.textMuted} />
              </Pressable>
            ) : undefined
          }
          detail={
            // Work begins only on this button, never on a touch of the row, under what it asks for and beside
            // whose work it is.
            <>
              <MobileGoalAsk proposal={item} fontScale={1} />
              <View style={styles.foot}>
                <MobilePendingButton
                  label={startLabel}
                  pending={actions.starting === item.id}
                  disabled={start === null || actions.busy}
                  onPress={guardPress(() => start?.(item))}
                  style={styles.start}
                  labelStyle={styles.startLabel}
                  spinnerColor={colors.textSecondary}
                  hitSlop={START_SLOP}
                  accessibilityLabel={[startLabel, item.title, startsText].join(', ')}
                  // A screen reader can't swipe.
                  accessibilityActions={[
                    { name: 'dismiss', label: dismissLabel },
                    ...(openLabel ? [{ name: 'openSource', label: openLabel }] : [])
                  ]}
                  onAccessibilityAction={(event) => {
                    if (event.nativeEvent.actionName === 'dismiss') {
                      actions.dismiss(item.id)
                    } else if (event.nativeEvent.actionName === 'openSource' && link) {
                      openExternalLink(link)
                    }
                  }}
                />
                {executor.other ? (
                  <Text style={styles.starts} numberOfLines={1}>
                    {startsText}
                  </Text>
                ) : null}
              </View>
            </>
          }
        />
      )}
    </SwipeRowActions>
  )
}

/** The desktop's Up next, above the bot's Activity: what its last look suggests. Its Start button starts one,
 *  by the bot named beside it; a left swipe dismisses it. */
export function MobileBotUpNext({
  bot,
  hostKey,
  upNext,
  actions
}: {
  bot: { id: string; name: string }
  hostKey: string
  upNext: BotUpNext
  actions: UpNextActions
}) {
  const t = useMobileTranslation()
  const intlLocale = intlLocaleFor(useMobileUiLocale())
  const listed = useHostBotsEntry(hostKey)?.bots
  const executorOf = (item: Suggestion): { name: string; other: boolean } => {
    const id = suggestionExecutorId(bot.id, item)
    const name = id === bot.id ? bot.name : listed?.find((entry) => entry.id === id)?.name
    return {
      name: name ?? t('automations.botTarget.deletedBot', 'Deleted bot'),
      other: id !== bot.id
    }
  }
  const { state } = upNext
  const items = upNext.items.filter((item) => !actions.dismissed?.includes(item.id))
  return (
    <View>
      <SectionHeader
        title={t('bots.upNext.title', 'Suggestions')}
        trailing={
          state.running
            ? t('bots.upNext.looking', 'Looking around…')
            : state.lastLookedAt
              ? lookedText(state.lastLookedAt, t, intlLocale)
              : ''
        }
      />
      {items.length > 0 ? (
        <ListGroup separatorInset={LIST_LEADING_INSET}>
          {items.map((item) => (
            <UpNextRow key={item.id} item={item} executor={executorOf(item)} actions={actions} />
          ))}
        </ListGroup>
      ) : state.running ? null : (
        <SettingsNote>
          {state.lastLookedAt
            ? t('bots.upNext.empty', 'No suggestions from the last look.')
            : t(
                'bots.upNext.notYet',
                '{{name}} hasn’t looked around yet. Look now in Settings, or it looks on its own a few times a day.',
                { name: bot.name }
              )}
        </SettingsNote>
      )}
      {state.error && !state.running ? (
        <SettingsNote>{botCodedText(state.error, state.failure, t)}</SettingsNote>
      ) : null}
    </View>
  )
}

// The link's 44 pt target: from the row's top edge to 16 below its line, 12 into the title and out
// to the row's right edge. Its laid-out box stays the 20 pt line; the padding only widens the target.
const LINK_LINE = type.rowTitle.lineHeight
const LINK_TOP = spacing.sm
const LINK_BOTTOM = 44 - LINK_LINE - LINK_TOP
const LINK_LEFT = spacing.md
const LINK_RIGHT = spacing.lg

const START_HEIGHT = 32
/** A 44 pt target around a button as tall as a line and a half. */
const START_SLOP = {
  top: (44 - START_HEIGHT) / 2,
  bottom: (44 - START_HEIGHT) / 2,
  left: spacing.sm,
  right: spacing.sm
}

const upNextStylesSheet = themedStyleSheet((colors) => ({
  // Top-aligned on the title's line; the row centres everything else.
  link: {
    alignSelf: 'flex-start',
    marginTop: -LINK_TOP,
    marginRight: -LINK_RIGHT,
    marginBottom: -LINK_BOTTOM,
    marginLeft: -LINK_LEFT,
    height: LINK_TOP + LINK_LINE + LINK_BOTTOM,
    maxWidth: 140 + LINK_LEFT + LINK_RIGHT,
    paddingTop: LINK_TOP,
    paddingBottom: LINK_BOTTOM,
    paddingLeft: LINK_LEFT,
    paddingRight: LINK_RIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2
  },
  linkText: { ...type.meta, color: colors.textMuted, flexShrink: 1 },
  foot: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.xsm },
  start: {
    height: START_HEIGHT,
    paddingHorizontal: spacing.md,
    borderRadius: radii.control,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.cardPillFill
  },
  startLabel: { ...type.buttonCompact, color: colors.textPrimary },
  starts: { ...type.meta, color: colors.textMuted, flexShrink: 1 }
}))
