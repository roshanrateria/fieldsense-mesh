#!/usr/bin/env node
/**
 * FieldSense Mesh Final Human-Voice Demo Assembler
 *
 * Builds the finalized 1920x1080 / 30 fps submission video and synced SRT
 * captions from the two human voice recordings and the five captured WebM
 * scenes. FFmpeg only: no TTS, no AI voice synthesis, no cloud calls.
 *
 * Pipeline:
 *   1. Convert --main-audio (Scenes 1, 2, 3, old 4, 5) and --scene4-audio
 *      (clean Scene 4 replacement) to 48 kHz mono WAV under demo/video/.
 *   2. Detect pauses in the main recording with ffmpeg silencedetect at
 *      -42 dB (quiet trailing consonants are not silence), select the four
 *      largest plausibility-valid inter-scene pauses, keep a 150 ms lead and
 *      220 ms post-speech margin (250 ms final room tail), print exact split
 *      timestamps, verify spoken durations against the expected ranges for
 *      the five narration scenes, and save scene01/02/03/05.wav.
 *   3. Replace Scene 4 with --scene4-audio, removing trailing silence only
 *      where level stays below -45 dB for >= 350 ms and keeping 250 ms of
 *      room tail (no aggressive silenceremove stop-trimming), and overwrite
 *      demo/video/audio-human/scene04.wav.
 *   4. Tighten internal pauses > 0.65s to 0.30s (and brief room-tone gaps to
 *      keep the 115.0-117.5s runtime target) with silence-only crossfades,
 *      always preserving 150 ms pre-speech and 220 ms post-speech margins.
 *   5. Master all five clips through the identical chain (highpass, afftdn,
 *      EQ, compressor, two-pass EBU R128 loudnorm with linear=true) with
 *      25 ms edge fades inside the retained silent margins (no extra padding).
 *   6. Pair scene01..05.wav 1-to-1 with the five captured WebM scenes, match
 *      video timing to mastered audio durations within 0.85x-1.25x (trimming
 *      static head/tail padding first and holding final frames when a clip
 *      would need to be slowed past 0.85x), and normalize to 1920x1080@30fps.
 *   7. Join with 0.25s xfade transitions over held scene tails, add the
 *      0.30s video fade-in and 0.75s clean hold + 0.60s gentle fade-out after
 *      the final spoken word, encode H.264/AAC, generate SRT captions, and
 *      run the QA gate.
 *
 * Usage:
 *   npm run video:final
 *   node scripts/assemble-final-demo.mjs
 *   node scripts/assemble-final-demo.mjs --main-audio <file> --scene4-audio <file>
 */

import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const VIDEO_DIR = join(ROOT_DIR, 'demo', 'video');
const AUDIO_HUMAN_DIR = join(VIDEO_DIR, 'audio-human');
const TMP_DIR = join(VIDEO_DIR, '.final-tmp');
const SCENES_DIR = join(VIDEO_DIR, 'scenes');
const NARRATION_JSON_PATH = join(VIDEO_DIR, 'narration-scenes.json');
const FINAL_MP4_PATH = join(VIDEO_DIR, 'fieldsense-final-submission.mp4');
const FINAL_SRT_PATH = join(VIDEO_DIR, 'fieldsense-final-submission.srt');

const DEFAULT_MAIN_AUDIO = 'demo/video/recordings/main.m4a';
const DEFAULT_SCENE4_AUDIO = 'demo/video/recordings/scene4.m4a';

const SCENES = [
  { id: 'scene01', index: 1, file: 'scene01_intro.webm' },
  { id: 'scene02', index: 2, file: 'scene02_onnx_and_mesh.webm' },
  { id: 'scene03', index: 3, file: 'scene03_pii_and_write_consent.webm' },
  { id: 'scene04', index: 4, file: 'scene04_viral_and_live_ai.webm' },
  { id: 'scene05', index: 5, file: 'scene05_community_and_outro.webm' }
];

// Spoken-duration plausibility windows (seconds) for the main recording:
// Scene 1, Scene 2, Scene 3, old Scene 4 (superseded), Scene 5.
const SPEECH_WINDOWS = [
  [12, 18],
  [20, 26],
  [13, 19],
  [24, 34],
  [14, 21]
];

const AUDIO_RATE = 48000;
// Detect silence conservatively at -42 dB so quiet trailing consonants
// (-s, -ed, -er, -u, "uploaded") are never mistaken for silence.
const SILENCE_NOISE_DB = -42;
const SILENCE_MIN_D = 0.25;
// Every spoken segment keeps a 150 ms pre-speech lead and 220 ms post-speech
// tail before any cut or fade. Long internal pauses (> 0.65s) are shortened
// to 0.30s; brief room-tone gaps are trimmed only as far as needed to keep
// the final runtime within the 115.0-117.5s submission window.
const SPEECH_PRE_MARGIN_SECONDS = 0.15;
const SPEECH_POST_MARGIN_SECONDS = 0.22;
const ROOM_TAIL_SECONDS = 0.25;
const LONG_PAUSE_THRESHOLD = 0.65;
const LONG_PAUSE_TARGET = 0.30;
const SHORT_PAUSE_TARGET = 0.24;
const CROSSFADE_SECONDS = 0.02;
// Trailing silence on the Scene 4 replacement is removed only when it stays
// strictly below -45 dB for at least 350 ms, keeping 250 ms of room tail.
const TRAILING_SILENCE_NOISE_DB = -45;
const TRAILING_SILENCE_MIN_D = 0.35;

const PRE_MASTER_CHAIN = [
  'highpass=f=80',
  'afftdn=nr=10:nf=-25:tn=1',
  'equalizer=f=2800:t=q:w=1.2:g=2.2',
  'equalizer=f=220:t=q:w=1.0:g=-1.5',
  'acompressor=threshold=-20dB:ratio=2.5:attack=10:release=120:makeup=2'
].join(',');

const LOUDNORM_TARGET = 'I=-16:TP=-1.5:LRA=11';
const EDGE_FADE_SECONDS = 0.025;

const OUTPUT_WIDTH = 1920;
const OUTPUT_HEIGHT = 1080;
const OUTPUT_FPS = 30;
const MIN_SPEED = 0.85;
const MAX_SPEED = 1.25;
const TRANSITION_SECONDS = 0.25;
const VIDEO_FADE_IN_SECONDS = 0.3;
const END_HOLD_SECONDS = 0.75;
const END_FADE_SECONDS = 0.6;
const HARD_MAX_SECONDS = 118.0;
const TARGET_MIN_SECONDS = 115.0;
const TARGET_MAX_SECONDS = 117.5;

const REQUIRED_TECH_TERMS = [
  'ONNX',
  'MobileNetV2',
  'Cedar Apple Rust',
  'grid AA-12',
  'advisories',
  'conformance',
  'Agronomy',
  'Gemini'
];

// Curated word counts per caption cue, derived from the exact narration text
// in demo/video/narration-scenes.json. Cue timing is proportional to word
// count within each scene's spoken window, keeping cues around 3-5 seconds.
const CAPTION_WORD_BREAKS = {
  scene01: [6, 6, 6, 7, 7],
  scene02: [9, 8, 8, 7, 9, 10],
  scene03: [10, 10, 9, 9],
  scene04: [8, 10, 10, 9, 8, 7, 11, 8, 7],
  scene05: [11, 9, 11, 11]
};

const round = (value, digits = 3) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const toPosix = value => String(value).replace(/\\/g, '/');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

// ============================================================
// CLI
// ============================================================

function printUsage() {
  console.log(`
FieldSense Mesh final human-voice demo assembler

Usage:
  node scripts/assemble-final-demo.mjs [options]

Options:
  --main-audio <path>    Main recording containing Scenes 1, 2, 3, old 4, 5
                         (default: ${DEFAULT_MAIN_AUDIO})
  --scene4-audio <path>  Clean Scene 4 replacement recording
                         (default: ${DEFAULT_SCENE4_AUDIO})
  --help, -h             Show this help

Outputs (all under gitignored demo/video/):
  audio-human/scene01.wav .. scene05.wav   Final mastered scene clips
  fieldsense-final-submission.mp4          Final 1920x1080@30fps H.264/AAC video
  fieldsense-final-submission.srt          Synced YouTube captions
`);
}

