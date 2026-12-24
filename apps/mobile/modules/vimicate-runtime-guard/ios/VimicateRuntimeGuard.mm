#import "VimicateRuntimeGuard.h"

#import <react/featureflags/ReactNativeFeatureFlags.h>
#import <react/featureflags/ReactNativeFeatureFlagsOverridesOSSStable.h>

using namespace facebook::react;

namespace {
/// The stable release level, which the app uses, plus one guard (BUG-344).
///
/// Applying an update replaces the JavaScript runtime. The main thread frees
/// the scheduler's delegate at once, while the outgoing JavaScript thread can
/// still run a render it queued before. React Native 0.86 can drop that render
/// instead of calling the freed delegate, but leaves the guard off by default.
class VimicateFeatureFlags : public ReactNativeFeatureFlagsOverridesOSSStable {
 public:
  bool enableSchedulerDelegateInvalidation() override
  {
    return true;
  }
};
} // namespace

@implementation VimicateRuntimeGuard

+ (void)install
{
  // The factory has already installed the stable flags, and a second plain
  // override is refused. No runtime exists yet, so replacing them is safe.
  ReactNativeFeatureFlags::dangerouslyForceOverride(std::make_unique<VimicateFeatureFlags>());
}

@end
