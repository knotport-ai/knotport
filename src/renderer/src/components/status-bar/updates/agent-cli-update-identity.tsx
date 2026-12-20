import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { agentCliProductName } from '@/components/agent-cli-update/agent-cli-product-name'
import { GitHubIcon } from '@/components/icons/GitHubIcon'
import { KnotportLogoSettingsIcon } from '@/components/settings/page/knotport-logo-settings-icon'
import type { Translate } from '@/i18n/use-translate'
import { isAgentCliUpdateAgent } from '../../../../../shared/agent-launch/installation/agent-cli-update'
import { isTuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent-config'
import { TUI_AGENT_DISPLAY_NAMES } from '../../../../../shared/agent-launch/catalog/tui-agent-display-names'

export function agentCliUpdateIdentity(id: string, t: Translate) {
  const agent = id === 'claude-code' ? 'claude' : id
  if (agent === 'gh') {
    return { name: 'GitHub CLI', icon: <GitHubIcon className="size-3.5" /> }
  }
  if (agent === 'knotport') {
    return { name: 'Knotport', icon: <KnotportLogoSettingsIcon className="size-3.5" /> }
  }
  return {
    name: isAgentCliUpdateAgent(agent)
      ? agentCliProductName(agent, t, 'short')
      : isTuiAgent(agent)
        ? TUI_AGENT_DISPLAY_NAMES[agent]
        : agent,
    icon: <AgentIcon agent={isTuiAgent(agent) ? agent : null} size={14} />
  }
}