function parseArgs(argv) {
  const options = {
    help: false,
    mainAudio: DEFAULT_MAIN_AUDIO,
    scene4Audio: DEFAULT_SCENE4_AUDIO
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
      return options;
    } else if (arg === '--main-audio') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error('--main-audio requires a file path');
      options.mainAudio = value;
    } else if (arg.startsWith('--main-audio=')) {
      const value = arg.slice('--main-audio='.length);
      if (!value) throw new Error('--main-audio requires a file path');
      options.mainAudio = value;
    } else if (arg === '--scene4-audio') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error('--scene4-audio requires a file path');
      options.scene4Audio = value;
    } else if (arg.startsWith('--scene4-audio=')) {
      const value = arg.slice('--scene4-audio='.length);
      if (!value) throw new Error('--scene4-audio requires a file path');
      options.scene4Audio = value;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

// ============================================================
// Process / probe helpers
// ============================================================

function runProcess(command, args, { allowFailure = false } = {}) {
  const res = spawnSync(command, args, {
    encoding: 'utf8',
    maxBuffer: 128 * 1024 * 1024
  });
  if (res.error) throw new Error(`${command} failed to start: ${res.error.message}`);
  if (res.status !== 0 && !allowFailure) {
    const tail = String(res.stderr || '').trim().split(/\r?\n/).slice(-12).join('\n');
    throw new Error(`${command} exited with code ${res.status}:\n${tail}`);
  }
  return res;
}

function ffmpeg(args) {
  return runProcess('ffmpeg', ['-hide_banner', ...args]);
}

function ffmpegQuiet(args) {
  return runProcess('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args]);
}

function probeMedia(file) {
  const res = runProcess('ffprobe', [
    '-v', 'error',
    '-show_entries',
    'format=duration,size,bit_rate:stream=codec_type,codec_name,width,height,pix_fmt,r_frame_rate,avg_frame_rate,sample_rate,channels,duration',
    '-of', 'json',
    file
  ]);
  let parsed;
  try {
    parsed = JSON.parse(res.stdout);
  } catch (err) {
    throw new Error(`Unable to parse ffprobe output for ${file}: ${err.message}`);
  }
  const duration = Number.parseFloat(parsed.format?.duration ?? 'NaN');
  return {
    duration: Number.isFinite(duration) ? duration : 0,
    size: Number.parseInt(parsed.format?.size ?? '0', 10) || 0,
    bitRate: Number.parseInt(parsed.format?.bit_rate ?? '0', 10) || 0,
    streams: parsed.streams || []
  };
}

function probeFinalAudioWav(file) {
  const media = probeMedia(file);
  const audio = media.streams.find(stream => stream.codec_type === 'audio');
  assert(audio, `No audio stream found in ${toPosix(file)}`);
  assert(audio.codec_name === 'pcm_s16le', `Expected PCM s16le WAV at ${file}, got ${audio.codec_name}`);
  assert(Number(audio.sample_rate) === AUDIO_RATE, `Expected ${AUDIO_RATE} Hz WAV at ${file}, got ${audio.sample_rate}`);
  assert(Number(audio.channels) === 1, `Expected mono WAV at ${file}, got ${audio.channels} channels`);
  assert(media.duration > 0.2, `Audio file is empty or too short (${media.duration.toFixed(2)}s): ${file}`);
  return { duration: media.duration, sampleRate: Number(audio.sample_rate), channels: Number(audio.channels) };
}

function convertToMono48kWav(sourcePath, outputPath) {
  ffmpegQuiet([
    '-i', sourcePath,
    '-ar', String(AUDIO_RATE),
    '-ac', '1',
    '-c:a', 'pcm_s16le',
    outputPath
  ]);
  return probeFinalAudioWav(outputPath);
}

function trimWavSpan(sourcePath, startSeconds, endSeconds, outputPath) {
  ffmpegQuiet([
    '-i', sourcePath,
    '-af', `atrim=start=${startSeconds.toFixed(6)}:end=${endSeconds.toFixed(6)},asetpts=PTS-STARTPTS`,
    '-ar', String(AUDIO_RATE),
    '-ac', '1',
    '-c:a', 'pcm_s16le',
    outputPath
  ]);
  return probeFinalAudioWav(outputPath);
}

function formatClock(seconds) {
  const wholeMs = Math.max(0, Math.round(seconds * 1000));
  const mins = Math.floor(wholeMs / 60000);
  const secs = Math.floor((wholeMs % 60000) / 1000);
  const ms = wholeMs % 1000;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

// ============================================================
// Silence detection / segment selection
// ============================================================

function detectSilences(file, { noiseDb = SILENCE_NOISE_DB, minDuration = SILENCE_MIN_D } = {}) {
  const media = probeMedia(file);
  const res = runProcess('ffmpeg', [
    '-hide_banner', '-nostats',
    '-i', file,
    '-af', `silencedetect=noise=${noiseDb}dB:d=${minDuration}`,
    '-f', 'null', '-'
  ]);
  const text = String(res.stderr || '');
  const starts = [...text.matchAll(/silence_start:\s*([\d.]+)/g)].map(m => Number.parseFloat(m[1]));
  const ends = [...text.matchAll(/silence_end:\s*([\d.]+)/g)].map(m => Number.parseFloat(m[1]));
  const raw = starts.map((start, index) => {
    const end = Number.isFinite(ends[index]) ? ends[index] : media.duration;
    return { start, end, duration: Math.max(0, end - start) };
  });
  // silencedetect can split one near-silent pause on a tiny noise blip; merge
  // intervals that touch or are separated by <= 50 ms.
  const merged = [];
  for (const interval of raw) {
    const previous = merged[merged.length - 1];
    if (previous && interval.start - previous.end <= 0.05) {
      previous.end = Math.max(previous.end, interval.end);
      previous.duration = previous.end - previous.start;
    } else {
      merged.push({ ...interval });
    }
  }
  return { duration: media.duration, silences: merged };
}

function speechDurationBetween(start, end, silences) {
  let speech = Math.max(0, end - start);
  for (const silence of silences) {
    const overlap = Math.min(end, silence.end) - Math.max(start, silence.start);
    if (overlap > 0) speech -= overlap;
  }
  return Math.max(0, speech);
}

function analyzeMainRecording(mainWavPath, narrations) {
  const { duration, silences } = detectSilences(mainWavPath);
  assert(silences.length > 0, 'silencedetect found no silences in the main recording');

  const first = silences[0];
  const last = silences[silences.length - 1];
  const speechStart = first.start <= 0.05 ? first.end : 0;
  const speechEnd = last.end >= duration - 0.05 ? last.start : duration;
  assert(speechEnd - speechStart > 60, `Main recording speech span is unexpectedly short (${(speechEnd - speechStart).toFixed(2)}s)`);

  const candidatePauses = silences.filter(
    silence =>
      silence.start > speechStart + 0.05 &&
      silence.end < speechEnd - 0.05 &&
      silence.duration >= 0.35
  );
  assert(candidatePauses.length >= 4, `Expected at least 4 interior pauses, found ${candidatePauses.length}`);

  const validCombos = [];
  for (let a = 0; a < candidatePauses.length; a++) {
    for (let b = a + 1; b < candidatePauses.length; b++) {
      for (let c = b + 1; c < candidatePauses.length; c++) {
        for (let d = c + 1; d < candidatePauses.length; d++) {
          const pauses = [candidatePauses[a], candidatePauses[b], candidatePauses[c], candidatePauses[d]];
          const bounds = [
            [speechStart, pauses[0].start],
            [pauses[0].end, pauses[1].start],
            [pauses[1].end, pauses[2].start],
            [pauses[2].end, pauses[3].start],
            [pauses[3].end, speechEnd]
          ];
          const spoken = bounds.map(([start, end]) => speechDurationBetween(start, end, silences));
          let ok = true;
          let windowError = 0;
          for (let i = 0; i < 5; i++) {
            const [low, high] = SPEECH_WINDOWS[i];
            if (spoken[i] < low || spoken[i] > high) {
              ok = false;
              break;
            }
            windowError += Math.abs(spoken[i] - (low + high) / 2);
          }
          if (!ok) continue;
          const totalPause = pauses.reduce((sum, pause) => sum + pause.duration, 0);
          validCombos.push({ pauses, bounds, spoken, totalPause, windowError });
        }
      }
    }
  }
  assert(
    validCombos.length > 0,
    'No combination of 4 detected pauses yields spoken scene durations within the expected windows ' +
    `(${SPEECH_WINDOWS.map(([a, b]) => `${a}-${b}s`).join(', ')}). Check the main recording.`
  );

  // Prefer the largest total pause time (the four largest inter-scene
  // pauses); break ties by closeness to the middle of the expected windows.
  validCombos.sort((x, y) => {
    if (Math.abs(y.totalPause - x.totalPause) > 1e-6) return y.totalPause - x.totalPause;
    if (Math.abs(x.windowError - y.windowError) > 1e-6) return x.windowError - y.windowError;
    return x.pauses[0].start - y.pauses[0].start;
  });
  const selected = validCombos[0];
  assert(narrations.length === 5, 'narration-scenes.json must contain five scenes');

  // Keep a 150 ms pre-speech lead and 220 ms post-speech tail around each
  // spoken scene segment before cutting; the final scene keeps a 250 ms
  // natural room tail after its last word.
  const clipSpans = selected.bounds.map(([speechStartBound, speechEndBound], index) => {
    const preMargin = SPEECH_PRE_MARGIN_SECONDS;
    const postMargin = index === 4 ? ROOM_TAIL_SECONDS : SPEECH_POST_MARGIN_SECONDS;
    return [
      Math.max(0, speechStartBound - preMargin),
      Math.min(duration, speechEndBound + postMargin)
    ];
  });

  return {
    duration,
    silences,
    speechStart,
    speechEnd,
    pauses: selected.pauses,
    bounds: selected.bounds,
    clipSpans,
    spoken: selected.spoken
  };
}

// ============================================================
// Scene 4 replacement
// ============================================================

function buildScene4Replacement(scene4SourceWav, outputWav) {
  // No aggressive silenceremove stop-trimming: trailing silence is removed
  // only where the level stays strictly below -45 dB for at least 350 ms,
  // and 250 ms of natural room tail is kept after the final spoken syllable.
  // Leading silence is trimmed to a 150 ms pre-speech lead margin. Internal
  // pauses are preserved here and tightened later like the other scenes.
  const { duration, silences } = detectSilences(scene4SourceWav, {
    noiseDb: TRAILING_SILENCE_NOISE_DB,
    minDuration: TRAILING_SILENCE_MIN_D
  });
  const leadSilence = silences.find(silence => silence.start <= 0.05);
  const trailingSilence = [...silences]
    .reverse()
    .find(silence => silence.end >= duration - 0.05 && silence.duration >= TRAILING_SILENCE_MIN_D);
  const speechStart = leadSilence ? leadSilence.end : 0;
  const speechEnd = trailingSilence ? trailingSilence.start : duration;
  const trimStart = Math.max(0, speechStart - SPEECH_PRE_MARGIN_SECONDS);
  const trimEnd = trailingSilence ? Math.min(duration, speechEnd + ROOM_TAIL_SECONDS) : duration;
  assert(
    trimEnd - trimStart > 10,
    `Scene 4 trim span is unexpectedly short (${(trimEnd - trimStart).toFixed(2)}s)`
  );

  trimWavSpan(scene4SourceWav, trimStart, trimEnd, outputWav);
  const probed = probeFinalAudioWav(outputWav);
  const { silences: outputSilences } = detectSilences(outputWav);
  const spoken = speechDurationBetween(0, probed.duration, outputSilences);
  return {
    ...probed,
    spoken,
    silences: outputSilences,
    sourceDuration: duration,
    trimStart,
    trimEnd,
    trailingSilenceDuration: trailingSilence ? trailingSilence.duration : 0
  };
}

// ============================================================
// Pause tightening (20 ms crossfades)
// ============================================================

function tightenScenePauses(rawWavPath, tightWavPath) {
  const probed = probeFinalAudioWav(rawWavPath);
  const duration = probed.duration;
  const { silences } = detectSilences(rawWavPath);
  const internalPauses = silences.filter(
    silence =>
      silence.duration >= SILENCE_MIN_D &&
      silence.start > 0.02 &&
      silence.end < duration - 0.02
  );
  if (internalPauses.length === 0) {
    copyFileSync(rawWavPath, tightWavPath);
    return {
      rawDuration: duration,
      tightDuration: duration,
      tightenedPauses: [],
      expectedDuration: duration
    };
  }

  // Each spoken island keeps 150 ms pre-speech and 220 ms post-speech even
  // before cutting/fading. Consecutive islands are joined with an acrossfade
  // whose overlap lies entirely inside those silent margins, so the crossfade
  // never touches speech and the retained silence between islands equals the
  // target gap (0.30s for pauses > 0.65s, 0.24s for brief room-tone gaps).
  const tightenedPauses = internalPauses.map(pause => ({
    ...pause,
    target: pause.duration > LONG_PAUSE_THRESHOLD ? LONG_PAUSE_TARGET : SHORT_PAUSE_TARGET
  }));
  const chunks = [];
  const overlaps = [];
  let cursor = 0;
  for (const pause of tightenedPauses) {
    const chunkEnd = Math.min(duration, pause.start + SPEECH_POST_MARGIN_SECONDS);
    assert(chunkEnd > cursor, 'Invalid pause geometry while tightening audio');
    chunks.push({ start: cursor, end: chunkEnd });
    const overlap = SPEECH_PRE_MARGIN_SECONDS + SPEECH_POST_MARGIN_SECONDS - pause.target;
    assert(
      overlap > CROSSFADE_SECONDS && overlap <= SPEECH_PRE_MARGIN_SECONDS + 1e-9,
      `Invalid silence-only crossfade ${overlap.toFixed(3)}s for pause ${pause.start.toFixed(3)}-${pause.end.toFixed(3)}s`
    );
    overlaps.push(overlap);
    cursor = Math.max(0, pause.end - SPEECH_PRE_MARGIN_SECONDS);
  }
  assert(duration > cursor, 'Invalid final chunk while tightening audio');
  chunks.push({ start: cursor, end: duration });

  const count = chunks.length;
  const filters = [];
  filters.push(`[0:a]asplit=${count}${chunks.map((_, i) => `[c${i}]`).join('')}`);
  chunks.forEach((chunk, i) => {
    filters.push(
      `[c${i}]atrim=start=${chunk.start.toFixed(6)}:end=${chunk.end.toFixed(6)},asetpts=PTS-STARTPTS[a${i}]`
    );
  });
  let previous = 'a0';
  for (let i = 1; i < count; i++) {
    const outLabel = `x${i}`;
    const fadeDuration = overlaps[i - 1];
    filters.push(
      `[${previous}][a${i}]acrossfade=d=${fadeDuration.toFixed(6)}:c1=tri:c2=tri[${outLabel}]`
    );
    previous = outLabel;
  }

  ffmpegQuiet([
    '-i', rawWavPath,
    '-filter_complex', filters.join(';'),
    '-map', `[${previous}]`,
    '-ar', String(AUDIO_RATE),
    '-ac', '1',
    '-c:a', 'pcm_s16le',
    tightWavPath
  ]);

  const tightDuration = probeFinalAudioWav(tightWavPath).duration;
  const expectedDuration = duration - tightenedPauses.reduce(
    (sum, pause) => sum + (pause.duration - pause.target),
    0
  );
  assert(
    Math.abs(tightDuration - expectedDuration) <= 0.05,
    `Pause tightening for ${rawWavPath} produced ${tightDuration.toFixed(3)}s, expected ${expectedDuration.toFixed(3)}s`
  );
  return { rawDuration: duration, tightDuration, tightenedPauses, expectedDuration };
}

// ============================================================
// Mastering: identical chain + two-pass loudnorm + lead/tail
// ============================================================

function parseLoudnormJson(stderr) {
  const blocks = String(stderr || '').match(/\{[\s\S]*?\}/g) || [];
  for (let i = blocks.length - 1; i >= 0; i--) {
    try {
      const parsed = JSON.parse(blocks[i]);
      if (parsed && parsed.input_i !== undefined && parsed.input_tp !== undefined) return parsed;
    } catch {
      // Try an earlier block.
    }
  }
  throw new Error('Unable to parse loudnorm JSON stats from ffmpeg output');
}

function masterScene(tightWavPath, finalWavPath, workPrefix) {
  // Pass 1: measure the output of the mastering chain (before loudnorm).
  const pass1 = ffmpeg([
    '-nostats',
    '-i', tightWavPath,
    '-af', `${PRE_MASTER_CHAIN},loudnorm=${LOUDNORM_TARGET}:print_format=json`,
    '-f', 'null', '-'
  ]);
  const stats = parseLoudnormJson(pass1.stderr);
  for (const key of ['input_i', 'input_tp', 'input_lra', 'input_thresh', 'target_offset']) {
    assert(Number.isFinite(Number.parseFloat(stats[key])), `loudnorm pass 1 missing ${key}`);
  }

  // Pass 2: linear loudnorm with measured values, explicitly resampled to
  // 48 kHz so the output is not left at loudnorm's internal 192 kHz rate.
  const preMasterPath = `${workPrefix}-premaster.wav`;
  const pass2Filter = [
    PRE_MASTER_CHAIN,
    `loudnorm=${LOUDNORM_TARGET}` +
      `:measured_I=${stats.input_i}` +
      `:measured_TP=${stats.input_tp}` +
      `:measured_LRA=${stats.input_lra}` +
      `:measured_thresh=${stats.input_thresh}` +
      `:offset=${stats.target_offset}` +
      ':linear=true:print_format=json',
    'aresample=48000'
  ].join(',');
  const pass2 = ffmpeg([
    '-y', '-hide_banner', '-nostats', '-loglevel', 'info',
    '-i', tightWavPath,
    '-af', pass2Filter,
    '-ar', String(AUDIO_RATE),
    '-ac', '1',
    '-c:a', 'pcm_s16le',
    preMasterPath
  ]);
  let pass2Stats = null;
  try {
    pass2Stats = parseLoudnormJson(pass2.stderr);
  } catch {
    // Stats are informational; pass 1 already validated the measurement.
  }
  const preMaster = probeFinalAudioWav(preMasterPath);
  assert(preMaster.sampleRate === AUDIO_RATE, `Loudnorm pass 2 output must be ${AUDIO_RATE} Hz`);

  // The raw split already carries the 150 ms pre-speech lead and
  // 220/250 ms post-speech tail, so mastering adds no extra padding. Only
  // apply 25 ms fades inside those silent clip edges.
  const finalDuration = preMaster.duration;
  const fadeOutStart = Math.max(0, finalDuration - EDGE_FADE_SECONDS);
  const padFilter = [
    `afade=t=in:st=0:d=${EDGE_FADE_SECONDS}`,
    `afade=t=out:st=${fadeOutStart.toFixed(6)}:d=${EDGE_FADE_SECONDS}`,
    'asetpts=PTS-STARTPTS'
  ].join(',');
  ffmpegQuiet([
    '-i', preMasterPath,
    '-af', padFilter,
    '-ar', String(AUDIO_RATE),
    '-ac', '1',
    '-c:a', 'pcm_s16le',
    finalWavPath
  ]);

  const final = probeFinalAudioWav(finalWavPath);
  assert(
    Math.abs(final.duration - finalDuration) <= 0.005,
    `Mastered clip duration mismatch for ${finalWavPath}: ${final.duration.toFixed(4)} vs ${finalDuration.toFixed(4)}`
  );
  return {
    duration: final.duration,
    premasterDuration: preMaster.duration,
    tightDuration: probeFinalAudioWav(tightWavPath).duration,
    pass1: stats,
    pass2: pass2Stats
  };
}

// ============================================================
// Video timing / static-padding detection
// ============================================================

function detectStaticPadding(videoPath, duration) {
  // Freezedetect identifies static head/tail padding (for example a held
  // title card) when a clip is longer than its mastered narration.
  const res = runProcess('ffmpeg', [
    '-hide_banner', '-nostats',
    '-i', videoPath,
    '-an',
    '-vf', 'freezedetect=n=0.003:d=0.35',
    '-f', 'null', '-'
  ], { allowFailure: true });
  const events = [];
  for (const line of String(res.stderr || '').split(/\r?\n/)) {
    const startMatch = line.match(/freeze_start:\s*([\d.]+)/);
    if (startMatch) {
      events.push({ type: 'start', time: Number.parseFloat(startMatch[1]) });
      continue;
    }
    const endMatch = line.match(/freeze_end:\s*([\d.]+)/);
    if (endMatch) events.push({ type: 'end', time: Number.parseFloat(endMatch[1]) });
  }
  const freezes = [];
  let open = null;
  for (const event of events) {
    if (event.type === 'start') {
      open = event.time;
    } else if (open !== null) {
      freezes.push({ start: open, end: event.time });
      open = null;
    }
  }
  if (open !== null) freezes.push({ start: open, end: duration });

  let head = 0;
  let tail = 0;
  if (freezes.length > 0) {
    const first = freezes[0];
    if (first.start <= 0.15) head = Math.min(first.end, duration);
    const last = freezes[freezes.length - 1];
    if (last.end >= duration - 0.15) {
      tail = Math.max(0, duration - last.start);
      if (freezes.length === 1 && first.start <= 0.15) {
        // Entire clip frozen: treat as padding but keep the clip non-empty.
        head = Math.min(head, duration * 0.5);
        tail = Math.min(tail, duration * 0.5);
      }
    }
  }
  return { head, tail, freezes };
}

function planVideoSync(scene, audioDuration, clip) {
  const rawDuration = clip.duration;
  let headTrim = 0;
  let tailTrim = 0;
  let padding = { head: 0, tail: 0, freezes: [] };
  let effectiveDuration = rawDuration;

  if (rawDuration > audioDuration) {
    padding = detectStaticPadding(clip.path, rawDuration);
    let excess = rawDuration - audioDuration;
    if (excess > 0 && padding.head > 0) {
      const take = Math.min(excess, padding.head);
      headTrim = take;
      excess -= take;
    }
    if (excess > 0 && padding.tail > 0) {
      const take = Math.min(excess, padding.tail);
      tailTrim = take;
      excess -= take;
    }
    // Keep at least a frame of content when trimming.
    headTrim = Math.min(headTrim, Math.max(0, rawDuration - 0.1));
    tailTrim = Math.min(tailTrim, Math.max(0, rawDuration - headTrim - 0.1));
    effectiveDuration = rawDuration - headTrim - tailTrim;
  }

  const rawRatio = effectiveDuration / audioDuration;
  const speed = clamp(rawRatio, MIN_SPEED, MAX_SPEED);
  assert(speed >= MIN_SPEED - 1e-9 && speed <= MAX_SPEED + 1e-9, `Video speed for ${scene.id} out of range: ${speed}`);
  if (effectiveDuration > audioDuration && rawRatio > MAX_SPEED + 1e-6) {
    throw new Error(
      `${scene.id}: video is ${rawDuration.toFixed(2)}s vs ${audioDuration.toFixed(2)}s audio and would need ` +
      `${rawRatio.toFixed(3)}x speed after static-padding trim, outside ${MIN_SPEED}x-${MAX_SPEED}x. ` +
      'Trim or recapture the clip instead of cutting readouts, PII banners, or live Gemini traces.'
    );
  }

  const contentAfterSpeed = effectiveDuration / speed;
  const holdSeconds = Math.max(0, audioDuration - contentAfterSpeed);
  return {
    rawDuration,
    effectiveDuration,
    headTrim,
    tailTrim,
    padding,
    speed,
    rawRatio,
    contentAfterSpeed,
    holdSeconds
  };
}

// ============================================================
// SRT captions
// ============================================================

function wrapCaptionText(text, maxLineLength = 42) {
  const clean = String(text).trim().replace(/\s+/g, ' ');
  if (clean.length <= maxLineLength) return [clean];
  const words = clean.split(' ');
  let bestIndex = -1;
  let bestScore = Infinity;
  for (let i = 1; i < words.length; i++) {
    const line1 = words.slice(0, i).join(' ');
    const line2 = words.slice(i).join(' ');
    if (line1.length > maxLineLength || line2.length > maxLineLength) continue;
    const punctuationPenalty = /[.,;:!?]$/.test(words[i - 1]) ? 0 : 4;
    const balanceScore = Math.max(line1.length, line2.length) + punctuationPenalty;
    if (balanceScore < bestScore) {
      bestScore = balanceScore;
      bestIndex = i;
    }
  }
  if (bestIndex === -1) {
    // Fallback greedy wrap if no balanced two-line split exists.
    const lines = [];
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (candidate.length <= maxLineLength || !current) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    return lines;
  }
  return [words.slice(0, bestIndex).join(' '), words.slice(bestIndex).join(' ')];
}

function splitNarrationForCaptions(sceneId, narration) {
  const words = String(narration).replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const counts = CAPTION_WORD_BREAKS[sceneId];
  assert(Array.isArray(counts) && counts.length > 0, `Missing caption word breaks for ${sceneId}`);
  const total = counts.reduce((sum, value) => sum + value, 0);
  assert(
    total === words.length,
    `Caption word breaks for ${sceneId} cover ${total} words but narration has ${words.length}; update CAPTION_WORD_BREAKS`
  );
  const chunks = [];
  let cursor = 0;
  for (const count of counts) {
    const chunk = words.slice(cursor, cursor + count).join(' ');
    const lines = wrapCaptionText(chunk, 42);
    assert(
      lines.length >= 1 && lines.length <= 2,
      `${sceneId} caption cue wraps to ${lines.length} lines: "${chunk}"`
    );
    chunks.push(chunk);
    cursor += count;
  }
  return chunks;
}

function srtTimestamp(seconds) {
  const wholeMs = Math.max(0, Math.round(seconds * 1000));
  const hours = Math.floor(wholeMs / 3600000);
  const mins = Math.floor((wholeMs % 3600000) / 60000);
  const secs = Math.floor((wholeMs % 60000) / 1000);
  const ms = wholeMs % 1000;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

function buildSrt({ sceneTimeline, narrations }) {
  const cues = [];
  for (let i = 0; i < sceneTimeline.length; i++) {
    const scene = sceneTimeline[i];
    const narration = narrations[i];
    const speechStart = scene.start + SPEECH_PRE_MARGIN_SECONDS;
    const tailMargin = scene.id === 'scene04' || scene.id === 'scene05'
      ? ROOM_TAIL_SECONDS
      : SPEECH_POST_MARGIN_SECONDS;
    const speechEnd = scene.end - tailMargin;
    const windowSeconds = Math.max(0.5, speechEnd - speechStart);
    const chunks = splitNarrationForCaptions(scene.id, narration.narration);
    const weights = chunks.map(chunk => chunk.split(' ').length);
    const totalWeight = weights.reduce((sum, value) => sum + value, 0);
    let cursor = speechStart;
    for (let j = 0; j < chunks.length; j++) {
      const duration = windowSeconds * (weights[j] / totalWeight);
      const cueStart = cursor;
      const cueEnd = j === chunks.length - 1 ? speechEnd : cursor + duration;
      const lines = wrapCaptionText(chunks[j], 42);
      assert(lines.length >= 1 && lines.length <= 2, `Caption cue wraps to ${lines.length} lines: "${chunks[j]}"`);
      cues.push({
        index: cues.length + 1,
        start: cueStart,
        end: cueEnd,
        text: lines.join('\n'),
        sceneId: scene.id
      });
      cursor = cueEnd;
    }
  }
  const srtBody = cues
    .map(cue => `${cue.index}\n${srtTimestamp(cue.start)} --> ${srtTimestamp(cue.end)}\n${cue.text}\n`)
    .join('\n');
  return { cues, srt: `${srtBody}\n` };
}

// ============================================================
// Final video assembly
// ============================================================

function buildAndEncodeFinalVideo({ scenePlans, sceneTimeline, totalTimeline, outputPath, tmpOutputPath }) {
  const inputs = [];
  for (let i = 0; i < SCENES.length; i++) {
    inputs.push('-i', scenePlans[i].clip.path);
    inputs.push('-i', scenePlans[i].audioPath);
  }

  const filters = [];
  for (let i = 0; i < SCENES.length; i++) {
    const plan = scenePlans[i];
    const videoInput = i * 2;
    const audioInput = i * 2 + 1;
    const A = plan.audioDuration;
    const effectiveDuration = plan.sync.effectiveDuration;
    const headTrim = plan.sync.headTrim;
    const speed = plan.sync.speed;
    const hold = plan.sync.holdSeconds;
    const padDuration = Math.max(0, hold) + 0.5;
    const durationArg = A.toFixed(6);
    const trimFilter = headTrim > 0
      ? `trim=start=${headTrim.toFixed(6)}:duration=${effectiveDuration.toFixed(6)},setpts=(PTS-STARTPTS)/${speed.toFixed(6)}`
      : `trim=duration=${effectiveDuration.toFixed(6)},setpts=(PTS-STARTPTS)/${speed.toFixed(6)}`;

    filters.push(
      `[${videoInput}:v]${trimFilter},` +
      `scale=${OUTPUT_WIDTH}:${OUTPUT_HEIGHT}:force_original_aspect_ratio=decrease,` +
      `pad=${OUTPUT_WIDTH}:${OUTPUT_HEIGHT}:(ow-iw)/2:(oh-ih)/2,` +
      `fps=${OUTPUT_FPS},settb=AVTB,format=yuv420p,` +
      `tpad=stop_mode=clone:stop_duration=${padDuration.toFixed(4)},` +
      `trim=duration=${durationArg},setpts=PTS-STARTPTS[vb${i}]`
    );
    if (i < SCENES.length - 1) {
      // Hold the tails of Scenes 1-4 so the next 0.25s xfade blends over held
      // frames while the concatenated audio stays sample-accurately aligned.
      filters.push(
        `[vb${i}]tpad=stop_mode=clone:stop_duration=${TRANSITION_SECONDS},setpts=PTS-STARTPTS[v${i}]`
      );
    } else {
      filters.push(`[vb${i}]setpts=PTS-STARTPTS[v${i}]`);
    }
  }

  let previousLabel = 'v0';
  let cumulative = sceneTimeline[0].end;
  for (let i = 1; i < SCENES.length; i++) {
    const outLabel = `vx${i}`;
    filters.push(
      `[${previousLabel}][v${i}]xfade=transition=fade:duration=${TRANSITION_SECONDS}:offset=${cumulative.toFixed(6)}[${outLabel}]`
    );
    previousLabel = outLabel;
    cumulative += sceneTimeline[i].audioDuration;
  }

  const endExtension = END_HOLD_SECONDS + END_FADE_SECONDS;
  filters.push(
    `[${previousLabel}]tpad=stop_mode=clone:stop_duration=${endExtension.toFixed(3)},` +
    `trim=duration=${totalTimeline.toFixed(6)},setpts=PTS-STARTPTS,` +
    `fade=t=in:st=0:d=${VIDEO_FADE_IN_SECONDS},` +
    `fade=t=out:st=${(totalTimeline - END_FADE_SECONDS).toFixed(6)}:d=${END_FADE_SECONDS.toFixed(3)},` +
    `format=yuv420p[vout]`
  );

  for (let i = 0; i < SCENES.length; i++) {
    const audioInput = i * 2 + 1;
    filters.push(
      `[${audioInput}:a]aresample=${AUDIO_RATE},` +
      `aformat=sample_fmts=fltp:sample_rates=${AUDIO_RATE}:channel_layouts=stereo,` +
      `asetpts=PTS-STARTPTS[as${i}]`
    );
  }
  filters.push(
    `[as0][as1][as2][as3][as4]concat=n=${SCENES.length}:v=0:a=1[acat]`
  );
  filters.push(
    `[acat]apad=whole_dur=${totalTimeline.toFixed(6)},atrim=duration=${totalTimeline.toFixed(6)},asetpts=PTS-STARTPTS[aout]`
  );

  console.log(`  … encoding ${OUTPUT_WIDTH}x${OUTPUT_HEIGHT}@${OUTPUT_FPS}fps H.264/AAC (${totalTimeline.toFixed(2)}s)`);
  ffmpegQuiet([
    ...inputs,
    '-filter_complex', filters.join(';'),
    '-map', '[vout]',
    '-map', '[aout]',
    '-c:v', 'libx264',
    '-crf', '17',
    '-preset', 'slow',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-ar', String(AUDIO_RATE),
    '-ac', '2',
    tmpOutputPath
  ]);
  rmSync(outputPath, { force: true });
  renameSync(tmpOutputPath, outputPath);
}

// ============================================================
// QA gate
// ============================================================

function parseBlackIntervals(stderr) {
  const intervals = [];
  const regex = /black_start:\s*([\d.]+)\s+black_end:\s*([\d.]+)\s+black_duration:\s*([\d.]+)/g;
  let match;
  while ((match = regex.exec(String(stderr || ''))) !== null) {
    intervals.push({
      start: Number.parseFloat(match[1]),
      end: Number.parseFloat(match[2]),
      duration: Number.parseFloat(match[3])
    });
  }
  return intervals;
}

function measureEbur128(outputPath) {
  const res = runProcess('ffmpeg', [
    '-hide_banner', '-nostats',
    '-i', outputPath,
    '-filter_complex', 'ebur128=peak=true',
    '-f', 'null', '-'
  ]);
  const stderr = String(res.stderr || '');
  const summaryIndex = stderr.lastIndexOf('Summary:');
  const tail = summaryIndex >= 0 ? stderr.slice(summaryIndex) : stderr;
  const integratedMatch = tail.match(/Integrated loudness:[\s\S]*?I:\s*(-?[\d.]+)\s*LUFS/);
  const peakMatch = tail.match(/True peak:[\s\S]*?Peak:\s*(-?[\d.]+)\s*dBFS/);
  assert(integratedMatch, 'Unable to parse integrated loudness from ebur128 output');
  assert(peakMatch, 'Unable to parse true peak from ebur128 output');
  return {
    integratedLufs: Number.parseFloat(integratedMatch[1]),
    truePeakDbtp: Number.parseFloat(peakMatch[1])
  };
}

function verifySrt(srtPath, totalDuration, narrations) {
  assert(existsSync(srtPath), `SRT file missing: ${toPosix(srtPath)}`);
  const content = readFileSync(srtPath, 'utf8');
  const blocks = content.trim().split(/\r?\n\r?\n/).filter(Boolean);
  assert(blocks.length > 0, 'SRT file has no caption cues');
  const lines = content.split(/\r?\n/);
  assert(!/[\u2013\u2014]/.test(content), 'SRT contains an en/em dash');
  let lastEnd = 0;
  let minDuration = Infinity;
  let maxDuration = 0;
  for (const block of blocks) {
    const blockLines = block.split(/\r?\n/);
    assert(/^\d+$/.test(blockLines[0]), `Invalid SRT cue index: ${blockLines[0]}`);
    const timing = blockLines[1].match(/^(\d{2}):(\d{2}):(\d{2}),(\d{3}) --> (\d{2}):(\d{2}):(\d{2}),(\d{3})$/);
    assert(timing, `Invalid SRT timing line: ${blockLines[1]}`);
    const start =
      Number(timing[1]) * 3600 + Number(timing[2]) * 60 + Number(timing[3]) + Number(timing[4]) / 1000;
    const end =
      Number(timing[5]) * 3600 + Number(timing[6]) * 60 + Number(timing[7]) + Number(timing[8]) / 1000;
    const duration = end - start;
    assert(duration > 0, `SRT cue ${blockLines[0]} has non-positive duration`);
    assert(
      duration >= 2.5 && duration <= 5.5,
      `SRT cue ${blockLines[0]} duration ${duration.toFixed(2)}s is outside readable 2.5-5.5s range`
    );
    assert(blockLines.length >= 3 && blockLines.length <= 4, `SRT cue ${blockLines[0]} must have 1-2 text lines`);
    for (const textLine of blockLines.slice(2)) {
      assert(textLine.length <= 42, `SRT cue ${blockLines[0]} line exceeds 42 characters: "${textLine}"`);
    }
    assert(end <= totalDuration + 0.05, `SRT cue ${blockLines[0]} ends after video duration (${end.toFixed(3)}s > ${totalDuration.toFixed(3)}s)`);
    lastEnd = Math.max(lastEnd, end);
    minDuration = Math.min(minDuration, duration);
    maxDuration = Math.max(maxDuration, duration);
  }
  const normalizedText = content.replace(/\s+/g, ' ');
  for (const term of REQUIRED_TECH_TERMS) {
    assert(normalizedText.includes(term), `SRT is missing required technical spelling: ${term}`);
  }
  return {
    cueCount: blocks.length,
    lineCount: lines.length,
    firstCue: blocks[0].split(/\r?\n/)[1],
    lastCue: blocks[blocks.length - 1].split(/\r?\n/)[1],
    lastEnd,
    minDuration,
    maxDuration
  };
}

function runQa({ outputPath, srtPath, sceneTimeline, narrations, totalTimeline }) {
  const media = probeMedia(outputPath);
  const video = media.streams.find(stream => stream.codec_type === 'video');
  const audio = media.streams.find(stream => stream.codec_type === 'audio');
  assert(video, 'QA failed: video stream missing');
  assert(audio, 'QA failed: audio stream missing');
  assert(media.duration > 0, 'QA failed: invalid duration');

  const videoSpecOk =
    video.codec_name === 'h264' &&
    Number(video.width) === OUTPUT_WIDTH &&
    Number(video.height) === OUTPUT_HEIGHT &&
    video.pix_fmt === 'yuv420p';
  assert(
    videoSpecOk,
    `QA failed: video must be h264 ${OUTPUT_WIDTH}x${OUTPUT_HEIGHT} yuv420p, got ${video.codec_name} ${video.width}x${video.height} ${video.pix_fmt}`
  );
  const [fpsNum, fpsDen] = String(video.avg_frame_rate || video.r_frame_rate || '0/1').split('/').map(Number);
  const fps = fpsDen > 0 ? fpsNum / fpsDen : 0;
  assert(Math.abs(fps - OUTPUT_FPS) <= 0.05, `QA failed: expected ${OUTPUT_FPS} fps, got ${fps.toFixed(3)} fps`);
  assert(
    audio.codec_name === 'aac' && Number(audio.sample_rate) === AUDIO_RATE && Number(audio.channels) === 2,
    `QA failed: expected AAC ${AUDIO_RATE}Hz stereo, got ${audio.codec_name} ${audio.sample_rate}Hz ${audio.channels}ch`
  );
  assert(media.duration <= HARD_MAX_SECONDS, `QA failed: duration ${media.duration.toFixed(3)}s exceeds hard cap ${HARD_MAX_SECONDS.toFixed(1)}s`);
  const withinTarget = media.duration >= TARGET_MIN_SECONDS && media.duration <= TARGET_MAX_SECONDS;

  // blackdetect: only the intro fade-from-black and outro fade-to-black are
  // allowed; any black interval in the body fails the gate.
  const blackRes = runProcess('ffmpeg', [
    '-hide_banner', '-nostats',
    '-i', outputPath,
    '-vf', 'blackdetect=d=0.10:pix_th=0.10:pic_th=0.98',
    '-an',
    '-f', 'null', '-'
  ]);
  const blackIntervals = parseBlackIntervals(blackRes.stderr);
  const introAllowance = VIDEO_FADE_IN_SECONDS + 0.1;
  const outroAllowanceStart = media.duration - END_FADE_SECONDS - 0.15;
  const unexpectedBlack = blackIntervals.filter(
    interval => !(interval.end <= introAllowance || interval.start >= outroAllowanceStart)
  );
  assert(
    unexpectedBlack.length === 0,
    `QA failed: unexpected mid-video black frames detected: ${unexpectedBlack.map(interval => `${interval.start.toFixed(2)}-${interval.end.toFixed(2)}s`).join(', ')}`
  );

  const loudness = measureEbur128(outputPath);
  assert(Number.isFinite(loudness.integratedLufs), 'QA failed: invalid integrated loudness');
  assert(Number.isFinite(loudness.truePeakDbtp), 'QA failed: invalid true peak');
  assert(loudness.truePeakDbtp <= 0.0, `QA failed: audio true peak ${loudness.truePeakDbtp.toFixed(1)} dBTP exceeds 0 dBTP`);
  assert(
    loudness.integratedLufs >= -19.0 && loudness.integratedLufs <= -13.0,
    `QA failed: integrated loudness ${loudness.integratedLufs.toFixed(1)} LUFS is outside the mastered target range`
  );

  const srtSummary = verifySrt(srtPath, media.duration, narrations);

  console.log('\nQA gate');
  console.log(`  ✓ duration ${media.duration.toFixed(3)}s <= ${HARD_MAX_SECONDS.toFixed(1)}s` +
    ` (${withinTarget ? 'inside' : 'outside'} soft target ${TARGET_MIN_SECONDS}-${TARGET_MAX_SECONDS}s)`);
  console.log(`  ✓ video ${video.codec_name} ${video.width}x${video.height} ${video.pix_fmt} @ ${fps.toFixed(2)} fps`);
  console.log(`  ✓ audio ${audio.codec_name} ${audio.sample_rate} Hz ${audio.channels}ch ${round(media.bitRate / 1000, 0)} kb/s total`);
  console.log(`  ✓ blackdetect: ${blackIntervals.length} interval(s), 0 unexpected mid-video black frames` +
    (blackIntervals.length
      ? ` (allowed: ${blackIntervals.map(interval => `${interval.start.toFixed(2)}-${interval.end.toFixed(2)}s`).join(', ')})`
      : ''));
  console.log(`  ✓ loudness: ${loudness.integratedLufs.toFixed(1)} LUFS integrated | true peak ${loudness.truePeakDbtp.toFixed(1)} dBTP`);
  console.log(
    `  ✓ SRT: ${srtSummary.cueCount} cues (${srtSummary.minDuration.toFixed(2)}-${srtSummary.maxDuration.toFixed(2)}s each) | ` +
    `last cue ends ${srtSummary.lastEnd.toFixed(3)}s | required technical spellings present`
  );
  console.log(`  ✓ size ${(statSync(outputPath).size / (1024 * 1024)).toFixed(2)} MB`);

  console.log('\nScene | Audio Dur | Video Factor | Final Start–End');
  for (let i = 0; i < sceneTimeline.length; i++) {
    const scene = sceneTimeline[i];
    const plan = sceneTimeline[i].plan;
    const factorNote = plan.sync.holdSeconds > 0.01
      ? `${plan.sync.speed.toFixed(3)}x (hold ${plan.sync.holdSeconds.toFixed(2)}s)`
      : `${plan.sync.speed.toFixed(3)}x`;
    console.log(
      `Scene ${i + 1} | ${scene.audioDuration.toFixed(2)}s | ${factorNote} | ${formatClock(scene.start)}–${formatClock(scene.end)}`
    );
  }
  return {
    duration: media.duration,
    sizeBytes: statSync(outputPath).size,
    video: { codec: video.codec_name, width: video.width, height: video.height, pixFmt: video.pix_fmt, fps },
    audio: { codec: audio.codec_name, sampleRate: Number(audio.sample_rate), channels: Number(audio.channels) },
    loudness,
    blackIntervals,
    withinTarget,
    srt: srtSummary
  };
}

// ============================================================
// Main
// ============================================================

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printUsage();
    return;
  }

  const mainAudioPath = resolve(process.cwd(), options.mainAudio);
  const scene4AudioPath = resolve(process.cwd(), options.scene4Audio);
  assert(existsSync(mainAudioPath), `Main recording not found: ${mainAudioPath}`);
  assert(existsSync(scene4AudioPath), `Scene 4 recording not found: ${scene4AudioPath}`);
  assert(existsSync(NARRATION_JSON_PATH), `Missing narration metadata: ${toPosix(NARRATION_JSON_PATH)}`);
  const narrationDoc = JSON.parse(readFileSync(NARRATION_JSON_PATH, 'utf8'));
  assert(Array.isArray(narrationDoc.scenes) && narrationDoc.scenes.length === 5, 'narration-scenes.json must contain five scenes');
  const narrations = narrationDoc.scenes;

  for (const scene of SCENES) {
    const clipPath = join(SCENES_DIR, scene.file);
    assert(existsSync(clipPath), `Missing captured scene clip: ${toPosix(clipPath)}. Run "npm run video:capture" first.`);
  }

  mkdirSync(VIDEO_DIR, { recursive: true });
  mkdirSync(AUDIO_HUMAN_DIR, { recursive: true });
  mkdirSync(TMP_DIR, { recursive: true });

  console.log('='.repeat(72));
  console.log('FieldSense Mesh Final Human-Voice Demo Assembler');
  console.log('='.repeat(72));
  console.log(`Main recording:   ${mainAudioPath}`);
  console.log(`Scene 4 audio:    ${scene4AudioPath}`);
  console.log(`FFmpeg only:      yes (zero AI voice synthesis)`);
  console.log('='.repeat(72));

  let qaResult = null;
  const sceneTimeline = [];
  const scenePlans = [];

  try {
    // ------------------------------------------------------------
    // 1. Convert human recordings to 48 kHz mono WAV
    // ------------------------------------------------------------
    console.log('\n[1/6] Converting human recordings to 48 kHz mono WAV');
    const sourceMainWav = join(TMP_DIR, 'source-main.wav');
    const sourceScene4Wav = join(TMP_DIR, 'source-scene4.wav');
    const mainInfo = convertToMono48kWav(mainAudioPath, sourceMainWav);
    const scene4Info = convertToMono48kWav(scene4AudioPath, sourceScene4Wav);
    console.log(`  ✓ main:   ${mainInfo.duration.toFixed(3)}s @ ${mainInfo.sampleRate} Hz mono`);
    console.log(`  ✓ scene4: ${scene4Info.duration.toFixed(3)}s @ ${scene4Info.sampleRate} Hz mono`);

    // ------------------------------------------------------------
    // 2. Split main recording into five spoken scenes
    // ------------------------------------------------------------
    console.log('\n[2/6] Detecting inter-scene pauses and splitting main recording');
    const split = analyzeMainRecording(sourceMainWav, narrations);
    console.log(
      `  silencedetect: noise=${SILENCE_NOISE_DB}dB d=${SILENCE_MIN_D}s | speech span ` +
      `${split.speechStart.toFixed(6)}s–${split.speechEnd.toFixed(6)}s | margins ` +
      `${Math.round(SPEECH_PRE_MARGIN_SECONDS * 1000)}ms pre / ` +
      `${Math.round(SPEECH_POST_MARGIN_SECONDS * 1000)}ms post / ` +
      `${Math.round(ROOM_TAIL_SECONDS * 1000)}ms final room tail`
    );
    split.pauses.forEach((pause, i) => {
      console.log(
        `  Pause ${i + 1} (S${i + 1}→S${i + 2}): ${pause.start.toFixed(6)}s – ${pause.end.toFixed(6)}s (${pause.duration.toFixed(6)}s)`
      );
    });
    split.bounds.forEach(([speechStart, speechEnd], i) => {
      const [low, high] = SPEECH_WINDOWS[i];
      const label = i === 3 ? 'Scene 4 (old, superseded)' : `Scene ${i + 1}`;
      console.log(
        `  ${label}: speech ${speechStart.toFixed(6)}s – ${speechEnd.toFixed(6)}s | spoken ${split.spoken[i].toFixed(3)}s ` +
        `(expected ${low}–${high}s) ${split.spoken[i] >= low && split.spoken[i] <= high ? 'PASS' : 'FAIL'}`
      );
      assert(
        split.spoken[i] >= low && split.spoken[i] <= high,
        `${label} spoken duration ${split.spoken[i].toFixed(3)}s is outside ${low}-${high}s`
      );
    });
    console.log('  Exact split timestamps (seconds):');
    split.bounds.forEach(([speechStart, speechEnd], i) => {
      const [clipStart, clipEnd] = split.clipSpans[i];
      const suffix = i === 3 ? ' (old; replaced)' : '';
      console.log(
        `    S${i + 1} speech ${speechStart.toFixed(6)}–${speechEnd.toFixed(6)} | ` +
        `clip ${clipStart.toFixed(6)}–${clipEnd.toFixed(6)}${suffix}`
      );
    });
    // Scene 5 must retain the complete final words ("zero bytes are uploaded")
    // before the outro fade; keep the full speech tail plus 250 ms room tail.
    const scene5SpeechEnd = split.bounds[4][1];
    const scene5ClipEnd = split.clipSpans[4][1];
    assert(
      scene5ClipEnd >= scene5SpeechEnd + ROOM_TAIL_SECONDS - 1e-6,
      `Scene 5 clip ends too early (${scene5ClipEnd.toFixed(6)}s) to preserve final words through ${scene5SpeechEnd.toFixed(6)}s`
    );
    assert(
      scene5SpeechEnd >= split.speechEnd - 1e-6,
      `Scene 5 final speech end ${scene5SpeechEnd.toFixed(6)}s is short of main speech end ${split.speechEnd.toFixed(6)}s`
    );
    console.log(
      `  ✓ Scene 5 final-word guard: speech through ${scene5SpeechEnd.toFixed(6)}s retained; ` +
      `${ROOM_TAIL_SECONDS.toFixed(2)}s room tail (clip end ${scene5ClipEnd.toFixed(6)}s) before outro fade`
    );

    const rawSpans = [
      split.clipSpans[0],
      split.clipSpans[1],
      split.clipSpans[2],
      null,
      split.clipSpans[4]
    ];
    for (let i = 0; i < SCENES.length; i++) {
      if (i === 3) continue;
      const [start, end] = rawSpans[i];
      const outputPath = join(AUDIO_HUMAN_DIR, `${SCENES[i].id}.wav`);
      const raw = trimWavSpan(sourceMainWav, start, end, outputPath);
      console.log(`  ✓ ${SCENES[i].id}.wav raw split ${raw.duration.toFixed(3)}s`);
    }

    // ------------------------------------------------------------
    // 3. Replace Scene 4 with the clean recording
    // ------------------------------------------------------------
    console.log('\n[3/6] Replacing Scene 4 with clean recording (gentle -45 dB tail trim)');
    const scene4OutPath = join(AUDIO_HUMAN_DIR, 'scene04.wav');
    const scene4Replacement = buildScene4Replacement(sourceScene4Wav, scene4OutPath);
    const [s4Low, s4High] = SPEECH_WINDOWS[3];
    const s4Plausible = scene4Replacement.spoken >= s4Low && scene4Replacement.spoken <= s4High;
    console.log(
      `  ✓ scene04.wav trimmed ${scene4Replacement.duration.toFixed(3)}s ` +
      `(source ${scene4Replacement.sourceDuration.toFixed(3)}s, kept ${scene4Replacement.trimStart.toFixed(3)}–${scene4Replacement.trimEnd.toFixed(3)}s, ` +
      `trailing <-${Math.abs(TRAILING_SILENCE_NOISE_DB)}dB gap ${scene4Replacement.trailingSilenceDuration.toFixed(3)}s, ` +
      `250 ms room tail) | spoken ${scene4Replacement.spoken.toFixed(3)}s ` +
      `(expected ${s4Low}–${s4High}s) ${s4Plausible ? 'PASS' : 'FAIL'}`
    );
    assert(s4Plausible, `Replacement Scene 4 spoken duration ${scene4Replacement.spoken.toFixed(3)}s is outside ${s4Low}-${s4High}s`);

    // ------------------------------------------------------------
    // 4. Tighten internal pauses (silence only, speech margins kept)
    // ------------------------------------------------------------
    console.log(
      `\n[4/6] Tightening internal pauses at ${SILENCE_NOISE_DB}dB ` +
      `(>${LONG_PAUSE_THRESHOLD.toFixed(2)}s to ${LONG_PAUSE_TARGET.toFixed(2)}s; ` +
      `brief gaps to ${SHORT_PAUSE_TARGET.toFixed(2)}s) with silence-only crossfades`
    );
    const tightPaths = [];
    const tightenResults = [];
    for (let i = 0; i < SCENES.length; i++) {
      const rawPath = join(AUDIO_HUMAN_DIR, `${SCENES[i].id}.wav`);
      const tightPath = join(TMP_DIR, `${SCENES[i].id}-tight.wav`);
      const result = tightenScenePauses(rawPath, tightPath);
      tightPaths.push(tightPath);
      tightenResults.push(result);
      const pauseList = result.tightenedPauses.length
        ? result.tightenedPauses
            .map(pause => `${pause.start.toFixed(2)}-${pause.end.toFixed(2)}s(${pause.duration.toFixed(2)}->${pause.target.toFixed(2)}s)`)
            .join(', ')
        : 'none';
      console.log(
        `  ✓ ${SCENES[i].id}: ${result.rawDuration.toFixed(3)}s -> ${result.tightDuration.toFixed(3)}s ` +
        `(removed ${(result.rawDuration - result.tightDuration).toFixed(3)}s) | trimmed pauses: ${pauseList}`
      );
    }

    // ------------------------------------------------------------
    // 5. Master all five clips identically (two-pass loudnorm)
    // ------------------------------------------------------------
    console.log('\n[5/6] Mastering all five clips with identical chain + two-pass loudnorm');
    const mastered = [];
    for (let i = 0; i < SCENES.length; i++) {
      const finalPath = join(AUDIO_HUMAN_DIR, `${SCENES[i].id}.wav`);
      const workPrefix = join(TMP_DIR, `${SCENES[i].id}-master`);
      const result = masterScene(tightPaths[i], finalPath, workPrefix);
      const normType = result.pass2?.normalization_type || result.pass1.normalization_type || 'n/a';
      console.log(
        `  ✓ ${SCENES[i].id}: ${result.duration.toFixed(3)}s mastered ` +
        `(speech+pauses ${result.tightDuration.toFixed(3)}s; 150/220-250 ms margins retained, no added padding) | ` +
        `pass1 I=${result.pass1.input_i} LUFS TP=${result.pass1.input_tp} dBTP | pass2 ${normType}`
      );
      mastered.push({
        path: finalPath,
        duration: result.duration,
        premasterDuration: result.premasterDuration,
        pass1: result.pass1,
        pass2: result.pass2
      });
    }

    // ------------------------------------------------------------
    // 6. Sync video, encode, generate SRT, run QA
    // ------------------------------------------------------------
    console.log('\n[6/6] Frame-accurate video sync + final render + SRT + QA');
    let cumulative = 0;
    for (let i = 0; i < SCENES.length; i++) {
      const scene = SCENES[i];
      const clipPath = join(SCENES_DIR, scene.file);
      const clipMedia = probeMedia(clipPath);
      const clipVideo = clipMedia.streams.find(stream => stream.codec_type === 'video');
      assert(clipVideo, `No video stream in ${toPosix(clipPath)}`);
      const clip = { path: clipPath, duration: clipMedia.duration, width: clipVideo.width, height: clipVideo.height };
      const audio = mastered[i];
      const sync = planVideoSync(scene, audio.duration, clip);
      assert(
        sync.speed >= MIN_SPEED - 1e-9 && sync.speed <= MAX_SPEED + 1e-9,
        `${scene.id}: video factor ${sync.speed} outside ${MIN_SPEED}-${MAX_SPEED}`
      );
      const start = cumulative;
      const end = cumulative + audio.duration;
      cumulative = end;
      const plan = {
        scene,
        clip,
        audioPath: audio.path,
        audioDuration: audio.duration,
        rawAudioDuration: tightenResults[i].rawDuration,
        tightDuration: tightenResults[i].tightDuration,
        tightenedPauses: tightenResults[i].tightenedPauses,
        sync,
        start,
        end
      };
      scenePlans.push(plan);
      sceneTimeline.push({
        id: scene.id,
        start,
        end,
        audioDuration: audio.duration,
        plan
      });
      const holdNote = sync.holdSeconds > 0.01 ? ` | hold last frame ${sync.holdSeconds.toFixed(2)}s` : '';
      const trimNote = sync.headTrim > 0 || sync.tailTrim > 0
        ? ` | static padding trimmed head ${sync.headTrim.toFixed(2)}s tail ${sync.tailTrim.toFixed(2)}s`
        : '';
      console.log(
        `  ${scene.id}: audio A=${audio.duration.toFixed(3)}s | video V=${clip.duration.toFixed(3)}s | ` +
        `factor ${sync.speed.toFixed(3)}x (V/A ${sync.rawRatio.toFixed(3)})${holdNote}${trimNote}`
      );
      assert(
        sync.holdSeconds <= 0.01 || sync.speed >= MIN_SPEED - 1e-9,
        `${scene.id}: invalid hold/speed combination`
      );
    }
    const sumAudio = mastered.reduce((sum, item) => sum + item.duration, 0);
    const endExtension = END_HOLD_SECONDS + END_FADE_SECONDS;
    const totalTimeline = sumAudio + endExtension;
    console.log(
      `  Timeline: sum audio ${sumAudio.toFixed(3)}s + ${END_HOLD_SECONDS.toFixed(2)}s clean hold + ` +
      `${END_FADE_SECONDS.toFixed(2)}s fade-out = ${totalTimeline.toFixed(3)}s`
    );
    assert(
      totalTimeline <= HARD_MAX_SECONDS,
      `Planned timeline ${totalTimeline.toFixed(3)}s exceeds hard cap ${HARD_MAX_SECONDS.toFixed(1)}s`
    );

    const tmpOutputPath = `${FINAL_MP4_PATH}.tmp.mp4`;
    rmSync(tmpOutputPath, { force: true });
    buildAndEncodeFinalVideo({
      scenePlans,
      sceneTimeline,
      totalTimeline,
      outputPath: FINAL_MP4_PATH,
      tmpOutputPath
    });

    // SRT is generated from exact final scene boundaries and narration text.
    const srt = buildSrt({ sceneTimeline, narrations });
    writeFileSync(FINAL_SRT_PATH, srt.srt, 'utf8');
    console.log(`  ✓ wrote ${toPosix(FINAL_SRT_PATH)} (${srt.cues.length} cues)`);

    qaResult = runQa({
      outputPath: FINAL_MP4_PATH,
      srtPath: FINAL_SRT_PATH,
      sceneTimeline,
      narrations,
      totalTimeline
    });

    console.log('\n' + '='.repeat(72));
    console.log('✅ Final submission package built and QA passed');
    console.log(`   Video:    ${toPosix(FINAL_MP4_PATH)}`);
    console.log(`   Captions: ${toPosix(FINAL_SRT_PATH)}`);
    console.log(`   Duration: ${qaResult.duration.toFixed(3)}s (hard cap ${HARD_MAX_SECONDS.toFixed(1)}s; soft target ${TARGET_MIN_SECONDS}-${TARGET_MAX_SECONDS}s)`);
    console.log(`   Loudness: ${qaResult.loudness.integratedLufs.toFixed(1)} LUFS integrated | true peak ${qaResult.loudness.truePeakDbtp.toFixed(1)} dBTP`);
    console.log(`   Split timestamps (s): ${split.pauses.map(pause => `${pause.start.toFixed(6)}-${pause.end.toFixed(6)}`).join(' | ')}`);
    console.log('='.repeat(72));
  } finally {
    rmSync(TMP_DIR, { recursive: true, force: true });
  }
}

main();
