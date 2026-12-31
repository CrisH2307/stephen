// `Stephen Helper --echo-mic`: the microphone with the Mac's own sound taken out, as 16 kHz mono 16-bit samples on
// stdout. `stephen listen` runs it when voice.echoCancel is on (src/voice/echo-mic.ts).
// The Mac's sound comes as its own track from a CoreAudio process tap, before the speakers, and EchoCanceller subtracts
// what the microphone heard of it.
// It saves nothing and ends when stdin closes, so it stops with the listener. Exit 1 = could not start, or the
// microphone changed: the listener starts it again.

import AVFoundation
import Accelerate
import CoreAudio

/**
 * Is anything but our own `--echo-mic` run playing? It may keep the output device running, so then the processes are
 * asked. nil = that microphone is not running, and the device's own state is right.
 */
func soundWithoutEchoMic(_ processes: [(echoMic: Bool, playing: Bool)]) -> Bool? {
  guard processes.contains(where: { $0.echoMic }) else { return nil }
  return processes.contains { !$0.echoMic && $0.playing }
}

/**
 * Learns how the room and the speakers change the Mac's sound on its way to the microphone, and subtracts that: a
 * partitioned-block Kalman filter in the frequency domain. It only subtracts, so it cannot chew up a voice.
 * ponytail: linear, and one mono track. If loud speakers distort too much, add the cubed sound as a second track.
 */
final class EchoCanceller {
  static let block = 256
  /** 384 ms of room echo, the delay between the two tracks included (about 48 ms on a MacBook Pro). */
  private static let parts = 24
  private static let n = 512
  /** How much of the learned echo path is kept per block. */
  private static let keep: Float = 0.9998
  private typealias Spectrum = (re: [Float], im: [Float])

  private let forward = vDSP_DFT_zop_CreateSetup(nil, vDSP_Length(n), .FORWARD)!
  private let inverse = vDSP_DFT_zop_CreateSetup(nil, vDSP_Length(n), .INVERSE)!
  private var last = [Float](repeating: 0, count: block)
  private var x: [Spectrum] = Array(repeating: EchoCanceller.zero, count: parts)
  private var w: [Spectrum] = Array(repeating: EchoCanceller.zero, count: parts)
  private var doubt = [[Float]](repeating: [Float](repeating: 1, count: n), count: parts)
  private var rest = [Float](repeating: 0.01, count: n)
  private static let zero: Spectrum = ([Float](repeating: 0, count: n), [Float](repeating: 0, count: n))

  deinit {
    vDSP_DFT_DestroySetup(forward)
    vDSP_DFT_DestroySetup(inverse)
  }

  private func dft(_ s: Spectrum, _ setup: OpaquePointer) -> Spectrum {
    var out = EchoCanceller.zero
    vDSP_DFT_Execute(setup, s.re, s.im, &out.re, &out.im)
    return out
  }

  /** The echo in this block, as learned so far. */
  private func echo() -> [Float] {
    var y = EchoCanceller.zero
    for p in 0..<EchoCanceller.parts {
      for k in 0..<EchoCanceller.n {
        let a: Float = w[p].re[k], b: Float = w[p].im[k], c: Float = x[p].re[k], d: Float = x[p].im[k]
        y.re[k] += a * c - b * d
        y.im[k] += a * d + b * c
      }
    }
    return dft(y, inverse).re[EchoCanceller.block...].map { $0 / Float(EchoCanceller.n) }
  }

  private static func power(_ s: Spectrum, _ k: Int) -> Float {
    let a: Float = s.re[k], b: Float = s.im[k]
    return a * a + b * b
  }

  private func minus(_ a: [Float], _ b: [Float]) -> [Float] { return zip(a, b).map { (p: Float, q: Float) -> Float in p - q } }

