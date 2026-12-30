#!/usr/bin/env node
/**
 * FieldSense Mesh Final Video Builder
 *
 * Generates the narration metadata + voiceover script, then assembles the
 * five captured WebM scenes into a single H.264/AAC 1920x1080 MP4.
 *
 * Modes:
 *   --tts
 *     Calls Gemini TTS (gemini-3.1-flash-tts-preview, Charon or Puck voice)
 *     using GEMINI_API_KEY from the environment or .env / .env.local, converts
 *     the 24 kHz LINEAR16 PCM response to WAV, measures it with ffprobe, and
 *     trims/speeds each scene within 0.9x-1.25x plus 0.25s breathing room.
 *     Output: demo/video/fieldsense-preview-tts.mp4
 *
 *   --voiceover <fileOrDir>
 *     Single .wav/.mp3 with the full narration, OR a directory containing
 *     scene01.wav .. scene05.wav (or .mp3). Uses the real voiceover audio and
 *     outputs demo/video/fieldsense-final-submission.mp4.
 *
 * Hard guardrail:
 *   ffprobe inspects the assembled MP4. The build fails with a non-zero exit
 *   code if audio or video is missing, or if duration exceeds 118.0 seconds.
 *
 * Usage:
 *   node scripts/build-final-video.mjs --tts [--voice Charon|Puck]
 *   node scripts/build-final-video.mjs --voiceover path/to/narration.wav
 *   node scripts/build-final-video.mjs --voiceover path/to/scene-audio-dir/
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const DEMO_DIR = join(ROOT_DIR, 'demo');
const VIDEO_DIR = join(DEMO_DIR, 'video');
const SCENES_DIR = join(VIDEO_DIR, 'scenes');
const TTS_AUDIO_DIR = join(VIDEO_DIR, 'audio', 'tts');
const TTS_CACHE_PATH = join(TTS_AUDIO_DIR, 'cache.json');
const TMP_DIR = join(VIDEO_DIR, '.build-tmp');
const NARRATION_JSON_PATH = join(VIDEO_DIR, 'narration-scenes.json');
const SCRIPT_MD_PATH = join(VIDEO_DIR, 'VOICEOVER_SCRIPT.md');
const TTS_OUTPUT_PATH = join(VIDEO_DIR, 'fieldsense-preview-tts.mp4');
const HUMAN_OUTPUT_PATH = join(VIDEO_DIR, 'fieldsense-final-submission.mp4');

const HARD_MAX_SECONDS = 118.0;
const TARGET_SPOKEN_SECONDS = 105;
const BREATHING_ROOM_SECONDS = 0.25;
const MIN_SPEED = 0.9;
const MAX_SPEED = 1.25;
const OUTPUT_FPS = 25;
const OUTPUT_WIDTH = 1920;
const OUTPUT_HEIGHT = 1080;
const AUDIO_RATE = 48000;

const TTS_MODEL = 'gemini-3.1-flash-tts-preview';
const TTS_VOICES = ['Charon', 'Puck'];
const GEMINI_TTS_ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${TTS_MODEL}:generateContent`;

const NARRATION = [
  {
    id: 'scene01',
    file: 'scene01_intro.webm',
    title: 'Architecture: local ONNX and four HTTPS origins',
    narration:
      'Four static HTTPS origins. One browser. This 8.8 MB MobileNetV2 ONNX model runs leaf diagnosis locally in about 22 milliseconds warm, uploads zero image bytes, and needs no backend or cloud GPU.'
  },
  {
    id: 'scene02',
    file: 'scene02_onnx_and_mesh.webm',
    title: 'Local diagnosis and the four-origin mesh',
    narration:
      'A grower picks an Apple leaf and runs diagnosis. The local ONNX model returns Cedar Apple Rust at 100 percent confidence in about 50 milliseconds, with zero bytes uploaded. The four-origin demo then fetches an organic 7.5-liter plan, 3 co-op packs at 1,440 rupees, and grid AA-12 advisories over live HTTPS.'
  },
  {
    id: 'scene03',
    file: 'scene03_pii_and_write_consent.webm',
    title: 'PII rejection and consented writes',
    narration:
      'The privacy guard rejects a signal carrying a phone number and GPS coordinates, and the ledger marks the row blocked. After explicit consent, real popups let the co-op reserve stock and the outbreak peer record an anonymous signal.'
  },
  {
    id: 'scene04',
    file: 'scene04_viral_and_live_ai.webm',
    title: 'Viral guidance and the live agent panel',
    narration:
      'Tomato Mosaic Virus returns a zero-liter organic plan and no spray required, so no co-op hold is requested. In the live agent panel, one plain prompt reaches Gemini and all three peer origins after three approved consents. The trace logs every HTTPS hop, with each peer call running on its own origin. The co-op confirms 40 packs in stock and 1,440 rupees total. The trace ends on the independent Agronomy peer, and no image bytes leave the browser.'
  },
  {
    id: 'scene05',
    file: 'scene05_community_and_outro.webm',
    title: 'Community quickstart and scorecard',
    narration:
      'Wrapping local vision, audio, or tabular models takes about 15 lines and exposes them as standard website actions. The result: 22 out of 22 conformance checks pass across 4 live origins, the official runtime stays untouched, and zero image bytes are uploaded.'
  }
];

// Copywriting guardrails: direct, hype-free narration with no em dashes.
const BANNED_NARRATION_PATTERNS = [
  { label: 'em dash', pattern: /\u2014/ },
  { label: 'en dash', pattern: /\u2013/ },
  { label: 'generic AI buzzword', pattern: /\b(?:revolutionary|game[- ]chang\w*|cutting[- ]edge|seamless\w*|supercharg\w*|unlock\w*|leverag\w*|empower\w*|paradigm\w*|next[- ]gen\w*|world[- ]class|effortless\w*|disrupt\w*|transformative)\b/i }
];

let secretForRedaction = '';

function redactSecret(text, secret = secretForRedaction) {
  let value = String(text ?? '');
  if (secret) value = value.split(secret).join('[redacted]');
  return value;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const round = (value, digits = 3) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};
const toPosix = value => String(value).replace(/\\/g, '/');

// ============================================================
// Key-safe environment loading
// ============================================================

/**
 * Fill missing environment variables from a .env file without logging values.
 * Existing environment variables always take precedence.
 */
