import AVFoundation
import ExpoModulesCore

/// Narrow Live Voice platform leaf: microphone permission, one voice-processed
/// audio engine, capture frames out and reply audio in. It holds no call,
/// session or transcript state; the TypeScript voice owner decides everything.
public final class VimicateVoiceModule: Module {
    private var engine: VimicateVoiceEngine?

    public func definition() -> ModuleDefinition {
        Name("VimicateVoice")
        Events("onAudioFrame", "onPlayback", "onPlaybackOverflow", "onRouteChange", "onInterruption", "onEngine")

        AsyncFunction("microphonePermission") { () -> String in
            Self.permission()
        }

        AsyncFunction("requestMicrophonePermission") { (promise: Promise) in
            let finish: (Bool) -> Void = { granted in DispatchQueue.main.async { promise.resolve(granted ? "granted" : "denied") } }
            if #available(iOS 17.0, *) {
                AVAudioApplication.requestRecordPermission(completionHandler: finish)
            } else {
                AVAudioSession.sharedInstance().requestRecordPermission(finish)
            }
        }

        AsyncFunction("start") { (epoch: Int) -> [String: Any] in
            ["route": try self.startEngine(epoch: epoch, acknowledgesRestarts: false)]
        }.runOnQueue(.main)

        // One operation, so a hang-up queued behind it always comes after the start it cancels.
        // JavaScript that acknowledges engine rebuilds calls this; older updates call `start`.
        AsyncFunction("startAcknowledgingRestarts") { (epoch: Int) -> [String: Any] in
            ["route": try self.startEngine(epoch: epoch, acknowledgesRestarts: true)]
        }.runOnQueue(.main)

        AsyncFunction("enqueuePlayback") { (audioBase64: String, epoch: Int, generation: Int, sequence: Int) in
            guard let data = Data(base64Encoded: audioBase64) else { return }
            self.engine?.enqueuePlayback(data, epoch: epoch, generation: generation, sequence: sequence)
        }.runOnQueue(.main)

        AsyncFunction("flushPlayback") { (epoch: Int, generation: Int) in
            self.engine?.flushPlayback(epoch: epoch, generation: generation)
        }.runOnQueue(.main)

        AsyncFunction("acknowledgeRestart") { (epoch: Int, restartId: Int) in
            self.engine?.acknowledgeRestart(epoch: epoch, restartId: restartId)
        }.runOnQueue(.main)

        // Present only on binaries that hold a call through an interruption; JavaScript reads it as the capability.
        // `resumed: false` is an ignored resume (no engine, stopped, superseded or not advised), which touched nothing.
        AsyncFunction("resumeAfterInterruption") { (id: Int) -> [String: Any] in
            guard let engine = self.engine, let route = try engine.resumeAfterInterruption(id: id) else { return ["resumed": false] }
            return ["resumed": true, "route": route]
        }.runOnQueue(.main)

        AsyncFunction("stop") {
            self.engine?.stop()
        }.runOnQueue(.main)

        OnDestroy {
            DispatchQueue.main.async { [engine] in engine?.stop() }
        }
    }

    private func startEngine(epoch: Int, acknowledgesRestarts: Bool) throws -> String {
        guard Self.permission() == "granted" else {
            throw Exception(name: "MicrophoneDenied", description: "Microphone access is off for Vimicate.")
        }
        let engine = self.engine ?? VimicateVoiceEngine { [weak self] event in self?.emit(event) }
        self.engine = engine
        engine.acknowledgesRestarts = acknowledgesRestarts
        return try engine.start(epoch: epoch)
    }

    private static func permission() -> String {
        if #available(iOS 17.0, *) {
            switch AVAudioApplication.shared.recordPermission {
            case .granted: return "granted"
            case .denied: return "denied"
            default: return "undetermined"
            }
        }
        switch AVAudioSession.sharedInstance().recordPermission {
        case .granted: return "granted"
        case .denied: return "denied"
        default: return "undetermined"
        }
    }

    private func emit(_ event: VimicateVoiceEngine.Event) {
        switch event {
        case let .frame(frame):
            sendEvent("onAudioFrame", ["audioBase64": frame.pcm.base64EncodedString(), "timestampMs": frame.timestampMs, "rms": frame.rms])
        case let .played(epoch, generation, sequence):
            sendEvent("onPlayback", ["epoch": epoch, "generation": generation, "sequence": sequence])
        case let .playbackOverflow(epoch, generation):
            sendEvent("onPlaybackOverflow", ["epoch": epoch, "generation": generation])
        case let .route(route, reason):
            sendEvent("onRouteChange", ["route": route, "reason": reason])
        case let .interruption(began, shouldResume, id):
            sendEvent("onInterruption", ["phase": began ? "began" : "ended", "shouldResume": shouldResume, "id": id])
        case let .restarted(id):
            sendEvent("onEngine", ["type": "restarted", "restartId": id])
        case let .failed(message):
            sendEvent("onEngine", ["type": "failed", "message": message])
        }
    }
}
