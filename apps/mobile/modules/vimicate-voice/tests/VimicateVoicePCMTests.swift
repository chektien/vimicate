import XCTest
@testable import VimicateVoicePCM

final class VimicateVoicePCMTests: XCTestCase {
    func testFramesAreFortyMillisecondsWithIntegerMediaTimestamps() {
        var framer = VimicateVoicePCMFramer(sampleRate: 24_000, frameMs: 40)
        XCTAssertEqual(framer.samplesPerFrame, 960)
        XCTAssertTrue(framer.append([Int16](repeating: 0, count: 500)).isEmpty)
        let frames = framer.append([Int16](repeating: 0, count: 1_500))
        XCTAssertEqual(frames.map(\.timestampMs), [0, 40])
        XCTAssertEqual(frames.map(\.pcm.count), [1_920, 1_920])
        let next = framer.append([Int16](repeating: 0, count: 920))
        XCTAssertEqual(next.map(\.timestampMs), [80])
        framer.reset()
        XCTAssertEqual(framer.append([Int16](repeating: 0, count: 960)).map(\.timestampMs), [0])
    }

    func testLevelAndByteOrder() {
        XCTAssertEqual(VimicateVoicePCMFramer.rms([]), 0)
        XCTAssertEqual(VimicateVoicePCMFramer.rms([Int16.min, Int16.min]), 1, accuracy: 0.0001)
        XCTAssertEqual(VimicateVoicePCMFramer.rms([16_384, -16_384]), 0.5, accuracy: 0.0001)
        let data = VimicateVoicePCMFramer.littleEndianData([1, -2, 0x1234])
        XCTAssertEqual([UInt8](data), [0x01, 0x00, 0xfe, 0xff, 0x34, 0x12])
        XCTAssertEqual(VimicateVoicePCMFramer.samples(fromLittleEndian: data + Data([0x7f])), [1, -2, 0x1234])
    }
}

final class VimicateVoicePlaybackLedgerTests: XCTestCase {
    func testCompletionsReportOnlyTheCurrentGeneration() {
        var ledger = VimicateVoicePlaybackLedger(maxBuffers: 3)
        ledger.begin(epoch: 1)
        XCTAssertEqual(ledger.admit(epoch: 1, generation: 0), .accepted)
        XCTAssertEqual(ledger.admit(epoch: 1, generation: 0), .accepted)
        ledger.flush(epoch: 1, to: 1)
        // Flushed buffers complete late and must not count.
        XCTAssertFalse(ledger.complete(epoch: 1, generation: 0))
        XCTAssertEqual(ledger.admit(epoch: 1, generation: 0), .stale)
        XCTAssertEqual(ledger.admit(epoch: 1, generation: 1), .accepted)
        XCTAssertTrue(ledger.complete(epoch: 1, generation: 1))
        XCTAssertFalse(ledger.complete(epoch: 1, generation: 1))
    }

    func testNewerGenerationAdoptsAndTheQueueIsBounded() {
        var ledger = VimicateVoicePlaybackLedger(maxBuffers: 2)
        ledger.begin(epoch: 1)
        XCTAssertEqual(ledger.admit(epoch: 1, generation: 4), .accepted)
        XCTAssertEqual(ledger.generation, 4)
        XCTAssertEqual(ledger.admit(epoch: 1, generation: 4), .accepted)
        XCTAssertEqual(ledger.admit(epoch: 1, generation: 4), .overflow)
        XCTAssertTrue(ledger.complete(epoch: 1, generation: 4))
        XCTAssertEqual(ledger.admit(epoch: 1, generation: 4), .accepted)
        XCTAssertEqual(ledger.admit(epoch: 1, generation: 5), .accepted)
        XCTAssertEqual(ledger.pending, 1)
    }

