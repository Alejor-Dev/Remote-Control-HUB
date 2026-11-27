import { can, send, sendBinary, bufferedAmount } from '../core.js';
import { on } from '../bus.js';
import { RATE, resample, toInt16 } from '../pcm.js';
import { BINARY_KIND } from '/shared/protocol.js';

const MAX_FRAME_BYTES = 480 * 1024;
const MAX_BUFFERED = 1_500_000;

function fmt(bytes) {
  if (bytes > 1 << 20) return (bytes / (1 << 20)).toFixed(1) + ' MB';
  if (bytes > 1024) return (bytes / 1024).toFixed(0) + ' KB';
  return bytes + ' B';
}

export function initScreen(root) {
  if (!root) return;
  const supportsBrowserShare = !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);

  root.innerHTML = `
    <div class="view-title">Pantalla del celular</div>

    <div class="card">
      <h3>Espejar en la PC</h3>
      <p class="mic-status" style="text-align:left">
        Muestra la pantalla del celular en la PC y manda su audio (YouTube, YouTube Music, etc.).
        Usa el celular por USB con <b>Depuración USB</b> activada, o Depuración inalámbrica.
      </p>
      <div class="btn-row">
        <button id="mirrorStart" class="btn primary">Espejar en la PC</button>
        <button id="mirrorStop" class="btn">Detener</button>
      </div>
      <div id="mirrorStatus" class="mic-status">Listo.</div>
    </div>

    <div class="card">
      <h3>Compartir pantalla desde el navegador</h3>
      ${
        supportsBrowserShare
          ? `<p class="mic-status" style="text-align:left">Captura esta pantalla y la envía a la PC. Si el navegador lo permite, también manda el audio.</p>
             <div class="field">
               <label>Calidad</label>
               <select id="screenQuality" class="input">
                 <option value="640">Baja (640 px)</option>
                 <option value="960" selected>Media (960 px)</option>
                 <option value="1280">Alta (1280 px)</option>
               </select>
             </div>
             <div class="field">
               <label>Cuadros por segundo</label>
               <select id="screenFps" class="input">
                 <option value="5">5 fps</option>
                 <option value="8" selected>8 fps</option>
                 <option value="12">12 fps</option>
               </select>
             </div>
             <label class="switch-line"><input id="screenAudio" type="checkbox" checked /> Enviar también el audio que capture</label>
             <div class="btn-row" style="margin-top:12px">
               <button id="shareStart" class="btn primary">Compartir pantalla</button>
               <button id="shareStop" class="btn" disabled>Detener</button>
             </div>
             <video id="screenPreview" class="screen-preview" muted playsinline></video>
             <div id="shareStatus" class="mic-status">Detenido.</div>`
          : `<p class="mic-status" style="text-align:left">
               Tu navegador no permite capturar la pantalla (Chrome Android no implementa
               <code>getDisplayMedia</code>). Usá <b>Espejar en la PC</b> con Depuración USB.
             </p>`
      }
    </div>

    <div class="card">
      <h3>Audio del celular</h3>
      <p class="mic-status" style="text-align:left">
        Con el espejo activo, todo lo que suene en el celular se reproduce en la PC
        (Android 11 o superior). Si una app bloquea la captura, se espeja solo el video.
      </p>
    </div>`;

  const mirrorStatus = root.querySelector('#mirrorStatus');
  const shareStatus = root.querySelector('#shareStatus');
  const preview = root.querySelector('#screenPreview');
  const shareStart = root.querySelector('#shareStart');
  const shareStop = root.querySelector('#shareStop');

  let active = false;
  let stream = null;
  let canvas = null;
  let ctx2d = null;
  let timer = null;
  let audioCtx = null;
  let processor = null;
  let encoding = false;
  let frames = 0;
  let sentBytes = 0;
  let lastStats = 0;

  function setMirror(text, color) {
    mirrorStatus.textContent = text;
    mirrorStatus.style.color = color || '';
  }

  function setShare(text, color) {
    if (!shareStatus) return;
    shareStatus.textContent = text;
    shareStatus.style.color = color || '';
  }

  function mirror(action) {
    if (!can('screen')) {
      setMirror('Sin permiso de pantalla en la PC (activalo en el panel).', '#ffb3b3');
      return;
    }
    setMirror(action === 'start' ? 'Iniciando espejo en la PC…' : 'Deteniendo…', '#f1c40f');
    send({ t: action === 'start' ? 'screen.mirror.start' : 'screen.mirror.stop', audio: true });
  }

  root.querySelector('#mirrorStart')?.addEventListener('click', () => mirror('start'));
  root.querySelector('#mirrorStop')?.addEventListener('click', () => mirror('stop'));

  on('wsMessage', (m) => {
    if (m.t === 'screen.mirror.result') {
      if (m.ok) {
        if (m.already) setMirror('El espejo ya estaba activo en la PC.', '#2ecc71');
        else if (m.action === 'stop') setMirror('Espejo detenido.', '');
        else
          setMirror(
            `Espejo activo en la PC${m.model ? ' · ' + m.model : ''}${m.audio === false ? ' (sin audio)' : ''}.`,
            '#2ecc71',
          );
      } else {
        setMirror(m.error || 'No se pudo iniciar el espejo.', '#ffb3b3');
      }
    } else if (m.t === 'screen.ready') {
      setShare('Transmitiendo a la PC…', '#2ecc71');
    } else if (m.t === 'screen.error') {
      setShare(m.error || 'Error de pantalla.', '#ffb3b3');
      stopShare();
    }
  });

  async function startShare() {
    if (!supportsBrowserShare) return;
    if (!can('screen')) {
      setShare('Sin permiso de pantalla en la PC (activalo en el panel).', '#ffb3b3');
      return;
    }
    if (active) return;
    const maxWidth = Number(root.querySelector('#screenQuality').value) || 960;
    const fps = Number(root.querySelector('#screenFps').value) || 8;
    const withAudio = !!root.querySelector('#screenAudio')?.checked;

    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: fps, max: fps } },
        audio: withAudio
          ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
          : false,
        systemAudio: 'include',
      });
    } catch (err) {
      if (err?.name !== 'NotAllowedError') setShare('No se pudo capturar: ' + err.message, '#ffb3b3');
      else setShare('Captura cancelada.', '');
      return;
    }

    preview.srcObject = stream;
    preview.classList.add('on');
    preview.play().catch(() => {});
    stream.getVideoTracks()[0]?.addEventListener('ended', () => stopShare());

    canvas = document.createElement('canvas');
    ctx2d = canvas.getContext('2d', { alpha: false });

    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length) startMediaAudio(audioTracks);

    active = true;
    frames = 0;
    sentBytes = 0;
    lastStats = performance.now();
    send({ t: 'screen.start' });
    shareStart.disabled = true;
    shareStop.disabled = false;
    setShare(
      `Compartiendo a ${fps} fps · ${maxWidth} px${audioTracks.length ? ' + audio' : ' (sin audio)'}`,
      '#2ecc71',
    );

    const interval = Math.max(60, Math.round(1000 / fps));
    timer = setInterval(() => captureFrame(maxWidth, fps), interval);
    captureFrame(maxWidth, fps);
  }

  function captureFrame(maxWidth, fps) {
    if (!active || encoding || !preview.videoWidth) return;
    const vw = preview.videoWidth;
    const vh = preview.videoHeight;
    const scale = Math.min(1, maxWidth / vw);
    const w = Math.max(2, Math.round(vw * scale));
    const h = Math.max(2, Math.round(vh * scale));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    try {
      ctx2d.drawImage(preview, 0, 0, w, h);
    } catch {
      return;
    }
    if (bufferedAmount() > MAX_BUFFERED) return; // la red no da abasto
    encoding = true;
    canvas.toBlob(
      (blob) => {
        encoding = false;
        if (!blob || !active) return;
        if (blob.size > MAX_FRAME_BYTES) return;
        blob
          .arrayBuffer()
          .then((buf) => {
            if (!active) return;
            sendBinary(BINARY_KIND.SCREEN, new Uint8Array(buf));
            frames += 1;
            sentBytes += buf.byteLength;
            const now = performance.now();
            if (now - lastStats > 1000) {
              const secs = (now - lastStats) / 1000;
              setShare(
                `En vivo · ${Math.round(frames / secs)} fps · ${fmt(sentBytes)}${stream?.getAudioTracks().length ? ' + audio' : ''}`,
                '#2ecc71',
              );
              frames = 0;
              sentBytes = 0;
              lastStats = now;
            }
          })
          .catch(() => {});
      },
      'image/jpeg',
      0.6,
    );
  }

  function startMediaAudio(tracks) {
    try {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: RATE });
      const rate = audioCtx.sampleRate || RATE;
      const source = audioCtx.createMediaStreamSource(new MediaStream(tracks));
      processor = audioCtx.createScriptProcessor(4096, 1, 1);
      // El ScriptProcessor necesita estar conectado a destination para correr;
      // se conecta con ganancia 0 para no escucharlo en el propio celular.
      const mute = audioCtx.createGain();
      mute.gain.value = 0;
      source.connect(processor);
      processor.connect(mute);
      mute.connect(audioCtx.destination);
      processor.onaudioprocess = (e) => {
        if (!active) return;
        const pcm = toInt16(resample(e.inputBuffer.getChannelData(0), rate));
        sendBinary(BINARY_KIND.MEDIA_AUDIO, pcm);
      };
      audioCtx.resume().catch(() => {});
    } catch {
      audioCtx = null;
    }
  }

  function stopShare() {
    if (!active && !stream) return;
    active = false;
    clearInterval(timer);
    timer = null;
    try {
      processor?.disconnect();
    } catch {}
    processor = null;
    try {
      audioCtx?.close();
    } catch {}
    audioCtx = null;
    for (const track of stream?.getTracks() || []) {
      try {
        track.stop();
      } catch {}
    }
    stream = null;
    if (preview) {
      preview.srcObject = null;
      preview.classList.remove('on');
    }
    send({ t: 'screen.stop' });
    if (shareStart) shareStart.disabled = false;
    if (shareStop) shareStop.disabled = true;
    setShare('Detenido.', '');
  }

  shareStart?.addEventListener('click', startShare);
  shareStop?.addEventListener('click', stopShare);
  window.addEventListener('beforeunload', () => {
    if (active) stopShare();
  });
}
