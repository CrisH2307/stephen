// `Stephen Helper --echo-mic`: the microphone with the Mac's own sound taken out by Apple voice processing, as 16 kHz
// mono 16-bit samples on stdout. `stephen listen` runs it when voice.echoCancel is on (src/voice/echo-mic.ts).
// It saves nothing and ends when stdin closes, so it stops with the listener. Exit 1 = could not start, or the
// sound devices changed: the listener starts it again.

import AVFoundation

/**
 * Voice processing opens the speakers too, so the output device always runs beside the echo-cancelled microphone: is
 * anything else playing? nil = that microphone is not running, and the device's own state is right.
 */
func soundWithoutEchoMic(_ processes: [(echoMic: Bool, playing: Bool)]) -> Bool? {
  guard processes.contains(where: { $0.echoMic }) else { return nil }
  return processes.contains { !$0.echoMic && $0.playing }
}

func runEchoMic() -> Never {
  let engine = AVAudioEngine()
  let input = engine.inputNode
  do {
    try input.setVoiceProcessingEnabled(true)
  } catch {
    exit(1)
  }
  // Over a loud video 2 of about 5 sentences came through with gain control, 6 of 6 without (one take each, 2026-12-29).
  input.isVoiceProcessingAGCEnabled = false
  // Voice processing turns other apps down. Keep that as small as macOS allows: the video should keep playing.
  input.voiceProcessingOtherAudioDuckingConfiguration = .init(enableAdvancedDucking: false, duckingLevel: .min)

  let from = input.outputFormat(forBus: 0)
  guard from.sampleRate > 0, from.channelCount > 0,
    let mono = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: from.sampleRate, channels: 1, interleaved: false),
    let to = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16_000, channels: 1, interleaved: true),
    let converter = AVAudioConverter(from: mono, to: to)
  else { exit(1) }

  input.installTap(onBus: 0, bufferSize: 1024, format: from) { buffer, _ in
    // Voice processing can hand out several channels; the first one is the cleaned voice.
    guard let source = buffer.floatChannelData, let one = AVAudioPCMBuffer(pcmFormat: mono, frameCapacity: buffer.frameLength),
      let out = AVAudioPCMBuffer(pcmFormat: to, frameCapacity: AVAudioFrameCount(Double(buffer.frameLength) * 16_000 / from.sampleRate) + 32)
    else { return }
    one.frameLength = buffer.frameLength
    memcpy(one.floatChannelData![0], source[0], Int(buffer.frameLength) * MemoryLayout<Float>.size)
    var given = false
    let status = converter.convert(to: out, error: nil) { _, state in
      state.pointee = given ? .noDataNow : .haveData
      defer { given = true }
      return given ? nil : one
    }
    guard status != .error, out.frameLength > 0 else { return }
    var left = Int(out.frameLength) * MemoryLayout<Int16>.size
    var p = UnsafeRawPointer(out.int16ChannelData![0])
    while left > 0 {
      let n = write(STDOUT_FILENO, p, left)
      if n < 0 && errno == EINTR { continue }
      if n <= 0 { exit(0) }
      left -= n
      p += n
    }
  }
  engine.prepare()
  do {
    try engine.start()
  } catch {
    exit(1)
  }
  NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil) { _ in exit(1) }
  Thread.detachNewThread {
    var byte: UInt8 = 0
    while read(STDIN_FILENO, &byte, 1) > 0 {}
    exit(0)
  }
  dispatchMain()
}
