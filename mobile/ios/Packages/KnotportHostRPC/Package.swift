// swift-tools-version: 5.9

import PackageDescription

let package = Package(
    name: "KnotportHostRPC",
    platforms: [
        .iOS(.v17),
        .macOS(.v14)
    ],
    products: [
        .library(
            name: "KnotportHostRPC",
            targets: ["KnotportHostRPC"]
        )
    ],
    targets: [
        .target(
            name: "KnotportHostRPC",
            swiftSettings: [
                .enableUpcomingFeature("StrictConcurrency")
            ]
        ),
        .testTarget(
            name: "KnotportHostRPCTests",
            dependencies: ["KnotportHostRPC"],
            swiftSettings: [
                .enableUpcomingFeature("StrictConcurrency")
            ]
        )
    ]
)
