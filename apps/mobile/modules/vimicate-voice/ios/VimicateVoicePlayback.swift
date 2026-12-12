import Foundation

/// Native bookkeeping for queued reply audio. Each call has its own epoch, set
/// when the engine starts and retired when it stops, so buffers and completions
/// from an earlier call can never be accepted or reported in a later one, even
/// though the engine is reused. Within a call JavaScript owns the playback
/// generation; a flush or a newer generation retires every older buffer. The
/// queue is bounded independently of the JavaScript bound.
public struct VimicateVoicePlaybackLedger: Equatable {
    public enum Admission: Equatable { case accepted, stale, overflow }

    public let maxBuffers: Int
    /// No call is active while negative.
    public private(set) var epoch = -1
    public private(set) var generation = 0
    public private(set) var pending = 0
    /// When JavaScript has opted in, playback stays closed after an engine rebuild
    /// until JavaScript acknowledges that exact rebuild by its id.
    public private(set) var awaitingRestart: Int?

    public init(maxBuffers: Int = 600) {
        precondition(maxBuffers > 0)
        self.maxBuffers = maxBuffers
    }

    /// A call starts: everything from any other epoch is stale from now on.
    public mutating func begin(epoch incoming: Int) {
        epoch = max(0, incoming)
        generation = 0
        pending = 0
        awaitingRestart = nil
    }

    /// The call stopped: nothing is accepted or reported until the next `begin`.
    public mutating func end() {
        epoch = -1
        generation = 0
        pending = 0
        awaitingRestart = nil
    }

    public mutating func admit(epoch callEpoch: Int, generation incoming: Int) -> Admission {
        guard epoch >= 0, callEpoch == epoch, awaitingRestart == nil, incoming >= generation else { return .stale }
        if incoming > generation { generation = incoming; pending = 0 }
        guard pending < maxBuffers else { return .overflow }
        pending += 1
        return .accepted
    }

    /// True when the completed buffer belongs to the current call and generation and should be reported.
    public mutating func complete(epoch callEpoch: Int, generation completed: Int) -> Bool {
        guard epoch >= 0, callEpoch == epoch, awaitingRestart == nil, completed == generation, pending > 0 else { return false }
        pending -= 1
        return true
    }

    /// The engine restarted and its queued buffers are gone. With `barrier`,
    /// nothing is admitted or reported until `acknowledgeRestart(id)`, so audio
    /// JavaScript dispatched before it heard `.restarted` is refused whatever its
    /// generation. Without it (an older JavaScript update), playback reopens at once.
    public mutating func retire(epoch callEpoch: Int, restartId: Int, barrier: Bool) {
        guard epoch >= 0, callEpoch == epoch else { return }
        pending = 0
        awaitingRestart = barrier ? restartId : nil
    }

    /// Only the acknowledgment for the latest rebuild reopens playback.
    public mutating func acknowledgeRestart(epoch callEpoch: Int, restartId: Int) {
        guard epoch >= 0, callEpoch == epoch, awaitingRestart == restartId else { return }
        awaitingRestart = nil
    }

    public mutating func flush(epoch callEpoch: Int, to incoming: Int) {
        guard epoch >= 0, callEpoch == epoch else { return }
        if incoming > generation { generation = incoming }
        pending = 0
    }
}
