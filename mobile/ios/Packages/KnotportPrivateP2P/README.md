# KnotportPrivateP2P

Standalone Swift Package (iOS 17+ / macOS 14+, Swift 6, Apple CryptoKit only) implementing Knotport's 1:1 Private Mode zero-server-storage E2EE protocol and stateless `knotport-relay` client.

## Wire Interoperability

- **Universal Endpoint Key Directory (`/v1/p2p/keys/*`)**: Byte-for-byte compatible with `knotport-server/src/p2p_keys/` (`EndpointID`, Ed25519 signed pre-key payload `knotport-p2p-spk/v1\0`, bot/agent owner cert payload `knotport-p2p-bot-cert/v1\0`, base64url SHA-256 fingerprint, strict `deny_unknown_fields` request schema).
- **Stateless Relay (`knotport-relay`, `ws_p2p_route`)**: Byte-for-byte compatible with `knotport-server/src/relay/` (route derivation `SHA-256("knotport-p2p-route/v1\0" || canonical_endpoint_id)`, Version `0x01` binary frames `0x01..0x04`, Ed25519 challenge-response `knotport-relay-auth/v1\0`, and all 13 control message variants).
- **1:1 E2EE Session Engine**: Wire-compatible with Knotport Desktop (`src/shared/p2p/`): X3DH (`knotport-p2p-x3dh/v1`), Signal Double Ratchet (`knotport-p2p-dr-root/v1`, HMAC-SHA256 chains), AES-256-GCM AEAD (`CryptoKit.AES.GCM`, 12-byte nonce, ciphertext || 16-byte tag), canonical AAD `knotport-p2p-env/v1:<sender>-><recipient>` concatenated with `{"dhPub":...,"pn":...,"n":...}`, symmetric 60-digit safety numbers, and `P2pEncryptedEnvelope` / `P2pInnerPayload` JSON schemas.

## Running Tests

```sh
swift test --package-path mobile/ios/Packages/KnotportPrivateP2P
```
