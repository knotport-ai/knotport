# Use your Knotport accounts from Claude Code, Codex and Cursor

You connect Gmail, Google Calendar, Google Drive, GitHub and Linear once, in Knotport. Knotport's MCP hub then lets an agent you run outside Knotport use those accounts too. The agent asks Knotport for each action, and Knotport calls the service itself.

## Attach an agent

Knotport must be open on this computer.

```bash
knotport mcp attach claude --dry-run   # prints the entry and the file, changes nothing
knotport mcp attach claude
```

Use `codex`, `cursor`, `opencode`, `gemini`, `copilot`, `pi`, `grok`, `droid`, `amp` or `antigravity` in the same way. Start a new session in the agent afterwards.

Attaching adds one entry, named `knotport`, to the agent's own MCP config. Everything else in the file stays as it was. Add `--scope project` to use the file that the current folder shares; its token then sits in that file, so don't commit or share it. Knotport warns you, and says so when git tracks the file or doesn't ignore it. Add `--transport http` for an agent that can't start a command.

The entry holds a client token. It is **not a provider credential**: it works only with Knotport, only on this computer, and only until you detach the agent.

## What an attached agent may do

Each service has one of four settings for each agent.

| Setting | What the agent can do                                                                                   |
| ------- | ------------------------------------------------------------------------------------------------------- |
| `off`   | Nothing. It doesn't see the service's tools.                                                            |
| `read`  | Read only.                                                                                              |
| `ask`   | Read, and write after you approve that write. The default, except for Apple data and other MCP servers. |
| `auto`  | Read and write without asking.                                                                          |

```bash
knotport mcp clients
knotport mcp grant claude gmail read
knotport mcp grant codex github auto --repo owner/repo
```

Apple Calendar, Reminders and Contacts start `off`, even when Knotport may already read them on this Mac. `auto`, and any setting but `off` for Apple Calendar, Reminders or Contacts, can only be turned on in an interactive terminal or in Settings → Connections; elsewhere it is refused, even with `--yes`. `off`, `read` and `ask` for the other services need no terminal. Attaching an agent again with Apple access you kept through `detach --keep-grants` needs a terminal too. Knotport keeps a record of each changed setting.

`auto` on GitHub needs a list of repositories. Some actions ask every time, even under `auto`: merging a pull request, sharing a Drive file, deleting a calendar event, and any change to Apple Calendar or Reminders.

GitHub tools work on repositories that are open in Knotport on this computer.

## Approve a write

When an agent wants to write, Knotport shows the request in **Needs you** on your Mac and your iPhone, with who asked and what would be sent. Approving runs exactly that request. The agent then reads the result. Knotport checks the agent's access again at that moment, so a request can't outlive access you removed.

A request nobody answers expires after 24 hours.

## Services the agent already has

If the agent already has its own GitHub server, or a claude.ai connector for Gmail, Knotport leaves that service to it and offers no second set of tools. Knotport never edits, renames or turns off an entry it didn't write.

```bash
knotport mcp manage claude github   # serve GitHub through Knotport too
knotport mcp yield claude github    # leave it to the agent's own server again
```

## Share your other MCP servers

Servers in Knotport's own MCP list can be offered through the same entry. This is off until you turn it on:

```bash
knotport mcp grant claude host_mcp ask
```

Their tools appear as `<server>__<tool>`. A tool counts as a write unless its server marks it read-only.

## Detach

```bash
knotport mcp detach claude
```

This ends the agent's access and removes Knotport's entry. If you edited the entry yourself, access still ends and the entry stays for you to remove. Run `knotport mcp doctor` when something doesn't work.

## What this protects, and what it doesn't

The hub is a boundary for what a model is offered and what it can trigger through tools. It is not an operating system sandbox. A program that runs as you can already run `knotport` with your rights, so an agent with an unrestricted shell can do what you can do from that shell.

What the hub does guarantee:

- No tool result, log line, error message, config file or environment variable that Knotport writes contains a token of Google, GitHub, Linear or another provider.
- Every write by an attached agent is either approved by you or covered by an `auto` setting you chose.
