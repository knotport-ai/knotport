// swift-tools-version: 6.0

import PackageDescription

let package = Package(
    name: "KnotportPrivateP2P",
    platforms: [
        .iOS(.v17),
        .macOS(.v14),
    ],
    products: [
        .library(
            name: "KnotportPrivateP2P",
            targets: ["KnotportPrivateP2P"]
        ),
    ],
    targets: [
        .target(
            name: "KnotportPrivateP2P",
            path: "Sources/KnotportPrivateP2P"
        ),
        .testTarget(
            name: "KnotportPrivateP2PTests",
            dependencies: ["KnotportPrivateP2P"],
            path: "Tests/KnotportPrivateP2PTests"
        ),
    ]
)
