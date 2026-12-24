Pod::Spec.new do |s|
  s.name           = 'VimicateRuntimeGuard'
  s.version        = '1.0.0'
  s.license        = 'MIT'
  s.summary        = 'React Native runtime settings for Vimicate RN'
  s.description    = 'Turns on the React Native guard that drops a queued render when its runtime is being replaced.'
  s.author         = 'Chek Tien Tan'
  s.homepage       = 'https://github.com/chektien/vimicate'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.{h,m,mm,swift,hpp,cpp}'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  install_modules_dependencies(s)
end