  /** One block (256 samples, 16 kHz) of the microphone and of the Mac's sound: the microphone without that sound. */
  func process(mic: [Float], mac: [Float]) -> [Float] {
    let n = EchoCanceller.n, b = EchoCanceller.block, keep = EchoCanceller.keep
    x.removeLast()
    x.insert(dft((last + mac, EchoCanceller.zero.im), forward), at: 0)
    last = mac
    var left = [Float](repeating: 0, count: n)
    left.replaceSubrange(b..<n, with: minus(mic, echo()))
    let e = dft((left, EchoCanceller.zero.im), forward)
    // What is left over, a voice included: the louder it is, the slower the filter learns, so a voice doesn't bend it.
    var power = [Float](repeating: 0, count: n)
    for k in 0..<n { power[k] = EchoCanceller.power(e, k) }
    var total = [Float](repeating: 0, count: n)
    for k in 0..<n {
      var near: Float = 0
      for d in -2...2 { near += power[(k + d + n) % n] }
      rest[k] = 0.5 * rest[k] + 0.1 * near
      total[k] = rest[k] + 1e-6
    }
    for p in 0..<EchoCanceller.parts { for k in 0..<n { total[k] += 0.5 * doubt[p][k] * EchoCanceller.power(x[p], k) } }
    for p in 0..<EchoCanceller.parts {
      var g = EchoCanceller.zero
      for k in 0..<n {
        let step: Float = doubt[p][k] / total[k]
        let a: Float = x[p].re[k], b: Float = x[p].im[k], c: Float = e.re[k], d: Float = e.im[k]
        g.re[k] = step * (a * c + b * d)
        g.im[k] = step * (a * d - b * c)
        let sure: Float = 0.5 * step * EchoCanceller.power(x[p], k)
        doubt[p][k] *= keep * keep * (1 - sure)
      }
      var t = dft(g, inverse)
      for k in 0..<n { t.re[k] = k < b ? t.re[k] / Float(n) : 0 }
      t.im = EchoCanceller.zero.im
      g = dft(t, forward)
      for k in 0..<n {
        w[p].re[k] = keep * (w[p].re[k] + g.re[k])
        w[p].im[k] = keep * (w[p].im[k] + g.im[k])
        doubt[p][k] += (1 - keep * keep) * EchoCanceller.power(w[p], k) + 1e-9
      }
    }
    return minus(mic, echo())
  }
}

/**
 * Has the canceller had the Mac's sound long enough to have learned it? Without the "System Audio Recording" permission
 * that track is silent, and then this stays false: the listener must not trust that a video was taken out.
 */
struct EchoLearned {
  private var heard = 0
  private var quiet = 0
  /** Call per block. About 2 s of sound to learn; 1 s of silence ends it (what was learned is kept). */
  mutating func update(_ mac: [Float]) -> Bool {
    if mac.contains(where: { abs($0) > 1e-4 }) {
      heard += 1
      quiet = 0
    } else {
      quiet += 1
    }
    return heard >= 125 && quiet < 63
  }
}

