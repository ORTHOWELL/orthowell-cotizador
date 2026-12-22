/**
 * remisiones-ui.js — Pestaña "Remisiones": lista, alianzas, nueva remisión,
 * facturar / devolver e impresión en formato FC013.
 */
const REM_LISTAS = { 1: 'precio', 2: 'precio2', 3: 'precio3' };
const REM_ESTADOS = {
  PENDIENTE: ['Pendiente', '#fef3c7', '#92400e'],
  PARCIAL:   ['Parcial',   '#dbeafe', '#1e40af'],
  CERRADA:   ['Cerrada',   '#dcfce7', '#166534'],
  ANULADA:   ['Anulada',   '#f3f4f6', '#6b7280'],
};
const _remAbiertas = new Set(); // detalles desplegados
let _remForm = null;            // remisión en edición
let _remMov = null;             // { remId, tipo }

const _remEl = id => document.getElementById(id);
const _remVal = id => (_remEl(id)?.value || '').trim();
const _remFecha = f => f ? f.split('-').reverse().join('/') : 'sin fecha';
const _remNum = v => Math.max(0, Number(v) || 0);

function _remUser() {
  try { const u = Auth.getUser(); return u?.email || ''; } catch(e) { return ''; }
}
function _remAbrirModal(id) { _remEl(id).classList.add('open'); }
function cerrarRemModal(id) { _remEl(id).classList.remove('open'); }

// ── LISTA ──────────────────────────────────────────────────────────
function renderRemisiones() {
  const box = _remEl('rem-list');
  if (!box) return;
  const sel = _remEl('rem-f-alianza');
  const cur = sel.value;
  sel.innerHTML = '<option value="">Todas las alianzas</option>' +
    Remisiones.getAlianzas().map(a => `<option value="${escH(a.id)}">${escH(a.nombre)} (${escH(a.prefijo)})</option>`).join('');
  sel.value = cur;

  const fa = sel.value;
  const fe = _remVal('rem-f-estado');
  const q = _remVal('rem-search').toLowerCase();
  const list = Remisiones.getAll().filter(r => {
    const e = Remisiones.estado(r);
    if (fe === 'ABIERTAS' ? !(e === 'PENDIENTE' || e === 'PARCIAL') : fe && e !== fe) return false;
    if (fa && r.alianzaId !== fa) return false;
    if (!q) return true;
    const a = Remisiones.getAlianza(r.alianzaId);
    return [r.numero, a?.nombre, ...r.items.map(i => i.ref + ' ' + i.nombre)].join(' ').toLowerCase().includes(q);
  });

  let unid = 0, valor = 0;
  list.forEach(r => {
    if (r.anulada) return;
    const t = Remisiones.totales(r);
    unid += t.unidadesPend; valor += t.pendiente;
  });
  _remEl('rem-count').textContent =
    `${list.length} remisión(es) · ${unid} unidades por facturar · ${fCOP(valor)}`;

  box.innerHTML = list.length ? list.map(_remCard).join('') :
    `<div style="text-align:center;color:var(--muted);padding:40px 10px;font-size:14px;">
      ${Remisiones.getAll().length ? 'No hay remisiones con ese filtro.'
        : 'Aún no hay remisiones. Crea una con «+ Nueva remisión» o carga las pendientes con «Importar Excel».'}</div>`;
}

