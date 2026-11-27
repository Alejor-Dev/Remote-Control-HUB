import { can, send, state } from '../core.js';
import { on } from '../bus.js';

export function initMedia(root) {
  if (!root) return;
  root.innerHTML = `
    <div class="view-title">Multimedia</div>
    <div class="card">
      <div class="btn-row">
        <button class="btn" data-cmd="media.previous">⏮ Anterior</button>
        <button class="btn primary" data-cmd="media.playpause">⏯ Play/Pausa</button>
        <button class="btn" data-cmd="media.next">Siguiente ⏭</button>
      </div>
      <div style="height:10px"></div>
      <div class="btn-row">
        <button class="btn" data-cmd="media.volume.down">🔉 Vol−</button>
        <button class="btn primary" data-cmd="media.mute">🔇 Silenciar</button>
        <button class="btn" data-cmd="media.volume.up">🔊 Vol+</button>
      </div>
      <div style="height:10px"></div>
      <button class="btn danger" data-cmd="media.stop">⏹ Detener</button>
      <p class="mic-status" style="margin-top:12px">Los botones multimedia se envían como teclas de medios al sistema.</p>
    </div>

    <div class="card">
      <h3>Pasar a la PC</h3>
      <div class="field">
        <label>Enlace de YouTube / YouTube Music o de lo que estés viendo</label>
        <input id="mediaUrl" class="input" inputmode="url" placeholder="https://youtu.be/..." />
      </div>
      <div class="btn-row">
        <button id="openPc" class="btn primary">Abrir en la PC</button>
        <button id="openPhone" class="btn">Abrir en el celular</button>
      </div>
      <div id="openMsg" class="mic-status"></div>
      <p class="mic-status" style="text-align:left;font-size:12px">
        Tip: en YouTube tocá <b>Compartir → Remote Control Hub</b> y el video se abre
        directo en la PC (requiere instalar la PWA desde el navegador).
      </p>
    </div>`;

  const urlInput = root.querySelector('#mediaUrl');
  const msgEl = root.querySelector('#openMsg');
  if (state.sharedUrl) urlInput.value = state.sharedUrl;

  function msg(text, color) {
    msgEl.textContent = text;
    msgEl.style.color = color || '';
  }

  for (const btn of root.querySelectorAll('[data-cmd]')) {
    btn.addEventListener('click', () => {
      if (!can('keyboard')) return;
      send({ t: btn.dataset.cmd });
    });
  }

  function open(target) {
    if (!can('keyboard')) {
      msg('Sin permiso de teclado en la PC.', '#ffb3b3');
      return;
    }
    let value = urlInput.value.trim();
    if (!value) {
      msg('Pegá un enlace primero.', '#ffb3b3');
      return;
    }
    if (!/^https?:\/\//i.test(value)) value = 'https://' + value;
    try {
      new URL(value);
    } catch {
      msg('El enlace no es válido.', '#ffb3b3');
      return;
    }
    send({ t: target === 'phone' ? 'media.open.phone' : 'media.open', url: value });
    msg('Enviando…', '#f1c40f');
  }

  root.querySelector('#openPc').addEventListener('click', () => open('pc'));
  root.querySelector('#openPhone').addEventListener('click', () => open('phone'));

  on('wsMessage', (m) => {
    if (m.t !== 'media.open.result') return;
    if (m.ok) {
      msg(
        m.dryRun
          ? 'Modo prueba: el enlace no se abrió.'
          : m.target === 'phone'
            ? 'Abriendo en el celular…'
            : 'Abriendo en la PC…',
        '#2ecc71',
      );
    } else {
      msg(m.error || 'No se pudo abrir el enlace.', '#ffb3b3');
    }
  });
}
