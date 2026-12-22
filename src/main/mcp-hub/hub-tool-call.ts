// Turns a client's arguments into the exact call the host would run: whose account, which repository,
// and the fields only the host fills in. The same call is what the owner approves.
import type { HubToolGroup } from '../../shared/mcp-hub/hub-tool-groups'
import type { HubToolArgs, HubToolSpec } from '../../shared/mcp-hub/hub-tool-spec'
import { parseGitHubTargetRepo } from '../context-adapters/live-connector-policy-gate'
import { sameAccount } from '../context-adapters/host-credential-resolver'
import type { ExternalClient } from './external-client-store'

export type HubRepo = {
  /** Selects the checkout, for the RPC methods. */
  selector: string
  /** The GitHub account the checkout is bound to, when it isn't the computer's default. */
  account?: string
}

export type HubAccount = {
  /** The id grants name. */
  id: string
  /** What the group's methods take for it. */
  argument: string
}

export type HubCallFacts = {
  /** The connected accounts of a group, the computer's default first. */
  accountsOf: (group: HubToolGroup) => Promise<readonly HubAccount[]>
  /** The checkout of `owner/name`; for `issues`, one whose issues live there. Null when none is open. */
  repoOf: (slug: string, issues: boolean) => Promise<HubRepo | null>
}

export type HubToolCall = {
  method: string
  params: Record<string, unknown>
  accountId?: string
  targetRepo?: string
}

/** The arguments name something this host can't act on; the message is for the model. */
export class HubCallRefusal extends Error {}

/** Whose message it is, for a person or a bot that reads it inside Knotport. */
export const hubSignature = (label: string): string => `(Sent by ${label} through Knotport)`

async function repositoryParams(
  tool: HubToolSpec,
  args: HubToolArgs,
  facts: HubCallFacts
): Promise<{ slug: string; account?: string; params: Record<string, unknown> }> {
  const slug = parseGitHubTargetRepo(typeof args.repo === 'string' ? args.repo : null)
  const [owner, repo] = slug?.split('/') ?? []
  if (!slug || !owner || !repo) {
    throw new HubCallRefusal('Give repo as owner/name.')
  }
  const found = await facts.repoOf(slug, tool.repoTarget === 'issueSource')
  if (!found) {
    throw new HubCallRefusal(
      `${slug} isn't open in Knotport on this computer. The owner can add it there, then try again.`
    )
  }
  return {
    slug,
    ...(found.account ? { account: found.account } : {}),
    params: {
      repo: found.selector,
      // Named outright, so a fork's checkout can't send the write to its parent.
      ...(tool.repoTarget === 'issueSource' || !tool.repoTarget
        ? {}
        : { [tool.repoTarget]: { owner, repo } })
    }
  }
}

async function actingAccount(
  tool: HubToolSpec,
  args: HubToolArgs,
  allowed: readonly string[] | undefined,
  facts: HubCallFacts
): Promise<HubAccount | undefined> {
  const named = tool.accountArg ? args[tool.accountArg] : undefined
  const connected = await facts.accountsOf(tool.group)
  if (typeof named === 'string' && named) {
    return (
      connected.find(
        (entry) => sameAccount(entry.id, named) || sameAccount(entry.argument, named)
      ) ?? {
        id: named,
        argument: named
      }
    )
  }
  // Only a method that takes an account can be told to use another than the computer's default.
  const usable =
    tool.accountArg && allowed
      ? connected.find((account) => allowed.some((entry) => sameAccount(entry, account.id)))
      : undefined
  return usable ?? connected[0]
}

export async function hubToolCall(
  tool: HubToolSpec,
  args: HubToolArgs,
  client: Pick<ExternalClient, 'label'>,
  allowedAccounts: readonly string[] | undefined,
  facts: HubCallFacts
): Promise<HubToolCall> {
  const repository = tool.repoTarget ? await repositoryParams(tool, args, facts) : null
  const account = repository?.account
    ? { id: repository.account, argument: repository.account }
    : await actingAccount(tool, args, allowedAccounts, facts)
  const signed = tool.signedArg ? args[tool.signedArg] : undefined
  return {
    method: tool.method,
    ...(account ? { accountId: account.id } : {}),
    ...(repository ? { targetRepo: repository.slug } : {}),
    params: {
      ...args,
      ...tool.fixed,
      ...repository?.params,
      ...(tool.signedArg && typeof signed === 'string'
        ? { [tool.signedArg]: `${signed}\n\n${hubSignature(client.label)}` }
        : {}),
      // Pinned, so changing the computer's default later can't redirect an approved write.
      ...(tool.accountArg &&
      account &&
      (tool.operation === 'write' || allowedAccounts || args[tool.accountArg])
        ? { [tool.accountArg]: account.argument }
        : {})
    }
  }
}
