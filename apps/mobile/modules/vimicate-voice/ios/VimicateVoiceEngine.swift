import AVFoundation
import Foundation

/// Capture framing that survives a capture rebuild, so media timestamps stay
/// monotonic when the input format changes. Only the tap (audio thread) uses it.
private final class VimicateVoiceCaptureState {
    var framer = VimicateVoicePCMFramer(sampleRate: 24_000, frameMs: 40)
}

/// One tap's own silence watch. Each tap gets a fresh box, so a retired tap's
/// callbacks can never touch the watch of the tap that replaced it.
final class VimicateVoiceTapSilence {
    var watch = VimicateVoiceSilenceWatch()
    private let lock = NSLock()
    private var rearmRequested = false

    /// Main queue: a rejected request asks the audio thread to count a fresh window.
    func requestRearm() { lock.lock(); rearmRequested = true; lock.unlock() }

    /// Audio thread only.
    func observe(rms: Double) -> Bool {
        lock.lock(); let rearm = rearmRequested; rearmRequested = false; lock.unlock()
        if rearm { watch.rearm() }
        return watch.observe(rms: rms)
    }
}

/// One full-duplex Live Voice audio path. Capture and reply playback share a
/// single AVAudioEngine so voice processing cancels the reply's own output.
/// All state changes run on the main queue; the capture tap converts and
/// frames audio on the audio thread and only hands frames to `onEvent`.
final class VimicateVoiceEngine {
    enum Event {
        case frame(VimicateVoiceFrame)
        case played(epoch: Int, generation: Int, sequence: Int)
        case playbackOverflow(epoch: Int, generation: Int)
        case route(String, reason: String)
        case interruption(began: Bool, shouldResume: Bool, id: Int)
        case restarted(id: Int)
        case failed(String)
    }