function _remCard(r) {
  const a = Remisiones.getAlianza(r.alianzaId);
  const t = Remisiones.totales(r);
  const e = Remisiones.estado(r);
  const [txt, bg, color] = REM_ESTADOS[e];
  const id = escH(r.id);
  const abierta = e === 'PENDIENTE' || e === 'PARCIAL';
  const btn = (fn, label, extra = '') => `<button class="btn btn-sm ${extra}" onclick="${fn}">${label}</button>`;

  return `<div style="background:#fff;border:1px solid var(--border);border-radius:10px;margin-bottom:12px;overflow:hidden;${r.anulada ? 'opacity:.6;' : ''}">
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;justify-content:space-between;padding:12px 14px;">
      <div style="min-width:200px;flex:1;">
        <div style="font-weight:800;font-size:15px;">${escH(r.numero)}
          <span style="background:${bg};color:${color};padding:2px 8px;border-radius:10px;font-size:11px;margin-left:6px;">${txt}</span></div>
        <div style="font-size:12px;color:var(--muted);">${escH(a?.nombre || 'Alianza eliminada')} · ${_remFecha(r.fecha)}${r.vence ? ' · vence ' + _remFecha(r.vence) : ''}</div>
      </div>
      <div style="text-align:right;font-size:12px;">
        <div>Total <strong>${fCOP(t.total)}</strong> · ${t.unidades} und.</div>
        ${abierta ? `<div style="color:var(--orange);font-weight:700;">Por facturar ${fCOP(t.pendiente)} · ${t.unidadesPend} und.</div>` : ''}
      </div>
    </div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;padding:0 14px 10px;">
      ${btn(`remPDF('${id}')`, '📄 PDF')}
      ${abierta ? btn(`abrirRemMov('${id}','FACTURA')`, '🧾 Facturar', 'btn-primary') : ''}
      ${abierta ? btn(`abrirRemMov('${id}','DEVOLUCION')`, '↩ Devolución') : ''}
      ${!r.anulada && !(r.movimientos || []).length ? btn(`abrirRemision('${id}')`, '✏️ Editar') : ''}
      ${!r.anulada && !(r.movimientos || []).length ? btn(`remAnular('${id}')`, '🚫 Anular') : ''}
    </div>
    <details ${_remAbiertas.has(r.id) ? 'open' : ''} ontoggle="this.open?_remAbiertas.add('${id}'):_remAbiertas.delete('${id}')"
      style="border-top:1px solid #f0f0f0;">
      <summary style="padding:8px 14px;cursor:pointer;font-size:12px;font-weight:600;color:var(--text2);">Productos y movimientos</summary>
      <div style="padding:0 14px 10px;">
        ${r.items.map(it => {
          const l = Remisiones.linea(r, it);
          const mov = [l.fact ? 'Fact. ' + l.fact : '', l.dev ? 'Dev. ' + l.dev : ''].filter(Boolean).join(' · ');
          return `<div style="display:flex;gap:10px;justify-content:space-between;align-items:center;padding:6px 0;border-top:1px solid #f0f0f0;font-size:12px;">
            <div style="min-width:0;">${escH(it.nombre)}
              <div style="color:var(--muted);font-size:11px;"><span style="font-family:'DM Mono',monospace;">${escH(it.ref)}</span> · ${it.cant} × ${fCOP(it.precio)}${mov ? ' · ' + mov : ''}</div></div>
            <div style="white-space:nowrap;text-align:right;">Pend. <strong>${l.pend}</strong></div>
          </div>`;
        }).join('')}
        ${(r.movimientos || []).map(m => {
          const und = m.items.reduce((s, x) => s + x.cant, 0);
          const val = m.items.reduce((s, x) => s + x.cant * (r.items.find(i => i.lineId === x.lineId)?.precio || 0), 0);
          const fact = m.tipo === 'FACTURA';
          return `<div style="display:flex;gap:8px;align-items:center;font-size:12px;margin-top:6px;flex-wrap:wrap;">
            <span>${fact ? '🧾 Factura ' + escH(m.factura || 's/n') : '↩ Devolución'} · ${_remFecha(m.fecha)} · ${und} und. · ${fCOP(val)}
            ${fact && !Remisiones.facturaReflejada(m) ? '<span style="color:#b45309;">· aún no está en el saldo contable</span>' : ''}</span>
            <button class="btn btn-sm" title="Deshacer este movimiento" onclick="remQuitarMov('${id}','${escH(m.id)}')">✕</button>
          </div>`;
        }).join('')}
        ${r.notas ? `<div style="font-size:12px;color:var(--muted);margin-top:6px;">📝 ${escH(r.notas)}</div>` : ''}
      </div>
    </details>
  </div>`;
}

function _remRefrescar() {
  renderRemisiones();
  remisionesRefrescarVistas();
}

function remAnular(id) {
  const r = Remisiones.get(id);
  if (!r || !confirm(`¿Anular la remisión ${r.numero}? Sus productos volverán a contar como disponibles.`)) return;
  Remisiones.anular(id);
  _remRefrescar();
}

function remQuitarMov(remId, movId) {
  if (!confirm('¿Deshacer este movimiento? Las unidades vuelven a quedar pendientes.')) return;
  Remisiones.removeMovimiento(remId, movId);
  _remRefrescar();
}

