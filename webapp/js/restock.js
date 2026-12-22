/**
 * restock.js — Pestaña "Por pedir": productos agotados o con pocas unidades
 * que hay que pedir a proveedores. Se pueden tomar del catálogo o escribir a mano.
 * Persistencia: localStorage + hoja "Reposicion" de Google Sheets (lista completa).
 */
const Restock = (() => {
  const KEY = 'ow_restock_v1';
  const DIRTY_KEY = 'ow_restock_dirty';
  let _items = [];
  let _saveTimer = null;

  function _load() {
    try { _items = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch(e) { _items = []; }
  }
  function _persist() {
    try { localStorage.setItem(KEY, JSON.stringify(_items)); } catch(e) {}
    try { localStorage.setItem(DIRTY_KEY, '1'); } catch(e) {}
    clearTimeout(_saveTimer);
    _saveTimer = setTimeout(pushRemote, 1200);
  }
  async function pushRemote() {
    if (!navigator.onLine || typeof Sync === 'undefined' || !Sync.saveRestock) return;
    try {
      await Sync.saveRestock(_items);
      localStorage.removeItem(DIRTY_KEY);
    } catch(e) { console.warn('Restock: no se pudo sincronizar', e); }
  }
  async function pullRemote() {
    if (typeof Sync === 'undefined' || !Sync.loadRestock) return;
    // Si hay cambios locales sin subir, subirlos en vez de sobrescribirlos
    if (localStorage.getItem(DIRTY_KEY)) { await pushRemote(); return; }
    try {
      const remote = await Sync.loadRestock();
      if (Array.isArray(remote)) {
        _items = remote;
        localStorage.setItem(KEY, JSON.stringify(_items));
      }
    } catch(e) {}
  }

  function _id() { return 'RP-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); }

  function getAll() { return _items; }
  function get(id) { return _items.find(i => i.id === id) || null; }
  function add(data, usuario) {
    const it = {
      id: _id(),
      catalogId: data.catalogId || null,
      nombre: data.nombre, ref: data.ref || '', marca: data.marca || '',
      proveedor: data.proveedor || '', cant: data.cant || 1,
      urgencia: data.urgencia || 'AGOTADO', nota: data.nota || '',
      estado: 'POR_PEDIR', fecha: new Date().toISOString(), usuario: usuario || '',
    };
    _items.unshift(it);
    _persist();
    return it;
  }
  function update(id, changes) {
    const i = _items.findIndex(x => x.id === id);
    if (i < 0) return null;
    _items[i] = { ..._items[i], ...changes };
    _persist();
    return _items[i];
  }
  function remove(id) { _items = _items.filter(i => i.id !== id); _persist(); }

  return { init: _load, pullRemote, getAll, get, add, update, remove };
})();

// ── UI ──────────────────────────────────────────────────────────────
let _rpEditId = null;
let _rpCatId = null;

function _rpUser() {
  try { const u = Auth.getUser(); return u?.name || u?.email || ''; } catch(e) { return ''; }
}

function _rpUnique(field) {
  return [...new Set(Restock.getAll().map(i => (i[field] || '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'es'));
}

function _rpFillFilter(id, field, label) {
  const sel = document.getElementById(id);
  if (!sel) return;
  const cur = sel.value;
  sel.innerHTML = `<option value="">${label}</option>` +
    _rpUnique(field).map(v => `<option value="${escH(v)}">${escH(v)}</option>`).join('');
  sel.value = cur;
}

function renderRestock() {
  const box = document.getElementById('restock-list');
  if (!box) return;
  _rpFillFilter('restock-f-prov', 'proveedor', 'Todos los proveedores');
  _rpFillFilter('restock-f-marca', 'marca', 'Todas las marcas');

  const q = (document.getElementById('restock-search')?.value || '').toLowerCase().trim();
  const fp = document.getElementById('restock-f-prov')?.value || '';
  const fm = document.getElementById('restock-f-marca')?.value || '';
  const fe = document.getElementById('restock-f-estado')?.value || 'POR_PEDIR';

  const list = Restock.getAll().filter(i =>
    (!fe || i.estado === fe) &&
    (!fp || i.proveedor === fp) &&
    (!fm || i.marca === fm) &&
    (!q || [i.nombre, i.ref, i.marca, i.proveedor, i.nota].join(' ').toLowerCase().includes(q))
  );

  const por = Restock.getAll().filter(i => i.estado === 'POR_PEDIR').length;
  const cnt = document.getElementById('restock-count');
  if (cnt) cnt.textContent = `${por} por pedir · ${list.length} mostrados`;

  if (!list.length) {
    box.innerHTML = '<div style="text-align:center;color:var(--muted);padding:40px 10px;font-size:14px;">' +
      'No hay productos en esta vista. Usa «+ Del catálogo» o «+ Manual» para agregar.</div>';
    return;
  }

  // Agrupar por proveedor
  const groups = {};
  list.forEach(i => { (groups[i.proveedor || 'Sin proveedor'] ||= []).push(i); });
  const names = Object.keys(groups).sort((a, b) =>
    a === 'Sin proveedor' ? 1 : b === 'Sin proveedor' ? -1 : a.localeCompare(b, 'es'));

  box.innerHTML = names.map(n => {
    const rows = groups[n];
    const pend = rows.filter(r => r.estado === 'POR_PEDIR').length;
    return `<div style="background:#fff;border:1px solid var(--border);border-radius:10px;margin-bottom:14px;overflow:hidden;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 14px;background:#f8f8f8;border-bottom:1px solid var(--border);">
        <strong style="font-size:14px;">🏭 ${escH(n)} <span style="font-weight:400;color:var(--muted);font-size:12px;">(${rows.length})</span></strong>
        <span style="display:flex;gap:6px;">
          <button class="btn btn-sm" onclick="restockCopiar('${escH(n).replace(/'/g, '&#39;')}')">📋 Copiar pedido</button>
          ${pend ? `<button class="btn btn-sm btn-primary" onclick="restockMarcarProv('${escH(n).replace(/'/g, '&#39;')}')">✓ Marcar pedido</button>` : ''}
        </span>
      </div>
      ${rows.map(_rpRow).join('')}
    </div>`;
  }).join('');
}

function _rpRow(i) {
  const urg = i.urgencia === 'AGOTADO'
    ? '<span style="background:#fee2e2;color:#991b1b;padding:2px 8px;border-radius:10px;font-size:11px;font-weight:700;">AGOTADO</span>'
    : '<span style="background:#fef3c7;color:#92400e;padding:2px 8px;border-radius:10px;font-size:11px;font-weight:700;">POCAS UND.</span>';
  const done = i.estado === 'PEDIDO';
  return `<div style="display:flex;align-items:center;gap:10px;padding:10px 14px;border-bottom:1px solid #f0f0f0;flex-wrap:wrap;${done ? 'opacity:.6;' : ''}">
    <div style="flex:1;min-width:180px;">
      <div style="font-size:13px;font-weight:600;">${escH(i.nombre)}</div>
      <div style="font-size:11px;color:var(--muted);">${escH([i.ref, i.marca].filter(Boolean).join(' · ') || '—')}${i.nota ? ' · 📝 ' + escH(i.nota) : ''}</div>
    </div>
    ${urg}
    <div style="font-size:13px;white-space:nowrap;">Cant: <strong>${i.cant}</strong></div>
    <div style="display:flex;gap:4px;">
      <button class="btn btn-sm" title="${done ? 'Volver a por pedir' : 'Marcar como pedido'}" onclick="restockToggle('${i.id}')">${done ? '↩' : '✓'}</button>
      <button class="btn btn-sm" title="Editar" onclick="abrirRestock('${i.id}')">✏️</button>
      <button class="btn btn-sm" title="Eliminar" onclick="restockEliminar('${i.id}')">🗑</button>
    </div>
  </div>`;
}

function abrirRestock(id, desdeCatalogo) {
  _rpEditId = id || null;
  _rpCatId = null;
  const it = id ? Restock.get(id) : null;
  const set = (k, v) => { const el = document.getElementById('rp-' + k); if (el) el.value = v ?? ''; };
  set('nombre', it?.nombre); set('ref', it?.ref); set('marca', it?.marca);
  set('prov', it?.proveedor); set('cant', it?.cant || 1);
  set('urg', it?.urgencia || 'AGOTADO'); set('nota', it?.nota); set('buscar', '');
  document.getElementById('rp-resultados').innerHTML = '';
  document.getElementById('rp-title').textContent = id ? 'Editar producto por pedir' : 'Agregar producto por pedir';
  document.getElementById('rp-buscar-wrap').style.display = id ? 'none' : '';
  document.getElementById('rp-prov-list').innerHTML =
    _rpUnique('proveedor').map(v => `<option value="${escH(v)}">`).join('');
  document.getElementById('rp-marca-list').innerHTML =
    [...new Set([..._rpUnique('marca'), ...Catalog.getAll().map(p => p.marca).filter(Boolean)])]
      .sort().map(v => `<option value="${escH(v)}">`).join('');
  document.getElementById('modal-restock').classList.add('open');
  setTimeout(() => document.getElementById(desdeCatalogo && !id ? 'rp-buscar' : 'rp-nombre')?.focus(), 100);
}

function cerrarRestock() {
  document.getElementById('modal-restock').classList.remove('open');
}

function restockBuscarCatalogo(q) {
  const box = document.getElementById('rp-resultados');
  q = (q || '').toLowerCase().trim();
  if (q.length < 2) { box.innerHTML = ''; return; }
  const res = Catalog.getAll().filter(p =>
    [p.nombre, p.ref, p.marca].join(' ').toLowerCase().includes(q)).slice(0, 8);
  box.innerHTML = res.length ? res.map(p =>
    `<div onclick="restockElegirCatalogo(${p.id})" style="padding:8px 10px;border:1px solid var(--border);border-radius:6px;margin-top:4px;cursor:pointer;font-size:12px;background:#fff;">
      <strong>${escH(p.nombre)}</strong><br><span style="color:var(--muted);">${escH([p.ref, p.marca].filter(Boolean).join(' · '))}${p.saldo !== undefined && p.saldo !== '' ? ' · Saldo: ' + escH(p.saldo) : ''}</span></div>`).join('')
    : '<div style="font-size:12px;color:var(--muted);padding:6px;">Sin resultados — puedes llenarlo a mano abajo.</div>';
}

function restockElegirCatalogo(id) {
  const p = Catalog.getAll().find(x => x.id === id);
  if (!p) return;
  _rpCatId = p.id;
  document.getElementById('rp-nombre').value = p.nombre || '';
  document.getElementById('rp-ref').value = p.ref || '';
  document.getElementById('rp-marca').value = p.marca || '';
  // Reusar el proveedor de un pedido anterior del mismo producto
  const prev = Restock.getAll().find(i => i.proveedor && ((i.ref && i.ref === p.ref) || i.nombre === p.nombre));
  if (prev) document.getElementById('rp-prov').value = prev.proveedor;
  document.getElementById('rp-resultados').innerHTML = '';
  document.getElementById('rp-buscar').value = '';
  document.getElementById('rp-cant').select();
}

function guardarRestock() {
  const v = k => (document.getElementById('rp-' + k).value || '').trim();
  const nombre = v('nombre');
  if (!nombre) { toast('Escribe el nombre del producto', 'error'); return; }
  const data = {
    nombre, ref: v('ref'), marca: v('marca'), proveedor: v('prov'),
    cant: Math.max(1, parseInt(v('cant')) || 1), urgencia: v('urg'), nota: v('nota'),
  };
  if (_rpEditId) Restock.update(_rpEditId, data);
  else Restock.add({ ...data, catalogId: _rpCatId }, _rpUser());
  cerrarRestock();
  renderRestock();
  toast('✓ Guardado en la lista por pedir', 'success');
}

function restockToggle(id) {
  const it = Restock.get(id);
  if (!it) return;
  Restock.update(id, { estado: it.estado === 'PEDIDO' ? 'POR_PEDIR' : 'PEDIDO' });
  renderRestock();
}

function restockEliminar(id) {
  const it = Restock.get(id);
  if (!it || !confirm(`¿Eliminar "${it.nombre}" de la lista?`)) return;
  Restock.remove(id);
  renderRestock();
}

function _rpDeProveedor(n) {
  return Restock.getAll().filter(i => (i.proveedor || 'Sin proveedor') === n && i.estado === 'POR_PEDIR');
}

function restockMarcarProv(n) {
  const rows = _rpDeProveedor(n);
  if (!rows.length || !confirm(`¿Marcar ${rows.length} producto(s) de ${n} como pedidos?`)) return;
  rows.forEach(r => Restock.update(r.id, { estado: 'PEDIDO' }));
  renderRestock();
}

function restockCopiar(n) {
  const rows = _rpDeProveedor(n);
  if (!rows.length) { toast('No hay productos por pedir de este proveedor', 'error'); return; }
  const txt = `Pedido ORTHOWELL${n !== 'Sin proveedor' ? ' — ' + n : ''}\n\n` +
    rows.map(r => `• ${r.cant} x ${r.nombre}${r.ref ? ' (' + r.ref + ')' : ''}${r.marca ? ' — ' + r.marca : ''}${r.nota ? ' — ' + r.nota : ''}`).join('\n');
  (navigator.clipboard?.writeText(txt) || Promise.reject())
    .then(() => toast('📋 Pedido copiado — pégalo en WhatsApp o correo', 'success'))
    .catch(() => prompt('Copia el pedido:', txt));
}

// Agregar con un solo toque desde la Consulta de producto
function restockAgregarRapido(id) {
  const p = Catalog.getById(id);
  if (!p) return;
  const dup = Restock.getAll().find(i => i.estado === 'POR_PEDIR' &&
    ((i.catalogId && i.catalogId === p.id) || (i.ref && i.ref === p.ref && i.nombre === p.nombre)));
  if (dup) { toast('Ya está en «Por pedir»', 'error'); return; }
  const prev = Restock.getAll().find(i => i.proveedor && ((i.ref && i.ref === p.ref) || i.nombre === p.nombre));
  Restock.add({
    catalogId: p.id, nombre: p.nombre, ref: p.ref || '', marca: p.marca || '',
    proveedor: prev ? prev.proveedor : '', cant: 1,
    urgencia: Remisiones.disponible(p) > 0 ? 'POCAS' : 'AGOTADO',
  }, _rpUser());
  toast('📥 Agregado a «Por pedir»', 'success');
}
