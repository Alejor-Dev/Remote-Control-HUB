import { execFile, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { normalizeOpenUrl } from '../system/open.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.join(__dirname, '..', '..');
const TOOLS_DIR = path.join(SERVER_DIR, 'tools', 'scrcpy');
const INSTALL_SCRIPT = path.join(SERVER_DIR, 'scripts', 'get-scrcpy.ps1');
const IS_WIN = process.platform === 'win32';

function isFile(p) {
  if (!p) return false;
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function which(cmd) {
  const r = spawnSync(IS_WIN ? 'where' : 'which', [cmd], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) return null;
  return (r.stdout || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find(Boolean) || null;
}

function firstFile(candidates) {
  for (const c of candidates) {
    if (isFile(c)) return c;
  }
  return null;
}

// "Ahora suena" del celular a partir de `dumpsys media_session`.
// El formato cambia entre versiones de Android, asi que se busca la sesion
// activa y se extraen los campos con tolerancia.
export function parseNowPlaying(output) {
  if (!output) return null;
  const blocks = String(output).split(/MediaSessionRecord\{/).slice(1);
  if (!blocks.length) return null;
  const playing = blocks.find((b) => /state=PlaybackState\s*\{state=3/.test(b));
  const withMetadata = blocks.find((b) => /metadata:/.test(b));
  const block = playing || withMetadata || blocks[0];
  const pkg = /package=([^\s,}]+)/.exec(block)?.[1] || null;
  const field = (name) => {
    const m = new RegExp(`(?:^|[\\s,{])${name}=([^,}\\n]+)`).exec(block);
    return m ? m[1].replace(/\\n/g, ' ').trim() : '';
  };
  const title = field('title');
  const artist = field('artist');
  const album = field('album');
  const isPlaying = /state=PlaybackState\s*\{state=3/.test(block);
  if (!title && !artist && !pkg) return null;
  return {
    package: pkg,
    title,
    artist,
    album,
    playing: isPlaying,
    source: 'phone',
    at: Date.now(),
  };
}

// Espejo Android -> PC con scrcpy (video + audio) y utilidades adb.
// No usa el navegador del celular: Chrome Android no implementa
// getDisplayMedia, por eso el espejo real necesita adb/scrcpy.
export class MirrorManager {
  constructor({ log = () => {} } = {}) {
    this.log = log;
    this.child = null;
    this.serial = null;
    this.model = null;
    this.startedAt = 0;
    this.stopping = false;
    this.retriedWithoutAudio = false;
    this.lastError = '';
    this.lastLog = '';
    this.npCache = { at: 0, data: null };
    this.versions = { scrcpy: '', adb: '' };
    this.resolveTools();
  }

  resolveTools() {
    this.scrcpyPath = firstFile([
      config.scrcpyPath,
      path.join(TOOLS_DIR, 'scrcpy.exe'),
      which('scrcpy'),
    ]);
    this.adbPath = firstFile([
      config.adbPath,
      path.join(TOOLS_DIR, 'adb.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk', 'platform-tools', 'adb.exe'),
      which('adb'),
    ]);
    return { scrcpyPath: this.scrcpyPath, adbPath: this.adbPath };
  }

  get available() {
    return !!(this.scrcpyPath && this.adbPath);
  }

  isRunning() {
    return !!this.child && this.child.exitCode === null;
  }

  // Resumen sincronico para /api/live (sin lanzar procesos).
  summary() {
    return {
      enabled: config.mirrorEnabled,
      available: this.available,
      scrcpy: !!this.scrcpyPath,
      adb: !!this.adbPath,
      running: this.isRunning(),
      serial: this.serial,
      model: this.model,
      startedAt: this.startedAt || null,
      audioSource: config.mirrorAudioSource,
      lastError: this.lastError || null,
      versions: { ...this.versions },
    };
  }

  async #run(exe, args, timeout = 10_000) {
    if (!exe) return { code: -1, stdout: '', stderr: 'ejecutable no disponible' };
    return new Promise((resolve) => {
      execFile(
        exe,
        args,
        { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' },
        (err, stdout, stderr) => {
          resolve({
            code: err ? (typeof err.code === 'number' ? err.code : -1) : 0,
            stdout: stdout || '',
            stderr: stderr || '',
            error: err?.message || '',
          });
        },
      );
    });
  }

  async #versions() {
    if (!this.versions.scrcpy && this.scrcpyPath) {
      const r = await this.#run(this.scrcpyPath, ['--version'], 8000);
      this.versions.scrcpy = (r.stdout || r.stderr).split(/\r?\n/)[0]?.trim() || '';
    }
    if (!this.versions.adb && this.adbPath) {
      const r = await this.#run(this.adbPath, ['version'], 8000);
      this.versions.adb = (r.stdout || '').split(/\r?\n/)[0]?.trim() || '';
    }
  }

  async listDevices() {
    if (!config.mirrorEnabled || !this.adbPath) return [];
    const r = await this.#run(this.adbPath, ['devices', '-l'], 8000);
    if (r.code !== 0) return [];
    const devices = [];
    for (const line of (r.stdout || '').split(/\r?\n/).slice(1)) {
      const m = /^(\S+)\s+(\S+)(.*)$/.exec(line.trim());
      if (!m) continue;
      const model = /model:(\S+)/.exec(m[3])?.[1]?.replace(/_/g, ' ') || null;
      devices.push({ serial: m[1], state: m[2], model });
    }
    return devices;
  }

  async status() {
    await this.#versions();
    const devices = await this.listDevices();
    const nowPlaying = await this.getNowPlaying();
    return {
      ...this.summary(),
      devices,
      nowPlaying,
      instructions: this.available
        ? null
        : 'Falta scrcpy o adb. Usá "Instalar espejo" o conectá el celular con Depuración USB.',
    };
  }

  async start({ serial = null, audio = true } = {}) {
    if (!config.mirrorEnabled) {
      return { ok: false, code: 'disabled', error: 'el espejo está deshabilitado (RCH_MIRROR=false)' };
    }
    this.resolveTools();
    if (!this.scrcpyPath) {
      return { ok: false, code: 'no_scrcpy', error: 'scrcpy no está instalado' };
    }
    if (!this.adbPath) {
      return { ok: false, code: 'no_adb', error: 'adb no está disponible' };
    }
    if (this.isRunning()) {
      return { ok: true, already: true, serial: this.serial, model: this.model };
    }

    const devices = await this.listDevices();
    if (!devices.length) {
      return {
        ok: false,
        code: 'no_device',
        error: 'No hay ningún celular conectado. Activá Depuración USB y conectalo por cable (o usá Depuración inalámbrica).',
      };
    }
    const device = serial
      ? devices.find((d) => d.serial === serial)
      : devices.find((d) => d.state === 'device');
    if (!device) {
      const unauthorized = devices.find((d) => d.state === 'unauthorized');
      return {
        ok: false,
        code: 'no_device',
        error: unauthorized
          ? 'El celular está conectado pero no autorizó la depuración USB. Aceptá el cartel "Permitir depuración USB".'
          : 'El celular no está listo (estado: ' + (devices[0]?.state || 'desconocido') + ').',
      };
    }

    const args = [
      '--serial',
      device.serial,
      '--window-title',
      `RCH · ${device.model || device.serial}`,
      '--always-on-top',
      '--stay-awake',
      `--max-size=${config.mirrorMaxSize}`,
      `--max-fps=${config.mirrorMaxFps}`,
      `--video-bit-rate=${config.mirrorBitRate}`,
    ];
    if (audio) {
      args.push(
        `--audio-source=${config.mirrorAudioSource}`,
        '--audio-codec=opus',
        '--audio-buffer=80',
      );
    } else {
      args.push('--no-audio');
    }

    this.#spawn(args, device, audio);
    return { ok: true, serial: device.serial, model: device.model, audio };
  }

  #spawn(args, device, audio) {
    this.log('info', `[mirror] scrcpy ${args.join(' ')}`);
    let child;
    try {
      child = spawn(this.scrcpyPath, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      this.lastError = err.message;
      return;
    }
    this.child = child;
    this.serial = device.serial;
    this.model = device.model || null;
    this.startedAt = Date.now();
    this.lastError = '';
    this.lastLog = '';
    this.retriedWithoutAudio = false;

    const onData = (d) => {
      const text = d.toString();
      this.lastLog = (this.lastLog + text).slice(-6000);
      this.log('debug', `[mirror] ${text.trim()}`);
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('error', (err) => {
      this.lastError = err.message;
      this.log('error', `[mirror] ${err.message}`);
    });
    child.on('exit', (code) => {
      const wasCurrent = this.child === child;
      if (wasCurrent) {
        this.child = null;
        this.serial = null;
        this.model = null;
        this.startedAt = 0;
      }
      if (!wasCurrent || this.stopping) return;
      if (code !== 0) {
        this.lastError = this.lastLog.trim().slice(-600) || `scrcpy terminó con código ${code}`;
        this.log('error', `[mirror] scrcpy terminó (code=${code}): ${this.lastError}`);
        // Algunos celulares (Android < 11 o apps protegidas) rechazan la
        // captura de audio. Reintentamos una vez solo con video.
        if (audio && !this.retriedWithoutAudio && /audio/i.test(this.lastLog)) {
          this.retriedWithoutAudio = true;
          this.log('info', '[mirror] reintentando sin audio');
          void this.start({ serial: device.serial, audio: false });
        }
      } else {
        this.log('info', '[mirror] scrcpy cerrado');
      }
    });
  }

  stop() {
    const child = this.child;
    if (!child) return { ok: true, already: true };
    this.stopping = true;
    try {
      if (IS_WIN) {
        spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true });
      } else {
        child.kill('SIGTERM');
      }
    } catch (err) {
      this.log('error', `[mirror] no se pudo cerrar: ${err.message}`);
    }
    this.child = null;
    this.serial = null;
    this.model = null;
    this.startedAt = 0;
    setTimeout(() => {
      this.stopping = false;
    }, 1200);
    return { ok: true };
  }

  #normalizeTarget(raw) {
    if (typeof raw !== 'string') return null;
    const value = raw.trim();
    if (!value || value.length > 200) return null;
    const withPort = /:\d{1,5}$/.test(value) ? value : `${value}:5555`;
    if (!/^[A-Za-z0-9._:-]+$/.test(withPort)) return null;
    return withPort;
  }

  async connect(rawTarget) {
    this.resolveTools();
    if (!this.adbPath) return { ok: false, error: 'adb no está disponible' };
    const target = this.#normalizeTarget(rawTarget);
    if (!target) return { ok: false, error: 'dirección inválida (usá ip:puerto)' };
    const r = await this.#run(this.adbPath, ['connect', target], 20_000);
    const output = `${r.stdout}${r.stderr}`.trim();
    return { ok: r.code === 0 && /connected to/i.test(output), target, output };
  }

  async pair(rawTarget, code) {
    this.resolveTools();
    if (!this.adbPath) return { ok: false, error: 'adb no está disponible' };
    const target = this.#normalizeTarget(rawTarget);
    const pin = String(code || '').trim();
    if (!target) return { ok: false, error: 'dirección inválida (usá ip:puerto)' };
    if (!/^\d{6}$/.test(pin)) return { ok: false, error: 'el código de emparejamiento tiene 6 dígitos' };
    const r = await this.#run(this.adbPath, ['pair', target, pin], 30_000);
    const output = `${r.stdout}${r.stderr}`.trim();
    return { ok: r.code === 0 && /successfully paired/i.test(output), target, output };
  }

  async openOnPhone(rawUrl) {
    this.resolveTools();
    if (!config.mirrorEnabled) return { ok: false, error: 'el espejo está deshabilitado (RCH_MIRROR=false)' };
    const url = normalizeOpenUrl(rawUrl);
    if (!url) return { ok: false, error: 'url invalida' };
    if (!this.adbPath) return { ok: false, error: 'adb no está disponible' };
    let serial = this.serial;
    if (!serial) {
      const devices = await this.listDevices();
      serial = devices.find((d) => d.state === 'device')?.serial || null;
    }
    if (!serial) return { ok: false, error: 'no hay celular conectado por adb' };
    const r = await this.#run(
      this.adbPath,
      ['-s', serial, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', url],
      15_000,
    );
    const output = `${r.stdout}${r.stderr}`.trim();
    return { ok: r.code === 0 && !/^Error/im.test(output), serial, url, output };
  }

  // Ultimo "ahora suena" cacheado (sin lanzar adb). Lo usa /api/live.
  cachedNowPlaying() {
    return this.npCache.data || null;
  }

  async getNowPlaying(force = false) {
    const now = Date.now();
    if (!force && now - this.npCache.at < config.nowPlayingPollMs) return this.npCache.data;
    this.npCache.at = now;
    this.resolveTools();
    if (!config.mirrorEnabled || !this.adbPath) {
      this.npCache.data = null;
      return null;
    }
    let serial = this.serial;
    if (!serial) {
      const devices = await this.listDevices();
      serial = devices.find((d) => d.state === 'device')?.serial || null;
    }
    if (!serial) {
      this.npCache.data = null;
      return null;
    }
    const r = await this.#run(
      this.adbPath,
      ['-s', serial, 'shell', 'dumpsys', 'media_session'],
      8000,
    );
    this.npCache.data = r.code === 0 ? parseNowPlaying(r.stdout) : null;
    return this.npCache.data;
  }

  async install() {
    if (!IS_WIN) return { ok: false, error: 'la instalación automática solo está disponible en Windows' };
    if (!fs.existsSync(INSTALL_SCRIPT)) return { ok: false, error: 'falta scripts/get-scrcpy.ps1' };
    this.log('info', '[mirror] descargando scrcpy…');
    const r = await this.#run(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', INSTALL_SCRIPT],
      180_000,
    );
    this.resolveTools();
    this.versions.scrcpy = '';
    return {
      ok: r.code === 0 && this.available,
      output: `${r.stdout}${r.stderr}`.trim(),
      available: this.available,
    };
  }
}
