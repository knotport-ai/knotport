import { RateLimitServiceTargetUsageRead } from './service-target-usage-read'
import {
  type CodexAccountSelectionTarget,
  normalizeCodexAccountSelectionTarget
} from '../../../shared/agent-accounts/codex/codex-selection-lane'
import type {
  CodexHomePathResolver,
  KimiHomeResolver,
  ClaudeAuthPreparationResolver,
  OpenCodeGoRateLimitConfig,
  MiniMaxRateLimitConfig,
  ClaudeOAuthUsageEnabledResolver,
  ZcodePlanRateLimitConfig,
  DeepSeekRateLimitConfig,
  GeminiCliOAuthEnabledResolver
} from './service-types'
import {
  type ClaudeAccountSelectionTarget,
  normalizeClaudeAccountSelectionTarget
} from '../../claude-accounts/selection/runtime-selection'

export abstract class RateLimitProviderSettings extends RateLimitServiceTargetUsageRead {
  setCodexHomePathResolver(resolver: CodexHomePathResolver): void {
    this.codexHomePathResolver = resolver
  }

  setCodexFetchTarget(target?: CodexAccountSelectionTarget): void {
    this.codexFetchTarget = normalizeCodexAccountSelectionTarget(target)
  }

  setKimiHomeResolver(resolver: KimiHomeResolver): void {
    this.kimiHomeResolver = resolver
  }

  setClaudeAuthPreparationResolver(resolver: ClaudeAuthPreparationResolver): void {
    this.claudeAuthPreparationResolver = resolver
  }

  setClaudeFetchTarget(target?: ClaudeAccountSelectionTarget): void {
    this.claudeFetchTarget = normalizeClaudeAccountSelectionTarget(target)
  }

  setOpenCodeGoConfigResolver(
    resolver: () => OpenCodeGoRateLimitConfig,
    apiKeyResolver?: () => string | null | Promise<string | null>
  ): void {
    this.openCodeGoConfigResolver = resolver
    this.openCodeGoApiKeyResolver = apiKeyResolver ?? null
  }

  setMiniMaxConfigResolver(
    resolver: () => MiniMaxRateLimitConfig | Promise<MiniMaxRateLimitConfig>
  ): void {
    this.miniMaxConfigResolver = resolver
  }

  setZcodePlanConfigResolver(
    resolver: () => ZcodePlanRateLimitConfig | Promise<ZcodePlanRateLimitConfig>
  ): void {
    this.zcodePlanConfigResolver = resolver
  }

  setGeminiCliOAuthEnabledResolver(resolver: GeminiCliOAuthEnabledResolver): void {
    this.geminiCliOAuthEnabledResolver = resolver
  }

  setDeepSeekConfigResolver(
    resolver: () => DeepSeekRateLimitConfig | Promise<DeepSeekRateLimitConfig>
  ): void {
    this.deepSeekConfigResolver = resolver
  }

  setClaudeOAuthUsageEnabledResolver(resolver: ClaudeOAuthUsageEnabledResolver): void {
    this.claudeOAuthUsageEnabledResolver = resolver
  }

  setClaudeLiveRateLimitsFilePath(filePath: string | null): void {
    this.claudeLiveRateLimitsStore.setFilePath(filePath)
  }

  flushClaudeLiveRateLimitsPersistence(): Promise<void> {
    return this.claudeLiveRateLimitsStore.flush()
  }
}
