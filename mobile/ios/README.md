# Knotport for iPhone

The native SwiftUI client lives beside the Expo client. XcodeGen reads `project.yml`. The Dev scheme uses its own bundle, callback scheme, storage and icon. It defaults to an inactive loopback origin. Use `--preview-data` only for synthetic preview screens.

## Connecting a Mac

1. Sign in to the account that owns the iPhone installation. Register the native OAuth client `knotport-ios` and redirect `knotport://oauth/callback` for the S256 PKCE browser flow. A development deployment uses `knotport-ios-dev` and `knotport-gateway-dev://oauth/callback`.
2. Enable Mobile on the desktop and scan its mobile pairing offer. A v2 offer can include extra addresses and a tunnel through a linked gateway. The phone pins the Mac key, registers its own installation key over the encrypted connection, drops the one-time token and reconnects with proof of possession.
3. Check **Task access** for the paired iPhone on the Mac. The desktop can enable this once for a newly paired phone. The phone cannot issue a grant or re-enable one the owner turned off. Unavailable access and incompatible gateway versions require attention on the devices.
4. Account delivery and alerts are optional. A paired Mac can serve its own tasks without directory enrollment. When enrolled, its signing key must match the account directory. An account route report is a display hint. A cloud tunnel reaches the same Mac with its pinned key. A separate paired cloud gateway can forward a sealed action only when its authenticated probe names the target.

## Delivery and notifications

Each gateway has an independent grant, authority epoch, snapshot and stream cursor. Gaps replay from the last applied cursor. A reset requests a fresh snapshot. A grant or epoch change discards old state. The phone sends schema version 1 and stops using projections refused by the host. It never invokes gateway admin methods.

People and groups use account chat v2. Bot chats use the account bot list and the selected gateway's paginated thread summaries and text history. Replies carry the selected conversation ID and, for a live active turn, its epoch and item ID. Decisions use the attention ID and record revision. Each open line of a bot item has a distinct attention ID, question ID and line index. Structured prompts preserve each question's option IDs and optional free text.

A pending action keeps its sealed envelope and operation key. An offline, unenrolled Mac can receive it on reconnect. Enrolled Macs can use the account queue. Only an unstarted queue item or unsent action can be cancelled. A transport acknowledgment does not confirm an effect. The authority receipt or event confirms the outcome. A forwarded packet has no phone queue ID.

Register the APNs topic and enable push on the signed build. The desktop controls delivery of remote alerts through the gateway switches and its notification preferences for input and task completion. The phone presents fresh, actionable decisions and completion or failure information from the foreground stream. It uses the attention occurrence ID across APNs and the stream, ignores stale events and does not alert from snapshot replacement or a task status alone. The gateway protocol does not expose desktop preference values to the phone.

## Local verification

Install the repository's JavaScript dependencies and XcodeGen. Run from the repository root. Use a disposable iPhone simulator, an unused derived data directory and a fresh result bundle.

```sh
xcodegen generate --spec mobile/ios/project.yml
swift test -j 4 --package-path mobile/ios/Packages/KnotportHostRPC
swift test -j 4 --package-path mobile/ios/Packages/KnotportPrivateP2P
pnpm exec tsx mobile/ios/ContractTests/fake-services.ts
```

In another shell, run the complete app and UI suites.

```sh
xcodebuild -project mobile/ios/Knotport.xcodeproj -scheme 'Knotport Contracts' \
  -destination "id=$PHONE_SIMULATOR" -jobs 4 -parallel-testing-enabled NO \
  -derivedDataPath "$PHONE_DERIVED_DATA" -resultBundlePath "$PHONE_TEST_RESULT" \
  CODE_SIGNING_ALLOWED=NO KNOTPORT_CLOUD_BASE_URL=http://127.0.0.1:18732 test
```

Use a fresh fake process and a clean app installation for each run. The loopback-only contract test uses synthetic accounts, chats, decisions, pairing offers and grants, plus an in-memory paired-host store in the Dev simulator. The fake validates the merged desktop schemas, E2EE authentication and held-command proof. Light and dark screenshots are attached to the result bundle.

Verify browser sign-in, camera pairing, secure storage, grant changes, LAN and wide-area handoffs, real cloud forwarding, push delivery and background wake on a signed iPhone with a test deployment.