    func testStopThenStartPlaysTheNextCallFromGenerationZero() {
        var ledger = VimicateVoicePlaybackLedger(maxBuffers: 3)
        ledger.begin(epoch: 1)
        XCTAssertEqual(ledger.admit(epoch: 1, generation: 0), .accepted)
        ledger.flush(epoch: 1, to: 3)
        ledger.end()
        // Stopped: nothing from any call is accepted or reported.
        XCTAssertEqual(ledger.admit(epoch: 1, generation: 3), .stale)
        XCTAssertFalse(ledger.complete(epoch: 1, generation: 0))
        ledger.begin(epoch: 2)
        XCTAssertEqual(ledger.admit(epoch: 2, generation: 0), .accepted)
        // A late completion from the first call never counts in the second.
        XCTAssertFalse(ledger.complete(epoch: 1, generation: 0))
        XCTAssertEqual(ledger.pending, 1)
        XCTAssertTrue(ledger.complete(epoch: 2, generation: 0))
        XCTAssertEqual(ledger.admit(epoch: 1, generation: 0), .stale)
    }
}

final class VimicateVoicePlaybackRestartTests: XCTestCase {
    func testOnlyTheMatchingAcknowledgmentReopensPlaybackAndAFlushNeverDoes() {
        var ledger = VimicateVoicePlaybackLedger()
        ledger.begin(epoch: 1)
        XCTAssertEqual(ledger.admit(epoch: 1, generation: 4), .accepted)
        ledger.retire(epoch: 1, restartId: 7, barrier: true)
        // A provider clear queued `flush -> enqueue` behind the rebuild: still refused.
        ledger.flush(epoch: 1, to: 5)
        XCTAssertEqual(ledger.admit(epoch: 1, generation: 5), .stale)
        XCTAssertFalse(ledger.complete(epoch: 1, generation: 4))
        // A second rebuild before the first acknowledgment: the old id no longer opens it.
        ledger.retire(epoch: 1, restartId: 8, barrier: true)
        ledger.acknowledgeRestart(epoch: 1, restartId: 7)
        XCTAssertEqual(ledger.admit(epoch: 1, generation: 5), .stale)
        ledger.acknowledgeRestart(epoch: 9, restartId: 8)
        XCTAssertEqual(ledger.admit(epoch: 1, generation: 5), .stale)
        ledger.acknowledgeRestart(epoch: 1, restartId: 8)
        XCTAssertEqual(ledger.admit(epoch: 1, generation: 6), .accepted)
        XCTAssertTrue(ledger.complete(epoch: 1, generation: 6))
    }

    func testAnOlderJavaScriptUpdateWithoutTheBarrierKeepsPlaying() {
        var ledger = VimicateVoicePlaybackLedger()
        ledger.begin(epoch: 2)
        XCTAssertEqual(ledger.admit(epoch: 2, generation: 0), .accepted)
        ledger.retire(epoch: 2, restartId: 1, barrier: false)
        // The older bundle advances by one without acknowledging and is admitted.
        XCTAssertEqual(ledger.admit(epoch: 2, generation: 1), .accepted)
    }

    func testANewCallClearsTheBarrier() {
        var ledger = VimicateVoicePlaybackLedger()
        ledger.begin(epoch: 1)
        ledger.retire(epoch: 1, restartId: 1, barrier: true)
        ledger.begin(epoch: 2)
        XCTAssertEqual(ledger.admit(epoch: 2, generation: 0), .accepted)
    }
}

final class VimicateVoiceSilenceRearmTests: XCTestCase {
    func testRearmCountsAFreshWindow() {
        var watch = VimicateVoiceSilenceWatch()
        for _ in 0..<VimicateVoiceSilenceWatch.framesBeforeFallback { _ = watch.observe(rms: 0) }
        watch.rearm()
        for _ in 0..<(VimicateVoiceSilenceWatch.framesBeforeFallback - 1) { XCTAssertFalse(watch.observe(rms: 0)) }
        XCTAssertTrue(watch.observe(rms: 0))
    }
}
