# Agents outside Knotport: the MCP hub

The user can let Claude Code, Codex, Cursor and other agents use the accounts connected in Knotport. Attaching, granting and detaching are the user's decisions: run these only when they ask for that change, and never to widen your own access. Inside a Knotport session, use the `KNOTPORT` commands you already have; the hub offers nothing there.

```bash
KNOTPORT mcp attach <agent> --dry-run      # the entry and its file; changes nothing
KNOTPORT mcp attach <agent> [--scope project] [--transport http] --yes
KNOTPORT mcp clients --json                # who is attached, each service's setting, what was left to the agent
KNOTPORT mcp grant <client> <group> <off|read|ask|auto> [--repo owner/name] [--account <id>]
KNOTPORT mcp manage|yield <client> <group> # serve, or leave alone, a service the agent has itself
KNOTPORT mcp doctor [<client>]             # exits 1 and says what to fix
KNOTPORT mcp detach <client>
```

- Default is `ask`: a write waits in the user's Needs you. `apple-` groups and `host_mcp` start `off`. `auto`, and any access to an `apple-` group, is refused outside an interactive terminal even with `--yes`: ask the user to run it themselves or use Settings → Connections. `auto` on `github` also needs a `--repo` list.
- `attach` changes only Knotport's own entry. When it reports a service as left to the agent, that is intended; run `manage` only if the user wants both.
- Always show the `--dry-run` result before attaching for someone.

As an attached agent: a write that answers `waiting_for_owner` is not a failure. Call `knotport_approval_status` with its `approvalId`; don't repeat the write. `knotport_whoami` lists what the connection may do.
