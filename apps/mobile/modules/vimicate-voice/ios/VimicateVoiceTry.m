#import "VimicateVoiceTry.h"

@implementation VimicateVoiceTry
+ (BOOL)startPlayer:(AVAudioPlayerNode *)player {
  @try {
    [player play];
    return YES;
  } @catch (NSException *exception) {
    NSLog(@"VimicateVoice: player start raised %@: %@", exception.name, exception.reason);
    return NO;
  }
}
@end
