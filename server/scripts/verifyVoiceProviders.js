#!/usr/bin/env node
/*
 * Live verification for the AgriLink Voice Assistant Google Cloud providers.
 *
 * This script is NOT part of the automated test suite and makes paid Google
 * Cloud Speech-to-Text V2 (Chirp 3) and Text-to-Speech (Chirp 3 HD) calls.
 * Run it manually after configuring server/.env (or ADC) with:
 *
 *   cd server
 *   npm run voice:verify
 *   npm run voice:verify -- --out C:\temp\agrilink-voice-samples
 *
 * It synthesizes one sample per supported language (saved as MP3 files for
 * human listening), then runs explicit-language and auto-detect transcription
 * against each sample. It never reads or prints credentials.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '..', '.env'), quiet: true });

const { createGoogleSttProvider } = require('../services/voice/googleSttProvider');
const { createGoogleTtsProvider } = require('../services/voice/googleTtsProvider');
const { LANGUAGE_DEFINITIONS, SUPPORTED_LANGUAGE_CODES, normalizeLanguageCode } = require('../services/voice/voiceLanguages');

function parseOutputDir() {
  const args = process.argv.slice(2);
  const index = args.indexOf('--out');
  if (index !== -1 && args[index + 1]) return path.resolve(args[index + 1]);
  return path.join(os.tmpdir(), 'agrilink-voice-samples');
}

async function main() {
  const projectId = (process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || '').trim();
  const location = (process.env.GOOGLE_CLOUD_LOCATION || 'asia-southeast1').trim();
  const credentialsPath = (process.env.GOOGLE_APPLICATION_CREDENTIALS || '').trim();

  if (!projectId) {
    console.error('Live voice verification is not configured.');
    console.error('Set GOOGLE_CLOUD_PROJECT (and Google Cloud credentials via GOOGLE_APPLICATION_CREDENTIALS or ADC) in server/.env,');
    console.error('enable the Speech-to-Text and Text-to-Speech APIs, and run this script again.');
    process.exitCode = 1;
    return;
  }

  const outputDir = parseOutputDir();
  fs.mkdirSync(outputDir, { recursive: true });

  console.log('AgriLink Voice live verification');
  console.log(`  Project:  ${projectId}`);
  console.log(`  Location: ${location}`);
  console.log(`  Credentials: ${credentialsPath ? 'service-account key file configured' : 'Application Default Credentials / metadata server'}`);
  console.log(`  STT model: ${process.env.VOICE_STT_MODEL || 'chirp_3'}`);
  console.log(`  Samples:  ${outputDir}`);
  console.log('');

  const sttProvider = createGoogleSttProvider();
  const ttsProvider = createGoogleTtsProvider();

  const results = [];
  for (const code of SUPPORTED_LANGUAGE_CODES) {
    const def = LANGUAGE_DEFINITIONS[code];
    const result = { code, language: def.name, tts: 'FAIL', saved: '', stt: 'FAIL', auto: 'FAIL', notes: [] };
    let audioBuffer = null;

    try {
      const tts = await ttsProvider.synthesize({ text: def.sampleText, language: code });
      audioBuffer = tts.audioBuffer;
      const filePath = path.join(outputDir, `${code}.mp3`);
      fs.writeFileSync(filePath, audioBuffer);
      result.tts = `OK (${audioBuffer.length} bytes, voice ${tts.voice})`;
      result.saved = filePath;
    } catch (err) {
      result.notes.push(`TTS error: ${err && err.code ? err.code : 'unknown'} ${err && err.message ? err.message : ''}`.trim());
    }

    if (audioBuffer && audioBuffer.length > 0) {
      try {
        const explicit = await sttProvider.transcribe({
          audioBuffer: Buffer.from(audioBuffer),
          mimeType: 'audio/mpeg',
          languageHint: code
        });
        const transcript = (explicit.transcript || '').trim();
        if (!transcript) {
          result.notes.push('Explicit-language STT returned an empty transcript.');
        } else {
          result.stt = `OK (${explicit.rawDetectedLanguage || 'no language code'})`;
          if (normalizeLanguageCode(explicit.rawDetectedLanguage) !== code) {
            result.notes.push(`Explicit STT language code was "${explicit.rawDetectedLanguage || ''}", expected ${def.locale} prefix.`);
          }
        }
      } catch (err) {
        result.notes.push(`STT error: ${err && err.code ? err.code : 'unknown'} ${err && err.message ? err.message : ''}`.trim());
      }

      try {
        const auto = await sttProvider.transcribe({
          audioBuffer: Buffer.from(audioBuffer),
          mimeType: 'audio/mpeg',
          languageHint: 'auto'
        });
        const transcript = (auto.transcript || '').trim();
        if (!transcript) {
          result.notes.push('Auto-detect STT returned an empty transcript.');
        } else {
          result.auto = `OK (detected ${auto.rawDetectedLanguage || 'unknown'})`;
          if (normalizeLanguageCode(auto.rawDetectedLanguage) !== code) {
            result.notes.push(`Auto-detect returned "${auto.rawDetectedLanguage || ''}"; synthetic audio can be detected as another supported language. Verify with a real microphone.`);
          }
        }
      } catch (err) {
        result.notes.push(`Auto-detect STT error: ${err && err.code ? err.code : 'unknown'} ${err && err.message ? err.message : ''}`.trim());
      }
    }

    results.push(result);
  }

  let failures = 0;
  for (const r of results) {
    const ok = r.tts.startsWith('OK') && r.stt.startsWith('OK');
    if (!ok) failures += 1;
    console.log(`[${ok ? 'PASS' : 'FAIL'}] ${r.code} (${r.language})`);
    console.log(`  TTS: ${r.tts}`);
    console.log(`  STT explicit: ${r.stt}`);
    console.log(`  STT auto: ${r.auto}`);
    if (r.saved) console.log(`  Audio: ${r.saved}`);
    for (const note of r.notes) console.log(`  Note: ${note}`);
  }

  console.log('');
  console.log('Manual quality checklist (required in addition to the results above):');
  console.log('  1. Listen to every saved MP3 file and confirm pronunciation, script correctness and naturalness.');
  console.log('  2. Open AgriLink AI in a browser over HTTPS (or localhost), select each voice language,');
  console.log('     record real speech (including mixed language such as Telugu-English/Hindi-English),');
  console.log('     confirm the transcript, and confirm spoken playback.');
  console.log('  3. Confirm the chosen GOOGLE_CLOUD_LOCATION supports Chirp 3 STT and Chirp 3 HD TTS;');
  console.log('     if a language fails, try another supported region/voice override and re-run.');
  console.log('');
  console.log(failures === 0
    ? 'All seven languages passed live STT/TTS availability checks (manual audio quality review still required).'
    : `${failures} language(s) failed live availability checks. See notes above.`);

  if (failures > 0) process.exitCode = 1;
}

main().catch((err) => {
  // Never print credentials or raw request objects.
  console.error('Live voice verification failed unexpectedly:', err && err.code ? err.code : (err && err.name) || 'unknown');
  process.exitCode = 1;
});
