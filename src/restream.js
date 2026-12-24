// Merged from Goin Global: browser MediaRecorder -> ffmpeg -> Restream RTMP.
// Key only in RESTREAM_STREAM_KEY Render env; never to browser/logs.
const { spawn } = require('child_process');
function restreamConfigured() { return !!process.env.RESTREAM_STREAM_KEY; }
function startRestreamRelay(onError) {
  if (!restreamConfigured()) return { ok: false, error: 'Restream not configured: set RESTREAM_STREAM_KEY in Render Environment' };
  const base = (process.env.RESTREAM_RTMP_URL || 'rtmp://live.restream.io/live').replace(/\/$/, '');
  const key = process.env.RESTREAM_STREAM_KEY;
  let proc;
  try {
    proc = spawn(process.env.FFMPEG_PATH || 'ffmpeg', ['-hide_banner','-loglevel','error','-i','pipe:0','-c:v','libx264','-preset','veryfast','-pix_fmt','yuv420p','-r','30','-g','60','-c:a','aac','-b:a','128k','-ar','44100','-f','flv', base + '/' + key], { stdio: ['pipe','ignore','pipe'] });
  } catch (e) { return { ok: false, error: 'ffmpeg could not start' }; }
  proc.stderr.on('data', d => { if (onError) onError(String(d).split(key).join('<redacted>').slice(0, 300)); });
  proc.on('error', () => { if (onError) onError('ffmpeg not available on server'); });
  proc.stdin.on('error', () => {});
  return { ok: true, write: c => { try { proc.stdin.write(c); } catch (e) {} },
    stop: () => { try { proc.stdin.end(); } catch (e) {} setTimeout(() => { try { proc.kill('SIGTERM'); } catch (e) {} }, 3000); } };
}
module.exports = { restreamConfigured, startRestreamRelay };
