// Remote Control Hub — Protocolo de mensajes control (canal de texto del WebSocket).
// El canal de audio usa frames binarios del mismo WebSocket: {t:'audio-start', ...} (texto)
// seguido de chunks PCM binarios, y {t:'audio-stop'}.

export const PROTOCOL_VERSION = 2;

// Comandos de control permitidos -> mapa de validadores.
// Nunca se ejecuta un comando arbitrario recibido de la red: solo este allowlist.
export const ALLOWED_COMMANDS = Object.freeze({
  'hello': true,
  'pair.request': true,
  'pair.approve': true,
  'pair.reject': true,
  'audio.start': true,
  'audio.stop': true,
  'heartbeat': true,
  'media.playpause': true,
  'media.next': true,
  'media.previous': true,
  'media.volume.up': true,
  'media.volume.down': true,
  'media.mute': true,
  'media.stop': true,
  // Pantalla del celular: espejo nativo (scrcpy/adb) y captura desde el navegador.
  'screen.start': true,
  'screen.stop': true,
  'screen.mirror.start': true,
  'screen.mirror.stop': true,
  // Pasar a la PC lo que se esta viendo/escuchando en el celular.
  'media.open': true,
  'media.open.phone': true,
  'media.nowplaying': true,
});

export const ALLOWED_INPUT_MESSAGES = Object.freeze({
  'input.mouse.move': { dx: 'number', dy: 'number' },
  'input.mouse.absolute': { x: 'number', y: 'number' },
  'input.mouse.down': { button: 'string' },
  'input.mouse.up': { button: 'string' },
  'input.mouse.click': { button: 'string', double: 'boolean' },
  'input.mouse.scroll': { dy: 'number' },
  'input.mouse.drag': { dx: 'number', dy: 'number' },
  'input.key.down': { key: 'string' },
  'input.key.up': { key: 'string' },
  'input.key.tap': { key: 'string' },
  'input.key.combo': { keys: 'array' },
  'input.text': { text: 'string' },
});

export const MOUSE_BUTTONS = Object.freeze({ left: 0, right: 2, middle: 1 });

// Duracion maxima permitida de un payload de texto, en bytes.
export const MAX_TEXT_PAYLOAD = 64 * 1024;

// Tamano maximo de un chunk de audio, en bytes.
export const MAX_AUDIO_CHUNK = 64 * 1024;

// Los frames binarios llevan 1 byte de tipo al principio para multiplexar
// audio del microfono, audio del celular y frames de pantalla en el mismo WS.
// Los clientes viejos mandaban PCM crudo sin cabecera: el servidor lo sigue
// aceptando (si el primer byte no es un tipo conocido, se trata como audio).
export const BINARY_KIND = Object.freeze({
  AUDIO: 0x01, // PCM16 LE del microfono
  SCREEN: 0x02, // JPEG de la pantalla del celular
  MEDIA_AUDIO: 0x03, // PCM16 LE de lo que suena en el celular
});

// Un frame JPEG puede ser bastante mas grande que un chunk de audio.
export const MAX_SCREEN_CHUNK = 512 * 1024;
export const MAX_BINARY_CHUNK = MAX_SCREEN_CHUNK + 1;

// Limites que el cliente debe respetar al compartir la pantalla desde el
// navegador (se envian en 'screen.ready').
export const SCREEN_LIMITS = Object.freeze({
  maxWidth: 1280,
  maxHeight: 1280,
  fps: 12,
  quality: 0.6,
  mime: 'image/jpeg',
});

// Canal maestro de audio PCM esperado del cliente.
export const AUDIO_FORMAT = Object.freeze({ rate: 48000, channels: 1, sampleSize: 16 });

export function throwOnBadFrame(frame) {
  if (!frame || typeof frame !== 'object') throw new Error('frame invalido');
  if (typeof frame.t !== 'string' || frame.t.length === 0 || frame.t.length > 64) {
    throw new Error('tipo de mensaje invalido');
  }
}