// ── ALIANZAS ───────────────────────────────────────────────────────
function abrirAlianzas() {
  _remPintarAlianzas();
  remEditarAlianza('');
  _remAbrirModal('modal-alianzas');
}

function _remPintarAlianzas() {
  const list = Remisiones.getAlianzas();
  _remEl('al-list').innerHTML = list.length ? list.map(a =>
    `<div style="display:flex;justify-content:space-between;gap:8px;align-items:center;padding:6px 0;border-bottom:1px solid #f0f0f0;font-size:13px;">
      <span><strong>${escH(a.prefijo)}</strong> · ${escH(a.nombre)} <span style="color:var(--muted);">· Precio ${a.lista}</span></span>
      <span style="display:flex;gap:4px;">
        <button class="btn btn-sm" onclick="remEditarAlianza('${escH(a.id)}')">✏️</button>
        <button class="btn btn-sm" onclick="remBorrarAlianza('${escH(a.id)}')">🗑</button>
      </span></div>`).join('')
    : '<div style="font-size:12px;color:var(--muted);">Aún no hay alianzas.</div>';
}

function remEditarAlianza(id) {
  const a = id ? Remisiones.getAlianza(id) : null;
  const set = (k, v) => { _remEl('al-' + k).value = v ?? ''; };
  set('id', a?.id); set('nombre', a?.nombre); set('prefijo', a?.prefijo); set('nit', a?.nit);
  set('direccion', a?.direccion); set('telefono', a?.telefono); set('correo', a?.correo);
  set('lista', a?.lista || 3); set('siguiente', a?.siguiente || '');
  _remEl('al-form-title').textContent = a ? 'Editar alianza' : 'Nueva alianza';
}

function guardarAlianza() {
  const nombre = _remVal('al-nombre').toUpperCase();
  const prefijo = _remVal('al-prefijo').toUpperCase().replace(/[^A-ZÑ]/g, '');
  const id = _remVal('al-id');
  if (!nombre || !prefijo) { toast('El nombre y el prefijo son obligatorios', 'error'); return; }
  if (Remisiones.getAlianzas().some(a => a.prefijo === prefijo && a.id !== id)) {
    toast('Ese prefijo ya lo usa otra alianza', 'error'); return;
  }
  const a = Remisiones.saveAlianza({
    id, nombre, prefijo, nit: _remVal('al-nit'), direccion: _remVal('al-direccion'),
    telefono: _remVal('al-telefono'), correo: _remVal('al-correo'),
    lista: Number(_remVal('al-lista')) || 3, siguiente: parseInt(_remVal('al-siguiente')) || 0,
  });
  _remPintarAlianzas();
  remEditarAlianza('');
  renderRemisiones();
  // Si se abrió desde una remisión nueva, dejarla seleccionada
  if (_remForm && _remEl('modal-remision').classList.contains('open')) {
    _remOpcionesAlianza(_remForm.alianzaId || a.id);
    remCambiarAlianza();
  }
  toast('✓ Alianza guardada', 'success');
}

function remBorrarAlianza(id) {
  const a = Remisiones.getAlianza(id);
  if (!a) return;
  if (Remisiones.getAll().some(r => r.alianzaId === id && !r.anulada)) {
    toast('No se puede eliminar: tiene remisiones', 'error'); return;
  }
  if (!confirm(`¿Eliminar la alianza ${a.nombre}?`)) return;
  Remisiones.saveAlianza({ ...a, borrada: true });
  _remPintarAlianzas();
  renderRemisiones();
}

// ── NUEVA / EDITAR REMISIÓN ────────────────────────────────────────
function _remOpcionesAlianza(sel) {
  const el = _remEl('rm-alianza');
  el.innerHTML = '<option value="">Elige la alianza…</option>' +
    Remisiones.getAlianzas().map(a => `<option value="${escH(a.id)}">${escH(a.nombre)} (${escH(a.prefijo)})</option>`).join('');
  el.value = sel || '';
}

