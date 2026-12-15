const { createUpdateManifestReleaseInfo } = require('./update-manifest-release-info.cjs')

// A generic provider writes updater files locally and has no publisher.
function publicMacUpdateConfig() {
  return {
    publish: {
      provider: 'generic',
      url: 'https://github.com/knotport-ai/knotport/releases/latest/download',
      channel: 'latest'
    },
    electronUpdaterCompatibility: '>=2.16',
    releaseInfo: createUpdateManifestReleaseInfo(),
    mac: {
      target: [
        { target: 'dmg', arch: 'arm64' },
        { target: 'zip', arch: 'arm64' }
      ],
      artifactName: '${productName}-${version}-${arch}-mac.${ext}',
      minimumSystemVersion: '13.5.0'
    },
    dmg: {
      artifactName: '${productName}-${version}-${arch}.${ext}',
      // The disk image is the manual download. Only the signed app ZIP belongs in latest-mac.yml.
      writeUpdateInfo: false
    }
  }
}

module.exports = { publicMacUpdateConfig }
