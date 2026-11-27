// Ultimo frame de pantalla recibido del celular (captura desde el navegador)
// + metadatos de "ahora suena". Vive en memoria: no se guarda en disco.
export class ScreenHub {
  constructor(log = () => {}) {
    this.log = log;
    this.frame = null;
    this.at = 0;
    this.deviceId = null;
    this.active = false;
    this.frames = 0;
    this.bytes = 0;
    this.recent = [];
    this.subscribers = new Set();
    this.nowPlaying = null;
  }

  setActive(deviceId, active) {
    this.active = !!active;
    this.deviceId = active ? deviceId : null;
    if (!active) {
      this.frame = null;
      this.at = 0;
      this.recent.length = 0;
    }
  }

  push(deviceId, buffer) {
    if (!buffer || buffer.length < 4) return;
    this.active = true;
    this.deviceId = deviceId;
    this.frame = buffer;
    this.at = Date.now();
    this.frames += 1;
    this.bytes += buffer.length;
    this.recent.push(this.at);
    if (this.recent.length > 24) this.recent.shift();
    for (const fn of this.subscribers) {
      try {
        fn(buffer);
      } catch {}
    }
  }

  // Un frame se considera vigente por 4 s: si el celular deja de mandar, el
  // panel no muestra una imagen congelada como si estuviera en vivo.
  current() {
    if (!this.frame || Date.now() - this.at > 4000) return null;
    return { buffer: this.frame, at: this.at };
  }

  stats() {
    const current = this.current();
    let fps = 0;
    if (this.recent.length >= 2) {
      const span = (this.recent[this.recent.length - 1] - this.recent[0]) / 1000;
      if (span > 0) fps = Math.round(((this.recent.length - 1) / span) * 10) / 10;
    }
    return {
      active: !!current,
      streaming: this.active,
      deviceId: this.deviceId,
      frames: this.frames,
      bytes: this.bytes,
      fps,
      at: this.at || null,
      viewers: this.subscribers.size,
    };
  }

  subscribe(fn) {
    this.subscribers.add(fn);
    return () => this.subscribers.delete(fn);
  }

  setNowPlaying(info) {
    if (!info || typeof info !== 'object') return;
    this.nowPlaying = {
      title: String(info.title || '').slice(0, 300),
      artist: String(info.artist || '').slice(0, 300),
      album: String(info.album || '').slice(0, 300),
      playing: info.playing !== false,
      package: String(info.package || '').slice(0, 120),
      source: String(info.source || 'phone').slice(0, 40),
      at: Date.now(),
    };
  }

  nowPlayingInfo() {
    if (!this.nowPlaying) return null;
    if (Date.now() - this.nowPlaying.at > 120_000) return null;
    return this.nowPlaying;
  }
}
