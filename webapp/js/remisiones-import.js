/**
 * remisiones-import.js — Carga remisiones pendientes desde Excel con formato FC013
 * (una hoja por remisión). Muestra una vista previa antes de guardar.
 */
let _remImp = []; // remisiones leídas, a la espera de confirmación

// Lee una hoja; devuelve null si no es una remisión con productos
function _remParseHoja(ws, hoja) {
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true, range: 'A1:L300' });
  const txt = v => String(v ?? '').trim();
  const up = v => txt(v).toUpperCase();
  const num = v => typeof v === 'number' ? v : Number(txt(v).replace(/[^0-9.\-]/g, '')) || 0;

  const h = rows.findIndex(r => r.some(c => up(c) === 'CAN') && r.some(c => up(c) === 'REF'));
  if (h < 0) return null;
  const col = name => rows[h].findIndex(c => up(c).replace(/\s+/g, ' ') === name);
  const C = { can: col('CAN'), ref: col('REF'), det: col('DETALLE'), iva: col('IVA'),
    unit: col('VR UNITARIO'), total: col('VR TOTAL'), sug: col('PRECIO SUGERIDO') };
  if (C.unit < 0) return null;

  // Valor a la derecha de una etiqueta del encabezado
  const campo = (test, fila) => {
    for (let i = 0; i < h; i++) {
      if (fila !== undefined && i !== fila) continue;
      const j = rows[i].findIndex(c => test(up(c)));
      if (j >= 0) return { fila: i, valor: rows[i][j + 1], etiqueta: txt(rows[i][j]) };
    }
    return { fila: -1, valor: '', etiqueta: '' };
  };
  const fechaDe = v => {
    if (typeof v === 'number' && v > 20000) {
      const d = XLSX.SSF.parse_date_code(v);
      return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
    }
    const m = txt(v).match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
    return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : '';
  };

  const vence = campo(t => t.startsWith('VENCE'));
  // Hay dos etiquetas "Fecha": la del formato (arriba) y la de la remisión (junto a "Vence")
  const fecha = campo(t => t.startsWith('FECHA'), vence.fila >= 0 ? vence.fila : undefined);
  const nro = campo(t => /^N\s*[°º.]/.test(t));

  const delNombre = hoja.trim().match(/^([A-ZÑ]+)\s*-?\s*0*(\d+)/i);
  let prefijo = up(nro.etiqueta.split(':')[1] || '').replace(/[^A-ZÑ]/g, '');
  let consecutivo = parseInt(txt(nro.valor).replace(/\D/g, '')) || 0;
  if (!prefijo && delNombre) prefijo = delNombre[1].toUpperCase();
  if (!consecutivo && delNombre) consecutivo = parseInt(delNombre[2]);
  if (!prefijo || !consecutivo) return null;

  const items = [];
  let abono = 0;
  let enTotales = false;
  for (let i = h + 1; i < rows.length; i++) {
    const r = rows[i];
    if (r.some(c => up(c) === 'TOTAL')) { enTotales = true; continue; }
    if (enTotales) {
      if (r.some(c => up(c) === 'ABONO')) { abono = num(r[C.total]); break; }
      continue;
    }
    const cant = num(r[C.can]);
    const ref = txt(r[C.ref]);
    if (!ref || !(cant > 0)) continue;
    items.push({
      ref, cant, nombre: txt(r[C.det]), iva: num(r[C.iva]),
      precio: num(r[C.unit]), sugerido: C.sug >= 0 ? num(r[C.sug]) : 0,
    });
  }
  if (!items.length) return null;

  const tier = rows.slice(0, h).map(r => r[0]).find(v => v === 1 || v === 2 || v === 3);
  return {
    hoja, prefijo, consecutivo, abono, items,
    fecha: fechaDe(fecha.valor), vence: fechaDe(vence.valor),
    cliente: {
      nombre: up(campo(t => t.startsWith('CLIENTE')).valor),
      nit: txt(campo(t => t.startsWith('ID')).valor),
      direccion: txt(campo(t => t.startsWith('DIRECCION') || t.startsWith('DIRECCIÓN')).valor),
      telefono: txt(campo(t => t.startsWith('TELEFONO') || t.startsWith('TELÉFONO')).valor),
      correo: txt(campo(t => t.startsWith('CORREO')).valor),
      lista: tier || 3,
    },
  };
}

