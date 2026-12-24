import ExpoModulesCore
import UIKit

/// The app delegate creates the React Native factory before it notifies its
/// subscribers, and the scene starts the first runtime afterwards.
public final class VimicateRuntimeGuardAppDelegateSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    VimicateRuntimeGuard.install()
    return true
  }
}
