// A chat's workers in the Bots list, one line each: those with a workspace and those without one.
import { memo } from 'react'
import { Pressable, Text, View } from 'react-native'
import {
  BOT_WORKSPACE_LINE_LOGO,
  botWorkspaceLineAgent
} from '../../../src/shared/bots/bot-sidebar-workspaces'
import {
  botWorkerOwnTitle,
  botWorkerTitleText,
  personWorkspaceName
} from '../../../src/shared/bots/bot-worker-title'
import type { WorktreeStatus } from '../../../src/shared/worktree/row-display/worktree-status-rollup'
import type { BotChatTreeWorker } from '../../../src/shared/bots/bot-chat-tree'
import { workerActivityBadgeLabel } from '../../../src/shared/orchestration/workers/worker-activity-badge'
import { AgentSpinner } from '../agents/presentation/AgentSpinner'
import { BotLineAgentLogos } from '../worktree/row-presentation/BotLineAgentLogos'
import { BotLineAgentMore } from '../worktree/row-presentation/BotLineAgentMore'
import { HostContextPill } from '../worktree/row-presentation/HostContextPill'
import { useNow } from '../hooks/use-now'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { MotionView } from '../components/motion/css-transition'
import { pressFeedbackStyle } from '../components/controls/press-feedback'
import { useReduceMotion } from '../platform/accessibility/use-reduced-motion'
import { triggerMediumImpact } from '../platform/haptics/haptics'
import { spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { agentDotState } from '../worktree/agent-lineage/agent-row-display'
import { areStructurallyEqual } from '../worktree/catalog/structural-equality'
import type { Worktree, WorktreeRowView } from '../worktree/workspace-list/workspace-list-types'
import type { MobileBotChatLineFacts, MobileBotChatWorkerFacts } from './host-bot-row-facts'
import { DEPTH_STEP, LINE_INDENT } from './bot-chat-row-indent'
import { BotWorkerStateIcon, botWorkerStateWord } from './MobileBotWorkerRow'

export type OpenBotLineWorker = (
  home: Pick<Worktree, 'hostId'>,
  worker: BotChatTreeWorker,
  title: string,
  workspace: Worktree
) => void

function LineNote({ note }: { note: MobileBotChatLineFacts['note'] }) {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  if (!note) {
    return null
  }
  const text =
    note === 'handed-over'
      ? t('bots.chats.handedOverInline', 'handed over')
      : t('bots.chats.fromClosedChatInline', 'from closed chat')
  return <Text style={styles.note}>{` · ${text}`}</Text>
}

function WorkerLineComponent({
  item,
  view,
  facts,
  status,
  isReadOnly,
  onPress,
  onOpenWorker,
  onLongPress
}: {
  item: Worktree
  view: WorktreeRowView
  facts: MobileBotChatLineFacts
  status: WorktreeStatus | null
  isReadOnly: boolean
  onPress: (item: Worktree) => void
  /** Opens the worker the line stands for at its own session, which others in the workspace don't share. */
  onOpenWorker: OpenBotLineWorker
  onLongPress?: (item: Worktree) => void
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const now = useNow(30_000, true)
  const reduceMotion = useReduceMotion()
  // One logo says who works there, as on the desktop's compact line.
  const agent = botWorkspaceLineAgent(
    (item.agents ?? []).map((row) => ({
      agentType: row.agentType,
      subagent: false,
      state: agentDotState(row, now)
    }))
  )
  const title = facts.title && botWorkerTitleText(facts.title, personWorkspaceName(item))
  return (
    <Pressable
      style={item.isActive ? styles.active : undefined}
      disabled={isReadOnly}
      onPress={() =>
        facts.opens
          ? onOpenWorker(
              { hostId: facts.opens.botHostId },
              facts.opens.worker,
              title || item.displayName,
              item
            )
          : onPress(item)
      }
      onLongPress={
        onLongPress
          ? () => {
              triggerMediumImpact()
              onLongPress(item)
            }
          : undefined
      }
      delayLongPress={400}
    >
      {({ pressed }) => (
        <MotionView
          style={[
            styles.line,
            { paddingLeft: LINE_INDENT + (facts.depth - 1) * DEPTH_STEP },
            pressFeedbackStyle('row', pressed, { fill: colors.translucentFill, reduceMotion })
          ]}
        >
          <View style={styles.slot}>
            <AgentSpinner status={status ?? 'inactive'} workingMode={item.workingMode} />
          </View>
          {agent ? (
            <BotLineAgentLogos
              agent={agent}
              ringColor={item.isActive ? colors.bgPanel : colors.bgBase}
            />
          ) : (
            // Keeps the name in line with its siblings' when nobody works there.
            <View style={styles.noLogo} />
          )}
          {agent && agent.others > 0 ? (
            <BotLineAgentMore others={agent.others} needsYou={agent.othersNeedYou} />
          ) : null}
          <Text
            style={[styles.title, item.unread && styles.unread, view.dimmed && styles.titleDimmed]}
            numberOfLines={1}
          >
            {title || item.displayName || item.repo}
            <LineNote note={facts.note} />
          </Text>
          {view.hostContextLabel ? (
            <View style={styles.pill}>
              <HostContextPill
                hostId={view.hostContextHostId ?? item.hostId}
                label={view.hostContextLabel}
                healthLabel={view.hostContextHealthLabel}
              />
            </View>
          ) : null}
        </MotionView>
      )}
    </Pressable>
  )
}

export const MobileBotWorkerLine = memo(WorkerLineComponent, areStructurallyEqual)

/** Its session or its workspace can open. One whose start failed left at most a workspace. */
function canOpenWorker(worker: BotChatTreeWorker): boolean {
  return Boolean(worker.worktreeId || (worker.dispatchId && !worker.neverStarted))
}

function ChatWorkerComponent({
  facts,
  dimmed,
  isReadOnly,
  onOpen
}: {
  facts: MobileBotChatWorkerFacts
  dimmed: boolean
  isReadOnly: boolean
  onOpen: (worker: BotChatTreeWorker, title: string) => void
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const reduceMotion = useReduceMotion()
  const { worker } = facts
  const title =
    (facts.title ? botWorkerTitleText(facts.title) : botWorkerOwnTitle(worker)) ||
    t('bots.chats.untitledWorker', 'Worker')
  const state =
    worker.state === 'asking-bot'
      ? t('bots.chats.askingBot', 'Asking {{name}}', { name: facts.botName })
      : worker.idle || worker.waitsOnBackground
        ? workerActivityBadgeLabel('idle', t)
        : botWorkerStateWord(worker.state, t)
  const press = canOpenWorker(worker) ? () => onOpen(worker, title) : undefined
  return (
    <Pressable
      disabled={isReadOnly || !press}
      onPress={press}
      accessibilityRole={press ? 'button' : 'text'}
      accessibilityLabel={[title, state].filter(Boolean).join(', ')}
    >
      {({ pressed }) => (
        <MotionView
          style={[
            styles.line,
            { paddingLeft: LINE_INDENT },
            pressFeedbackStyle('row', pressed, { fill: colors.translucentFill, reduceMotion })
          ]}
        >
          <View style={styles.slot}>
            <BotWorkerStateIcon worker={worker} />
          </View>
          {/* Its title starts where its sibling workspaces' do. */}
          <View style={styles.noLogo} />
          <Text style={[styles.title, dimmed && styles.titleDimmed]} numberOfLines={1}>
            {title}
          </Text>
        </MotionView>
      )}
    </Pressable>
  )
}

/** A chat's worker with no workspace row, one line like the workspaces beside it. */
export const MobileBotChatWorkerRow = memo(ChatWorkerComponent, areStructurallyEqual)

const stylesSheet = themedStyleSheet((colors) => ({
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 44,
    paddingRight: spacing.lg
  },
  slot: { width: 16, height: 16, alignItems: 'center', justifyContent: 'center' },
  // The bot row's title, read or not; unread is the weight alone.
  title: { ...type.rowTitle, flex: 1, minWidth: 0, fontWeight: '500', color: colors.textPrimary },
  unread: { fontWeight: '600' },
  // Under a paused bot: greyer at full opacity.
  titleDimmed: { color: colors.textSecondary },
  note: { color: colors.textMuted, fontWeight: '400' },
  pill: { flexShrink: 0, maxWidth: '40%' },
  noLogo: { width: BOT_WORKSPACE_LINE_LOGO.size },
  active: { backgroundColor: colors.bgPanel }
}))