function loadDotEnv(filePath) {
  if (!existsSync(filePath)) return;
  let content;
  try {
    content = readFileSync(filePath, 'utf8');
  } catch {
    return;
  }
  if (content.charCodeAt(0) === 0xfeff) content = content.slice(1);
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    const key = match[1];
    const rawValue = match[2].trim();
    let value = '';
    if (rawValue.startsWith('"')) {
      let closed = false;
      for (let i = 1; i < rawValue.length; i++) {
        const ch = rawValue[i];
        if (ch === '\\' && i + 1 < rawValue.length) {
          const next = rawValue[++i];
          if (next === 'n') value += '\n';
          else if (next === 'r') value += '\r';
          else if (next === 't') value += '\t';
          else value += next;
        } else if (ch === '"') {
          closed = true;
          break;
        } else {
          value += ch;
        }
      }
      if (!closed) continue;
    } else if (rawValue.startsWith("'")) {
      const end = rawValue.indexOf("'", 1);
      if (end === -1) continue;
      value = rawValue.slice(1, end);
    } else {
      const comment = rawValue.search(/\s#/);
      value = (comment === -1 ? rawValue : rawValue.slice(0, comment)).trim();
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

// ============================================================
// CLI
// ============================================================

function printUsage() {
  console.log(`
FieldSense Mesh final video builder

Usage:
  node scripts/build-final-video.mjs --tts [--voice Charon|Puck]
  node scripts/build-final-video.mjs --voiceover <fileOrDir>

Modes:
  --tts                 Generate narration with ${TTS_MODEL}
                        (uses GEMINI_API_KEY from env or .env/.env.local)
                        and assemble demo/video/fieldsense-preview-tts.mp4
  --voiceover <path>    Use a single .wav/.mp3 file, or a directory with
                        scene01..scene05 .wav/.mp3 files, and assemble
                        demo/video/fieldsense-final-submission.mp4

Options:
  --voice <name>        TTS voice: ${TTS_VOICES.join(' or ')} (default: Charon)
  --help                Show this help

Guardrail:
  The assembled MP4 must contain video and audio streams and stay at or below
  ${HARD_MAX_SECONDS.toFixed(1)} seconds, or the build exits non-zero.
`);
}

function parseArgs(argv) {
  const options = { help: false, mode: null, voiceover: null, voice: 'Charon' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
      return options;
    } else if (arg === '--tts') {
      if (options.mode && options.mode !== 'tts') {
        throw new Error('Choose one mode: either --tts or --voiceover <fileOrDir>');
      }
      options.mode = 'tts';
    } else if (arg === '--voiceover') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) throw new Error('--voiceover requires a .wav/.mp3 file or a directory path');
      if (options.mode && options.mode !== 'voiceover') {
        throw new Error('Choose one mode: either --tts or --voiceover <fileOrDir>');
      }
      options.mode = 'voiceover';
      options.voiceover = argv[++i];
    } else if (arg.startsWith('--voiceover=')) {
      const value = arg.slice('--voiceover='.length);
      if (!value) throw new Error('--voiceover requires a .wav/.mp3 file or a directory path');
      if (options.mode && options.mode !== 'voiceover') {
        throw new Error('Choose one mode: either --tts or --voiceover <fileOrDir>');
      }
      options.mode = 'voiceover';
      options.voiceover = value;
    } else if (arg === '--voice') {
      const value = argv[++i];
      if (!value) throw new Error('--voice requires a voice name (Charon or Puck)');
      options.voice = normalizeVoice(value);
    } else if (arg.startsWith('--voice=')) {
      options.voice = normalizeVoice(arg.slice('--voice='.length));
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!options.mode) {
    throw new Error('Missing mode. Use --tts or --voiceover <fileOrDir>. Run with --help for details.');
  }
  return options;
}

function normalizeVoice(value) {
  const match = TTS_VOICES.find(voice => voice.toLowerCase() === String(value).trim().toLowerCase());
  if (!match) throw new Error(`Unsupported TTS voice "${value}" (expected ${TTS_VOICES.join(' or ')})`);
  return match;
}

// ============================================================
// Validation & narration docs
// ============================================================

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function countWords(text) {
  return String(text).trim().split(/\s+/).filter(Boolean).length;
}

function validateNarration() {
  assert(NARRATION.length === 5, `Expected 5 narration scenes, found ${NARRATION.length}`);
  for (const scene of NARRATION) {
    assert(scene.narration && scene.narration.length > 20, `${scene.id}: narration text is missing`);
    for (const { label, pattern } of BANNED_NARRATION_PATTERNS) {
      assert(!pattern.test(scene.narration), `${scene.id}: narration contains a banned ${label}`);
    }
  }
}

function formatClock(seconds) {
  const whole = Math.max(0, Math.round(seconds));
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Build the narration snapshot used by narration-scenes.json and
 * VOICEOVER_SCRIPT.md. Final durations default to the captured clip lengths
 * until audio has been measured and the video assembled.
 */
function buildNarrationSnapshot(clips, details = {}) {
  const finalDurations = details.finalDurations || NARRATION.map(scene => clips[scene.id].duration);
  let cursor = 0;
  const scenes = NARRATION.map((scene, index) => {
    const clipDuration = clips[scene.id].duration;
    const finalDuration = finalDurations[index] ?? clipDuration;
    const start = cursor;
    const end = cursor + finalDuration;
    cursor = end;
    const audioDuration = details.audioDurations?.[index];
    const speedFactor = details.speedFactors?.[index];
    return {
      id: scene.id,
      title: scene.title,
      clip: `demo/video/scenes/${scene.file}`,
      clipDurationSeconds: round(clipDuration),
      audioDurationSeconds: Number.isFinite(audioDuration) ? round(audioDuration) : null,
      speedFactor: Number.isFinite(speedFactor) ? round(speedFactor, 4) : null,
      finalDurationSeconds: round(finalDuration),
      startSeconds: round(start),
      endSeconds: round(end),
      wordCount: countWords(scene.narration),
      narration: scene.narration
    };
  });
  return { scenes, totalSeconds: cursor };
}

function writeNarrationDocs({ clips, details = {}, mode = 'capture-plan', outputFile = null }) {
  mkdirSync(VIDEO_DIR, { recursive: true });
  const snapshot = buildNarrationSnapshot(clips, details);
  const totalWords = snapshot.scenes.reduce((sum, scene) => sum + scene.wordCount, 0);
  const metadata = {
    generatedAt: new Date().toISOString(),
    mode,
    outputFile: outputFile ? toPosix(relative(ROOT_DIR, outputFile)) : null,
    targetSpokenSeconds: TARGET_SPOKEN_SECONDS,
    hardMaxSeconds: HARD_MAX_SECONDS,
    breathingRoomSeconds: BREATHING_ROOM_SECONDS,
    speedRange: [MIN_SPEED, MAX_SPEED],
    totalWords,
    totalSeconds: round(snapshot.totalSeconds),
    scenes: snapshot.scenes
  };
  writeFileSync(NARRATION_JSON_PATH, `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');

  const lines = [];
  lines.push('# FieldSense Mesh Video Voiceover Script');
  lines.push('');
  lines.push('Direct, factual voiceover for the 1080p FieldSense Mesh demo.');
  lines.push('');
  lines.push(`- Mode: ${mode}`);
  lines.push(`- Target spoken runtime: ${TARGET_SPOKEN_SECONDS} seconds`);
  lines.push(`- Hard maximum runtime: ${HARD_MAX_SECONDS.toFixed(1)} seconds`);
  lines.push(`- Timeline length: ${formatClock(snapshot.totalSeconds)} (${snapshot.totalSeconds.toFixed(2)} seconds)`);
  lines.push(`- Total narration: ${totalWords} words`);
  if (outputFile) lines.push(`- Output video: ${toPosix(relative(ROOT_DIR, outputFile))}`);
  lines.push('');
  for (let i = 0; i < snapshot.scenes.length; i++) {
    const scene = snapshot.scenes[i];
    const startClock = formatClock(scene.startSeconds);
    const endClock = formatClock(scene.endSeconds);
    lines.push(`## Scene ${i + 1}: ${scene.title}`);
    lines.push('');
    lines.push(`Timeline: ${startClock} to ${endClock} | Clip: ${toPosix(scene.clip)} (${scene.clipDurationSeconds.toFixed(2)}s) | Words: ${scene.wordCount}`);
    lines.push('');
    lines.push('Narration:');
    lines.push('');
    lines.push(`> ${scene.narration}`);
    lines.push('');
  }
  lines.push('## Delivery Notes');
  lines.push('');
  lines.push('- Speak at a steady, conversational pace. Pause briefly at sentence boundaries.');
  lines.push('- Scene 4 contains the product name Gemini and three partner consent approvals. Keep those words clear.');
  lines.push('- Record the human voiceover as one continuous file, or as scene01 through scene05 files in one directory.');
  lines.push('- The final MP4 must stay at or below 118.0 seconds and include both video and audio streams.');
  lines.push('');
  writeFileSync(SCRIPT_MD_PATH, lines.join('\n'), 'utf8');
  return metadata;
}

// ============================================================
// FFmpeg / FFprobe helpers
// ============================================================

function runCommand(command, args, { maxBuffer = 128 * 1024 * 1024 } = {}) {
  const res = spawnSync(command, args, { encoding: 'utf8', maxBuffer });
  if (res.error) throw new Error(`${command} failed to start: ${res.error.message}`);
  if (res.status !== 0) {
    const tail = String(res.stderr || '').trim().split(/\r?\n/).slice(-10).join('\n');
    throw new Error(`${command} exited with code ${res.status}:\n${tail}`);
  }
  return res;
}

function probeMedia(file) {
  const res = spawnSync(
    'ffprobe',
    [
      '-v', 'error',
      '-show_entries', 'format=duration,size:stream=codec_type,codec_name,width,height,r_frame_rate,sample_rate,channels',
      '-of', 'json',
      file
    ],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }
  );
  if (res.error) throw new Error(`ffprobe failed to start: ${res.error.message}`);
  if (res.status !== 0) {
    throw new Error(`ffprobe exited with code ${res.status} for ${file}: ${String(res.stderr || '').trim()}`);
  }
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
    streams: parsed.streams || []
  };
}

