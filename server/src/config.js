import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function envNumber(name, fallback) {
  const v = process.env[name];
  if (v === undefined || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function envBool(name, fallback) {
  const v = process.env[name];
  if (v === undefined || v === '') return fallback;
  return v === '1' || v.toLowerCase() === 'true';
}

const config = {
  host: process.env.RCH_HOST || '0.0.0.0',
  port: envNumber('RCH_PORT', 8742),
  // HTTPS con certificado autogenerado: necesario para que el navegador del
  // celular exponga navigator.mediaDevices (getUserMedia / micrófono), que solo
  // existe en contextos seguros.
  tls: envBool('RCH_TLS', false),
  tlsPort: envNumber('RCH_TLS_PORT', 8743),
  dataDir: process.env.RCH_DATA_DIR || path.join(__dirname, '..', 'data'),
  // Uso real => false. En true, los eventos de input se loguean y NO se ejecutan:
  // sirve para pruebas seguras sin mover el mouse de la maquina.
  inputDryRun: envBool('RCH_INPUT_DRY_RUN', false),
  // En true, el audio recibido se guarda en un .wav en vez de reproducirse.
  audioDryRun: envBool('RCH_AUDIO_DRY_RUN', false),
  audioDevice: envNumber('RCH_AUDIO_DEVICE', -1),
  pairingCodeTtlMs: envNumber('RCH_PAIRING_TTL_MS', 120_000),
  sessionTtlDays: envNumber('RCH_SESSION_TTL_DAYS', 30),
  heartbeatMs: envNumber('RCH_HEARTBEAT_MS', 30_000),
  maxDevices: envNumber('RCH_MAX_DEVICES', 16),
  // Si se define RCH_ADMIN_TOKEN, toda la API de administracion exige este
  // token (Header "x-admin-token"). La UI de admin lo pide una vez.
  adminToken: process.env.RCH_ADMIN_TOKEN || '',
  // Abrir o no el navegador en la UI de admin al arrancar.
  openBrowser: envBool('RCH_OPEN_BROWSER', true),
  logLevel: process.env.RCH_LOG_LEVEL || 'info',

  // --- Pantalla / audio del celular ---
  // Espejo nativo Android -> PC con scrcpy + adb (no usa el navegador, por eso
  // funciona en Chrome Android, que no implementa getDisplayMedia).
  mirrorEnabled: envBool('RCH_MIRROR', true),
  scrcpyPath: process.env.RCH_SCRCPY_PATH || '',
  adbPath: process.env.RCH_ADB_PATH || '',
  // 'playback' en Android 11+ envia a la PC el audio de lo que suena en el
  // celular (YouTube, YouTube Music, etc.). 'mic' usa el microfono del telefono.
  mirrorAudioSource: process.env.RCH_MIRROR_AUDIO_SOURCE || 'playback',
  mirrorMaxSize: envNumber('RCH_MIRROR_MAX_SIZE', 1280),
  mirrorMaxFps: envNumber('RCH_MIRROR_MAX_FPS', 60),
  mirrorBitRate: process.env.RCH_MIRROR_BITRATE || '12M',
  // Abrir URLs en la PC pedidas desde el celular. En true solo se registran
  // (lo usan los tests para no abrir navegadores).
  openDryRun: envBool('RCH_OPEN_DRY_RUN', false),
  nowPlayingPollMs: envNumber('RCH_NOWPLAYING_POLL_MS', 5000),
};

export function ensureDataDir() {
  fs.mkdirSync(config.dataDir, { recursive: true });
}

export { config };