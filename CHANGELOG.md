# Changelog

Todas las novedades relevantes de Remote Control Hub, en orden cronológico
inverso. Formato inspirado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/).

## [0.2.0] - 2026-11-27

Fases 6 y 7: **pantalla y audio del celular en la PC** y **traspaso de enlaces
de YouTube / YouTube Music**.

### Agregado

- **Espejo nativo de Android** (`server/src/mirror/manager.js`): gestiona
  `scrcpy` + `adb` para mostrar la pantalla del celular en una ventana de la PC
  y reenviar el audio de reproducción (`--audio-source=playback`) en Android 11+.
  Si la app bloquea la captura de audio, reintenta automáticamente solo con
  video. Permite elegir dispositivo por serial, emparejar por Wi-Fi
  (`adb pair`) y conectar (`adb connect`).
- **Estado de pantalla** (`server/src/screen/hub.js`): conserva el último frame
  JPEG, distribuye frames a suscriptores y cachea el *Ahora suena* leído con
  `adb shell dumpsys media_session` (`parseNowPlaying()`).
- **Visor a pantalla completa** en `/screen` (`server/src/ui/screen.html`) y
  vista previa MJPEG en el panel administrativo.
- **Captura desde el navegador** (`server/public/app/js/views/screen.js`):
  `getDisplayMedia()` + canvas → JPEG por WebSocket para navegadores que lo
  soportan (Chrome de escritorio, Safari reciente). Chrome Android no lo expone:
  en Android se usa el espejo nativo.
- **Traspaso de lo que se está viendo/escuchando** (`server/src/system/open.js`):
  comandos WS `media.open`, `media.open.phone` y `media.nowplaying`; Share Target
  `share_target` en el manifest y ruta `/app/share?url=...` en la PWA, que abre
  el enlace en la PC al conectar. Las URLs se validan: solo `http/https`
  públicas, sin `file:`, `javascript:`, credenciales embebidas ni hosts locales.
- **Permiso `screen`** por dispositivo en `server/src/security.js`, con
  migración automática de los dispositivos ya emparejados (permiso activo).
- **Instalación del espejo desde el panel**: `POST /api/mirror/install`
  ejecuta `server/scripts/get-scrcpy.ps1` y descarga scrcpy 5.0.1 a
  `server/tools/scrcpy/` (carpeta ignorada por git).
- **Nuevos endpoints HTTP**: `GET /api/screen/frame`, `GET /api/screen/stream`
  (MJPEG), `GET /api/mirror/status`, `GET /api/mirror/nowplaying` y
  `POST /api/mirror/start|stop|connect|pair|open|install`, además de `/screen`
  y `/app/share`.
- **Framing binario con prefijo de tipo** en `shared/protocol.js`:
  `0x01` micrófono, `0x02` pantalla (JPEG), `0x03` audio del celular. Helper
  compartido `server/public/app/js/pcm.js` y Service Worker de la PWA
  (`server/public/app/sw.js`).
- **Variables de configuración nuevas**: `RCH_MIRROR`, `RCH_SCRCPY_PATH`,
  `RCH_ADB_PATH`, `RCH_MIRROR_AUDIO_SOURCE`, `RCH_MIRROR_MAX_SIZE`,
  `RCH_MIRROR_MAX_FPS`, `RCH_MIRROR_BITRATE`, `RCH_OPEN_DRY_RUN` y
  `RCH_NOWPLAYING_POLL_MS`.
- **Tests ampliados** (`server/test/integration.test.js`): cobertura de frames
  de pantalla por WS y HTTP, MJPEG, permiso `screen`, apertura segura de
  enlaces, Share Target, visor y *now playing*. Total: 47 comprobaciones,
  0 fallos.

### Cambiado

- `server/src/ws.js`: enrutamiento de los nuevos comandos con verificación de
  permisos, chunking de frames JPEG (hasta 512 KB) y decodificación de frames
  binarios con cabecera. Se aceptan chunks de PCM sin prefijo para mantener
  compatibilidad con clientes anteriores.
- `server/src/index.js`: instancia `MirrorManager`, `ScreenHub` y un segundo
  `AudioSink` independiente para el audio del celular (el micrófono sigue yendo
  a su propio sink).
- `server/src/config.js` y `server/src/http.js`: detección de herramientas,
  estado del espejo en `/api/status` y controles en el panel (`ui/admin.html`).
- PWA: nueva pestaña *Pantalla*, pestaña *Media* ampliada, manejo de la URL
  compartida en `app.js`, registro del Service Worker y `manifest.webmanifest`
  con `share_target`.
- `README.md`: fases 6 y 7, guía de Depuración USB / inalámbrica, variables,
  protocolo binario, seguridad de enlaces y limitaciones conocidas.
- `server/package.json`: versión `0.1.0` → `0.2.0`.

### Notas

- Los binarios de `scrcpy`/`adb` **no se versionan**: se instalan con el botón
  *Instalar espejo* o desde el script `server/scripts/get-scrcpy.ps1`.
- El espejo se puede deshabilitar con `RCH_MIRROR=false` (por defecto en tests).

## [0.1.0]

Versión inicial: servidor Node.js para Windows, PWA de emparejamiento,
touchpad, teclado, micrófono inalámbrico, multimedia, persistencia de
dispositivos y seguridad con tokens hasheados.
