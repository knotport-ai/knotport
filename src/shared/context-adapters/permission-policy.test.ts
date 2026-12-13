import { describe, expect, it } from 'vitest'
import { evaluateBotConnectorAccess, resolveMigratedGoogleBotPermission } from './permission-policy'

describe('evaluateBotConnectorAccess', () => {
  const ownerCaller = { isOwner: true, purpose: 'Morning briefing' }

  it('denies both read and write when mode is off', () => {
    const readDecision = evaluateBotConnectorAccess({
      botId: 'bot-1',
      connectorId: 'gmail',
      mode: 'off',
      operation: 'read',
      caller: ownerCaller
    })
    const writeDecision = evaluateBotConnectorAccess({
      botId: 'bot-1',
      connectorId: 'gmail',
      mode: 'off',
      operation: 'write',
      caller: ownerCaller
    })

    expect(readDecision).toMatchObject({
      allowed: false,
      decision: 'deny',
      reason: 'connector_off'
    })
    expect(writeDecision).toMatchObject({
      allowed: false,
      decision: 'deny',
      reason: 'connector_off'
    })
  })

  it('allows read and denies write when mode is read', () => {
    const readDecision = evaluateBotConnectorAccess({
      botId: 'bot-1',
      connectorId: 'gmail',
      mode: 'read',
      operation: 'read',
      caller: ownerCaller
    })
    const writeDecision = evaluateBotConnectorAccess({
      botId: 'bot-1',
      connectorId: 'gmail',
      mode: 'read',
      operation: 'write',
      caller: ownerCaller
    })

    expect(readDecision).toMatchObject({ allowed: true, decision: 'allow', reason: 'allowed' })
    expect(writeDecision).toMatchObject({
      allowed: false,
      decision: 'deny',
      reason: 'write_forbidden'
    })
  })

  it('allows read and intercepts write with approval request when mode is ask_on_write', () => {
    const readDecision = evaluateBotConnectorAccess({
      botId: 'bot-1',
      connectorId: 'gmail',
      mode: 'ask_on_write',
      operation: 'read',
      caller: ownerCaller
    })
    const writeDecision = evaluateBotConnectorAccess({
      botId: 'bot-1',
      connectorId: 'gmail',
      mode: 'ask_on_write',
      operation: 'write',
      caller: ownerCaller,
      writeAction: {
        connectorId: 'gmail',
        accountId: 'owner@acme.dev',
        action: 'send_email',
        payload: { to: 'alice@acme.dev', subject: 'Update', body: 'Hello' },
        summary: 'Send email to alice@acme.dev'
      }
    })

    expect(readDecision).toMatchObject({ allowed: true, decision: 'allow' })
    expect(writeDecision.decision).toBe('requires_approval')
    if (writeDecision.decision === 'requires_approval') {
      expect(writeDecision.approvalRequest).toMatchObject({
        botId: 'bot-1',
        connectorId: 'gmail',
        accountId: 'owner@acme.dev',
        action: 'send_email',
        summary: 'Send email to alice@acme.dev'
      })
    }
  })

  it('allows both read and write when mode is auto_write for owner', () => {
    const readDecision = evaluateBotConnectorAccess({
      botId: 'bot-1',
      connectorId: 'gmail',
      mode: 'auto_write',
      operation: 'read',
      caller: ownerCaller
    })
    const writeDecision = evaluateBotConnectorAccess({
      botId: 'bot-1',
      connectorId: 'gmail',
      mode: 'auto_write',
      operation: 'write',
      caller: ownerCaller
    })

    expect(readDecision).toMatchObject({ allowed: true, decision: 'allow', mode: 'auto_write' })
    expect(writeDecision).toMatchObject({ allowed: true, decision: 'allow', mode: 'auto_write' })
  })

  it('strictly denies non-owner, group, and external sandbox callers unless explicitly scoped', () => {
    for (const caller of [
      { isOwner: false },
      { isOwner: true, isGroup: true },
      { isOwner: true, isExternalSandbox: true }
    ]) {
      const decision = evaluateBotConnectorAccess({
        botId: 'bot-1',
        connectorId: 'gmail',
        mode: 'auto_write',
        operation: 'read',
        caller
      })
      expect(decision).toMatchObject({
        allowed: false,
        decision: 'deny',
        reason: 'non_owner_denied'
      })
    }

    const explicitlyScoped = evaluateBotConnectorAccess({
      botId: 'bot-1',
      connectorId: 'github',
      mode: 'read',
      operation: 'read',
      caller: {
        isOwner: false,
        isGroup: true,
        explicitlyScopedConnectorIds: ['github']
      }
    })
    expect(explicitlyScoped).toMatchObject({ allowed: true, decision: 'allow' })
  })

  it('requires non-empty allowedRepos for GitHub auto_write, blocks outside-allowlist repos, and forces confirmation on PR APPROVE', () => {
    const commentAction = {
      connectorId: 'github' as const,
      action: 'comment_issue',
      payload: { owner: 'Acme', repo: 'Knotport', issueNumber: 7, body: 'Hello' }
    }

    // Unpinned auto_write is denied.
    expect(
      evaluateBotConnectorAccess({
        botId: 'bot-1',
        connectorId: 'github',
        mode: 'auto_write',
        operation: 'write',
        caller: ownerCaller,
        writeAction: commentAction
      })
    ).toMatchObject({ allowed: false, decision: 'deny', reason: 'repo_not_allowed' })

    // Disallowed repo is denied even under ask_on_write when allowlist is set.
    expect(
      evaluateBotConnectorAccess({
        botId: 'bot-1',
        connectorId: 'github',
        mode: 'ask_on_write',
        operation: 'write',
        caller: ownerCaller,
        allowedRepos: ['acme/other'],
        writeAction: commentAction
      })
    ).toMatchObject({ allowed: false, decision: 'deny', reason: 'repo_not_allowed' })

    // Allowed repo (normalized lowercase) passes in auto_write.
    expect(
      evaluateBotConnectorAccess({
        botId: 'bot-1',
        connectorId: 'github',
        mode: 'auto_write',
        operation: 'write',
        caller: ownerCaller,
        allowedRepos: ['acme/knotport'],
        writeAction: commentAction
      })
    ).toMatchObject({ allowed: true, decision: 'allow', mode: 'auto_write' })

    // PR APPROVE always forces ask_on_write even when mode is auto_write and repo is allowed.
    expect(
      evaluateBotConnectorAccess({
        botId: 'bot-1',
        connectorId: 'github',
        mode: 'auto_write',
        operation: 'write',
        caller: ownerCaller,
        allowedRepos: ['acme/knotport'],
        writeAction: {
          connectorId: 'github',
          action: 'update_pr_review',
          payload: { owner: 'acme', repo: 'knotport', pullNumber: 12, event: 'APPROVE', body: 'ok' }
        }
      })
    ).toMatchObject({
      allowed: false,
      decision: 'requires_approval',
      reason: 'requires_write_approval',
      mode: 'ask_on_write'
    })
  })
})

describe('resolveMigratedGoogleBotPermission', () => {
  it('keeps auto_write for bots with existing unattended automations', () => {
    expect(resolveMigratedGoogleBotPermission(true)).toBe('auto_write')
  })

  it('migrates all other legacy Google-connected bots to ask_on_write', () => {
    expect(resolveMigratedGoogleBotPermission(false)).toBe('ask_on_write')
  })
})
