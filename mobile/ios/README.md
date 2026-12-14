# Knotport for iPhone

The SwiftUI app lives in `mobile/ios`, beside the repository's existing Expo client. XcodeGen builds the project from `project.yml`. The Dev scheme uses a separate bundle, callback scheme, storage and icon. Its default account URL is deliberately inactive. Pass `--preview-data` to open the approved fixture screens.

The account service owns people and groups. Its authorization-code flow uses S256 PKCE and requires registration of the `knotport-ios` client and `knotport://oauth/callback` redirect. A separate development deployment can register `knotport-ios-dev` with `knotport-gateway-dev://oauth/callback`. Register the APNs topic for the signed build and enable push on its provisioning profile.

For each Mac, enroll its gateway into the account directory and pair the iPhone using the Mac's pairing offer. Approve the registered iPhone key with the host's `gateway.admin.grant` method. The phone checks the account directory signing key against the authenticated gateway, then subscribes from that gateway's own cursor. Task and decision state comes from the snapshot and stream. The account service carries sealed commands while a gateway is offline.

Gateway v1 publishes tasks, attention records and command outcomes. It provides no direct bot transcript or bot roster. The app uses account bot cards and the observed task assignments to select targets. Sending to a bot uses `gateway.submit`. Account group bot replies continue on the account chat stream.

## Local verification

Install the repository's normal JavaScript dependencies and XcodeGen. Run from the repository root:

```sh
xcodegen generate --spec mobile/ios/project.yml
pnpm exec tsx mobile/ios/ContractTests/fake-services.ts
```

In a second shell, set `PHONE_SIMULATOR` to a disposable iPhone simulator UDID. Run:

```sh
xcodebuild -project mobile/ios/Knotport.xcodeproj -scheme 'Knotport Contracts' \
  -destination "id=$PHONE_SIMULATOR" -jobs 4 -parallel-testing-enabled NO \
  -derivedDataPath "$PHONE_DERIVED_DATA" -resultBundlePath "$PHONE_TEST_RESULT" \
  CODE_SIGNING_ALLOWED=NO KNOTPORT_CLOUD_BASE_URL=http://127.0.0.1:18732 \
  -only-testing:KnotportUITests/ContractFlowTests test
```

Use separate, unused paths for `PHONE_DERIVED_DATA` and `PHONE_TEST_RESULT`. Run the fake service on loopback with a fresh process and a clean simulator installation. The fake gateway uses the desktop E2EE server and held-envelope verifier. The tests use synthetic accounts, Macs, decisions and chat content. Simulator screenshots are attached to the result bundle. A signed iPhone and a deployed account service are required to verify browser sign-in, network transitions, pairing grants, and APNs delivery in the background.
