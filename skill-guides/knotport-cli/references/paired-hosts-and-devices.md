# Paired servers and paired devices

Pairing has two sides, and each side removes its own half:

- **Servers this computer connects to** (another Mac, a headless `knotport serve`) are saved
  environments. Manage them here with `KNOTPORT environment ...`.
- **Phones and other Knotports that connect to this computer** are paired devices. Manage them
  on the computer they connect to with `KNOTPORT pair ...`.

Removing one side never touches the other: a removed server keeps listing this computer's
access until it is revoked there, and a revoked phone keeps the dead entry until it is deleted
in the phone's Settings.

## Paired servers

```text
KNOTPORT environment list [--check] [--json]
KNOTPORT environment rm --environment <id-or-name> --yes [--force] [--json]
```

- `environment list` prints `ID`, `NAME`, `DEFAULT`, `TRANSPORT` and `LAST USED`. It reads the
  saved pairings and never dials, so it works offline. `--check` dials every server once and
  adds `STATUS` (`online`, or `offline (<reason>)`).
- `DEFAULT` marks the host new projects open on. It needs the Knotport app running on this
  computer; otherwise it shows `?` and `--json` has `defaultHostKnown: false`.
- `environment rm` requires `--yes`. Without it nothing is removed and the error
  (`confirmation_required`) carries the exact command to confirm.
- Pass the id whenever two servers share a name: a shared name fails with
  `ambiguous_environment` and lists each id. An unknown id or name fails with
  `environment_not_found`.
- Removing the default host fails with `default_host`. Ask the user before adding `--force`,
  which removes it and makes this computer the default.
- The result names the follow-up, when there is one: `serverAccess.revokeCommand` is the
  `pair revoke` to run on that server so it forgets this computer too.
- A server Knotport manages over SSH or WSL is refused; use `environment stop` or
  `environment forget`. A saved SSH target is `KNOTPORT host rm --host ssh:<id>`.

## Paired phones and access links

Run these on the computer the device connects to, as the user running Knotport. Through
`--environment <server>` they fail with `forbidden`.

```text
KNOTPORT pair devices [--json]
KNOTPORT pair revoke <id-or-name> --yes [--json]
```

- `pair devices` prints `ID`, `NAME`, `KIND` (`mobile`, or `knotport` for another Knotport),
  `STATUS` (`online`, `offline`, or `unknown` on an older Knotport), `TRANSPORT` (`direct` or
  `relay` while connected), `PAIRED` and `LAST SEEN`.
- `pair revoke` requires `--yes`; without it the error is `confirmation_required`.
- Phones often share a name (`iPhone`). A shared name fails with `ambiguous_device` and lists
  each ID with its last-seen time; pass the ID. Nothing matching fails with `device_not_found`.
- Revoking disconnects the device at once and deletes its credential, Relay binding and push
  registration, plus any links it created. It cannot be undone; the device pairs again with a
  new `KNOTPORT pair --mobile` or `KNOTPORT pair`.

Every failure exits non-zero, and with `--json` prints `{ "ok": false, "error": { "code", "message" } }`.
