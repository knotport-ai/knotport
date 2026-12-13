import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const PAIR_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['pair'],
    summary:
      'Pair a phone or another Knotport with the Knotport already running here, without restarting it',
    usage:
      'knotport pair [--mobile [--relay]] [--address <host>] [--grant-desktop-control] [--rotate] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'mobile',
      'relay',
      'address',
      'grant-desktop-control',
      'rotate'
    ],
    notes: [
      'Asks the Knotport running for this profile (desktop app, `knotport serve`, or its service) for a pairing offer. Nothing restarts and existing clients stay connected.',
      'Without --mobile it prints an access link for another Knotport (Settings → Remote Knotport Servers → Add Server). --mobile prints a QR code and link for Knotport Mobile.',
      '--address is the host or IP the client should dial, such as a Tailscale address. Without it Knotport picks this machine’s default LAN address.',
      'The first network pairing makes a loopback-only Knotport listen on every interface, as pairing from the desktop app does. A Knotport started on a fixed address (`knotport serve --bind`, or an SSH-managed server) keeps it; on loopback, phones pair only through --relay or an --address that forwards to it.',
      'Mobile pairing is LAN-only (same network or tailnet) unless --relay is given; Relay needs this host’s Knotport signed in (`knotport auth login`).',
      'An unused offer is reused until --rotate replaces it. After Knotport restarts it can’t be printed again, so a new one is made and the earlier link keeps working until --rotate. Clients that already paired keep their access.',
      'Use `knotport pair devices` to find the device ID and `knotport pair revoke <id>` to remove access.',
      "--grant-desktop-control lets Knotport drive this machine's desktop (knotport computer) for the paired Knotport. Off, Knotport won't do it for the client; anything with a terminal here can. It applies only to an access link, not to a phone.",
      'Paired clients and phones can’t create offers through Knotport, but anything with a terminal here can. Revoking a paired client also revokes links made from terminals it opened.'
    ],
    examples: [
      'knotport pair --mobile',
      'knotport pair --mobile --address 100.64.1.20',
      'knotport pair --address 100.64.1.20',
      'knotport pair --mobile --rotate --json'
    ]
  },
  {
    path: ['pair', 'devices'],
    summary: 'List paired devices and access links on this Knotport server',
    usage: 'knotport pair devices [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: [
      'Run as the user running Knotport on the server. A paired connection cannot manage access.'
    ]
  },
  {
    path: ['pair', 'revoke'],
    summary: 'Revoke access for a device or access link by ID',
    usage: 'knotport pair revoke <id> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'device-id'],
    positionalArgs: ['device-id'],
    destructive: true,
    notes: [
      'Run as the user running Knotport on the server. Use an ID from `knotport pair devices`.',
      'Revocation immediately disconnects the device and revokes any links it created.'
    ]
  }
]