function probeAudioDuration(file) {
  const media = probeMedia(file);
  const audio = media.streams.find(stream => stream.codec_type === 'audio');
  assert(audio, `No audio stream found in ${file}`);
  assert(media.duration > 0.2, `Audio file is empty or too short (${media.duration.toFixed(2)}s): ${file}`);
  return media.duration;
}

function probeSceneClips() {
  const clips = {};
  for (const scene of NARRATION) {
    const path = join(SCENES_DIR, scene.file);
    if (!existsSync(path)) {
      throw new Error(`Missing captured scene clip: ${toPosix(relative(ROOT_DIR, path))}. Run "npm run video:capture" first.`);
    }
    const media = probeMedia(path);
    const video = media.streams.find(stream => stream.codec_type === 'video');
    assert(video, `No video stream found in ${toPosix(relative(ROOT_DIR, path))}`);
    assert(media.duration > 1, `Scene clip is unexpectedly short (${media.duration.toFixed(2)}s): ${path}`);
    clips[scene.id] = { path, duration: media.duration, width: video.width, height: video.height };
  }
  return clips;
}

function buildPerSceneFilter(clips, audioDurations) {
  const n = NARRATION.length;
  const desiredDurations = audioDurations.map(duration => duration + BREATHING_ROOM_SECONDS);
  const speedFactors = NARRATION.map((scene, index) =>
    clamp(clips[scene.id].duration / desiredDurations[index], MIN_SPEED, MAX_SPEED)
  );
  const filters = [];
  const inputs = [];
  for (let i = 0; i < n; i++) {
    const scene = NARRATION[i];
    const clipDuration = clips[scene.id].duration.toFixed(4);
    const desired = desiredDurations[i].toFixed(4);
    const speed = speedFactors[i].toFixed(6);
    const videoInput = i * 2;
    const audioInput = i * 2 + 1;
    inputs.push('-i', clips[scene.id].path);
    filters.push(
      `[${videoInput}:v]trim=duration=${clipDuration},setpts=(PTS-STARTPTS)/${speed},` +
      `tpad=stop_mode=clone:stop_duration=90,trim=duration=${desired},setpts=PTS-STARTPTS,` +
      `fps=${OUTPUT_FPS},scale=${OUTPUT_WIDTH}:${OUTPUT_HEIGHT}:flags=lanczos,setsar=1,format=yuv420p[v${i}]`
    );
    filters.push(
      `[${audioInput}:a]aresample=${AUDIO_RATE},` +
      `aformat=sample_fmts=fltp:sample_rates=${AUDIO_RATE}:channel_layouts=stereo,` +
      `apad=whole_dur=${desired},atrim=duration=${desired},asetpts=PTS-STARTPTS[a${i}]`
    );
  }
  const concatInputs = [];
  for (let i = 0; i < n; i++) concatInputs.push(`[v${i}][a${i}]`);
  filters.push(`${concatInputs.join('')}concat=n=${n}:v=1:a=1[vout][aout]`);
  return {
    desiredDurations,
    speedFactors,
    filterComplex: filters.join(';'),
    inputPrefixArgs: inputs
  };
}

