// Dolo45 Clips — original MP4 clip factory.
// Generates an ORIGINAL Legendary Legacy vertical MP4 (agent poster +
// animated title card built from public metadata: streamer name,
// game, category, score) with ffmpeg. It never downloads, copies or
// re-uploads a streamer's footage — the MP4 promotes the credited
// original clip link. Needs ffmpeg on the host (FFMPEG_PATH); when
// ffmpeg is missing it reports blocked honestly instead of faking.
'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

function ffmpegPath(cfg) {
  return (cfg && cfg.ffmpegPath) || process.env.FFMPEG_PATH || 'ffmpeg';
}

function escText(s) {
  return String(s || '').replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'")
    .replace(/%/g, '\\%').slice(0, 60);
}

// generatePromoMp4({cfg, agent, streamer, clip, category, score, outFile})
// -> {ok, file, bytes} or {ok:false, blocker}
function generatePromoMp4(opts) {
  const { cfg, agent, streamer, clip, category, score } = opts;
  const poster = path.join(__dirname, '..', 'public', 'images', `${agent.id}.jpg`);
  const outFile = opts.outFile || path.join(__dirname, '..', 'public', 'videos', 'generated',
    `${agent.id}-${category.id}-${Date.now()}.mp4`);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const hasPoster = fs.existsSync(poster);
  const title = escText(`${agent.name.toUpperCase()} FOUND IT`);
  const line1 = escText(`${streamer.name} — ${category.name}`);
  const line2 = escText(`Score ${score}/100 · credit ${streamer.name} on ${streamer.platform}`);
  const line3 = escText('DOLO45 CLIPS · LEGENDARY LEGACY');
  const vf = [
    'scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280',
    'fps=30,fade=t=in:st=0:d=0.5,fade=t=out:st=5.5:d=0.5',
    `drawbox=y=ih-430:h=430:color=black@0.72:t=fill`,
    `drawtext=text='${title}':fontcolor=0xFFD95E:fontsize=54:x=(w-text_w)/2:y=h-400`,
    `drawtext=text='${line1}':fontcolor=white:fontsize=40:x=(w-text_w)/2:y=h-320`,
    `drawtext=text='${line2}':fontcolor=white:fontsize=30:x=(w-text_w)/2:y=h-250`,
    `drawtext=text='${line3}':fontcolor=0xFFD95E:fontsize=32:x=(w-text_w)/2:y=h-180`,
  ].join(',');
  const args = hasPoster
    ? ['-y', '-loop', '1', '-i', poster, '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo',
       '-vf', vf, '-t', '6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
       '-shortest', '-movflags', '+faststart', outFile]
    : ['-y', '-f', 'lavfi', '-i', 'color=c=0x0a0a0a:s=720x1280:r=30', '-f', 'lavfi',
       '-i', 'anullsrc=r=44100:cl=stereo', '-vf', vf.replace(/^scale[^,]+,crop=[^,]+,/, ''),
       '-t', '6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
       '-shortest', '-movflags', '+faststart', outFile];
  return new Promise((resolve) => {
    let err = '';
    let proc;
    try { proc = spawn(ffmpegPath(cfg), args); } catch (e) {
      return resolve({ ok: false, blocker: `ffmpeg unavailable: ${e.message}` });
    }
    proc.stderr.on('data', (d) => { err += d; });
    proc.on('error', (e) => resolve({ ok: false, blocker: `ffmpeg unavailable on this host (${e.message}) — set FFMPEG_PATH or generate on a worker.` }));
    proc.on('close', (code) => {
      if (code === 0 && fs.existsSync(outFile)) {
        return resolve({ ok: true, file: outFile, bytes: fs.statSync(outFile).size });
      }
      return resolve({ ok: false, blocker: `ffmpeg failed (${code}): ${err.slice(-300)}` });
    });
  });
}

module.exports = { generatePromoMp4, escText };
