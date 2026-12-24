#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// React Native settings the app needs and JavaScript cannot set.
@interface VimicateRuntimeGuard : NSObject
/// Call on the main thread after React Native chose its release level and before the first runtime starts.
+ (void)install;
@end

NS_ASSUME_NONNULL_END
