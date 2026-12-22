import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import { GATEWAY_LINK_OFFER_COMMAND } from '../../shared/gateway/gateway-link-offer'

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
      'Use `knotport pair devices` to find the device ID and `knotport pair revoke <id> --yes` to remove access.',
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
      'Prints one row per phone or access link: its ID, name, kind (mobile, or knotport for another Knotport), whether it is connected now, the route of that connection (direct or relay), when it paired and when it was last seen.',
      'STATUS is unknown on a Knotport that predates connection reporting.',
      'Run as the user running Knotport on the server. A paired connection cannot manage access.'
    ],
    examples: ['knotport pair devices', 'knotport pair devices --json']
  },
  {
    path: ['pair', 'gateway'],
    summary: 'Link this computer to a cloud gateway',
    usage:
      'knotport pair gateway [<code>] [--offer --address <wss://host[:port]>] [--off [--link <id> | --upstream]] [--internet <on|off> [--address <wss://host[:port]>]] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'code',
      'offer',
      'address',
      'off',
      'link',
      'upstream',
      'internet'
    ],
    positionalArgs: ['code'],
    notes: [
      'Run as the user running Knotport. With no arguments it shows the current link.',
      'On the cloud gateway, --offer prints a one-time code for the address phones and computers reach it at. On your computer, use --code - to read it from standard input.',
      'The computer keeps one outbound connection to the cloud gateway. Phones with gateway route support can use it when a direct connection fails. Sessions stay end-to-end encrypted between phone and computer; the cloud gateway only carries them.',
      '--internet on --address <wss://host> lets phones reach this computer from any network through a gateway that takes computers without a code. The address is remembered; --internet off stops using it. There is no default gateway. A cloud gateway you link takes its place while linked.',
      '--off ends the link. On the cloud gateway it removes every linked computer, or the one named by --link. Use --upstream to disconnect its own upstream link.'
    ],
    examples: [
      `${GATEWAY_LINK_OFFER_COMMAND} wss://gateway.example.com`,
      "knotport pair gateway 'knotport-gateway-link:eyJ2Ijox…'",
      'knotport pair gateway'
    ]
  },
  {
    path: ['pair', 'tasks'],
    summary: 'Let a paired phone see and act on this Knotport’s tasks, or stop it with --off',
    usage: 'knotport pair tasks <id> [--off] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'device-id', 'off'],
    positionalArgs: ['device-id'],
    notes: [
      'Run as the user running Knotport on the server. Use a Mobile ID from `knotport pair devices`.',
      'Pairing alone lets a phone connect. This also lets it list tasks, answer decisions, start tasks and message bots. The phone must have connected at least once.',
      '--off withdraws task access and keeps the pairing. `knotport pair revoke <id> --yes` removes the phone entirely.'
    ],
    examples: ['knotport pair tasks 72d2a869-1078-43b0-97a6-6761577807d2']
  },
  {
    path: ['pair', 'revoke'],
    summary: 'Revoke access for a paired phone or access link by ID or name',
    usage: 'knotport pair revoke <id-or-name> --yes [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'device-id', 'yes'],
    positionalArgs: ['device-id'],
    flagHelp: {
      yes: '--yes                  Confirm the revocation; without it nothing is revoked'
    },
    destructive: true,
    notes: [
      'Requires --yes. Without it nothing is revoked: the command names the device it resolved and prints the exact command that confirms.',
      'Takes an ID from `knotport pair devices`, or a name only one device has. A name several devices share (two phones both called iPhone) is refused with the ID of each, so pass the ID.',
      'Revocation disconnects the device at once, deletes its credential, its Relay binding and its push registration, and revokes any links it created.',
      'Run as the user running Knotport on the server. A paired connection cannot manage access.'
    ],
    examples: [
      'knotport pair revoke 72d2a869-1078-43b0-97a6-6761577807d2 --yes',
      "knotport pair revoke 'Sam\u2019s iPhone' --yes"
    ]
  }
]
