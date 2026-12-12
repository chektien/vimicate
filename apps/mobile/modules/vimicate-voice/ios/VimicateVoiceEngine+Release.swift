import AVFoundation

/// Teardown and release for `VimicateVoiceEngine`, kept apart from capture and playback. The graph
/// state these touch is internal to the module for this file only; nothing outside the engine uses it.
extension VimicateVoiceEngine {
    func teardownEngine() {
        tapGeneration += 1
        tapSilence = nil
        ledger.end()
        player.stop()
        if tapInstalled { engine.inputNode.removeTap(onBus: 0) }
        tapInstalled = false
        engine.stop()
        if engine.attachedNodes.contains(player) { engine.detach(player) }
    }

    /// A stopped engine still holds its voice-processing input unit, and with it the microphone and
    /// its indicator, for as long as the engine lives (only force-quitting cleared it, 1 Dec on iPhone).
    /// Turning voice processing off and dropping the engine releases it; the next call builds afresh.
    func releaseInput() {
        if voiceProcessing { try? engine.inputNode.setVoiceProcessingEnabled(false) }
        voiceProcessing = false
        engine = AVAudioEngine()
        player = AVAudioPlayerNode()
        graphDamaged = false
    }

    /// The one path that deactivates the session this engine activated; a failure is logged and kept for a retry.
    func deactivateSession() {
        guard sessionActive else { return }
        do {
            try AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
            sessionActive = false
        } catch {
            let nsError = error as NSError
            NSLog("VimicateVoice: audio session deactivation failed: %@ %ld %@", nsError.domain, nsError.code, nsError.localizedDescription)
        }
    }
}
