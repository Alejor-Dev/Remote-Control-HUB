import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HELPER = path.join(__dirname, '..', '..', 'helpers', 'windows-audio.ps1');
const WAVE_SRC = path.join(__dirname, '..', '..', 'helpers', 'wavesink.cs');
const PS = 'powershell.exe';

const PS_ARGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', HELPER];

// csc.exe lo compila a un DLL sin usar stdin (evita el bug de Add-Type que
// corrompe el stdin del helper cuando el código se compila ahí).
let waveSinkDll = null;
let waveSinkCompile = null;
export function ensureWaveSinkDll() {
  if (waveSinkDll) return waveSinkDll;
  waveSinkCompile = waveSinkCompile || compileWaveSink().then((dll) => {
    waveSinkDll = dll;
    return dll;
  });
  return waveSinkCompile;
}

function findCsc() {
  const candidates = [
    process.env.SystemRoot + '\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
    process.env.SystemRoot + '\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe',
  ];
  for (const c of candidates) {
    try {
      fs.accessSync(c, fs.constants.F_OK);
      return c;
    } catch {}
  }
  return null;
}

function compileWaveSink() {
  const csc = findCsc();
  if (!csc) return Promise.reject(new Error('no se encontró csc.exe (.NET Framework)'));
  const dll = path.join(config.dataDir, 'wavesink.dll');
  const tmp = path.join(config.dataDir, '__wavesink.cs');
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.copyFileSync(WAVE_SRC, tmp);
  const r = spawnSync(csc, ['/nologo', '/target:library', `/out:${dll}`, tmp], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 60_000,
  });
  try {
    fs.rmSync(tmp, { force: true });
  } catch {}
  if (r.status !== 0 || !fs.existsSync(dll)) {
    return Promise.reject(new Error(`falló la compilación de wavesink: ${(r.stderr || r.stdout || '').trim()}`));
  }
  return Promise.resolve(dll);
}

// Sumidero de audio del lado PC: recibe PCM 16-bit LE del cliente y lo envia a
// un helper waveOut persistente (reproduccion) o a un .wav por sesión (captura).
// Aplica ganancia (volumen/mute) en servidor por bloque.
//
// - Modo reproduccion: el helper se levanta una vez y se reutiliza entre
//   sesiones para evitar la latencia de arranque de PowerShell (~1s) al volver
//   a usar el micrófono.
// - Modo captura: cada sesión usa un proceso propio que finaliza el archivo al
//   cerrar el stream, para que el .raw quede listo al detenerse.
export class AudioSink {
  constructor(log = () => {}) {
    this.log = log;
    this.child = null;
    this.exitPromise = null;
    this.volume = 1;
    this.rate = 48000;
    this.channels = 1;
    this.running = false;
    this.bytesDelivered = 0;
    this.bytesDropped = 0;
    this.sessionLogged = false;
    this.sessionBytes = 0;
    this.levelPeak = 0;
    this.levelSq = 0;
    this.levelCount = 0;
    this.levelReportAt = 0;
  }

  async start({ rate = 48000, channels = 1, volume = 1 } = {}) {
    this.rate = rate;
    this.channels = channels;
    this.volume = Math.max(0, Math.min(1, volume));
    this.running = true;
    this.bytesDelivered = 0;
    this.bytesDropped = 0;
    this.sessionLogged = false;
    this.sessionBytes = 0;
    this.levelPeak = 0;
    this.levelSq = 0;
    this.levelCount = 0;
    this.levelReportAt = Date.now() + 2000;

    // En modo reproduccion se reutiliza el helper persistente ya vivo.
    if (!config.audioDryRun && this.child && this.child.stdin.writable) {
      this.log('info', '[audio] sesión reutilizando helper vivo');
      return;
    }
    await this.#spawn();
  }

  async #spawn() {
    const dryRun = config.audioDryRun;
    const outFile = path.join(config.dataDir, 'capture.raw');
    let args;
    if (dryRun) {
      args = [...PS_ARGS, '-DryRun', '-OutFile', outFile, '-Rate', String(this.rate), '-Channels', String(this.channels)];
    } else {
      const dll = await ensureWaveSinkDll();
      args = [...PS_ARGS, '-Assembly', dll, '-Rate', String(this.rate), '-Channels', String(this.channels), '-Device', String(config.audioDevice)];
    }

