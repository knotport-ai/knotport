import type {
  ConnectCurrentKnotportProfileResult,
  ConnectKnotportAccountArgs,
  KnotportAccountPortalOpenResult,
  KnotportAccountPortalSection,
  SignOutKnotportAccountResult,
  SwitchKnotportAccountResult
} from '../../../shared/knotport-profiles/knotport-profiles'
import type { KnotportAccountService } from '../../knotport-profiles/knotport-account-service'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'

function connectAccountArgsFromUnknown(rawArgs: unknown): ConnectKnotportAccountArgs | undefined {
  if (!rawArgs || typeof rawArgs !== 'object' || !('prompt' in rawArgs)) {
    return undefined
  }
  const prompt = rawArgs.prompt
  if (prompt === 'login' || prompt === 'select_account') {
    return { prompt }
  }
  return undefined
}

function accountUserIdFromUnknown(rawArgs: unknown): string {
  if (!rawArgs || typeof rawArgs !== 'object' || !('userId' in rawArgs)) {
    throw new Error('invalid_knotport_account_user_id')
  }
  const userId = rawArgs.userId
  const trimmed = typeof userId === 'string' ? userId.trim() : ''
  if (!trimmed) {
    throw new Error('invalid_knotport_account_user_id')
  }
  return trimmed
}

function portalSectionFromUnknown(rawArgs: unknown): KnotportAccountPortalSection | undefined {
  if (!rawArgs || typeof rawArgs !== 'object' || !('section' in rawArgs)) {
    return undefined
  }
  const section = rawArgs.section
  if (section === 'login' || section === 'account' || section === 'security') {
    return section
  }
  return undefined
}

export function registerKnotportMultiAccountHandlers(
  knotportAccount: KnotportAccountService,
  ipc: IpcHandleRegistrar
): void {
  ipc.handle(
    'knotportProfiles:connectCurrent',
    (_event, rawArgs?: unknown): Promise<ConnectCurrentKnotportProfileResult> =>
      knotportAccount.connect(connectAccountArgsFromUnknown(rawArgs))
  )

  ipc.handle(
    'knotportProfiles:connectAnotherAccount',
    (): Promise<ConnectCurrentKnotportProfileResult> => knotportAccount.connectAnotherAccount()
  )

  ipc.handle(
    'knotportProfiles:switchAccount',
    (_event, rawArgs: unknown): Promise<SwitchKnotportAccountResult> =>
      knotportAccount.switchKnotportAccount(accountUserIdFromUnknown(rawArgs))
  )

  ipc.handle(
    'knotportProfiles:signOutAccount',
    (_event, rawArgs: unknown): Promise<SignOutKnotportAccountResult> =>
      knotportAccount.signOutKnotportAccount(accountUserIdFromUnknown(rawArgs))
  )

  ipc.handle(
    'knotportProfiles:openAccountPortal',
    (_event, rawArgs?: unknown): Promise<KnotportAccountPortalOpenResult> =>
      knotportAccount.openAccountPortal(portalSectionFromUnknown(rawArgs))
  )
}