private func global(_ s: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
  AudioObjectPropertyAddress(mSelector: s, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
}

private func send(_ fd: Int32, _ bytes: UnsafeRawBufferPointer) {
  var p = bytes.baseAddress!, left = bytes.count
  while left > 0 {
    let n = write(fd, p, left)
    if n < 0 && errno == EINTR { continue }
    if n <= 0 { exit(0) }
    left -= n
    p += n
  }
}

func runEchoMic() -> Never {
  guard #available(macOS 14.2, *) else { exit(1) }
  let system = AudioObjectID(kAudioObjectSystemObject)
  var address = global(kAudioHardwarePropertyDefaultInputDevice), device = AudioObjectID(0), size = UInt32(4)
  guard AudioObjectGetPropertyData(system, &address, 0, nil, &size, &device) == 0, device != 0 else { exit(1) }
  var uidAddress = global(kAudioDevicePropertyDeviceUID), uidRef: Unmanaged<CFString>?, uidSize = UInt32(MemoryLayout<CFString?>.size)
  guard AudioObjectGetPropertyData(device, &uidAddress, 0, nil, &uidSize, &uidRef) == 0, let uid = uidRef?.takeRetainedValue() as String? else { exit(1) }

  // Everything the Mac plays, Stephen's own voice too, still audible and not visible to other programs.
  let what = CATapDescription(monoGlobalTapButExcludeProcesses: [])
  what.isPrivate = true
  what.muteBehavior = .unmuted
  var tap = AudioObjectID(0), both = AudioObjectID(0), rate = Float64(0)
  guard AudioHardwareCreateProcessTap(what, &tap) == 0 else { exit(1) }
  // One device with both tracks on the microphone's clock, so they never drift apart.
  let parts: [String: Any] = [
    kAudioAggregateDeviceNameKey: "Stephen", kAudioAggregateDeviceUIDKey: UUID().uuidString, kAudioAggregateDeviceIsPrivateKey: true,
    kAudioAggregateDeviceMainSubDeviceKey: uid, kAudioAggregateDeviceSubDeviceListKey: [[kAudioSubDeviceUIDKey: uid]],
    kAudioAggregateDeviceTapListKey: [[kAudioSubTapUIDKey: what.uuid.uuidString, kAudioSubTapDriftCompensationKey: true]],
  ]
  guard AudioHardwareCreateAggregateDevice(parts as CFDictionary, &both) == 0 else { exit(1) }
  var rateAddress = global(kAudioDevicePropertyNominalSampleRate), rateSize = UInt32(8)
  guard AudioObjectGetPropertyData(both, &rateAddress, 0, nil, &rateSize, &rate) == 0, rate > 0,
    let from = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: rate, channels: 2, interleaved: false),
    let to = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 16_000, channels: 2, interleaved: false),
    let converter = AVAudioConverter(from: from, to: to)
  else { exit(1) }

  let canceller = EchoCanceller()
  var learned = EchoLearned(), told: Bool? = nil
  var mic: [Float] = [], mac: [Float] = []
  let tellsLearned = fcntl(3, F_GETFD) != -1
  var proc: AudioDeviceIOProcID?
  let made = AudioDeviceCreateIOProcIDWithBlock(&proc, both, DispatchQueue(label: "dev.stephen.echo-mic", qos: .userInteractive)) { _, input, _, _, _ in
    let tracks = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: input))
    // The microphone's own streams first, the tap last. First channel of each.
    guard tracks.count >= 2, let m = tracks[0].mData?.assumingMemoryBound(to: Float.self), let s = tracks[tracks.count - 1].mData?.assumingMemoryBound(to: Float.self)
    else { return }
    let mc = Int(max(1, tracks[0].mNumberChannels)), sc = Int(max(1, tracks[tracks.count - 1].mNumberChannels))
    let frames = min(Int(tracks[0].mDataByteSize) / 4 / mc, Int(tracks[tracks.count - 1].mDataByteSize) / 4 / sc)
    guard frames > 0, let raw = AVAudioPCMBuffer(pcmFormat: from, frameCapacity: AVAudioFrameCount(frames)),
      let out = AVAudioPCMBuffer(pcmFormat: to, frameCapacity: AVAudioFrameCount(Double(frames) * 16_000 / rate) + 32)
    else { return }
    raw.frameLength = AVAudioFrameCount(frames)
    for i in 0..<frames {
      raw.floatChannelData![0][i] = m[i * mc]
      raw.floatChannelData![1][i] = s[i * sc]
    }
    var given = false
    let status = converter.convert(to: out, error: nil) { _, state in
      state.pointee = given ? .noDataNow : .haveData
      defer { given = true }
      return given ? nil : raw
    }
    guard status != .error else { return }
    mic.append(contentsOf: UnsafeBufferPointer(start: out.floatChannelData![0], count: Int(out.frameLength)))
    mac.append(contentsOf: UnsafeBufferPointer(start: out.floatChannelData![1], count: Int(out.frameLength)))
    while mic.count >= EchoCanceller.block {
      let sound = Array(mac.prefix(EchoCanceller.block))
      let clean = canceller.process(mic: Array(mic.prefix(EchoCanceller.block)), mac: sound)
      mic.removeFirst(EchoCanceller.block)
      mac.removeFirst(EchoCanceller.block)
      let ok = learned.update(sound)
      if tellsLearned && ok != told { [UInt8(ascii: ok ? "1" : "0")].withUnsafeBytes { send(3, $0) } }
      told = ok
      clean.map { Int16(max(-1, min(1, $0)) * 32767).littleEndian }.withUnsafeBytes { send(STDOUT_FILENO, $0) }
    }
  }
  guard made == 0, AudioDeviceStart(both, proc) == 0 else { exit(1) }
  // Another default microphone, or this one gone: start again with the new one.
  AudioObjectAddPropertyListenerBlock(system, &address, nil) { _, _ in exit(1) }
  Thread.detachNewThread {
    var byte: UInt8 = 0
    while read(STDIN_FILENO, &byte, 1) > 0 {}
    exit(0) // macOS removes the private tap and device with the process
  }
  dispatchMain()
}