    this.log('info', `[audio] abriendo sink rate=${this.rate} ch=${this.channels} dry=${dryRun}`);
    const child = spawn(PS, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    // Evitar que un EPIPE/EOF de un helper caído tumbe a todo el servidor.
    child.on('error', (err) => this.log('error', `[audio] spawn error: ${err.message}`));
    child.stdin.on('error', () => {});
    let helperOut = '';
    child.stdout.on('data', (d) => {
      helperOut += d.toString();
      this.log('debug', `[audio>] ${d.toString().trim()}`);
    });
    child.stderr.on('data', (d) => {
      helperOut += d.toString();
      this.log('error', `[audio!] ${d.toString().trim()}`);
    });
    child.on('exit', (code) => {
      const out = helperOut.trim();
      const failed = /ERR:|err:|Exception/i.test(out);
      this.log(failed || code !== 0 ? 'error' : 'info', `[audio] helper terminado (code=${code})${out ? ` salida=${out}` : ''}`);
      if (this.child === child) this.child = null;
    });
    this.child = child;
    this.exitPromise = new Promise((res) => child.once('exit', () => res()));
  }

  get active() {
    return this.running && !!this.child && this.child.stdin.writable;
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 1));
  }

  // Aplica una ganancia lineal a una cadena de PCM16 LE.
  #applyGain(buffer, gain) {
    const out = Buffer.allocUnsafe(buffer.length);
    for (let i = 0; i + 1 < buffer.length; i += 2) {
      const s = buffer.readInt16LE(i);
      const scaled = Math.max(-32768, Math.min(32767, Math.round(s * gain)));
      out.writeInt16LE(scaled, i);
    }
    return out;
  }

  write(chunk) {
    if (!this.active) {
      if (!this.sessionLogged) {
        this.sessionLogged = true;
        this.log('error', `[audio] no hay sink activo: audio del celular descartado (${chunk.length} bytes)`);
      }
      this.bytesDropped += chunk.length;
      return;
    }
    if (!this.sessionLogged) {
      this.sessionLogged = true;
      this.log('info', `[audio] recibiendo audio del celular hacia la PC (primer bloque ${chunk.length} bytes)`);
    }
    this.sessionBytes += chunk.length;
    // Medidor de nivel para diagnostico (PCM 16-bit mono): pico y RMS por ventana.
    for (let i = 0; i + 1 < chunk.length; i += 2) {
      const s = chunk.readInt16LE(i);
      const a = s < 0 ? -s : s;
      if (a > this.levelPeak) this.levelPeak = a;
      this.levelSq += s * s;
      this.levelCount++;
    }
    const now = Date.now();
    if (now >= this.levelReportAt && this.levelCount > 0) {
      const rms = Math.sqrt(this.levelSq / this.levelCount);
      this.log('info', `[audio] nivel del celular: pico ${Math.round((this.levelPeak / 32768) * 100)}% rms ${Math.round((rms / 32768) * 100)}%`);
      this.levelPeak = 0;
      this.levelSq = 0;
      this.levelCount = 0;
      this.levelReportAt = now + 2000;
    }
    const data = this.volume >= 1 ? chunk : this.#applyGain(chunk, this.volume);
    try {
      this.child.stdin.write(data);
      this.bytesDelivered += chunk.length;
    } catch {
      this.bytesDropped += chunk.length;
    }
  }

  // Detiene la sesión actual.
  // - Reproduccion: deja de alimentar al helper persistente (sigue vivo).
  // - Captura: cierra stdin para que el helper finalice el archivo .raw.
  stop() {
    this.running = false;
    if (this.sessionLogged && this.sessionBytes > 0) {
      const pico = Math.round((this.levelPeak / 32768) * 100);
      this.log('info', `[audio] sesion detenida: ${this.sessionBytes} bytes recibidos del celular (ultimo pico ${pico}%)`);
    }
    if (config.audioDryRun && this.child) {
      const child = this.child;
      this.child = null;
      try {
        child.stdin.end();
      } catch {}
      this.exitPromise = new Promise((res) => child.once('exit', () => res()));
    }
  }

  // Promesa que se resuelve cuando el helper actual termina (útil para tests).
  waitIdle() {
    return this.exitPromise || Promise.resolve();
  }
}

// Lista dispositivos de salida disponibles ("N:N0|Nombre0;N1|Nombre1").
export function listWindowsAudioDevices() {
  return new Promise((resolve) => {
    const child = spawn(PS, [...PS_ARGS, '-ListDevices'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d.toString()));
    child.on('close', () => resolve(out.trim()));
  });
}