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
      sign: true,
      artifactName: '${productName}-${version}-${arch}.${ext}',
      title: '${productName} ${version}',
      icon: null,
      // The builder derives the window bounds from the 1x image and combines its @2x sibling.
      background: 'resources/dmg/installer.png',
      iconSize: 128,
      iconTextSize: 13,
      contents: [
        { type: 'file', name: 'Knotport.app', x: 170, y: 190 },
        { type: 'link', path: '/Applications', x: 490, y: 190 }
      ],
      // The disk image is the manual download. Only the signed app ZIP belongs in latest-mac.yml.
      writeUpdateInfo: false
    }
  }
}

module.exports = { publicMacUpdateConfig }
