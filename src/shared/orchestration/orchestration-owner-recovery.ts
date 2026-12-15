/** Only calls with a host-bound caller field can recover an owner chat from its signed capability. */
export const OWNER_RECOVERY_METHODS = [
  'orchestration.workerStart',
  'orchestration.send',
  'orchestration.reply',
  'orchestration.ask',
  'orchestration.check',
  'orchestration.taskCreate',
  'orchestration.taskList',
  'orchestration.taskUpdate',
  'orchestration.runCreate',
  'orchestration.runUse',
  'orchestration.runCurrent',
  'orchestration.gateCreate',
  'orchestration.gateResolve',
  'orchestration.gateList',
  'orchestration.dispatch',
  'orchestration.approvalAnswer'
] as const

export type RecoverableCallerMethod = (typeof OWNER_RECOVERY_METHODS)[number]