function abrirRemision(id) {
  const r = id ? Remisiones.get(id) : null;
  _remForm = r
    ? { id: r.id, alianzaId: r.alianzaId, consecutivo: r.consecutivo, numero: r.numero, items: r.items.map(i => ({ ...i })) }
    : { id: null, alianzaId: _remVal('rem-f-alianza'), items: [] };
  _remOpcionesAlianza(_remForm.alianzaId);
  _remEl('rm-title').textContent = r ? 'Editar remisión ' + r.numero : 'Nueva remisión';
  _remEl('rm-alianza').disabled = !!r;
  _remEl('rm-fecha').value = r ? r.fecha : Remisiones.ymd();
  _remEl('rm-vence').value = r?.vence || '';
  _remEl('rm-abono').value = r?.abono || '';
  _remEl('rm-notas').value = r?.notas || '';
  _remEl('rm-buscar').value = '';
  _remEl('rm-resultados').innerHTML = '';
  remCambiarAlianza();
  _remAbrirModal('modal-remision');
}

function remCambiarAlianza() {
  const id = _remVal('rm-alianza');
  const a = Remisiones.getAlianza(id);
  if (!_remForm.id) {
    if (id !== _remForm.alianzaId && a) {
      // Volver a poner precios según la lista de la alianza
      _remForm.items.forEach(it => {
        const p = Catalog.getById(it.catalogId);
        if (p) it.precio = p[REM_LISTAS[a.lista]] || 0;
      });
    }
    _remForm.alianzaId = id;
    _remEl('rm-numero').value = a ? String(Remisiones.siguienteNumero(id)).padStart(3, '0') : '';
  } else {
    _remEl('rm-numero').value = String(_remForm.consecutivo).padStart(3, '0');
  }
  _remEl('rm-prefijo').textContent = a ? a.prefijo : '—';
  _remEl('rm-lista').textContent = a ? `Precios con lista ${a.lista}${a.lista === 3 ? ' (aliados)' : ''}` : '';
  _remPintarItems();
}

function remBuscar(q) {
  const box = _remEl('rm-resultados');
  q = (q || '').toLowerCase().trim();
  if (q.length < 2) { box.innerHTML = ''; return; }
  const a = Remisiones.getAlianza(_remForm.alianzaId);
  if (!a) { box.innerHTML = '<div style="font-size:12px;color:var(--danger);padding:6px;">Primero elige la alianza.</div>'; return; }
  const words = q.split(/\s+/);
  const res = Catalog.getAll().filter(p => {
    const s = [p.nombre, p.ref, p.marca].join(' ').toLowerCase();
    return words.every(w => s.includes(w));
  }).slice(0, 10);
  box.innerHTML = res.length ? res.map(p =>
    `<div onclick="remAgregar(${p.id})" style="padding:8px 10px;border:1px solid var(--border);border-radius:6px;margin-top:4px;cursor:pointer;font-size:12px;background:#fff;">
      <strong>${escH(p.nombre)}</strong><br><span style="color:var(--muted);">${escH(p.ref || '')} · ${fCOP(p[REM_LISTAS[a.lista]] || 0)} · Disponible: ${Remisiones.disponible(p)}</span></div>`).join('')
    : '<div style="font-size:12px;color:var(--muted);padding:6px;">Sin resultados en el catálogo.</div>';
}

function remAgregar(catId) {
  const p = Catalog.getById(catId);
  const a = Remisiones.getAlianza(_remForm.alianzaId);
  if (!p || !a) return;
  const ya = _remForm.items.find(i => i.catalogId === p.id);
  if (ya) ya.cant += 1;
  else _remForm.items.push({
    catalogId: p.id, ref: p.ref || '', nombre: p.nombre, iva: p.iva || 0,
    cant: 1, precio: p[REM_LISTAS[a.lista]] || 0, sugerido: p.precio || 0,
  });
  _remEl('rm-buscar').value = '';
  _remEl('rm-resultados').innerHTML = '';
  _remPintarItems();
  _remEl('rm-buscar').focus();
}

function remItem(i, campo, valor) {
  const it = _remForm.items[i];
  if (!it) return;
  it[campo] = campo === 'cant' ? Math.max(1, parseInt(valor) || 1) : _remNum(valor);
  _remTotal();
}

function remQuitarItem(i) {
  _remForm.items.splice(i, 1);
  _remPintarItems();
}

