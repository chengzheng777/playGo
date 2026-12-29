// Vendored from Keyboard Skies (https://github.com/kevintngo/keyboard-skies), MIT-licensed source.
// Only the module boundary was changed (imports, canvas/ART injection); rendering logic is untouched.
// @ts-nocheck
import { ART } from "./load";
import { xmasScore } from "./xmas";

const score = [
  [38, 57, 62, 66, 73, 78, 0, 76, 74, 0, 69],
  [45, 57, 61, 64, 71, 73, 0, 0, 0, 71, 73],
  [47, 59, 62, 66, 69, 74, 0, 78, 81, 0, 78],
  [43, 55, 59, 62, 69, 76, 0, 0, 74, 0, 0],
  [40, 55, 59, 64, 66, 71, 0, 74, 78, 0, 76],
  [42, 57, 61, 64, 69, 73, 0, 0, 69, 0, 0],
  [43, 55, 59, 62, 69, 71, 73, 74, 78, 0, 74],
  [45, 57, 62, 64, 69, 76, 0, 0, 0, 0, 0],
  [47, 54, 59, 62, 69, 78, 0, 81, 83, 0, 81],
  [42, 57, 61, 64, 69, 76, 0, 0, 73, 0, 69],
  [43, 55, 59, 62, 69, 74, 0, 76, 78, 0, 81],
  [38, 57, 62, 66, 71, 83, 0, 0, 81, 0, 0],
  [40, 55, 59, 64, 71, 79, 0, 78, 76, 0, 71],
  [43, 55, 59, 62, 69, 74, 0, 0, 71, 0, 74],
  [45, 57, 61, 64, 71, 73, 0, 71, 69, 0, 64],
  [38, 57, 62, 66, 69, 74, 0, 0, 0, 0, 0],
]
const voices = { piano: [40, 62], wood: [55, 65], bell: [71, 81], harp: [55, 62, 69, 76] }
export function sound(u, xmas = false) {
  let ctx,
    master,
    keys,
    fx,
    ensemble,
    weather,
    encounter = -1,
    lastStrike = 0,
    sounds = {},
    raining = false,
    bank = {},
    next = 0,
    beat = 0,
    tempo = 0.25,
    energy = 0,
    last = 0,
    sw = 0,
    lastKey = -1
  let harmony = score[0],
    shift = 0,
    paused = false,
    dead = false
  function wake() {
    if (!u.sound || !window.AudioContext) return
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume().catch(() => {})
      return
    }
    ctx = new AudioContext({ latencyHint: 'interactive' })
    const samples = new Int16Array(ART.pcm.buffer)
    for (const [name, [start, len, rms]] of Object.entries(ART.bank)) {
      const buffer = ctx.createBuffer(1, len, 24000),
        channel = buffer.getChannelData(0)
      for (let i = 0; i < len; i++) channel[i] = samples[start + i] / 32768
      bank[name] = { buffer, rms }
    }
    master = ctx.createGain()
    master.gain.value = 0.76
    master.connect(ctx.destination)
    fx = ctx.createGain()
    fx.connect(master)
    keys = ctx.createGain()
    const felt = ctx.createBiquadFilter()
    felt.type = 'lowpass'
    felt.frequency.value = 2730
    felt.Q.value = -2
    keys.connect(felt).connect(fx)
    ensemble = ctx.createGain()
    ensemble.connect(master)
    const space = ctx.createConvolver(),
      wet = ctx.createGain()
    const impulse = ctx.createBuffer(2, Math.round(ctx.sampleRate * 1.55), ctx.sampleRate)
    for (let k = 0; k < 2; k++) {
      const a = impulse.getChannelData(k)
      let smooth = 0
      for (let i = Math.floor(ctx.sampleRate * 0.023); i < a.length; i++) {
        smooth = 0.58 * smooth + 0.42 * (Math.random() * 2 - 1)
        a[i] = smooth * (1 - i / a.length) ** 3
      }
    }
    space.buffer = impulse
    wet.gain.value = 0.235
    ensemble.connect(space).connect(wet).connect(master)
    weather = ctx.createGain()
    weather.gain.value = 0
    weather.connect(fx)
    for (const [name, [start, end]] of Object.entries(ART.foley)) {
      ctx
        .decodeAudioData(ART.pcm.slice(start, end).buffer)
        .then((buffer) => {
          sounds[name] = buffer
          if (name === 'rain') {
            const bed = ctx.createBufferSource()
            bed.buffer = buffer
            bed.loop = true
            bed.connect(weather)
            bed.start()
          }
        })
        .catch(() => {})
    }
    last = ctx.currentTime
    volume()
  }
  function effect(name, level, rate = 1, delay = 0, pan = 0) {
    const buffer = sounds[name]
    if (!buffer || !u.effects || !u.sound) return
    const voice = ctx.createBufferSource(),
      gain = ctx.createGain(),
      balance = ctx.createStereoPanner()
    voice.buffer = buffer
    voice.playbackRate.value = rate
    gain.gain.value = level
    balance.pan.value = pan
    voice.connect(gain).connect(balance).connect(fx)
    voice.start(ctx.currentTime + delay)
  }
  function volume() {
    if (!ctx) return
    const t = ctx.currentTime
    master.gain.setTargetAtTime(u.sound ? 0.76 : 0, t, 0.02)
    keys.gain.setTargetAtTime(u.keys * 0.01, t, 0.035)
    fx.gain.setTargetAtTime(u.effects ? 1 : 0, t, 0.02)
    ensemble.gain.setTargetAtTime(u.music * 0.01 * (paused ? 0.14 : dead ? 0.36 : 1), t, 0.09)
  }
  function sample(name, rate, vol, pan, when, dest, hold = 0) {
    const ref = bank[name],
      node = ctx.createBufferSource(),
      amp = ctx.createGain(),
      st = ctx.createStereoPanner()
    st.pan.value = pan
    node.buffer = ref.buffer
    node.playbackRate.value = rate
    let level = Math.min(vol / ref.rms, 1.16)
    amp.gain.setValueAtTime(level, when)
    if (hold) {
      amp.gain.setTargetAtTime(0.00001, when + hold, 0.115)
    }
    node.connect(amp).connect(st).connect(dest)
    node.start(when)
    if (hold) node.stop(when + hold + 1.1)
  }
  function play(inst, midi, ts, v, pan, hold = 1.1, bus = ensemble) {
    const target = midi + shift
    const root = voices[inst].reduce((a, b) => (Math.abs(b - target) < Math.abs(a - target) ? b : a))
    sample(
      inst + root,
      2 ** ((target - root + (inst === 'harp' ? 0.1 : 0)) / 12),
      v,
      pan,
      ts,
      bus,
      hold,
    )
  }
  function pulse(time, zone) {
    let bar = Math.floor(beat / 6) % 16,
      k = beat % 6
    const book = xmas ? xmasScore : score
    const b = book[(bar + [0, 8, 4][zone]) % 16]
    const velocity = 0.71 + energy * 0.35
    harmony = b
    const tongue = zone === 1 ? 'wood' : zone === 2 ? 'bell' : 'harp'
    const tune = b[k + 5],
      chord = [1, 3, 4, 2, 3, 4]
    if (k === 0) {
      play('piano', b[0], time, 0.067 * velocity, -0.08, tempo * 5.7)
      play('piano', b[2], time + 0.021, 0.028, -0.27, tempo * 4.3)
      if (energy > 0.37) play('piano', b[4], time + 0.034, 0.016, 0.17, tempo * 3)
    }
    if (tune && (energy > 0.18 || k % 3 === 0)) {
      play(tongue, tune, time, 0.052 * velocity, 0.21, tempo * (k % 3 === 0 ? 3.7 : 1.45))
      if (energy > 0.54 && k === 0) play('bell', tune + 12, time + 0.02, 0.011, -0.24, 1.7)
    }
    if (k % 3 === 0 || (energy > 0.29 && k % 2 === 0) || energy > 0.62) {
      play(
        zone === 2 ? 'piano' : 'harp',
        b[chord[k]],
        time + 0.011,
        (k % 3 === 0 ? 0.033 : 0.022) * velocity,
        -0.32 + 0.05 * k,
        tempo * 3,
      )
    }
    if (energy > 0.56 && (k === 0 || k === 3 || (k === 5 && bar % 2 === 1)))
      play('wood', b[k === 0 ? 0 : k === 3 ? 1 : 2] + (k === 0 ? 12 : 0), time, 0.027, 0.03, 0.23)
    if (xmas && (k === 0 || k === 3))
      play('bell', 88, time, 0.011, 0.28, 0.55)
    beat++
  }

  function update(p, frozen) {
    if (!ctx) return
    const storm = p.stage === 9 && !frozen
    if (storm !== raining) {
      weather.gain.setTargetAtTime(storm ? 0.124 : 0, ctx.currentTime, 0.141)
      raining = storm
    }
    if (p.fresh) encounter = -1
    else if (!p.belt && !frozen && !p.loss && encounter !== p.stage && sounds.roar && sounds.owl) {
      encounter = p.stage
      if (encounter === 4) {
        effect('owl', 0.31)
        effect('wings', 0.216, 0.88, 0.22, -0.29)
      } else if (encounter === 9 || encounter === 14) effect('roar', 0.32, encounter === 14 ? 0.84 : 1)
      else if (encounter === 6 || encounter === 7) effect('clock', 0.17, 0.86)
    }
    if (paused !== !!frozen || dead !== !!p.loss) {
      paused = !!frozen
      dead = !!p.loss
      volume()
    }
    const t = ctx.currentTime,
      dt = Math.min(0.1, t - last)
    last = t
    if (paused || dead || !u.music || !u.sound) {
      next = t + 0.065
      return
    }
    const zone = Math.floor(p.stage / 5)
    if (!beat) shift = [0, -3, 2][zone]
    energy += (Math.min(1, Math.hypot(p.vs, p.vx) * 0.123) - energy) * (1 - Math.exp(-dt * 2.4))
    tempo += (0.278 - energy * 0.079 - (p.chase > 0 ? 0.014 : 0) - tempo) * (1 - Math.exp(-dt * 0.92))
    next = Math.max(t + 0.002, next)
    while (next < t + 0.133) {
      if (beat % 6 === 0) shift = [0, -3, 2][zone]
      pulse(next, zone)
      next += tempo
    }
  }
  function tick(hard, key) {
    const time = ctx.currentTime
    if (!u.keys || (time - lastKey < 0.085 && !hard)) return
    lastKey = time
    const k = key?.letter || 0,
      which = (sw++ * 5 + (k % 3)) % 11,
      pan = (sw % 2 ? 1 : -1) * 0.115
    const tone =
      (hard ? 0.68 : key?.width === 3 ? 0.735 : key?.dark ? 0.804 : 0.863) *
      (1 + ((k % 6) - 2.5) * 0.017 + Math.random() * 0.026)
    sample('key' + (hard ? 11 : which), tone, hard ? 0.094 : 0.074 - energy * 0.023, pan, time, keys)
    if (hard || energy < 0.64)
      sample(
        'key' + (12 + (sw % 5)),
        tone * 0.98,
        0.015,
        -pan * 0.62,
        time + 0.085 + 0.009 * (1 - energy),
        keys,
      )
    if (hard || key?.width === 3) sample('key3', 0.49, 0.033, -pan, time + 0.006, keys)
  }
  function chime(list, v = 0.024) {
    if (!ctx || !u.sound) return
    list.forEach((n, i) =>
      play('bell', 69 + 12 * Math.log2(n / 440), ctx.currentTime + i * 0.084, v, 0.15, 1.1, fx),
    )
  }
  function event(name, n, key) {
    if (!ctx || !u.sound) return
    const t = ctx.currentTime
    if (name === 'strike') {
      const fire = u.stage === 4
      const pitch = 0.91 + Math.random() * 0.18
      const pan = Math.max(-0.58, Math.min(0.58, (n || 0) * 0.18))
      effect(fire ? 'burst' : 'lightning', t - lastStrike < 1.25 ? 0.28 : 0.404, pitch, 0, pan)
      effect(fire ? 'wings' : 'sizzle', 0.194, pitch, 0.019, -pan)
      effect('shards', 0.24, 1.13 * pitch, 0.056, pan)
      lastStrike = t
    }
    if (name === 'defeat') {
      effect('burst', 0.48, 0.84)
      if (u.stage !== 4) effect('ice', 0.403, 1, 0.028)
      chime([440, 659.25, 880, 1108.72], 0.034)
    }
    if (name === 'foot') tick(false, n)
    if (name === 'land' || name === 'thud') tick(true, key)
    if (name === 'level') chime([587.3, 740, 880], 0.019)
    if (name === 'jump') {
      sample('key13', 1.06, 0.021, 0, t, keys)
      play('harp', harmony[3] + 12, t, 0.032, 0.22, 0.46, fx)
    }
    if (name === 'sweet') play('bell', harmony[1 + (n.s % 4)] + 12, t, 0.025, 0.22, 0.4, fx)
    if (name === 'lose') {
      if (n !== 'Missed the keys') {
        sample('key11', 0.48, 0.089, 0, t, keys)
        sample('key6', 0.52, 0.05, 0.15, t + 0.052, keys)
      }
      ;[4, 3, 2, 1].forEach((j, i) =>
        play('wood', harmony[j] - (i > 1 ? 12 : 0), t + 0.07 * i, 0.05, -0.1, 0.33, fx),
      )
    }
    if (name === 'win' || name === 'complete') chime([293.7, 440, 587.3, 740, 880, 1174.6], 0.036)
  }
  return {
    wake,
    event,
    chime,
    update,
    volume,
    toggle() {
      u.sound = !u.sound
      if (u.sound) wake()
      volume()
    },
  }
}
