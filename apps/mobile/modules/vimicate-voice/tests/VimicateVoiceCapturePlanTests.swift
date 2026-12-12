import XCTest
@testable import VimicateVoicePCM

final class VimicateVoiceCapturePlanTests: XCTestCase {
    func testDigitalSilenceFiresOnceAfterThreeSeconds() {
        var watch = VimicateVoiceSilenceWatch()
        for _ in 0..<(VimicateVoiceSilenceWatch.framesBeforeFallback - 1) { XCTAssertFalse(watch.observe(rms: 0)) }
        XCTAssertTrue(watch.observe(rms: 0))
        for _ in 0..<200 { XCTAssertFalse(watch.observe(rms: 0)) }
    }

    func testQuietRoomAndPausesNeverFire() {
        var watch = VimicateVoiceSilenceWatch()
        // A quiet room sits far above digital silence (about -60 dBFS is 0.001).
        for _ in 0..<1_000 { XCTAssertFalse(watch.observe(rms: 0.0008)) }
        // A long run of zeros broken by one live frame starts over.
        for _ in 0..<(VimicateVoiceSilenceWatch.framesBeforeFallback - 1) { XCTAssertFalse(watch.observe(rms: 0)) }
        XCTAssertFalse(watch.observe(rms: 0.01))
        for _ in 0..<(VimicateVoiceSilenceWatch.framesBeforeFallback - 1) { XCTAssertFalse(watch.observe(rms: 0)) }
        XCTAssertTrue(watch.observe(rms: 0))
    }

    func testResetArmsAgain() {
        var watch = VimicateVoiceSilenceWatch()
        for _ in 0..<VimicateVoiceSilenceWatch.framesBeforeFallback { _ = watch.observe(rms: 0) }
        watch.reset()
        for _ in 0..<(VimicateVoiceSilenceWatch.framesBeforeFallback - 1) { XCTAssertFalse(watch.observe(rms: 0)) }
        XCTAssertTrue(watch.observe(rms: 0))
    }

    func testFramedSilenceFromTheRealFramerTripsTheWatch() {
        var framer = VimicateVoicePCMFramer(sampleRate: 24_000, frameMs: 40)
        var watch = VimicateVoiceSilenceWatch()
        let frames = framer.append([Int16](repeating: 0, count: 960 * VimicateVoiceSilenceWatch.framesBeforeFallback))
        XCTAssertEqual(frames.count, VimicateVoiceSilenceWatch.framesBeforeFallback)
        XCTAssertEqual(frames.map { watch.observe(rms: $0.rms) }.filter { $0 }.count, 1)
        var live = VimicateVoiceSilenceWatch()
        let noise = (0..<(960 * 100)).map { Int16(($0 % 7) - 3) * 4 }
        XCTAssertTrue(framer.append(noise).allSatisfy { !live.observe(rms: $0.rms) })
    }

    func testFormatDescriptionAndChannelMap() {
        XCTAssertEqual(VimicateVoiceCaptureFormat.describe(sampleRate: 48_000, channels: 3, voiceProcessing: true), "48kHz 3ch vp")
        XCTAssertEqual(VimicateVoiceCaptureFormat.describe(sampleRate: 44_100, channels: 1, voiceProcessing: false), "44.1kHz 1ch no-vp")
        XCTAssertEqual(VimicateVoiceCaptureFormat.channelMap(channels: 4)?.map(\.intValue), [0])
        XCTAssertNil(VimicateVoiceCaptureFormat.channelMap(channels: 1))
    }
}