function _remPintarItems() {
  const box = _remEl('rm-items');
  const inp = (i, campo, label, val, w) =>
    `<label style="font-size:10px;color:var(--muted);">${label}<input type="number" min="${campo === 'cant' ? 1 : 0}" value="${val}"
      oninput="remItem(${i},'${campo}',this.value)" style="display:block;width:${w}px;padding:5px;font-size:12px;"></label>`;
  box.innerHTML = _remForm.items.length ? _remForm.items.map((it, i) =>
    `<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;padding:8px 0;border-top:1px solid #f0f0f0;">
      <div style="flex:1 1 220px;min-width:0;font-size:12px;">${escH(it.nombre)}
        <div style="color:var(--muted);font-family:'DM Mono',monospace;font-size:11px;">${escH(it.ref)} · IVA ${it.iva}%</div></div>
      ${inp(i, 'cant', 'Cant.', it.cant, 60)}
      ${inp(i, 'precio', 'Vr unitario', it.precio, 90)}
      ${inp(i, 'sugerido', 'P. sugerido', it.sugerido, 90)}
      <button class="btn btn-sm" title="Quitar" onclick="remQuitarItem(${i})">✕</button>
    </div>`).join('')
    : '<div style="font-size:12px;color:var(--muted);padding:10px 0;">Busca arriba para agregar productos.</div>';
  _remTotal();
}

function _remTotal() {
  const total = _remForm.items.reduce((s, i) => s + i.cant * i.precio, 0);
  const und = _remForm.items.reduce((s, i) => s + i.cant, 0);
  _remEl('rm-total').textContent = `${und} unidades · Total ${fCOP(total)}`;
}

function guardarRemision() {
  const a = Remisiones.getAlianza(_remForm.alianzaId);
  if (!a) { toast('Elige la alianza', 'error'); return; }
  const n = parseInt(_remVal('rm-numero'));
  if (!(n > 0)) { toast('Escribe el número de la remisión', 'error'); return; }
  const fecha = _remVal('rm-fecha');
  if (!fecha) { toast('Escribe la fecha', 'error'); return; }
  if (!_remForm.items.length) { toast('Agrega al menos un producto', 'error'); return; }
  const numero = Remisiones.formatNumero(a, n);
  if (Remisiones.existeNumero(numero, _remForm.id)) { toast(`Ya existe la remisión ${numero}`, 'error'); return; }
  if (_remForm.items.some(i => !i.precio) && !confirm('Hay productos con valor unitario en $0. ¿Guardar así?')) return;

  Remisiones.save({
    ...(_remForm.id ? { id: _remForm.id } : { usuario: _remUser() }),
    alianzaId: a.id, consecutivo: n, numero, fecha, vence: _remVal('rm-vence'),
    abono: _remNum(_remVal('rm-abono')), notas: _remVal('rm-notas'), items: _remForm.items,
  });
  _remForm = null;
  cerrarRemModal('modal-remision');
  _remRefrescar();
  toast(`✓ Remisión ${numero} guardada`, 'success');
}

// ── FACTURAR / DEVOLVER ────────────────────────────────────────────
function abrirRemMov(remId, tipo) {
  const r = Remisiones.get(remId);
  if (!r) return;
  _remMov = { remId, tipo };
  const fact = tipo === 'FACTURA';
  _remEl('mv-title').textContent = `${fact ? '🧾 Facturar' : '↩ Devolución de'} ${r.numero}`;
  _remEl('mv-factura-wrap').style.display = fact ? '' : 'none';
  _remEl('mv-factura').value = '';
  _remEl('mv-fecha').value = Remisiones.ymd();
  _remEl('mv-items').innerHTML = r.items.map(it => {
    const { pend } = Remisiones.linea(r, it);
    if (pend <= 0) return '';
    return `<div style="display:flex;gap:10px;align-items:center;padding:6px 0;border-bottom:1px solid #f0f0f0;font-size:12px;">
      <input type="number" min="0" max="${pend}" value="${fact ? pend : 0}" data-line="${escH(it.lineId)}" data-precio="${Number(it.precio) || 0}"
        data-max="${pend}" oninput="_remTotalMov()" style="width:64px;padding:5px;">
      <div style="flex:1;min-width:0;">${escH(it.nombre)}<div style="color:var(--muted);">${escH(it.ref)} · ${fCOP(it.precio)} · pendientes ${pend}</div></div>
    </div>`;
  }).join('');
  _remTotalMov();
  _remAbrirModal('modal-remmov');
}

function _remInputsMov() { return [...document.querySelectorAll('#mv-items input')]; }

function remMovTodo(todo) {
  _remInputsMov().forEach(el => { el.value = todo ? el.dataset.max : 0; });
  _remTotalMov();
}

