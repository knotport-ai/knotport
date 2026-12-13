import type React from 'react'
import {
  GitPullRequest,
  Laptop,
  Lock,
  Mail,
  MessageSquare,
  Plug,
  ShieldCheck,
  SquarePen,
  Terminal
} from 'lucide-react'
import type { Translate } from '@/i18n/use-translate'
import {
  NATIVE_CHAT_PERMISSION_MODE_ICONS,
  nativeChatPermissionModeDescription,
  nativeChatPermissionModeLabel
} from '@/components/native-chat/session/options/controls/native-chat-permission-mode-labels'
import type { Bot } from '../../../../shared/bot-types'
import { BOT_ACCESS_COPY, type BotAccessCopyId } from '../../../../shared/bots/bot-access-copy'
import {
  CONNECTOR_REACH_COPY,
  GOOGLE_REACH_COPY,
  type BotAccessConnector,
  type BotReachLine
} from '../../../../shared/bots/bot-access-reach'
import { finalSentenceStop, joinSentences } from '../../../../shared/text/sentence-joining'
import { botAgentLabel } from './bot-presentation'

const copy = (t: Translate, id: BotAccessCopyId, values: Record<string, unknown> = {}): string =>
  t(`bots.access.${id}`, BOT_ACCESS_COPY[id], values)

const CONNECTOR_ICON: Record<BotAccessConnector, React.ElementType> = {
  linear: SquarePen,
  slack: MessageSquare,
  github: GitPullRequest
}

function permissionWords(
  t: Translate,
  bot: Bot,
  line: Extract<BotReachLine, { kind: 'permission' }>
): { title: string; detail: string; Icon: React.ElementType } {
  const { mode, fellBackFrom } = line.permission
  const notes = line.notes.map((id) =>
    copy(t, id, {
      name: bot.name,
      agent: botAgentLabel(bot.agent),
      mode: fellBackFrom ? nativeChatPermissionModeLabel(fellBackFrom, t) : ''
    })
  )
  if (!mode) {
    return {
      title: copy(t, 'reachPermissionUnknown'),
      detail: joinSentences(notes),
      Icon: ShieldCheck
    }
  }
  const description = nativeChatPermissionModeDescription(mode, bot.agent, t)
  return {
    title: copy(t, 'reachPermission', { mode: nativeChatPermissionModeLabel(mode, t) }),
    detail: joinSentences([`${description}${finalSentenceStop(description)}`, ...notes]),
    Icon: NATIVE_CHAT_PERMISSION_MODE_ICONS[mode]
  }
}

export function reachWords(
  t: Translate,
  bot: Bot,
  line: BotReachLine,
  place: { computer: string }
): { title: string; detail?: string; Icon: React.ElementType } {
  switch (line.kind) {
    case 'computer':
      return {
        title: copy(t, 'reachComputer', place),
        detail: copy(t, 'reachComputerDetail'),
        Icon: Laptop
      }
    case 'permission':
      return permissionWords(t, bot, line)
    case 'environment':
      return line.inheritAll
        ? { title: copy(t, 'reachEnvFull'), detail: copy(t, 'reachEnvFullDetail'), Icon: Terminal }
        : { title: copy(t, 'reachEnvSafe'), detail: copy(t, 'reachEnvSafeDetail'), Icon: Terminal }
    case 'mcp':
      return line.mcp.scope === 'host-all'
        ? {
            title: copy(t, 'reachMcpHostAll'),
            detail: copy(t, 'reachMcpHostAllDetail'),
            Icon: Plug
          }
        : line.mcp.scope === 'allowlist'
          ? {
              title: copy(t, 'reachMcpAllowlist', { servers: line.mcp.servers.join(', ') }),
              detail: copy(t, 'reachMcpAllowlistDetail'),
              Icon: Plug
            }
          : { title: copy(t, 'reachMcpNone'), detail: copy(t, 'reachMcpNoneDetail'), Icon: Plug }
    case 'confinement':
      return line.supported
        ? {
            title: copy(t, 'reachNonOwnerConfined'),
            detail: copy(t, 'reachNonOwnerConfinedDetail'),
            Icon: Lock
          }
        : {
            title: copy(t, 'reachNonOwnerUnconfined'),
            detail: copy(t, 'reachNonOwnerUnconfinedDetail'),
            Icon: Lock
          }
    case 'connector':
      return {
        title: copy(t, CONNECTOR_REACH_COPY[line.connector], { name: bot.name }),
        Icon: CONNECTOR_ICON[line.connector]
      }
    case 'google':
      return { title: copy(t, GOOGLE_REACH_COPY[line.area ?? 'unknown']), Icon: Mail }
  }
}
