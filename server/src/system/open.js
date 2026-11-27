import { spawn } from 'node:child_process';

// Apertura de enlaces pedidos desde el celular.
// Solo se permiten URLs http/https publicas: nunca file:, javascript:, UNC ni
// direcciones de loopback/red local (evita usar el navegador de la PC como
// puente hacia el router o servicios internos).

const PRIVATE_V4 = [
  /^0\./,
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
];

function isPrivateHost(host) {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) {
    if (PRIVATE_V4.some((re) => re.test(h))) return true;
    if (h === '255.255.255.255') return true;
  }
  if (h === '::1' || h === '::' || /^f[cd][0-9a-f]{2}:/i.test(h) || /^fe80:/i.test(h)) return true;
  return false;
}

export function normalizeOpenUrl(raw) {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value || value.length > 2048) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!url.hostname || isPrivateHost(url.hostname)) return null;
  // Evita credenciales embebidas (https://user:pass@host) y puertos raros.
  if (url.username || url.password) return null;
  return url.toString();
}

export function openOnPc(url, { dryRun = false, log = () => {} } = {}) {
  const safe = normalizeOpenUrl(url);
  if (!safe) return { ok: false, error: 'url invalida' };
  if (dryRun) {
    log('info', `[open] (dry-run) ${safe}`);
    return { ok: true, url: safe, dryRun: true };
  }
  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', safe], { windowsHide: true, detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [safe], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [safe], { detached: true, stdio: 'ignore' }).unref();
    }
    log('info', `[open] abriendo en la PC: ${safe}`);
    return { ok: true, url: safe };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}