function encodeOutput({ inputPrefixArgs, filterComplex, outputPath, label }) {
  const tmpOutputPath = `${outputPath}.tmp.mp4`;
  rmSync(tmpOutputPath, { force: true });
  const args = [
    '-y', '-hide_banner', '-loglevel', 'error',
    ...inputPrefixArgs,
    '-filter_complex', filterComplex,
    '-map', '[vout]', '-map', '[aout]',
    '-c:v', 'libx264', '-preset', 'fast', '-crf', '18',
    '-pix_fmt', 'yuv420p', '-r', String(OUTPUT_FPS), '-g', String(OUTPUT_FPS * 2),
    '-c:a', 'aac', '-b:a', '192k', '-ar', String(AUDIO_RATE), '-ac', '2',
    '-movflags', '+faststart',
    tmpOutputPath
  ];
  console.log(`  … encoding H.264/AAC 1920x1080@${OUTPUT_FPS} (${label})`);
  runCommand('ffmpeg', args);
  rmSync(outputPath, { force: true });
  renameSync(tmpOutputPath, outputPath);
}

function verifyGuardrail(outputPath) {
  const media = probeMedia(outputPath);
  const video = media.streams.find(stream => stream.codec_type === 'video');
  const audio = media.streams.find(stream => stream.codec_type === 'audio');
  const problems = [];
  if (!video) problems.push('video stream missing');
  if (!audio) problems.push('audio stream missing');
  if (!Number.isFinite(media.duration) || media.duration <= 0) {
    problems.push(`invalid duration (${media.duration})`);
  } else if (media.duration > HARD_MAX_SECONDS) {
    problems.push(`duration ${media.duration.toFixed(2)}s exceeds hard cap ${HARD_MAX_SECONDS.toFixed(1)}s`);
  }
  if (problems.length > 0) {
    rmSync(outputPath, { force: true });
    throw new Error(`Guardrail failed: ${problems.join('; ')}`);
  }
  const [num, den] = String(video.r_frame_rate || '0/1').split('/').map(Number);
  const fps = den > 0 ? num / den : 0;
  console.log(
    `  ✓ guardrail PASS: ${media.duration.toFixed(2)}s <= ${HARD_MAX_SECONDS.toFixed(1)}s | ` +
    `video ${video.codec_name} ${video.width}x${video.height} @ ${fps.toFixed(2)} fps | ` +
    `audio ${audio.codec_name} ${audio.sample_rate}Hz ${audio.channels}ch | ` +
    `${(statSync(outputPath).size / (1024 * 1024)).toFixed(2)} MB`
  );
  return {
    duration: media.duration,
    video: { codec: video.codec_name, width: video.width, height: video.height, fps },
    audio: { codec: audio.codec_name, sampleRate: audio.sample_rate, channels: audio.channels },
    sizeBytes: statSync(outputPath).size
  };
}

