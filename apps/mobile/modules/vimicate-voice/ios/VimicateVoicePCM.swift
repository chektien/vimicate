import Foundation

/// One emitted capture frame: mono PCM16 little-endian at the target rate.
public struct VimicateVoiceFrame: Equatable {
    public let pcm: Data
    /// Media time of the frame's first sample, in whole milliseconds since capture began.
    public let timestampMs: Int
    /// Root-mean-square level of the frame, 0...1.
    public let rms: Double
}

/// Groups converted PCM16 samples into fixed-duration frames with integer
/// media timestamps. The timestamp derives from the sample count, never from
/// the wall clock, so it stays an integer and monotonic across slow callbacks.
public struct VimicateVoicePCMFramer {
    public let sampleRate: Int
    public let samplesPerFrame: Int
    private var pending: [Int16] = []
    private var emittedSamples: Int = 0

    public init(sampleRate: Int = 24_000, frameMs: Int = 40) {
        precondition(sampleRate > 0 && frameMs > 0)
        self.sampleRate = sampleRate
        self.samplesPerFrame = sampleRate * frameMs / 1000
        pending.reserveCapacity(samplesPerFrame * 2)
    }

    public mutating func append(_ samples: UnsafeBufferPointer<Int16>) -> [VimicateVoiceFrame] {
        pending.append(contentsOf: samples)
        var frames: [VimicateVoiceFrame] = []
        while pending.count >= samplesPerFrame {
            let slice = Array(pending[0..<samplesPerFrame])
            pending.removeFirst(samplesPerFrame)
            let timestampMs = emittedSamples * 1000 / sampleRate
            emittedSamples += samplesPerFrame
            frames.append(VimicateVoiceFrame(pcm: Self.littleEndianData(slice), timestampMs: timestampMs, rms: Self.rms(slice)))
        }
        return frames
    }

    public mutating func append(_ samples: [Int16]) -> [VimicateVoiceFrame] {
        samples.withUnsafeBufferPointer { append($0) }
    }

    public mutating func reset() {
        pending.removeAll(keepingCapacity: true)
        emittedSamples = 0
    }

    public static func rms(_ samples: [Int16]) -> Double {
        guard !samples.isEmpty else { return 0 }
        var sum = 0.0
        for sample in samples {
            let value = Double(sample) / 32_768
            sum += value * value
        }
        return min(1, (sum / Double(samples.count)).squareRoot())
    }

    public static func littleEndianData(_ samples: [Int16]) -> Data {
        var data = Data(capacity: samples.count * 2)
        for sample in samples {
            let value = UInt16(bitPattern: sample.littleEndian)
            data.append(UInt8(value & 0xff))
            data.append(UInt8(value >> 8))
        }
        return data
    }

    /// Decodes little-endian PCM16 bytes, ignoring a trailing odd byte.
    public static func samples(fromLittleEndian data: Data) -> [Int16] {
        var result = [Int16]()
        result.reserveCapacity(data.count / 2)
        var index = data.startIndex
        while index + 1 < data.endIndex {
            let value = UInt16(data[index]) | (UInt16(data[index + 1]) << 8)
            result.append(Int16(bitPattern: value))
            index += 2
        }
        return result
    }
}
