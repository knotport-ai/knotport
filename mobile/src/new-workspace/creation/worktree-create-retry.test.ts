import { suggestWorktreeName } from '../../../../src/shared/worktree/naming/worktree-name-suggestion'
import { describe, expect, it } from 'vitest'
import { createFakeRpcClient } from '../../mobile-web-shell/test-support/bridge-host-test-fakes'
import { LogicalClientCutoverError } from '../../transport/connection/logical-client-cutover-error'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { RpcResponse } from '../../transport/rpc/rpc-wire-types'
import { createWorktreeWithNameRetry } from './worktree-create-retry'

describe('createWorktreeWithNameRetry', () => {
  it('carries a date ID through a legacy host collision and preserves the generated flag', async () => {
    const sent: unknown[] = []
    const client: RpcClient = {
      ...createFakeRpcClient(),
      sendRequest: async (_method, params) => {
        sent.push(params)
        if (sent.length === 1) {
          return {
            id: '1',
            ok: false,
            error: { code: 'conflict', message: 'Branch already exists locally.' }
          }
        }
        return { id: '2', ok: true, result: { worktree: { id: 'created' } } }
      }
    }
    const baseName = suggestWorktreeName(
      [{ displayName: '0105-01', branch: 'refs/heads/Team/0105-02' }, '/repo/0105-03'],
      ['0105-04'],
      new Date(2026, 0, 5)
    )
    const result = await createWorktreeWithNameRetry({
      client,
      baseName,
      nameWasGenerated: true,
      buildParams: (name) => ({ repo: 'project', name, nameWasGenerated: true }),
      worktreeCreateIdempotency: false
    })
    expect(sent).toEqual([
      { repo: 'project', name: '0105-05', nameWasGenerated: true },
      { repo: 'project', name: '0105-06', nameWasGenerated: true }
    ])
    expect(result).toEqual({ worktreeId: 'created', name: '0105-06' })
  })

  it('localizes a full host ledger on a replayed resend without trying another name', async () => {
    const replies: (RpcResponse | Error)[] = [
      new LogicalClientCutoverError(),
      {
        id: 'rpc-1',
        ok: false,
        error: {
          code: 'mutation_ledger_full',
          message:
            'Too many worktree creations are still in progress or within their retry retention window; retry shortly.',
          data: { effectsApplied: false }
        }
      }
    ]
    const sent: unknown[] = []
    const client: RpcClient = {
      ...createFakeRpcClient(),
      sendRequest: async (_method, params) => {
        sent.push(params)
        const reply = replies.shift()
        if (!reply || reply instanceof Error) {
          throw reply ?? new Error('unexpected send')
        }
        return reply
      }
    }

    const result = await createWorktreeWithNameRetry({
      client,
      baseName: 'feature',
      buildParams: (name) => ({ repo: 'id:repo-1', name }),
      worktreeCreateIdempotency: { dedupeTtlMs: 60_000 },
      mintMutationId: () => 'mutation-1'
    })

    expect(result).toEqual({ error: 'This host is busy — try again shortly.', replayed: true })
    // The interrupted send and its single refused resend, both for the same name.
    expect(sent).toEqual([
      { repo: 'id:repo-1', name: 'feature', clientMutationId: 'mutation-1' },
      { repo: 'id:repo-1', name: 'feature', clientMutationId: 'mutation-1' }
    ])
  })
})
