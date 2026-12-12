#import <AVFAudio/AVFAudio.h>

NS_ASSUME_NONNULL_BEGIN

/// AVAudioPlayerNode raises an Objective-C exception (not a Swift error) when it
/// cannot start, for example mid-reconfiguration even while the engine's
/// `isRunning` reads true. The exception is caught here, entirely in
/// Objective-C, before it can unwind through any Swift frame.
@interface VimicateVoiceTry : NSObject
+ (BOOL)startPlayer:(AVAudioPlayerNode *)player;
@end

NS_ASSUME_NONNULL_END
