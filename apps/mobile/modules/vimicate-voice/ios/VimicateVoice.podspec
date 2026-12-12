Pod::Spec.new do |s|
  s.name           = 'VimicateVoice'
  s.version        = '1.0.0'
  s.license        = 'MIT'
  s.summary        = 'Live Voice audio capture and playback for Vimicate RN'
  s.description    = 'One voice-processed AVAudioEngine that captures 24 kHz PCM16 frames and plays streamed replies for a Live Voice call.'
  s.author         = 'Chek Tien Tan'
  s.homepage       = 'https://github.com/chektien/vimicate'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '**/*.{h,m,mm,swift,hpp,cpp}'
end
