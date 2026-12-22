/**
 * saldo.js — Fecha del saldo y actualización desde el informe contable en Drive.
 * La fecha vive en la hoja "Estado" de Google Sheets (igual en todos los equipos).
 */
const Saldo = (() => {
  const CACHE = 'ow_saldo_info';
  const DIAS_ALERTA = 7;
  let _info = null;   // { fileName, fileId, fileDate, importedAt, usuario }
  let _busy = false;

  try { _info = JSON.parse(localStorage.getItem(CACHE)); } catch(e) {}

  function _guardarCache() {
    try { localStorage.setItem(CACHE, JSON.stringify(_info)); } catch(e) {}
  }

  async function cargar() {
    try {
      const r = await Sync.loadSaldoInfo();
      if (r) { _info = r; _guardarCache(); }
    } catch(e) {}
    pintar();
  }

  async function registrar(meta) {
    _info = { ...meta, importedAt: new Date().toISOString(), usuario: Auth.getUser()?.email || '' };
    _guardarCache();
    pintar();
    _aviso(null);
    await Sync.saveSaldoInfo(_info);
  }

  // ── TEXTO DE LA FECHA ────────────────────────────────────────────
  function _fechaHora(iso) {
    return new Date(iso).toLocaleString('es-CO', {
      day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
  }

  function texto() {
    if (!_info?.fileDate) return { t: 'Fecha del saldo sin registrar', viejo: true };
    const d = new Date(_info.fileDate);
    const dia = x => new Date(x.getFullYear(), x.getMonth(), x.getDate());
    const dias = Math.max(0, Math.round((dia(new Date()) - dia(d)) / 86400000));
    const hace = dias === 0 ? 'hoy' : dias === 1 ? 'ayer' : `hace ${dias} días`;
    const f = d.toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' });
    return { t: `Saldo al ${f} (${hace})`, viejo: dias > DIAS_ALERTA };
  }

  function pintar() {
    // El disponible depende de la fecha del saldo
    if (typeof remisionesRefrescarVistas === 'function') remisionesRefrescarVistas();
    const x = texto();
    document.querySelectorAll('[data-saldo-fecha]').forEach(el => {
      el.textContent = (x.viejo ? '⚠️ ' : '🕒 ') + x.t;
      el.style.color = x.viejo ? '#b45309' : 'var(--muted)';
    });
  }

  // ── DRIVE ────────────────────────────────────────────────────────
  async function _drive(path, token) {
    const r = await fetch('https://www.googleapis.com/drive/v3/files' + path,
      { headers: { Authorization: 'Bearer ' + token } });
    if (!r.ok) throw new Error('drive_' + r.status);
    return r;
  }

  async function _buscar(q, extra, token) {
    const p = new URLSearchParams({ q, fields: 'files(id,name,modifiedTime)', pageSize: '1000', ...extra });
    return (await (await _drive('?' + p, token)).json()).files || [];
  }

  const CARPETA = 'application/vnd.google-apps.folder';
  const ATAJO   = 'application/vnd.google-apps.shortcut';
  const _norm = s => s.trim().replace(/\s+/g, ' ').toUpperCase();

  // Subcarpeta por nombre (sin distinguir mayúsculas ni espacios), también accesos directos
  async function _subcarpeta(parent, nombre, token) {
    const items = await _buscar(
      `'${parent}' in parents and (mimeType='${CARPETA}' or mimeType='${ATAJO}') and trashed=false`,
      { fields: 'files(id,name,shortcutDetails)' }, token);
    const f = items.find(x => _norm(x.name) === _norm(nombre));
    return f ? (f.shortcutDetails?.targetId || f.id) : null;
  }

  // Primero en Mi unidad; si no está ahí, en cualquier carpeta visible con ese nombre
  async function _carpetaInformes(token) {
    const [primera, ...resto] = CONFIG.DRIVE_REPORTS_PATH;
    const enRaiz = await _subcarpeta('root', primera, token);
    const candidatas = enRaiz ? [enRaiz] : (await _buscar(
      `name='${primera.replace(/'/g, "\\'")}' and mimeType='${CARPETA}' and trashed=false`, {}, token)).map(f => f.id);
    for (let id of candidatas) {
      for (const nombre of resto) {
        id = await _subcarpeta(id, nombre, token);
        if (!id) break;
      }
      if (id) return id;
    }
    throw new Error('sin_carpeta');
  }

  // Excel más reciente de la carpeta de informes
  async function _ultimoInforme(token) {
    const carpeta = await _carpetaInformes(token);
    const files = await _buscar(`'${carpeta}' in parents and trashed=false`, { orderBy: 'modifiedTime desc' }, token);
    return files.find(f => /\.xlsx?$/i.test(f.name) && !f.name.startsWith('~$')) || null;
  }

  async function _emailDrive(token) {
    try {
      const r = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)',
        { headers: { Authorization: 'Bearer ' + token } });
      return (await r.json()).user?.emailAddress || '';
    } catch(e) { return ''; }
  }

  function _ruta() { return 'Mi unidad / ' + CONFIG.DRIVE_REPORTS_PATH.join(' / '); }

  function _mensaje(e) {
    const m = e?.message || '';
    if (m === 'popup_cerrado' || m === 'access_denied' || m === 'permiso_no_concedido')
      return 'No se concedió el permiso de lectura de Drive';
    if (m === 'drive_401' || m === 'drive_403') return 'Drive negó el acceso: revisa el permiso en Google Cloud';
    return 'No se pudo actualizar: ' + m;
  }

  // Debe llamarse desde un clic: el permiso de Google abre una ventana
  async function actualizar() {
    if (_busy) return;
    _busy = true;
    const permiso = Auth.getReadToken(true); // antes de cualquier await
    let email = '';
    try {
      const token = await permiso;
      email = await _emailDrive(token);
      toast('Buscando el informe en Drive…');
      const f = await _ultimoInforme(token);
      Auth.recordarCuentaDrive(email);
      if (!f) { toast(`No hay archivos Excel en ${_ruta()}`, 'error'); return; }
      const repetido = _info?.fileId === f.id && _info?.fileDate === f.modifiedTime;
      const anterior = !repetido && _info?.fileDate && f.modifiedTime < _info.fileDate;
      const alerta = repetido ? '⚠️ Este informe ya está cargado.\n\n'
        : anterior ? '⚠️ Este informe es más antiguo que el cargado.\n\n' : '';
      if (!confirm(`${alerta}¿Actualizar saldos y precios con este archivo?\n\n${f.name}\nGuardado en Drive: ${_fechaHora(f.modifiedTime)}`)) return;
      const buf = await (await _drive(`/${f.id}?alt=media`, token)).arrayBuffer();
      await Catalog.importarContableBuffer(buf, { fileName: f.name, fileId: f.id, fileDate: f.modifiedTime });
    } catch(e) {
      if (e?.message === 'sin_carpeta') {
        // Lo más probable es que la carpeta esté en otra cuenta: permitir elegirla
        Auth.cambiarCuentaDrive();
        alert(`No encontré la carpeta ${_ruta()} en el Drive de ${email || 'la cuenta elegida'}.\n\nToca otra vez «Actualizar desde Drive» y elige la cuenta donde está la carpeta.`);
      } else toast(_mensaje(e), 'error');
    } finally {
      _busy = false;
    }
  }

  // ── AVISO DE INFORME NUEVO ───────────────────────────────────────
  function _aviso(f) {
    const el = document.getElementById('saldo-aviso');
    if (!el) return;
    el.style.display = f ? 'flex' : 'none';
    if (f) el.querySelector('span').textContent =
      `📄 Hay un informe de saldos más nuevo: ${f.name} (${_fechaHora(f.modifiedTime)})`;
  }

  // Al entrar (solo admin). Sin ventanas: si aún no hay permiso, no hace nada.
  async function revisar() {
    try {
      const f = await _ultimoInforme(await Auth.getReadToken(false));
      if (f && (!_info?.fileDate || f.modifiedTime > _info.fileDate)) _aviso(f);
    } catch(e) {}
  }

  function fileDate() { return _info?.fileDate || null; }

  setTimeout(pintar, 0); // cuando "Saldo" ya existe

  return { cargar, registrar, pintar, texto, actualizar, revisar, fileDate };
})();
