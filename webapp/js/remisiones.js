/**
 * remisiones.js — Remisiones a alianzas: datos, cálculo de disponible y sincronización.
 * Persistencia: localStorage + hojas "Alianzas" y "Remisiones" de Google Sheets.
 * Cada registro ocupa su propia fila (nunca se reescribe la hoja completa).
 */
const Remisiones = (() => {
  const KEY = 'ow_remisiones_v1';
  let _db = { alianzas: {}, remisiones: {}, dirty: {} };
  let _persistente = true;   // para el rol aliado los datos quedan solo en memoria
  let _reservas = null;      // caché: clave de producto -> [{ numero, cant }]
  let _pushing = false;
  let _timer = null;

  try {
    const d = JSON.parse(localStorage.getItem(KEY));
    if (d) _db = { alianzas: d.alianzas || {}, remisiones: d.remisiones || {}, dirty: d.dirty || {} };
  } catch(e) {}

  function _cache() {
    _reservas = null;
    if (!_persistente) return;
    try { localStorage.setItem(KEY, JSON.stringify(_db)); } catch(e) {}
  }

  function init(rol) { _persistente = rol !== 'aliado'; _reservas = null; }

  function _id(pref) { return pref + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

  function ymd(d = new Date()) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  // ── SINCRONIZACIÓN ───────────────────────────────────────────────
  const _hoja = tipo => tipo === 'alianzas' ? CONFIG.ALLIES_SHEET : CONFIG.REMISSIONS_SHEET;

  function _guardar(tipo, obj) {
    obj.updated = new Date().toISOString();
    _db[tipo][obj.id] = obj;
    _db.dirty[obj.id] = tipo;
    _cache();
    clearTimeout(_timer);
    _timer = setTimeout(pushRemote, 800);
    return obj;
  }

  async function pushRemote() {
    if (_pushing || !navigator.onLine || !Object.keys(_db.dirty).length) return;
    _pushing = true;
    let fallo = false;
    try {
      // Las alianzas primero: las remisiones dependen de ellas
      const pend = Object.entries(_db.dirty).sort((a, b) => a[1].localeCompare(b[1]));
      for (const [id, tipo] of pend) {
        const obj = _db[tipo][id];
        if (obj) await Sync.saveRecord(_hoja(tipo), obj);
        if (_db[tipo][id] === obj) delete _db.dirty[id];
        _cache();
      }
    } catch(e) {
      fallo = true;
      console.warn('Remisiones: no se pudo sincronizar', e);
      toast('Remisión guardada en este equipo; aún no se pudo subir a Sheets', 'error');
    } finally {
      _pushing = false;
      if (!fallo && Object.keys(_db.dirty).length) _timer = setTimeout(pushRemote, 800);
    }
  }

  async function pullRemote() {
    await pushRemote();
    try {
      for (const tipo of ['alianzas', 'remisiones']) {
        const rows = await Sync.loadRecords(_hoja(tipo));
        if (!rows) continue; // la hoja aún no existe
        const next = Object.fromEntries(rows.map(r => [r.id, r]));
        // Lo que no se ha subido todavía manda sobre lo remoto
        Object.entries(_db.dirty).forEach(([id, t]) => { if (t === tipo) next[id] = _db[tipo][id]; });
        _db[tipo] = next;
      }
      _cache();
    } catch(e) { console.warn('Remisiones: no se pudo leer', e); }
  }

  window.addEventListener('online', () => pushRemote());

  // ── ALIANZAS ─────────────────────────────────────────────────────
  function getAlianzas() {
    return Object.values(_db.alianzas).filter(a => !a.borrada)
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }
  function getAlianza(id) { return _db.alianzas[id] || null; }
  function saveAlianza(data) {
    const prev = data.id ? _db.alianzas[data.id] : null;
    return _guardar('alianzas', { ...prev, ...data, id: data.id || _id('AL') });
  }

  // ── REMISIONES ───────────────────────────────────────────────────
  function getAll() {
    return Object.values(_db.remisiones)
      .sort((a, b) => (b.fecha || '').localeCompare(a.fecha || '') || b.numero.localeCompare(a.numero));
  }
  function get(id) { return _db.remisiones[id] || null; }

  function formatNumero(alianza, n) { return alianza.prefijo + String(n).padStart(3, '0'); }

  function siguienteNumero(alianzaId) {
    const usados = Object.values(_db.remisiones).filter(r => r.alianzaId === alianzaId).map(r => r.consecutivo || 0);
    return Math.max(Math.max(0, ...usados) + 1, getAlianza(alianzaId)?.siguiente || 1);
  }

  function existeNumero(numero, exceptoId) {
    return Object.values(_db.remisiones).some(r => r.numero === numero && r.id !== exceptoId);
  }

  function save(data) {
    const prev = data.id ? _db.remisiones[data.id] : null;
    const items = data.items.map(i => ({ ...i, lineId: i.lineId || _id('L') }));
    return _guardar('remisiones', {
      movimientos: [], anulada: false, creada: new Date().toISOString(),
      ...prev, ...data, items, id: data.id || _id('RM'),
    });
  }

  function addMovimiento(remId, mov) {
    const r = get(remId);
    if (!r) return null;
    return _guardar('remisiones', {
      ...r, movimientos: [...(r.movimientos || []), { ...mov, id: _id('MV'), ts: new Date().toISOString() }],
    });
  }

  function removeMovimiento(remId, movId) {
    const r = get(remId);
    if (!r) return null;
    return _guardar('remisiones', { ...r, movimientos: (r.movimientos || []).filter(m => m.id !== movId) });
  }

  function anular(remId) {
    const r = get(remId);
    return r && _guardar('remisiones', { ...r, anulada: true });
  }

  // ── CÁLCULOS ─────────────────────────────────────────────────────
  function linea(r, it) {
    let fact = 0, dev = 0;
    (r.movimientos || []).forEach(m => m.items.forEach(x => {
      if (x.lineId !== it.lineId) return;
      if (m.tipo === 'FACTURA') fact += x.cant; else dev += x.cant;
    }));
    return { fact, dev, pend: it.cant - fact - dev };
  }

  function totales(r) {
    let total = 0, pendiente = 0, unidades = 0, unidadesPend = 0;
    r.items.forEach(it => {
      const l = linea(r, it);
      total += it.cant * it.precio;
      pendiente += l.pend * it.precio;
      unidades += it.cant;
      unidadesPend += l.pend;
    });
    return { total, pendiente, unidades, unidadesPend };
  }

  function estado(r) {
    if (r.anulada) return 'ANULADA';
    if (totales(r).unidadesPend <= 0) return 'CERRADA';
    return (r.movimientos || []).length ? 'PARCIAL' : 'PENDIENTE';
  }

  // Una factura ya está en el saldo contable cuando el informe cargado es posterior a ella
  function facturaReflejada(mov) {
    const fd = typeof Saldo !== 'undefined' ? Saldo.fileDate() : null;
    if (!fd) return false;
    const d = new Date(fd);
    const dia = ymd(d);
    return dia > mov.fecha || (dia === mov.fecha && d > new Date(mov.ts));
  }

  const normRef = r => String(r || '').toUpperCase().replace(/\s+/g, '');
  const _clave = (ref, id) => normRef(ref) || 'ID:' + id;

  function _calcularReservas() {
    const map = new Map();
    Object.values(_db.remisiones).forEach(r => {
      if (r.anulada) return;
      r.items.forEach(it => {
        let cant = linea(r, it).pend;
        (r.movimientos || []).forEach(m => {
          if (m.tipo !== 'FACTURA' || facturaReflejada(m)) return;
          m.items.forEach(x => { if (x.lineId === it.lineId) cant += x.cant; });
        });
        if (cant <= 0) return;
        const k = _clave(it.ref, it.catalogId);
        const det = map.get(k) || [];
        const ya = det.find(d => d.numero === r.numero);
        if (ya) ya.cant += cant; else det.push({ numero: r.numero, cant });
        map.set(k, det);
      });
    });
    return map;
  }

  // Unidades del producto que están en manos de alianzas
  function reservas(p) {
    if (!_reservas) _reservas = _calcularReservas();
    const detalle = _reservas.get(_clave(p.ref, p.id)) || [];
    return { total: detalle.reduce((s, d) => s + d.cant, 0), detalle };
  }

  function disponible(p) { return (p.saldo || 0) - reservas(p).total; }

  function invalidar() { _reservas = null; }

  return {
    init, pullRemote, pushRemote, ymd, normRef,
    getAlianzas, getAlianza, saveAlianza,
    getAll, get, save, addMovimiento, removeMovimiento, anular,
    formatNumero, siguienteNumero, existeNumero,
    linea, totales, estado, facturaReflejada, reservas, disponible, invalidar,
  };
})();