function _remTotalMov() {
  let und = 0, val = 0;
  _remInputsMov().forEach(el => { const c = _remNum(el.value); und += c; val += c * Number(el.dataset.precio); });
  _remEl('mv-total').textContent =
    `${und} unidades · ${fCOP(val)}${_remMov.tipo === 'FACTURA' ? ' (precios de la remisión)' : ''}`;
}

function guardarRemMov() {
  const fecha = _remVal('mv-fecha');
  if (!fecha) { toast('Escribe la fecha', 'error'); return; }
  const items = [];
  for (const el of _remInputsMov()) {
    const c = Number(el.value) || 0;
    if (c < 0 || c > Number(el.dataset.max) || !Number.isInteger(c)) {
      toast('Revisa las cantidades: no pueden superar lo pendiente', 'error'); return;
    }
    if (c > 0) items.push({ lineId: el.dataset.line, cant: c });
  }
  if (!items.length) { toast('Indica al menos una cantidad', 'error'); return; }
  Remisiones.addMovimiento(_remMov.remId, {
    tipo: _remMov.tipo, fecha, factura: _remMov.tipo === 'FACTURA' ? _remVal('mv-factura') : '',
    items, usuario: _remUser(),
  });
  cerrarRemModal('modal-remmov');
  _remRefrescar();
  toast(_remMov.tipo === 'FACTURA' ? '✓ Facturación registrada' : '✓ Devolución registrada', 'success');
}

// ── PDF FORMATO FC013 ──────────────────────────────────────────────
function _remLogo() {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      c.getContext('2d').drawImage(img, 0, 0);
      try { resolve({ data: c.toDataURL('image/png'), ratio: img.naturalWidth / img.naturalHeight }); }
      catch(e) { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = './icons/logo.png';
  });
}

