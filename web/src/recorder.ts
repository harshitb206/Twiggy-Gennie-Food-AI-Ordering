/** Records one spoken sentence and returns it as 16 kHz mono WAV. It stops by itself after a pause. */
export const canRecord = Boolean(navigator.mediaDevices && 'MediaRecorder' in window && 'AudioContext' in window);

const RATE = 16000, LOUD = 0.02, PAUSE_MS = 1500, WAIT_MS = 6000, MAX_MS = 15000;

export async function startRecording(onDone: (wav: Blob | null) => void) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const ctx = new AudioContext();
  await ctx.resume(); // a suspended context would meter every clip as silent
  const meter = ctx.createAnalyser();
  ctx.createMediaStreamSource(stream).connect(meter);
  const samples = new Float32Array(meter.fftSize);
  const rec = new MediaRecorder(stream);
  const chunks: Blob[] = [];
  const began = Date.now();
  let spoke = 0, lastLoud = 0, cancelled = false;

  const finish = () => { if (rec.state !== 'inactive') rec.stop(); };
  const timer = setInterval(() => {
    meter.getFloatTimeDomainData(samples);
    const level = Math.sqrt(samples.reduce((s, x) => s + x * x, 0) / samples.length);
    const now = Date.now();
    if (level > LOUD) { spoke++; lastLoud = now; }
    if (now - began > MAX_MS || (spoke > 1 ? now - lastLoud > PAUSE_MS : now - began > WAIT_MS)) finish();
  }, 100);

  rec.ondataavailable = (e) => chunks.push(e.data);
  rec.onstop = async () => {
    clearInterval(timer);
    stream.getTracks().forEach((t) => t.stop());
    try {
      // silence is never uploaded
      onDone(cancelled || spoke <= 1 ? null : await toWav(await ctx.decodeAudioData(await new Blob(chunks).arrayBuffer())));
    } catch { onDone(null); } finally { void ctx.close(); }
  };
  rec.start();
  return { finish, cancel: () => { cancelled = true; finish(); } };
}

async function toWav(audio: AudioBuffer): Promise<Blob> {
  const off = new OfflineAudioContext(1, Math.ceil(audio.duration * RATE), RATE);
  const src = off.createBufferSource();
  src.buffer = audio; src.connect(off.destination); src.start();
  const pcm = (await off.startRendering()).getChannelData(0);
  const view = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const tag = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  tag(0, 'RIFF'); view.setUint32(4, 36 + pcm.length * 2, true); tag(8, 'WAVE'); tag(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true); view.setUint32(28, RATE * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  tag(36, 'data'); view.setUint32(40, pcm.length * 2, true);
  pcm.forEach((x, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 0x7fff, true));
  return new Blob([view.buffer], { type: 'audio/wav' });
}
