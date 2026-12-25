// Short synthesized sounds: no audio files to load or license.
(function (root) {
  'use strict'
  // [frequency in Hz, start in s, length in s]
  const SOUNDS = {
    count: [[440, 0, 0.12]],
    go: [[880, 0, 0.3]],
    hurry: [[660, 0, 0.07]],
    join: [[520, 0, 0.09], [780, 0.09, 0.12]],
    win: [[523, 0, 0.14], [659, 0.14, 0.14], [784, 0.28, 0.14], [1047, 0.42, 0.45]],
    end: [[494, 0, 0.18], [392, 0.18, 0.35]],
  }
  let audio = null, muted = false

  // Browsers only allow sound after the player has touched the page.
  const unlock = () => {
    if (!audio && root.AudioContext) audio = new root.AudioContext()
    if (audio && audio.state === 'suspended') audio.resume().catch(() => {})
  }
  for (const type of ['pointerup', 'keydown']) root.addEventListener(type, unlock)

  function play(name) {
    if (muted || !audio || audio.state !== 'running') return
    for (const [hz, from, length] of SOUNDS[name]) {
      const tone = audio.createOscillator(), volume = audio.createGain(), at = audio.currentTime + from
      tone.type = 'triangle'
      tone.frequency.value = hz
      volume.gain.setValueAtTime(0.18, at)
      volume.gain.exponentialRampToValueAtTime(0.001, at + length) // fades out instead of clicking
      tone.connect(volume).connect(audio.destination)
      tone.start(at)
      tone.stop(at + length)
    }
  }

  root.KingSound = { play, mute(on) { muted = on } }
})(window)
