// swift-tools-version: 5.9
import PackageDescription

// Tests compile the same PCM framing and playback ledger the iOS Live Voice engine uses.
let package = Package(
    name: "VimicateVoicePCM",
    platforms: [.macOS(.v13)],
    products: [.library(name: "VimicateVoicePCM", targets: ["VimicateVoicePCM"])],
    targets: [
        .target(name: "VimicateVoicePCM", path: "ios",
                exclude: ["VimicateVoiceModule.swift", "VimicateVoiceEngine.swift", "VimicateVoiceEngine+Release.swift", "VimicateVoiceEngine+Platform.swift", "VimicateVoice.podspec", "VimicateVoiceTry.h", "VimicateVoiceTry.m"],
                sources: ["VimicateVoicePCM.swift", "VimicateVoicePlayback.swift", "VimicateVoiceCapturePlan.swift"]),
        .testTarget(name: "VimicateVoicePCMTests", dependencies: ["VimicateVoicePCM"], path: "tests")
    ]
)
