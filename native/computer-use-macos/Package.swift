// swift-tools-version: 6.0

import PackageDescription

let package = Package(
    name: "KnotportComputerUseMacOS",
    platforms: [
        // Keep equal to MACOS_DEPLOYMENT_TARGET, the helper's LSMinimumSystemVersion (#20418).
        .macOS("13.4")
    ],
    products: [
        .library(
            name: "KnotportComputerUseMacOSCore",
            targets: ["KnotportComputerUseMacOSCore"]
        ),
        .executable(
            name: "knotport-computer-use-macos",
            targets: ["KnotportComputerUseMacOS"]
        )
    ],
    targets: [
        .target(
            name: "KnotportComputerUseMacOSCore",
            path: "Sources/KnotportComputerUseMacOSCore"
        ),
        .executableTarget(
            name: "KnotportComputerUseMacOS",
            dependencies: ["KnotportComputerUseMacOSCore"],
            path: "Sources/KnotportComputerUseMacOS"
        ),
        .testTarget(
            name: "KnotportComputerUseMacOSTests",
            dependencies: ["KnotportComputerUseMacOSCore"],
            path: "Tests/KnotportComputerUseMacOSTests"
        )
    ]
)
