import Foundation

/// Watches converted capture frames for digital silence. A real room never
/// produces exact zeros, so a run of near-zero frames means the capture path
/// itself is broken, as voice-processed input on some iPad built-in mics can
/// be. It fires once per watch so the engine can rebuild capture without voice
/// processing; quiet speech and pauses never reach the threshold.
public struct VimicateVoiceSilenceWatch {
    /// About 3 s of 40 ms frames.
    public static let framesBeforeFallback = 75
    /// Below 2 of 32,768 in RMS, which no live microphone produces.
    public static let digitalSilenceRms = 0.00006

    private var silentFrames = 0
    private var fired = false

    public init() {}

    /// Returns true exactly once, on the frame that completes the silent run.
    public mutating func observe(rms: Double) -> Bool {
        guard !fired else { return false }
        if rms >= Self.digitalSilenceRms { silentFrames = 0; return false }
        silentFrames += 1
        guard silentFrames >= Self.framesBeforeFallback else { return false }
        fired = true
        return true
    }

    public mutating func reset() {
        silentFrames = 0
        fired = false
    }

    /// Re-arms after a rejected request, counting a fresh window from zero.
    public mutating func rearm() { reset() }
}

/// Describes the capture format beside the route so a device report shows
/// what the microphone delivered. Numbers only, never device names.
public enum VimicateVoiceCaptureFormat {
    public static func describe(sampleRate: Double, channels: UInt32, voiceProcessing: Bool) -> String {
        let khz = sampleRate / 1000
        let rate = khz == khz.rounded() ? String(Int(khz)) : String(format: "%.1f", khz)
        return "\(rate)kHz \(channels)ch \(voiceProcessing ? "vp" : "no-vp")"
    }

    /// Voice processing can deliver several channels; the processed signal is on the first.
    public static func channelMap(channels: UInt32) -> [NSNumber]? {
        channels > 1 ? [NSNumber(value: 0)] : nil
    }
}
