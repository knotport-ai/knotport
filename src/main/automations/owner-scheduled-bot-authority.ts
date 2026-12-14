import { automationCanonicalDefinition } from '../../shared/automations/launch/automation-launch-setup'
import type { Automation } from '../../shared/automations/automation-definition'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import { structuredAgentSessionPayloadFingerprint } from '../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import type { Bot } from '../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { getDesktopOwnerCommandSigner } from '../security/owner-command-signer'
import { ordinaryOwnerBuild, ordinaryOwnerToolMode } from '../security/ordinary-owner-execution'
import { currentPairedOwnerExecution } from '../security/paired-owner-execution'

function ownerScheduleFact(schedule: Automation): string | undefined {
  if (
    !ordinaryOwnerBuild() ||
    !schedule.enabled ||
    (schedule.ownerScheduleDevice && !currentPairedOwnerExecution(schedule.ownerScheduleDevice)) ||
    !schedule.bot ||
    schedule.bot.home ||
    schedule.bot.chat?.homeIfGone ||
    schedule.bot.chat?.toConversation ||
    schedule.executionTargetType !== 'local' ||
    schedule.executionTargetId !== LOCAL_EXECUTION_HOST_ID ||
    schedule.schedulerOwner !== 'local_host_service' ||
    schedule.on?.length ||
    schedule.once ||
    schedule.createdBy ||
    schedule.precheck
  ) {
    return undefined
  }
  const {
    nextRunAt: _nextRunAt,
    lastRunAt: _lastRunAt,
    updatedAt: _updatedAt,
    ownerScheduleSignature: _signature,
    ...definition
  } = automationCanonicalDefinition(schedule)
  return structuredAgentSessionPayloadFingerprint({
    method: 'owner-scheduled-bot',
    sessionId: schedule.id,
    fields: definition
  })
}

/** Called only for a schedule written by the authenticated owner surface. */
export function signOwnerBotSchedule(schedule: Automation): string | undefined {
  const fact = ownerScheduleFact(schedule)
  return fact && getDesktopOwnerCommandSigner().signLocalOwnerQueueFact(fact)
}

export function currentOwnerBotSchedule(
  schedule: Automation,
  run: AutomationRun,
  bot: Bot,
  readSchedule: () => Automation | undefined,
  readRun: () => Pick<AutomationRun, 'trigger' | 'status' | 'automationId'> | undefined,
  readBot: () => Bot | undefined
): (() => boolean) | undefined {
  if (
    run.trigger !== 'scheduled' ||
    run.event ||
    run.triggeredBy ||
    run.automationId !== schedule.id ||
    schedule.bot?.botId !== bot.id ||
    bot.hostId !== LOCAL_EXECUTION_HOST_ID ||
    bot.remoteBot ||
    bot.shareViewer ||
    bot.paused ||
    bot.projectGitHubIssueRepo !== undefined ||
    !schedule.ownerScheduleSignature
  ) {
    return undefined
  }
  const signature = schedule.ownerScheduleSignature
  const current = () => {
    const active = readSchedule()
    const live = readRun()
    const activeBot = readBot()
    const fact = active?.ownerScheduleSignature === signature && ownerScheduleFact(active)
    return Boolean(
      fact &&
      getDesktopOwnerCommandSigner().verifyLocalOwnerQueueFact(fact, signature) &&
      live?.automationId === schedule.id &&
      live.trigger === 'scheduled' &&
      (live.status === 'dispatching' || live.status === 'dispatched') &&
      activeBot?.id === bot.id &&
      activeBot.folderWorkspaceId === bot.folderWorkspaceId &&
      activeBot.hostId === LOCAL_EXECUTION_HOST_ID &&
      !activeBot.remoteBot &&
      !activeBot.shareViewer &&
      !activeBot.paused &&
      (activeBot.permissionMode === undefined ||
        ordinaryOwnerToolMode(
          activeBot.agent,
          activeBot.permissionMode,
          activeBot.permissionMode
        )) &&
      activeBot.projectGitHubIssueRepo === undefined
    )
  }
  return current() ? current : undefined
}