// Completa cada ítem con el catálogo (por referencia)
function _remCruzar(rem) {
  const porRef = new Map(Catalog.getAll().filter(p => p.ref).map(p => [Remisiones.normRef(p.ref), p]));
  const lista = REM_LISTAS[rem.cliente.lista];
  rem.sinCatalogo = [];
  rem.sinValor = 0;
  rem.items.forEach(it => {
    const p = porRef.get(Remisiones.normRef(it.ref));
    if (p) {
      it.catalogId = p.id;
      it.nombre ||= p.nombre;
      if (!it.precio) { it.precio = p[lista] || 0; rem.sinValor++; }
      it.sugerido ||= p.precio || 0;
    } else {
      it.catalogId = null;
      rem.sinCatalogo.push(it.ref);
    }
  });
  const a = Remisiones.getAlianzas().find(x => x.prefijo === rem.prefijo);
  rem.alianza = a || null;
  rem.numero = rem.prefijo + String(rem.consecutivo).padStart(3, '0');
  rem.repetida = Remisiones.existeNumero(rem.numero);
}

async function remImportarArchivos(e) {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length) return;
  _remImp = [];
  try {
    for (const file of files) {
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      for (const nombre of wb.SheetNames) {
        const rem = _remParseHoja(wb.Sheets[nombre], nombre);
        if (!rem) continue;
        if (_remImp.some(x => x.prefijo === rem.prefijo && x.consecutivo === rem.consecutivo)) continue;
        _remCruzar(rem);
        _remImp.push(rem);
      }
    }
  } catch(err) {
    console.error(err);
    toast('No se pudo leer el Excel: ' + err.message, 'error');
    return;
  }
  if (!_remImp.length) { toast('No encontré remisiones con productos en el archivo', 'error'); return; }
  _remPintarImport();
  _remAbrirModal('modal-remimport');
}

function _remPintarImport() {
  _remEl('imp-list').innerHTML = _remImp.map((r, i) => {
    const total = r.items.reduce((s, x) => s + x.cant * x.precio, 0);
    const und = r.items.reduce((s, x) => s + x.cant, 0);
    const avisos = [];
    if (r.repetida) avisos.push('Ya está registrada: no se vuelve a cargar.');
    if (!r.alianza) avisos.push(`Se creará la alianza «${r.cliente.nombre || r.prefijo}» (${r.prefijo}).`);
    if (!r.fecha) avisos.push('Sin fecha: podrás ponerla con «Editar».');
    if (r.sinCatalogo.length) avisos.push(`Referencias que no están en el catálogo (no se descuentan del saldo): ${r.sinCatalogo.join(', ')}`);
    if (r.sinValor) avisos.push(`${r.sinValor} producto(s) sin valor en el Excel: se usó el precio actual.`);
    return `<label style="display:flex;gap:10px;align-items:flex-start;padding:10px 0;border-bottom:1px solid #f0f0f0;font-size:13px;cursor:pointer;">
      <input type="checkbox" data-i="${i}" ${r.repetida ? 'disabled' : 'checked'} style="margin-top:3px;width:auto;">
      <span style="flex:1;min-width:0;">
        <strong>${escH(r.numero)}</strong> · ${escH(r.cliente.nombre)} · ${_remFecha(r.fecha)}
        <div>${r.items.length} líneas · ${und} unidades · <strong>${fCOP(total)}</strong></div>
        ${avisos.map(a => `<div style="font-size:11px;color:#b45309;">⚠️ ${escH(a)}</div>`).join('')}
      </span></label>`;
  }).join('');
}

function remConfirmarImport() {
  const elegidas = [..._remEl('imp-list').querySelectorAll('input:checked')].map(el => _remImp[Number(el.dataset.i)]);
  if (!elegidas.length) { toast('No hay remisiones marcadas', 'error'); return; }
  elegidas.forEach(r => {
    let a = Remisiones.getAlianzas().find(x => x.prefijo === r.prefijo);
    if (!a) a = Remisiones.saveAlianza({ ...r.cliente, nombre: r.cliente.nombre || r.prefijo, prefijo: r.prefijo, siguiente: 0 });
    Remisiones.save({
      alianzaId: a.id, consecutivo: r.consecutivo, numero: r.numero, fecha: r.fecha, vence: r.vence,
      abono: r.abono, notas: '', items: r.items, usuario: _remUser(),
    });
  });
  _remImp = [];
  cerrarRemModal('modal-remimport');
  _remRefrescar();
  toast(`✓ ${elegidas.length} remisión(es) cargadas`, 'success');
}