function printSummary({ title, outputPath, guard, clips, desiredDurations, audioDurations, speedFactors }) {
  console.log('\n' + '='.repeat(64));
  console.log(`✅ ${title}`);
  console.log(`   File:     ${toPosix(relative(ROOT_DIR, outputPath))}`);
  console.log(`   Duration: ${guard.duration.toFixed(2)}s (hard cap ${HARD_MAX_SECONDS.toFixed(1)}s)`);
  console.log(`   Size:     ${(guard.sizeBytes / (1024 * 1024)).toFixed(2)} MB`);
  console.log('   Timeline:');
  NARRATION.forEach((scene, index) => {
    const audio = audioDurations ? `${audioDurations[index].toFixed(2)}s audio | ` : '';
    const speed = speedFactors ? `${speedFactors[index].toFixed(2)}x | ` : '';
    console.log(
      `     ${scene.id}  ${audio}${speed}${desiredDurations[index].toFixed(2)}s video ` +
      `(source ${clips[scene.id].duration.toFixed(2)}s)`
    );
  });
  console.log('='.repeat(64) + '\n');
}

// ============================================================
// Mode A: Gemini TTS
// ============================================================

async function requestTtsAudio(scene, voice, apiKey) {
  const body = {
    contents: [{ role: 'user', parts: [{ text: scene.narration }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: voice }
        }
      }
    }
  };

  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(GEMINI_TTS_ENDPOINT, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify(body)
      });
      const raw = await res.text();
      if (!res.ok) {
        let detail = raw;
        try {
          const parsed = JSON.parse(raw);
          detail = parsed?.error?.message || raw;
        } catch {
          // Keep raw response text.
        }
        const error = new Error(
          `HTTP ${res.status}: ${redactSecret(String(detail).slice(0, 500), apiKey)}`
        );
        error.retryable = res.status === 429 || res.status >= 500;
        throw error;
      }
      let json;
      try {
        json = JSON.parse(raw);
      } catch (err) {
        throw new Error(`Invalid JSON from TTS endpoint: ${redactSecret(err.message, apiKey)}`);
      }
      const candidate = json.candidates?.[0];
      const parts = candidate?.content?.parts || [];
      const chunks = [];
      for (const part of parts) {
        const inline = part?.inlineData || part?.inline_data;
        if (inline?.data) {
          chunks.push({
            data: inline.data,
            mimeType: inline.mimeType || inline.mime_type || ''
          });
        }
      }
      if (!chunks.length) {
        const finish = candidate?.finishReason || 'none';
        const block = json.promptFeedback?.blockReason
          ? `, blockReason=${json.promptFeedback.blockReason}`
          : '';
        throw new Error(`TTS response for ${scene.id} had no audio (finishReason=${finish}${block})`);
      }
      const pcm = Buffer.concat(chunks.map(chunk => Buffer.from(chunk.data, 'base64')));
      const mimeType = chunks[0].mimeType || '';
      return { pcm, mimeType };
    } catch (err) {
      lastError = err;
      const retryable = err?.retryable === true || err?.name === 'TypeError' || /fetch failed/i.test(String(err?.message));
      if (attempt < 3 && retryable) {
        console.warn(`  … TTS request for ${scene.id} failed on attempt ${attempt}, retrying`);
        await sleep(1500 * attempt);
        continue;
      }
      break;
    }
  }
  throw new Error(`Gemini TTS failed for ${scene.id}: ${lastError?.message || 'unknown error'}`);
}

