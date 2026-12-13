// Startup points where knotportd adds the desktop contract for the local Tauri window. Only the
// Tauri entry (tauri-desktop-main.ts) fills them, so headless knotportd bundles stay Electron-free.
import type { BackendServiceCleanup } from '../../backend/service-composition'
import type { KnotportAccountService } from '../../knotport-profiles/knotport-account-service'
import type { Store } from '../../persistence/loading-store/store'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type { KnotportRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import type { KnotportdRelay } from '../knotportd-relay'
import type { ClaudeAccountService } from '../../claude-accounts/service'
import type { CodexAccountService } from '../../codex-accounts/service'
import type { RateLimitService } from '../../rate-limits/service/rate-limit-service'

export type KnotportdDesktopAccountServices = {
  claudeAccounts: ClaudeAccountService
  codexAccounts: CodexAccountService
  rateLimits: RateLimitService
}
import { isTauriLocalDesktopProcess } from './desktop-ipc-host'

export type KnotportdDesktopHostHooks = {
  account(
    account: KnotportAccountService,
    registerCleanup: (cleanup: BackendServiceCleanup) => void
  ): void
  runtime(args: {
    store: Store
    runtime: KnotportRuntimeService
    registerCleanup: (cleanup: BackendServiceCleanup) => void
  }): Promise<void>
  rpc(rpc: KnotportRuntimeRpcServer, relay: KnotportdRelay): void
  /** Agent accounts and usage, once knotportd attaches its account services to the runtime. */
  accounts(
    services: KnotportdDesktopAccountServices,
    runtime: KnotportRuntimeService,
    store: Store
  ): void
}

let hooks: KnotportdDesktopHostHooks | null = null

export function installKnotportdDesktopHostHooks(next: KnotportdDesktopHostHooks | null): void {
  hooks = next
}

export function knotportdDesktopHostHooks(): KnotportdDesktopHostHooks | null {
  return isTauriLocalDesktopProcess() ? hooks : null
}