    private static let sampleRate = 24_000.0
    // Replaced after a player start raised, since a graph that threw is not trusted again.
    var engine = AVAudioEngine()
    var player = AVAudioPlayerNode()
    var graphDamaged = false
    /// This engine activated the shared audio session and has not yet deactivated it.
    var sessionActive = false
    private let playbackFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: sampleRate, channels: 1, interleaved: false)!
    private let captureFormat = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: sampleRate, channels: 1, interleaved: true)!
    private let capture = VimicateVoiceCaptureState()
    private var observers: [NSObjectProtocol] = []
    private var running = false
    var tapInstalled = false
    private var tapFormat: AVAudioFormat?
    /// Voice processing cancels the reply's echo. It is dropped only for the
    /// built-in mic, and only once it has delivered digital silence in this call.
    var voiceProcessing = true
    private var builtInMicSilent = false
    /// Identifies the installed tap; a request from any other tap is stale.
    var tapGeneration = 0
    /// One owner restarts the graph; configuration and route notices only schedule a check.
    private var restarting = false
    /// Only the latest scheduled check runs; a stop or a newer schedule supersedes older ones.
    private var checkToken = 0
    private var pendingRouteReason: String?
    /// The installed tap's silence box, or nil when that tap is not watched.
    var tapSilence: VimicateVoiceTapSilence?
    /// When the user last muted or unmuted; a silent window overlapping it does not count.
    private var lastMuteChange: Date?
    /// Rebuilds since the graph was last found consistent; bounded so a format that never settles ends the call.
    private var unsettledRestarts = 0
    /// The mute state last delivered by the system; the silence handler trusts it over a fresh read.
    private var observedMuted = false
    private var restartId = 0
    /// Rechecks wait until the graph has had a moment to settle after a rebuild.
    private var settleUntil = DispatchTime.now()
    /// Set by JavaScript that acknowledges rebuilds; older updates leave it off.
    var acknowledgesRestarts = false
    /// Where the call stands against other audio (a call, Siri, an alarm). While it is not `.none` the system has
    /// stopped the engine, so no check, rebuild or playback runs; `.endedResumable` is an end the system advised
    /// resuming, which only `resumeAfterInterruption` for that same interruption leaves.
    private enum InterruptionState { case none, interrupted, endedResumable }
    private var interruption = InterruptionState.none
    /// Advances with every interruption that begins and is never reused, so a resume can name the one it ends.
    private var interruptionId = 0
    private static let maxUnsettledRestarts = 3
    var ledger = VimicateVoicePlaybackLedger()
    private let onEvent: (Event) -> Void

    init(onEvent: @escaping (Event) -> Void) {
        self.onEvent = onEvent
    }

    /// Starts (or rejoins) capture and playback for the call `epoch`; anything tagged with another epoch is stale.
    func start(epoch: Int) throws -> String {
        dispatchPrecondition(condition: .onQueue(.main))
        // A repeated start for the same call keeps its playback ledger and restart barrier; a new call rejoins with its own.
        if running {
            if ledger.epoch != epoch { ledger.begin(epoch: epoch) }
            return routeDescription()
        }
        ledger.begin(epoch: epoch)
        interruption = .none
        if graphDamaged { engine = AVAudioEngine(); player = AVAudioPlayerNode(); graphDamaged = false }
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetooth])
        try? session.setPreferredSampleRate(48_000)
        try? session.setPreferredIOBufferDuration(0.02)
        try session.setActive(true, options: [])
        sessionActive = true
        do {
            // Must precede engine start. Voice processing changes the tap format.
            try engine.inputNode.setVoiceProcessingEnabled(true)
            voiceProcessing = true
            builtInMicSilent = false
            unsettledRestarts = 0
            settleUntil = .now()
            lastMuteChange = nil
            observedMuted = Self.inputMuted()
            engine.attach(player)
            capture.framer.reset()
            try buildAndStart()
        } catch {
            teardownEngine()
            releaseInput()
            deactivateSession()
            throw error
        }
        observe()
        running = true
        return routeDescription()
    }

    /// Idempotent. Releases the microphone and deactivates the session, so other audio resumes and
    /// the system's microphone indicator goes out when the call ends.
    func stop() {
        dispatchPrecondition(condition: .onQueue(.main))
        checkToken += 1
        pendingRouteReason = nil
        interruption = .none
        observers.forEach(NotificationCenter.default.removeObserver)
        observers.removeAll()
        // A session left active by a failed deactivation is retried on the next stop.
        guard running || tapInstalled || sessionActive else { return }
        if running || tapInstalled {
            running = false
            teardownEngine()
            releaseInput()
        }
        deactivateSession()
    }

    /// Queues one PCM16 24 kHz mono chunk tagged with the caller's epoch, generation and sequence.
    func enqueuePlayback(_ data: Data, epoch: Int, generation: Int, sequence: Int) {
        dispatchPrecondition(condition: .onQueue(.main))
        guard running, !graphDamaged, interruption == .none else { return }
        let samples = VimicateVoicePCMFramer.samples(fromLittleEndian: data)
        guard !samples.isEmpty,
              let buffer = AVAudioPCMBuffer(pcmFormat: playbackFormat, frameCapacity: AVAudioFrameCount(samples.count)),
              let channel = buffer.floatChannelData?[0] else { return }
        switch ledger.admit(epoch: epoch, generation: generation) {
        case .stale: return
        case .overflow: onEvent(.playbackOverflow(epoch: epoch, generation: generation)); return
        case .accepted: break
        }
        for (index, sample) in samples.enumerated() { channel[index] = Float(sample) / 32_768 }
        buffer.frameLength = AVAudioFrameCount(samples.count)
        player.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { [weak self] _ in
            DispatchQueue.main.async {
                guard let self, self.ledger.complete(epoch: epoch, generation: generation) else { return }
                self.onEvent(.played(epoch: epoch, generation: generation, sequence: sequence))
            }
        }
        if !player.isPlaying { startPlayer() }
    }

    /// Stops queued reply audio at once and retires every buffer of the call older than `generation`.
    func flushPlayback(epoch: Int, generation: Int) {
        dispatchPrecondition(condition: .onQueue(.main))
        guard epoch == ledger.epoch else { return }
        ledger.flush(epoch: epoch, to: generation)
        guard running else { return }
        // Only queued audio needs the player running; the next enqueue starts it.
        player.stop()
    }

    /// Installs a tap and converter for the input node's current format, connects
    /// the reply player and starts the engine. Safe to call again after a
    /// configuration change: the previous tap is removed first.
    private func buildAndStart() throws {
        let input = engine.inputNode
        if tapInstalled { input.removeTap(onBus: 0); tapInstalled = false }
        let inputFormat = input.outputFormat(forBus: 0)
        guard inputFormat.sampleRate > 0, inputFormat.channelCount > 0,
              let converter = AVAudioConverter(from: inputFormat, to: captureFormat) else {
            throw NSError(domain: "VimicateVoice", code: 1, userInfo: [NSLocalizedDescriptionKey: "The microphone format is not usable."])
        }
        // Voice processing can report several input channels with the processed signal on the first.
        // Raw multichannel input keeps the converter's layout-based downmix.
        if voiceProcessing, let map = VimicateVoiceCaptureFormat.channelMap(channels: inputFormat.channelCount) { converter.channelMap = map }
        engine.disconnectNodeOutput(player)
        engine.connect(player, to: engine.mainMixerNode, format: playbackFormat)
        let ratio = Self.sampleRate / inputFormat.sampleRate
        let captureFormat = self.captureFormat
        let capture = self.capture
        let onEvent = self.onEvent
        tapGeneration += 1
        let tap = tapGeneration, epoch = ledger.epoch
        // Only voice-processed built-in mic capture is watched; other routes keep echo cancellation.
        let silence: VimicateVoiceTapSilence? = voiceProcessing && Self.inputIsBuiltInMic() ? VimicateVoiceTapSilence() : nil
        tapSilence = silence
        input.installTap(onBus: 0, bufferSize: 1_024, format: inputFormat) { [weak self] buffer, _ in
            let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 32
            guard let output = AVAudioPCMBuffer(pcmFormat: captureFormat, frameCapacity: capacity) else { return }
            var supplied = false
            var error: NSError?
            converter.convert(to: output, error: &error) { _, status in
                if supplied { status.pointee = .noDataNow; return nil }
                supplied = true
                status.pointee = .haveData
                return buffer
            }
            guard error == nil, let samples = output.int16ChannelData?[0], output.frameLength > 0 else { return }
            for frame in capture.framer.append(UnsafeBufferPointer(start: samples, count: Int(output.frameLength))) {
                onEvent(.frame(frame))
                if let silence, silence.observe(rms: frame.rms) {
                    DispatchQueue.main.async { self?.inputWentSilent(tap: tap, epoch: epoch) }
                }
            }
        }
        tapInstalled = true
        tapFormat = inputFormat
        engine.prepare()
        try engine.start()
        guard VimicateVoiceTry.startPlayer(player) else {
            graphDamaged = true
            throw NSError(domain: "VimicateVoice", code: 2, userInfo: [NSLocalizedDescriptionKey: "Reply audio could not start."])
        }
    }

    private func observe() {
        let center = NotificationCenter.default
        let session = AVAudioSession.sharedInstance()
        observers = [
            // Voice processing and route changes reconfigure the I/O unit and can
            // change the input format; rebuild the format-dependent capture state.
            center.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
                self?.scheduleCheck(routeReason: nil)
            },
            center.addObserver(forName: AVAudioSession.routeChangeNotification, object: session, queue: .main) { [weak self] note in
                guard let self, self.running else { return }
                let raw = (note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt).flatMap(AVAudioSession.RouteChangeReason.init(rawValue:))
                self.scheduleCheck(routeReason: Self.describe(raw))
            },
            center.addObserver(forName: AVAudioSession.interruptionNotification, object: session, queue: .main) { [weak self] note in
                guard let self, self.running else { return }
                let raw = (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init(rawValue:))
                guard raw == .ended else {
                    self.interruptionBegan()
                    self.onEvent(.interruption(began: true, shouldResume: false, id: self.interruptionId))
                    return
                }
                let options = AVAudioSession.InterruptionOptions(rawValue: (note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt) ?? 0)
                let shouldResume = options.contains(.shouldResume)
                if shouldResume, self.interruption == .interrupted { self.interruption = .endedResumable }
                self.onEvent(.interruption(began: false, shouldResume: shouldResume, id: self.interruptionId))
            },
            center.addObserver(forName: Self.muteChangeNotification, object: nil, queue: .main) { [weak self] note in
                guard let self, self.running else { return }
                self.lastMuteChange = Date()
                // The delivered state, not a fresh read that a later change may already have overtaken.
                self.observedMuted = Self.mutedState(in: note) ?? Self.inputMuted()
                self.tapSilence?.requestRearm()
            },
            center.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: session, queue: .main) { [weak self] _ in
                guard let self, self.running else { return }
                self.onEvent(.failed("Audio services were reset."))
            },
        ]
    }

    /// `play()` can raise even when `engine.isRunning` reads true, for example mid-reconfiguration
    /// around a route or voice-processing change (seen in a TestFlight crash on 30 Nov). A refused
    /// start ends the call without retrying, and the next call builds a fresh engine and player.
    private func startPlayer() {
        guard !VimicateVoiceTry.startPlayer(player) else { return }
        // The node threw: refuse all further audio and end the call cleanly; the next call builds a fresh graph.
        graphDamaged = true
        fail("Reply audio stopped unexpectedly, so the call ended. Start it again to continue.")
    }

    /// Stands the graph down for an interruption: pending checks are dropped and none runs until resumed.
    private func interruptionBegan() {
        interruptionId += 1
        interruption = .interrupted
        checkToken += 1
        pendingRouteReason = nil
    }

    /// The one way back from interruption `id`. It reactivates the session the call kept, never deactivating it
    /// first (which would give up background audio while the app is away), and rebuilds the graph through the
    /// single restart owner, so JavaScript hears `.restarted` and retires its queue as for any rebuild. Returns the
    /// route, or nil when the resume is ignored: the call stopped since, a newer interruption superseded it, or it
    /// was not advised. An ignored resume is decided first and touches nothing: no session or route read, no state, no failure.
    func resumeAfterInterruption(id: Int) throws -> String? {
        dispatchPrecondition(condition: .onQueue(.main))
        guard running, id == interruptionId, interruption == .endedResumable else { return nil }
        try AVAudioSession.sharedInstance().setActive(true, options: [])
        sessionActive = true
        interruption = .none
        unsettledRestarts = 0
        restart(voiceProcessing: wantsVoiceProcessing(), reason: "interruption-ended")
        guard running else {
            throw NSError(domain: "VimicateVoice", code: 4, userInfo: [NSLocalizedDescriptionKey: "The microphone could not restart after the interruption."])
        }
        return routeDescription()
    }

    /// JavaScript acknowledges a rebuild once it has retired its own queue.
    func acknowledgeRestart(epoch: Int, restartId: Int) {
        dispatchPrecondition(condition: .onQueue(.main))
        ledger.acknowledgeRestart(epoch: epoch, restartId: restartId)
    }

    /// Configuration and route notices can arrive mid-transition and in bursts.
    /// They only schedule one deferred check, which compares the live graph with
    /// what the call wants and restarts through the single owner if they differ.
    private func scheduleCheck(routeReason: String?) {
        guard running, interruption == .none else { return }
        if let routeReason { pendingRouteReason = routeReason }
        checkToken += 1
        let token = checkToken
        // Notices during the settling window wait for it too; the check belongs to this call only.
        let deadline = max(settleUntil, DispatchTime.now())
        DispatchQueue.main.asyncAfter(deadline: deadline) { [weak self] in self?.runCheck(token: token) }
    }

    private func runCheck(token: Int) {
        guard token == checkToken, running, !restarting, interruption == .none else { return }
        // A rebuild after this was queued moved the settling deadline: wait it out under the same token.
        if DispatchTime.now() < settleUntil {
            DispatchQueue.main.asyncAfter(deadline: settleUntil) { [weak self] in self?.runCheck(token: token) }
            return
        }
        let reason = pendingRouteReason
        pendingRouteReason = nil
        let wanted = wantsVoiceProcessing()
        // The tap must also be watched exactly when the route is eligible, so a same-format move
        // from a headset back to the built-in mic still installs a watched tap.
        let watchWanted = wanted && Self.inputIsBuiltInMic()
        if engine.isRunning, tapInstalled, engine.inputNode.outputFormat(forBus: 0) == tapFormat, voiceProcessing == wanted, (tapSilence != nil) == watchWanted {
            unsettledRestarts = 0
            if let reason { onEvent(.route(routeDescription(), reason: reason)) }
            return
        }
        guard unsettledRestarts < Self.maxUnsettledRestarts else {
            fail("The microphone kept changing format, so Live Voice stopped.")
            return
        }
        unsettledRestarts += 1
        restart(voiceProcessing: wanted, reason: reason ?? "configuration")
    }

    /// Voice processing stays on except for a built-in mic that already went silent in this call,
    /// so moving to AirPods or a headset restores it and moving back drops it again.
    private func wantsVoiceProcessing() -> Bool {
        !(builtInMicSilent && Self.inputIsBuiltInMic())
    }

    /// Some voice-processed built-in microphones (seen on iPad) deliver only
    /// zeros. A request counts only from the tap and call that are still live,
    /// on the built-in mic, with the mic not muted by the user.
    private func inputWentSilent(tap: Int, epoch: Int) {
        guard running, !restarting, interruption == .none, tap == tapGeneration, epoch == ledger.epoch, voiceProcessing,
              Self.inputIsBuiltInMic() else { return }
        // A muted mic, or a window that overlapped a mute change, is not evidence of a broken path: count again.
        let windowSeconds = Double(VimicateVoiceSilenceWatch.framesBeforeFallback) * 0.04 + 0.2
        // An unmute whose notice has not arrived yet still reads as muted here, so it rearms instead.
        if Self.inputMuted() || observedMuted || lastMuteChange.map({ Date().timeIntervalSince($0) < windowSeconds }) == true {
            tapSilence?.requestRearm()
            return
        }
        builtInMicSilent = true
        restart(voiceProcessing: false, reason: "silent-input")
    }

    /// The only path that stops and rebuilds the graph during a call. Reply audio
    /// is retired natively first, then `.restarted` lets JavaScript retire its own.
    private func restart(voiceProcessing wanted: Bool, reason: String) {
        restarting = true
        player.stop()
        engine.stop()
        if tapInstalled { engine.inputNode.removeTap(onBus: 0); tapInstalled = false }
        tapGeneration += 1
        restartId += 1
        let id = restartId
        ledger.retire(epoch: ledger.epoch, restartId: id, barrier: acknowledgesRestarts)
        do {
            if wanted != voiceProcessing {
                try engine.inputNode.setVoiceProcessingEnabled(wanted)
                voiceProcessing = wanted
            }
            try buildAndStart()
        } catch {
            restarting = false
            fail(error.localizedDescription)
            return
        }
        restarting = false
        onEvent(.restarted(id: id))
        onEvent(.route(routeDescription(), reason: reason))
        // Give the I/O unit a moment to settle before reconciling; bounded by `unsettledRestarts`.
        settleUntil = .now() + 0.3
        scheduleCheck(routeReason: nil)
    }

    /// Terminal: a rebuild that cannot run ends the call natively before JavaScript hears why.
    private func fail(_ message: String) {
        stop()
        onEvent(.failed(message))
    }

    /// The port kinds plus the capture format, so a device report shows what the microphone delivered.
    private func routeDescription() -> String {
        guard let format = tapFormat else { return Self.describeRoute() }
        return "\(Self.describeRoute()) \(VimicateVoiceCaptureFormat.describe(sampleRate: format.sampleRate, channels: format.channelCount, voiceProcessing: voiceProcessing))"
    }
}
