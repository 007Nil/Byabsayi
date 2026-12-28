import type { Sound } from '../game/timeline';

let context: AudioContext | null = null;

/** Browsers only allow audio after a gesture, so the first tap or key press unlocks it. */
export function unlockAudioOnFirstGesture(): void {
  const unlock = (): void => {
    context ??= new AudioContext();
    void context.resume();
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
}

interface Note {
  /** Frequency in Hz, optionally gliding to `to`. */
  hz: number;
  to?: number;
  at?: number;
  length?: number;
  gain?: number;
  wave?: OscillatorType;
}

function tone(ctx: AudioContext, { hz, to, at = 0, length = 0.12, gain = 0.12, wave = 'triangle' }: Note): void {
  const start = ctx.currentTime + at;
  const oscillator = ctx.createOscillator();
  const envelope = ctx.createGain();
  oscillator.type = wave;
  oscillator.frequency.setValueAtTime(hz, start);
  if (to) oscillator.frequency.exponentialRampToValueAtTime(to, start + length);
  envelope.gain.setValueAtTime(0.0001, start);
  envelope.gain.exponentialRampToValueAtTime(gain, start + 0.008);
  envelope.gain.exponentialRampToValueAtTime(0.0001, start + length);
  oscillator.connect(envelope).connect(ctx.destination);
  oscillator.start(start);
  oscillator.stop(start + length + 0.02);
}

/** A short burst of filtered noise: dice on wood, a gavel, a card flick. */
function knock(ctx: AudioContext, at: number, hz: number, length: number, gain: number): void {
  const start = ctx.currentTime + at;
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * length), ctx.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length) ** 3;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = hz;
  const volume = ctx.createGain();
  volume.gain.value = gain;
  source.connect(filter).connect(volume).connect(ctx.destination);
  source.start(start);
}

const PLAY: Record<Sound, (ctx: AudioContext) => void> = {
  dice: (ctx) => [0, 0.09, 0.2, 0.34, 0.52, 0.66].forEach((at, i) => knock(ctx, at, 1500 + (i % 3) * 500, 0.06, 0.8 - i * 0.09)),
  step: (ctx) => tone(ctx, { hz: 620, to: 480, length: 0.05, gain: 0.05 }),
  cashIn: (ctx) => [880, 1175, 1568].forEach((hz, i) => tone(ctx, { hz, at: i * 0.07, gain: 0.09 })),
  cashOut: (ctx) => [660, 440].forEach((hz, i) => tone(ctx, { hz, at: i * 0.1, length: 0.16, gain: 0.09 })),
  buy: (ctx) => [523, 659, 784].forEach((hz, i) => tone(ctx, { hz, at: i * 0.08, length: 0.2 })),
  build: (ctx) => [0, 0.13, 0.26].forEach((at) => knock(ctx, at, 900, 0.07, 0.9)),
  card: (ctx) => { knock(ctx, 0, 3200, 0.14, 0.5); tone(ctx, { hz: 740, to: 988, at: 0.1, length: 0.18, gain: 0.07 }); },
  jail: (ctx) => [392, 311, 233].forEach((hz, i) => tone(ctx, { hz, at: i * 0.16, length: 0.24, wave: 'square', gain: 0.05 })),
  bid: (ctx) => tone(ctx, { hz: 880, to: 1100, length: 0.09, gain: 0.08 }),
  gavel: (ctx) => [0, 0.16].forEach((at) => knock(ctx, at, 500, 0.12, 1.4)),
  turn: (ctx) => [784, 1047].forEach((hz, i) => tone(ctx, { hz, at: i * 0.12, length: 0.28, wave: 'sine', gain: 0.14 })),
  bankrupt: (ctx) => tone(ctx, { hz: 330, to: 82, length: 0.9, wave: 'sawtooth', gain: 0.06 }),
  win: (ctx) => [523, 659, 784, 1047, 784, 1047].forEach((hz, i) => tone(ctx, { hz, at: i * 0.13, length: 0.3 })),
};

export function playSound(sound: Sound): void {
  if (context?.state === 'running') PLAY[sound](context);
}