function convertPcmToWav({ pcm, mimeType, wavPath, pcmPath }) {
  let sampleRate = 24000;
  const rateMatch = String(mimeType || '').match(/rate=(\d+)/i);
  if (rateMatch) sampleRate = Number.parseInt(rateMatch[1], 10) || 24000;

  // Some responses may already include a RIFF/WAVE header; otherwise raw LINEAR16.
  if (pcm.length > 12 && pcm.subarray(0, 4).toString('ascii') === 'RIFF') {
    writeFileSync(wavPath, pcm);
    return sampleRate;
  }
  writeFileSync(pcmPath, pcm);
  runCommand('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 's16le',
    '-ar', String(sampleRate),
    '-ac', '1',
    '-i', pcmPath,
    '-c:a', 'pcm_s16le',
    wavPath
  ]);
  rmSync(pcmPath, { force: true });
  return sampleRate;
}

function readTtsCache() {
  if (!existsSync(TTS_CACHE_PATH)) return {};
  try {
    const parsed = JSON.parse(readFileSync(TTS_CACHE_PATH, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function ttsCacheHash(scene, voice) {
  return createHash('sha256')
    .update(`${TTS_MODEL}\n${voice}\n${scene.narration}`)
    .digest('hex');
}

function writeTtsCache(cache) {
  writeFileSync(TTS_CACHE_PATH, `${JSON.stringify(cache, null, 2)}\n`, 'utf8');
}

async function generateTtsAudio({ voice, apiKey }) {
  mkdirSync(TTS_AUDIO_DIR, { recursive: true });
  mkdirSync(TMP_DIR, { recursive: true });
  const cache = readTtsCache();
  const audioFiles = [];
  const audioDurations = [];
  for (const scene of NARRATION) {
    const wavPath = join(TTS_AUDIO_DIR, `${scene.id}.wav`);
    const pcmPath = join(TMP_DIR, `${scene.id}.pcm`);
    const hash = ttsCacheHash(scene, voice);
    const cached = cache[scene.id];
    if (cached?.hash === hash && existsSync(wavPath)) {
      try {
        const duration = probeAudioDuration(wavPath);
        audioFiles.push(wavPath);
        audioDurations.push(duration);
        console.log(`  ✓ TTS cache hit for ${scene.id}: ${duration.toFixed(2)}s (narration + voice unchanged)`);
        continue;
      } catch {
        // Corrupt or empty cached clip; regenerate below.
      }
    }
    console.log(`  … generating TTS for ${scene.id} (${voice}, ${countWords(scene.narration)} words)`);
    const { pcm, mimeType } = await requestTtsAudio(scene, voice, apiKey);
    assert(pcm.length > 1000, `TTS audio for ${scene.id} is unexpectedly small (${pcm.length} bytes)`);
    const sampleRate = convertPcmToWav({ pcm, mimeType, wavPath, pcmPath });
    const duration = probeAudioDuration(wavPath);
    cache[scene.id] = {
      hash,
      model: TTS_MODEL,
      voice,
      durationSeconds: round(duration),
      sampleRate,
      generatedAt: new Date().toISOString()
    };
    writeTtsCache(cache);
    audioFiles.push(wavPath);
    audioDurations.push(duration);
    console.log(`    ✓ ${scene.id}.wav ${duration.toFixed(2)}s @ ${sampleRate} Hz (${(statSync(wavPath).size / 1024).toFixed(0)} KB)`);
  }
  return { audioFiles, audioDurations };
}

async function runTtsBuild({ clips, voice, apiKey }) {
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not set. Add it to .env or .env.local, or the environment, then rerun "npm run video:build:tts". ' +
      'For a human voiceover use: npm run video:build:human -- <fileOrDir>'
    );
  }
  const modeLabel = `tts (${TTS_MODEL}, voice ${voice})`;
  // Always write an initial plan so the docs exist even if TTS fails.
  writeNarrationDocs({ clips, mode: modeLabel });

  mkdirSync(VIDEO_DIR, { recursive: true });
  mkdirSync(TMP_DIR, { recursive: true });
  console.log(`\n🎙  Generating narration with ${TTS_MODEL} (voice: ${voice})`);

  let audioFiles;
  let audioDurations;
  try {
    ({ audioFiles, audioDurations } = await generateTtsAudio({ voice, apiKey }));
  } catch (err) {
    throw new Error(redactSecret(err?.message || err, apiKey));
  }

  const plan = buildPerSceneFilter(clips, audioDurations);
  const inputPrefixArgs = [];
  NARRATION.forEach((scene, index) => {
    inputPrefixArgs.push('-i', clips[scene.id].path, '-i', audioFiles[index]);
  });
  const totalDesired = plan.desiredDurations.reduce((sum, value) => sum + value, 0);
  console.log(`  … narration total ${audioDurations.reduce((a, b) => a + b, 0).toFixed(2)}s + breathing room -> ${totalDesired.toFixed(2)}s target`);

  encodeOutput({
    inputPrefixArgs,
    filterComplex: plan.filterComplex,
    outputPath: TTS_OUTPUT_PATH,
    label: 'TTS preview'
  });
  const guard = verifyGuardrail(TTS_OUTPUT_PATH);

  writeNarrationDocs({
    clips,
    mode: modeLabel,
    outputFile: TTS_OUTPUT_PATH,
    details: {
      audioDurations,
      speedFactors: plan.speedFactors,
      finalDurations: plan.desiredDurations
    }
  });
  printSummary({
    title: 'TTS preview video built',
    outputPath: TTS_OUTPUT_PATH,
    guard,
    clips,
    desiredDurations: plan.desiredDurations,
    audioDurations,
    speedFactors: plan.speedFactors
  });
}

// ============================================================
// Mode B: Human voiceover
// ============================================================

function resolveVoiceoverInput(rawPath) {
  const target = resolve(process.cwd(), rawPath);
  if (!existsSync(target)) throw new Error(`Voiceover path not found: ${rawPath}`);
  const stats = statSync(target);

  if (stats.isDirectory()) {
    const files = [];
    for (const scene of NARRATION) {
      const candidates = [
        join(target, `${scene.id}.wav`),
        join(target, `${scene.id}.mp3`)
      ];
      const found = candidates.find(candidate => existsSync(candidate) && statSync(candidate).isFile());
      if (!found) {
        throw new Error(
          `Voiceover directory is missing ${scene.id}.wav (or ${scene.id}.mp3): ${toPosix(relative(ROOT_DIR, target))}`
        );
      }
      files.push(found);
    }
    return { kind: 'directory', dir: target, files };
  }

  const ext = extname(target).toLowerCase();
  if (!['.wav', '.mp3'].includes(ext)) {
    throw new Error(`Voiceover file must be .wav or .mp3, got: ${basename(target)}`);
  }
  return { kind: 'file', file: target };
}

function assembleSingleFileVoiceover({ clips, audioFile, audioDuration, outputPath }) {
  const n = NARRATION.length;
  const targetTotal = audioDuration + BREATHING_ROOM_SECONDS;
  const sumClipDurations = NARRATION.reduce((sum, scene) => sum + clips[scene.id].duration, 0);
  const speed = clamp(sumClipDurations / targetTotal, MIN_SPEED, MAX_SPEED);

  // Distribute the target duration proportionally to each scene clip.
  const desiredDurations = NARRATION.map(scene =>
    targetTotal * (clips[scene.id].duration / sumClipDurations)
  );
  const roundedSum = desiredDurations.reduce((sum, value) => sum + value, 0);
  desiredDurations[n - 1] += targetTotal - roundedSum;

  const filters = [];
  const inputPrefixArgs = [];
  for (let i = 0; i < n; i++) {
    const scene = NARRATION[i];
    const clipDuration = clips[scene.id].duration.toFixed(4);
    const desired = desiredDurations[i].toFixed(4);
    inputPrefixArgs.push('-i', clips[scene.id].path);
    filters.push(
      `[${i}:v]trim=duration=${clipDuration},setpts=(PTS-STARTPTS)/${speed.toFixed(6)},` +
      `tpad=stop_mode=clone:stop_duration=90,trim=duration=${desired},setpts=PTS-STARTPTS,` +
      `fps=${OUTPUT_FPS},scale=${OUTPUT_WIDTH}:${OUTPUT_HEIGHT}:flags=lanczos,setsar=1,format=yuv420p[v${i}]`
    );
  }
  inputPrefixArgs.push('-i', audioFile);
  const videoInputs = NARRATION.map((_, index) => `[v${index}]`).join('');
  filters.push(`${videoInputs}concat=n=${n}:v=1:a=0[vout]`);
  const target = targetTotal.toFixed(4);
  filters.push(
    `[${n}:a]aresample=${AUDIO_RATE},` +
    `aformat=sample_fmts=fltp:sample_rates=${AUDIO_RATE}:channel_layouts=stereo,` +
    `apad=whole_dur=${target},atrim=duration=${target},asetpts=PTS-STARTPTS[aout]`
  );

  encodeOutput({
    inputPrefixArgs,
    filterComplex: filters.join(';'),
    outputPath,
    label: 'single-file voiceover'
  });

  return {
    desiredDurations,
    audioDurations: null,
    speedFactors: NARRATION.map(() => speed),
    totalAudioDuration: audioDuration,
    filterComplex: filters.join(';'),
    inputPrefixArgs
  };
}

function runHumanBuild({ clips, voiceoverArg }) {
  const voiceover = resolveVoiceoverInput(voiceoverArg);
  const displayPath = voiceover.kind === 'directory'
    ? `${toPosix(relative(ROOT_DIR, voiceover.dir))}/(scene01..scene05 audio)`
    : toPosix(relative(ROOT_DIR, voiceover.file));
  const modeLabel = voiceover.kind === 'directory'
    ? `voiceover directory (${displayPath})`
    : `voiceover single file (${displayPath})`;

  writeNarrationDocs({ clips, mode: modeLabel });

  let desiredDurations;
  let audioDurations = null;
  let speedFactors = null;

  if (voiceover.kind === 'file') {
    const audioDuration = probeAudioDuration(voiceover.file);
    console.log(`\n🎙  Using single voiceover file: ${displayPath} (${audioDuration.toFixed(2)}s)`);
    const result = assembleSingleFileVoiceover({
      clips,
      audioFile: voiceover.file,
      audioDuration,
      outputPath: HUMAN_OUTPUT_PATH
    });
    desiredDurations = result.desiredDurations;
    speedFactors = result.speedFactors;
    console.log(`  … uniform clip speed ${speedFactors[0].toFixed(3)}x, target ${result.desiredDurations.reduce((a, b) => a + b, 0).toFixed(2)}s`);
  } else {
    audioDurations = voiceover.files.map(file => probeAudioDuration(file));
    NARRATION.forEach((scene, index) => {
      console.log(`  • ${scene.id}: ${toPosix(relative(ROOT_DIR, voiceover.files[index]))} (${audioDurations[index].toFixed(2)}s)`);
    });
    const plan = buildPerSceneFilter(clips, audioDurations);
    desiredDurations = plan.desiredDurations;
    speedFactors = plan.speedFactors;
    const inputPrefixArgs = [];
    NARRATION.forEach((scene, index) => {
      inputPrefixArgs.push('-i', clips[scene.id].path, '-i', voiceover.files[index]);
    });
    encodeOutput({
      inputPrefixArgs,
      filterComplex: plan.filterComplex,
      outputPath: HUMAN_OUTPUT_PATH,
      label: 'per-scene voiceover'
    });
  }

  const guard = verifyGuardrail(HUMAN_OUTPUT_PATH);
  writeNarrationDocs({
    clips,
    mode: modeLabel,
    outputFile: HUMAN_OUTPUT_PATH,
    details: {
      audioDurations: audioDurations || undefined,
      speedFactors,
      finalDurations: desiredDurations
    }
  });
  printSummary({
    title: 'Final submission video built',
    outputPath: HUMAN_OUTPUT_PATH,
    guard,
    clips,
    desiredDurations,
    audioDurations,
    speedFactors
  });
}

// ============================================================
// Main
// ============================================================

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printUsage();
    return;
  }
  loadDotEnv(join(ROOT_DIR, '.env'));
  loadDotEnv(join(ROOT_DIR, '.env.local'));
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  secretForRedaction = apiKey;

  validateNarration();
  mkdirSync(VIDEO_DIR, { recursive: true });
  mkdirSync(TMP_DIR, { recursive: true });

  try {
    const clips = probeSceneClips();
    const totalClips = NARRATION.reduce((sum, scene) => sum + clips[scene.id].duration, 0);
    console.log('='.repeat(64));
    console.log('FieldSense Mesh Final Video Builder');
    console.log('='.repeat(64));
    console.log(`Mode:   ${options.mode}${options.mode === 'tts' ? ` (voice ${options.voice})` : ''}`);
    console.log(`Clips:  ${NARRATION.length} scenes, ${totalClips.toFixed(2)}s total`);
    NARRATION.forEach(scene => {
      console.log(`  ${scene.id}: ${clips[scene.id].duration.toFixed(2)}s (${scene.file})`);
    });
    console.log('='.repeat(64));

    if (options.mode === 'tts') {
      await runTtsBuild({ clips, voice: options.voice, apiKey });
    } else {
      runHumanBuild({ clips, voiceoverArg: options.voiceover });
    }
  } finally {
    rmSync(TMP_DIR, { recursive: true, force: true });
  }
}

main().catch(err => {
  const message = redactSecret(err?.message || err);
  console.error(`\n❌ Video build failed: ${message}`);
  process.exit(1);
});
