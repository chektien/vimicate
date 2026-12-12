import AVFoundation

/// Stateless platform reads for `VimicateVoiceEngine`: the current route, port kinds and the system mute
/// state. Kept apart from capture, playback and interruption handling; nothing here touches the graph.
extension VimicateVoiceEngine {
    static func inputIsBuiltInMic() -> Bool {
        AVAudioSession.sharedInstance().currentRoute.inputs.first?.portType == .builtInMic
    }

    static var muteChangeNotification: Notification.Name {
        if #available(iOS 17.0, *) { return AVAudioApplication.inputMuteStateChangeNotification }
        return Notification.Name("VimicateVoiceNoMuteNotification")
    }

    static func mutedState(in note: Notification) -> Bool? {
        if #available(iOS 17.0, *) { return (note.userInfo?[AVAudioApplication.muteStateKey] as? NSNumber)?.boolValue }
        return nil
    }

    static func inputMuted() -> Bool {
        if #available(iOS 17.0, *) { return AVAudioApplication.shared.isInputMuted }
        return false
    }

    static func describeRoute() -> String {
        let route = AVAudioSession.sharedInstance().currentRoute
        let output = route.outputs.first.map { describe($0.portType) } ?? "none"
        let input = route.inputs.first.map { describe($0.portType) } ?? "none"
        return "\(input)>\(output)"
    }

    /// Port kinds only; device names can identify a person and never leave the bridge.
    static func describe(_ port: AVAudioSession.Port) -> String {
        switch port {
        case .builtInSpeaker: return "speaker"
        case .builtInReceiver: return "receiver"
        case .builtInMic: return "built-in-mic"
        case .headphones, .headsetMic: return "headset"
        case .bluetoothHFP, .bluetoothA2DP, .bluetoothLE: return "bluetooth"
        case .carAudio: return "car"
        case .usbAudio: return "usb"
        case .airPlay: return "airplay"
        default: return "other"
        }
    }

    static func describe(_ reason: AVAudioSession.RouteChangeReason?) -> String {
        switch reason {
        case .newDeviceAvailable: return "new-device"
        case .oldDeviceUnavailable: return "device-removed"
        case .categoryChange: return "category"
        case .override: return "override"
        case .routeConfigurationChange: return "configuration"
        default: return "other"
        }
    }
}
