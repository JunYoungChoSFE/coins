// Gulp page -> RTMP. Usage: node stream.cjs --page <url> --rtmp-file <file with one line: full rtmp(s) url incl. key> [--ffmpeg <path>] [--seconds N] [--fps 15]
// The stream address is read from a file and never printed.
const { chromium } = require('playwright-core'), { spawn } = require('child_process'), fs = require('fs');
const a = process.argv.slice(2), arg = (k, d) => { const i = a.indexOf('--' + k); return i < 0 ? d : a[i + 1]; };
const PAGE = arg('page', 'https://junyoungchosfe.github.io/coins/gulp/'), FPS = +arg('fps', 15), SECS = +arg('seconds', 0);
const FFMPEG = arg('ffmpeg', 'ffmpeg'), RTMP = fs.readFileSync(arg('rtmp-file'), 'utf8').trim();
if (!/^rtmps?:\/\/\S+$/.test(RTMP)) { console.error('rtmp file must hold one rtmp:// or rtmps:// address'); process.exit(2); }
const log = s => console.log(new Date().toISOString().slice(11, 19), s);
(async () => {
  const b = await chromium.launch(arg('channel', '') ? { channel: arg('channel') } : {});
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  await p.goto(PAGE, { waitUntil: 'domcontentloaded' });
  const c = await p.context().newCDPSession(p);
  let last = null, got = 0, sent = 0, tx = null, stop = false, starts = 0;
  c.on('Page.screencastFrame', f => { last = Buffer.from(f.data, 'base64'); got++; c.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
  await c.send('Page.startScreencast', { format: 'jpeg', quality: 80, everyNthFrame: 2 });
  const start = () => {
    starts++;
    tx = spawn(FFMPEG, ['-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
      '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency',
      '-pix_fmt', 'yuv420p', '-g', String(FPS * 2), '-b:v', '2500k', '-maxrate', '2500k', '-bufsize', '5000k',
      '-c:a', 'aac', '-b:a', '96k', '-shortest', '-f', 'flv', RTMP], { stdio: ['pipe', 'ignore', 'pipe'] });
    tx.stderr.on('data', d => log('ffmpeg: ' + String(d).replace(RTMP, '<address>').trim().slice(0, 200)));
    tx.stdin.on('error', () => {});
    tx.on('close', code => { log('sender stopped, code ' + code); tx = null; if (!stop) setTimeout(start, Math.min(30000, 2000 * starts)); });
    log('sender started (' + starts + ')');
  };
  start();
  const t0 = Date.now(); let seen = 0, quiet = 0;
  const tick = setInterval(() => { if (last && tx && tx.stdin.writable && sent < (Date.now() - t0) / 1000 * FPS) { tx.stdin.write(last); sent++; } }, 1000 / FPS / 2);
  const watch = setInterval(async () => {
    log('frames from page ' + got + ', sent ' + sent);
    quiet = got === seen ? quiet + 1 : 0; seen = got;
    if (quiet >= 4) { quiet = 0; log('page is still, reloading'); await p.reload({ waitUntil: 'domcontentloaded' }).catch(() => {}); }
    if (SECS && Date.now() - t0 > SECS * 1000) done();
  }, 15000);
  const done = async () => { if (stop) return; stop = true; clearInterval(tick); clearInterval(watch); try { tx && tx.stdin.end(); } catch {} await b.close().catch(() => {}); log('finished: frames ' + got + ', sent ' + sent); setTimeout(() => process.exit(0), 1500); };
  process.on('SIGINT', done);
  if (SECS) setTimeout(done, SECS * 1000);
})();
