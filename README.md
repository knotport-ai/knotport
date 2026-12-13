# Knotport

Knotport is a desktop workspace for working with coding agents across projects.

## Download for macOS

[Download Knotport 1.4.214 for Mac](https://github.com/knotport-ai/knotport/releases/download/v1.4.214/Knotport-1.4.214-arm64.dmg) · [SHA-256 checksums](https://github.com/knotport-ai/knotport/releases/download/v1.4.214/SHA256SUMS.txt)

Requires an Apple silicon Mac running macOS 13.5 or later. Some optional iOS Simulator tools require macOS 15.

**Mac preview** — The app and disk image are signed with a Developer ID certificate and timestamped. Apple has not notarized this build. Gatekeeper rejected it during verification, so macOS may block the first launch. If it does, wait for a notarized build.

1. Download the DMG and the checksum file to the same folder.
2. In that folder, run `shasum -a 256 -c SHA256SUMS.txt`. The result should end in `OK`.
3. Open the DMG and drag **Knotport** to **Applications**.

This build supports local workflows. Knotport Cloud sign-in is unconfigured by default, so contacts and group chat require a compatible service.

See the [release notes](https://github.com/knotport-ai/knotport/releases/tag/v1.4.214) or the [development guide](docs/development.md) for source builds.

## Contributing

See the [contributor guide](.github/CONTRIBUTING.md) and the [development guide](docs/development.md).

## License

See the [license](LICENSE) and [notices](NOTICE).
