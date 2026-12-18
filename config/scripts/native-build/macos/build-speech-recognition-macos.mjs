#!/usr/bin/env node
import { buildSwiftCliHelper } from './swift-cli-helper-macos.mjs'

// Shipped prebuilt beside the app executable so voice input needs no Xcode tools on the user's Mac.
buildSwiftCliHelper({
  nativeDir: 'speech-recognition-macos',
  executable: 'knotport-speech-recognition',
  argv: process.argv.slice(2)
})