async function _remDocumento(r) {
  const a = Remisiones.getAlianza(r.alianzaId) || {};
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'letter' });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  const M = 10, ancho = W - M * 2;
  const NARANJA = [237, 125, 49], DURAZNO = [252, 228, 214];
  const logo = await _remLogo();
  const money = n => Math.round(n).toLocaleString('es-CO');

  // Celda con borde, relleno y texto recortado al ancho
  const cell = (x, y, w, h, text, o = {}) => {
    if (o.fill) { doc.setFillColor(...o.fill); doc.rect(x, y, w, h, 'F'); }
    if (o.border !== false) doc.rect(x, y, w, h);
    doc.setFont('helvetica', o.bold ? 'bold' : 'normal');
    doc.setFontSize(o.size || 8);
    doc.setTextColor(...(o.color || [0, 0, 0]));
    let t = String(text ?? '');
    while (t && doc.getTextWidth(t) > w - 2) t = t.slice(0, -1);
    const tx = o.align === 'center' ? x + w / 2 : o.align === 'right' ? x + w - 1 : x + 1;
    doc.text(t, tx, y + h / 2 + (o.size || 8) * 0.12, { align: o.align || 'left' });
  };

  const COLS = [
    ['CAN', 9, 'center'], ['REF', 30, 'left'], ['DETALLE', 71, 'left'], ['IVA', 9, 'center'],
    ['VR UNITARIO', 24, 'right'], ['VR TOTAL', 24, 'right'],
  ];
  COLS.push(['PRECIO SUGERIDO', ancho - COLS.reduce((s, c) => s + c[1], 0), 'right']);
  const colX = i => M + COLS.slice(0, i).reduce((s, c) => s + c[1], 0);

  function encabezado() {
    doc.setDrawColor(0); doc.setLineWidth(0.2);
    let y = M;
    cell(M, y, ancho, 6, 'COMERCIALIZADORA DE PRODUCTOS Y EQUIPOS MEDICOS NIT. 900.441.119-4',
      { fill: NARANJA, bold: true, size: 9, align: 'center', color: [255, 255, 255], border: false });
    y += 6;
    const wLogo = 30, wCod = 46, wTit = ancho - wLogo - wCod;
    doc.rect(M, y, wLogo, 15);
    if (logo) {
      const h = Math.min(14, (wLogo - 2) / logo.ratio), w = h * logo.ratio;
      doc.addImage(logo.data, 'PNG', M + (wLogo - w) / 2, y + (15 - h) / 2, w, h);
    }
    cell(M + wLogo, y, wTit, 7.5, 'SISTEMA DE GESTIÓN DE CALIDAD', { align: 'center', size: 9 });
    cell(M + wLogo, y + 7.5, wTit, 7.5, 'REMISION / ACTA DE ENTREGA', { align: 'center', bold: true, size: 9 });
    [['Código:', 'FC013'], ['Versión:', '2'], ['Fecha:', '01/01/2022']].forEach((f, i) => {
      cell(M + wLogo + wTit, y + i * 5, 20, 5, f[0], { align: 'center' });
      cell(M + wLogo + wTit + 20, y + i * 5, wCod - 20, 5, f[1], { align: 'center' });
    });
    y += 16;

    const campo = (x, wl, wv, label, valor, o = {}) => {
      cell(x, y, wl, 5.5, label, { align: 'right', bold: o.bold, border: false });
      cell(x + wl, y, wv, 5.5, valor, { fill: DURAZNO, bold: o.bold });
    };
    const x2 = M + 116, x3 = M + 165;
    campo(M, 22, 92, 'CLIENTE:', a.nombre, { bold: true });
    campo(x2, 20, 28, 'ID / NIT:', a.nit);
    y += 5.5;
    campo(M, 22, 92, 'DIRECCION:', a.direccion);
    campo(x2, 20, 28, 'TELEFONO:', a.telefono);
    campo(x3, 13, ancho - 178, 'N°:', r.numero, { bold: true });
    y += 5.5;
    campo(M, 22, 92, 'CORREO:', a.correo);
    campo(x2, 20, 28, 'FECHA:', r.fecha ? _remFecha(r.fecha) : '', { bold: true });
    campo(x3, 13, ancho - 178, 'VENCE:', r.vence ? _remFecha(r.vence) : '');
    y += 7;
    COLS.forEach((c, i) => cell(colX(i), y, c[1], 6, c[0], { bold: true, align: 'center', size: i === 6 ? 6.5 : 7.5 }));
    return y + 6;
  }

  let y = encabezado();
  r.items.forEach(it => {
    if (y > H - 30) { doc.addPage(); y = encabezado(); }
    const vals = [it.cant, it.ref, it.nombre, it.iva, money(it.precio), money(it.cant * it.precio),
      it.sugerido ? money(it.sugerido) : ''];
    vals.forEach((v, i) => cell(colX(i), y, COLS[i][1], 5.2, v, { align: COLS[i][2], size: i === 2 ? 7 : 8 }));
    y += 5.2;
  });

  // Totales, firmas y pie
  if (y > H - 62) { doc.addPage(); y = encabezado(); }
  const total = Remisiones.totales(r).total;
  const abono = r.abono || 0;
  [['TOTAL', money(total)], ['ABONO', abono ? money(abono) : ''], ['SALDO', money(total - abono)]].forEach((f, i) => {
    cell(colX(4), y, COLS[4][1], 5.5, f[0], { align: 'center', bold: true, fill: i === 0 ? NARANJA : undefined });
    cell(colX(5), y, COLS[5][1], 5.5, f[1], { align: 'right', bold: true, fill: i === 0 ? NARANJA : undefined });
    y += 5.5;
  });
  y += 20;
  doc.line(M, y, M + 60, y);
  doc.line(W - M - 60, y, W - M, y);
  cell(M, y + 1, 60, 5, 'RECIBIDO Y ACEPTADO', { bold: true, border: false });
  cell(W - M - 60, y + 1, 60, 5, 'ELABORÓ', { bold: true, align: 'right', border: false });
  y += 10;
  cell(M + 30, y, ancho - 60, 6, 'Cra 32 # 17-02 Brr Maridiaz - Pasto (N)  ·  info@orthowell.com.co',
    { fill: NARANJA, bold: true, align: 'center', color: [255, 255, 255], border: false });
  cell(M + 30, y + 6, ancho - 60, 5, 'Tel. (2) 7316708  ·  WhatsApp 312 888 2378  ·  Facebook /orthowellpasto  ·  Instagram @orthowellpasto',
    { align: 'center', size: 7.5, border: false });
  return doc;
}

async function remPDF(id) {
  const r = Remisiones.get(id);
  if (!r) return;
  try {
    const doc = await _remDocumento(r);
    doc.save(`${r.numero}${r.fecha ? ' ' + _remFecha(r.fecha).replace(/\//g, '-') : ''}.pdf`);
  } catch(e) {
    console.error(e);
    toast('No se pudo generar el PDF', 'error');
  }
}
