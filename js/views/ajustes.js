// Ajustes de inventario (cuadre / toma física): se escribe lo que se CONTÓ de
// cada producto y el sistema calcula la diferencia contra lo que tenía. Los
// faltantes salen y los sobrantes entran al costo promedio, con su asiento.
import { api, catalogo } from '../api.js';
import { html, esc, num, cop, fecha, dia, hoy, toast, opciones, tabla, badge, descargarExcel } from '../ui.js';
import { columnaAnular, claseAnulado, activarAnulaciones } from '../anular.js';

const MOTIVOS = [
  ['conteo', 'Diferencia de conteo'],
  ['merma', 'Merma (deshidratación, porcionado)'],
  ['perdida', 'Pérdida (daño, vencido, hurto)'],
  ['consumo', 'Consumo interno u obsequio'],
];
const NOMBRE_MOTIVO = { ...Object.fromEntries(MOTIVOS), sobrante: 'Sobrante', sin_diferencia: 'Sin diferencia' };
const r3 = (n) => Math.round(Number(n) * 1000) / 1000;

export async function vistaAjustes(root) {
  const [bodegas, productos] = await Promise.all([catalogo('bodegas'), catalogo('productos')]);
  const conInventario = productos.filter((p) => p.maneja_inventario !== false);
  let bodegaId = (() => { try { return localStorage.getItem('aj_bodega'); } catch { return null; } })() || bodegas[0]?.id || '';
  let existencias = new Map(); // producto_id -> { cantidad, costo_promedio, producto, unidad_medida }
  let lineas = []; // { producto_id, producto, unidad, sistema, costo, contada: '', motivo: 'conteo', costo_manual: '' }

  root.innerHTML = html`
    <div class="page-head">
      <h1>Ajuste de inventario</h1>
      <span class="hint">Cuadre del inventario con el conteo físico: escribe lo que hay de verdad y el sistema ajusta la diferencia al costo promedio y la contabiliza.</span>
    </div>
    <div class="card">
      <h2>Nuevo ajuste (toma física)</h2>
      <div class="row">
        <label><span>Bodega</span><select id="aj-bodega">${opciones(bodegas, { texto: (b) => `${b.empresa} · ${b.nombre}`, grupo: 'empresa', seleccionado: bodegaId })}</select></label>
        <label class="w-sm"><span>Fecha</span><input id="aj-fecha" type="date" value="${hoy()}" /></label>
        <label><span>Observación</span><input id="aj-obs" placeholder="Ej. Conteo de fin de mes" /></label>
      </div>
      <div class="row" style="align-items:flex-end">
        <label><span>Agregar producto</span><select id="aj-producto"></select></label>
        <button type="button" class="btn-secondary w-sm" id="aj-agregar">+ Agregar</button>
        <button type="button" class="btn-secondary" id="aj-todos">Cargar todos los de la bodega</button>
      </div>
      <p class="muted">Escribe la cantidad <b>contada</b>. Los productos que dejes en blanco no se ajustan. En los faltantes escoge el motivo: define a qué cuenta va la pérdida.</p>
      <div id="aj-lineas"></div>
      <div id="aj-resumen" class="kpis" style="margin-top:12px"></div>
      <div class="row" style="margin-top:12px">
        <button type="button" class="btn-primary" id="aj-guardar" disabled>Revisar y guardar ajuste</button>
        <button type="button" class="btn-secondary" id="aj-limpiar">Limpiar</button>
      </div>
      <div id="aj-confirmar" hidden style="margin-top:12px"></div>
    </div>
    <div class="card" style="margin-top:20px">
      <h2>Ajustes registrados</h2>
      <div id="aj-lista"></div>
    </div>
    <div class="card" id="aj-card-detalle" style="margin-top:20px" hidden>
      <h2 id="aj-titulo-detalle">Ajuste</h2>
      <div id="aj-detalle"></div>
    </div>
  `;

  const $ = (s) => root.querySelector(s);
  const selBodega = $('#aj-bodega');
  const selProducto = $('#aj-producto');
  const contLineas = $('#aj-lineas');
  const btnGuardar = $('#aj-guardar');
  const cajaConfirmar = $('#aj-confirmar');

  // ---------------------------------------------------------------- líneas
  function nuevaLinea(productoId) {
    const p = conInventario.find((x) => x.id === productoId);
    const e = existencias.get(productoId);
    return {
      producto_id: productoId,
      producto: e?.producto || `${p?.codigo ? `${p.codigo} · ` : ''}${p?.nombre || ''}`,
      unidad: e?.unidad_medida || p?.unidad_medida || '',
      sistema: r3(e?.cantidad || 0),
      costo: Number(e?.costo_promedio || 0),
      contada: '', motivo: 'conteo', costo_manual: '',
    };
  }

  const calc = (l) => {
    if (l.contada === '' || l.contada === null) return null;
    const dif = r3(Number(l.contada) - l.sistema);
    const costo = dif > 0 && !(l.costo > 0) ? Number(l.costo_manual) || 0 : l.costo;
    return { dif, costo, valor: Math.abs(dif) * costo };
  };

  // Columnas de la tabla de conteo. Las de índice 3 a 6 dependen de lo contado
  // y se actualizan solas al escribir, sin repintar la casilla (no se pierde el cursor).
  const COLUMNAS = [
    { titulo: 'Producto', render: (l) => esc(l.producto) },
    { titulo: 'En sistema', num: true, render: (l) => `${num(l.sistema)} ${esc(l.unidad)}` },
    { titulo: 'Contado', num: true, render: (l) => `<input type="number" step="0.001" min="0" class="w-xs" data-i="${lineas.indexOf(l)}" data-campo="contada" value="${esc(l.contada)}" placeholder="—" />` },
    { titulo: 'Diferencia', num: true, render: (l) => { const c = calc(l); return c ? `<b class="${c.dif < 0 ? 'error' : c.dif > 0 ? 'ok' : 'muted'}">${c.dif > 0 ? '+' : ''}${num(c.dif)}</b>` : '<span class="muted">—</span>'; } },
    { titulo: 'Costo u.', num: true, render: (l) => { const c = calc(l); return c && c.dif > 0 && !(l.costo > 0) ? `<input type="number" step="1" min="1" class="w-xs" data-i="${lineas.indexOf(l)}" data-campo="costo_manual" value="${esc(l.costo_manual)}" placeholder="Costo" title="Este producto no tiene costo en la bodega: escribe el costo unitario (si lo dejas vacío se usa el último costo conocido)" />` : cop(l.costo); } },
    { titulo: 'Valor', num: true, render: (l) => { const c = calc(l); return c && c.dif !== 0 ? cop(c.valor) : '<span class="muted">—</span>'; } },
    { titulo: 'Motivo', render: (l) => { const c = calc(l); if (!c || c.dif === 0) return '<span class="muted">—</span>'; if (c.dif > 0) return badge('Sobrante', 'ok'); return `<select data-i="${lineas.indexOf(l)}" data-campo="motivo">${MOTIVOS.map(([v, t]) => `<option value="${v}"${v === l.motivo ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`; } },
    { titulo: '', render: (l) => `<button type="button" class="btn-link" data-quitar="${lineas.indexOf(l)}" title="Quitar">✕</button>` },
  ];

  function pintarLineas() {
    cajaConfirmar.hidden = true;
    contLineas.innerHTML = lineas.length
      ? tabla({ columnas: COLUMNAS, filas: lineas })
      : '<p class="empty">Agrega productos o carga todos los de la bodega para empezar el conteo.</p>';
    pintarResumen();
  }

  // Repinta solo las celdas que dependen de lo contado (diferencia, costo si no
  // tiene, valor y motivo); la celda donde se escribe no se toca.
  function actualizarFila(i, tr, campoEditado) {
    const l = lineas[i];
    for (const col of [3, 4, 5, 6]) {
      if (col === 4 && campoEditado === 'costo_manual') continue;
      if (tr.children[col]) tr.children[col].innerHTML = COLUMNAS[col].render(l);
    }
  }

  function pintarResumen() {
    let contados = 0; let falt = 0; let sobr = 0; let nf = 0; let ns = 0;
    for (const l of lineas) {
      const c = calc(l);
      if (!c) continue;
      contados++;
      if (c.dif < 0) { falt += c.valor; nf++; } else if (c.dif > 0) { sobr += c.valor; ns++; }
    }
    $('#aj-resumen').innerHTML = contados ? html`
      <div><span>Productos contados</span><b>${contados}</b></div>
      <div><span>Faltantes (${nf})</span><b class="error">${cop(falt)}</b></div>
      <div><span>Sobrantes (${ns})</span><b>${cop(sobr)}</b></div>
      <div><span>Efecto neto</span><b>${cop(sobr - falt)}</b></div>` : '';
    btnGuardar.disabled = contados === 0;
    return { contados, falt, sobr, nf, ns };
  }

  contLineas.addEventListener('input', (e) => {
    const el = e.target.closest('[data-i]');
    if (!el || el.tagName === 'SELECT') return;
    const i = Number(el.dataset.i);
    lineas[i][el.dataset.campo] = el.value;
    actualizarFila(i, el.closest('tr'), el.dataset.campo);
    cajaConfirmar.hidden = true;
    pintarResumen();
  });
  contLineas.addEventListener('change', (e) => {
    const el = e.target.closest('select[data-i]');
    if (el) { lineas[Number(el.dataset.i)].motivo = el.value; cajaConfirmar.hidden = true; }
  });
  contLineas.addEventListener('click', (e) => {
    const b = e.target.closest('[data-quitar]');
    if (b) { lineas.splice(Number(b.dataset.quitar), 1); pintarLineas(); pintarSelectorProductos(); }
  });

  function pintarSelectorProductos() {
    const usados = new Set(lineas.map((l) => l.producto_id));
    const lista = conInventario.filter((p) => !usados.has(p.id));
    selProducto.innerHTML = opciones(lista, {
      vacio: 'Producto…',
      texto: (p) => { const e = existencias.get(p.id); return `${p.codigo ? `${p.codigo} · ` : ''}${p.nombre}${e ? ` — ${num(e.cantidad)} ${p.unidad_medida}` : ''}`; },
    });
  }

  async function cargarBodega() {
    bodegaId = selBodega.value;
    try { localStorage.setItem('aj_bodega', bodegaId); } catch { /* sin storage */ }
    const ex = await api(`/inventario/existencias?bodega_id=${bodegaId}`);
    existencias = new Map(ex.map((e) => [e.producto_id, e]));
    // Si ya había líneas, se refresca lo que dice el sistema para esta bodega.
    lineas = lineas.map((l) => ({ ...nuevaLinea(l.producto_id), contada: l.contada, motivo: l.motivo, costo_manual: l.costo_manual }));
    pintarSelectorProductos();
    pintarLineas();
  }

  $('#aj-agregar').addEventListener('click', () => {
    if (!selProducto.value) return toast('Escoge un producto', 'error');
    lineas.push(nuevaLinea(selProducto.value));
    pintarSelectorProductos();
    pintarLineas();
    contLineas.querySelector(`[data-i="${lineas.length - 1}"][data-campo="contada"]`)?.focus();
  });
  $('#aj-todos').addEventListener('click', () => {
    const usados = new Set(lineas.map((l) => l.producto_id));
    // Todo lo que tiene o ha tenido existencia en la bodega.
    for (const e of existencias.values()) if (!usados.has(e.producto_id) && conInventario.some((p) => p.id === e.producto_id)) lineas.push(nuevaLinea(e.producto_id));
    if (!lineas.length) toast('Esta bodega no tiene productos con existencia: agrégalos uno por uno', '');
    pintarSelectorProductos();
    pintarLineas();
  });
  $('#aj-limpiar').addEventListener('click', () => { lineas = []; $('#aj-obs').value = ''; pintarSelectorProductos(); pintarLineas(); });
  selBodega.addEventListener('change', cargarBodega);

  // ------------------------------------------------------- guardar (2 pasos)
  btnGuardar.addEventListener('click', () => {
    const r = pintarResumen();
    const b = bodegas.find((x) => x.id === bodegaId);
    cajaConfirmar.hidden = false;
    cajaConfirmar.innerHTML = html`
      <div class="aviso">
        <p><b>Confirma el ajuste de ${esc(b ? `${b.empresa} · ${b.nombre}` : '')}</b> con fecha ${esc(dia($('#aj-fecha').value))}:
          ${r.contados} productos contados · ${r.nf} faltantes por ${cop(r.falt)} · ${r.ns} sobrantes por ${cop(r.sobr)}.</p>
        <p class="muted">Las existencias quedan exactamente en lo contado y se genera el asiento contable. Si te equivocas, el administrador puede anular el ajuste.</p>
        <div class="row"><button type="button" class="btn-primary" id="aj-confirmar-si">Confirmar ajuste</button>
        <button type="button" class="btn-secondary" id="aj-confirmar-no">Volver a revisar</button></div>
      </div>`;
    $('#aj-confirmar-no').onclick = () => { cajaConfirmar.hidden = true; };
    $('#aj-confirmar-si').onclick = async (ev) => {
      ev.target.disabled = true;
      try {
        const items = lineas.filter((l) => calc(l)).map((l) => ({
          producto_id: l.producto_id, cantidad_contada: Number(l.contada), motivo: l.motivo,
          costo_unitario: Number(l.costo_manual) || undefined,
        }));
        const res = await api('/ajustes-inventario', {
          method: 'POST', body: { bodega_id: bodegaId, fecha: $('#aj-fecha').value || undefined, observacion: $('#aj-obs').value, items },
        });
        toast(`Ajuste ${res.documento} guardado: ${res.faltantes} faltantes (${cop(res.valor_faltante)}) y ${res.sobrantes} sobrantes (${cop(res.valor_sobrante)})`, 'ok');
        lineas = []; $('#aj-obs').value = '';
        await Promise.all([cargarBodega(), cargarLista()]);
        verAjuste(res.id);
      } catch (err) {
        toast(err.message, 'error');
        ev.target.disabled = false;
      }
    };
  });

  // ------------------------------------------------------------ lista/detalle
  async function cargarLista() {
    const filas = await api('/ajustes-inventario');
    $('#aj-lista').innerHTML = tabla({
      columnas: [
        { titulo: 'Ajuste', render: (a) => `<span class="mono">${esc(a.documento)}</span>` },
        { titulo: 'Fecha', render: (a) => dia(a.fecha) },
        { titulo: 'Bodega', render: (a) => `${esc(a.empresa)} <span class="muted">/ ${esc(a.bodega)}</span>` },
        { titulo: 'Productos', num: true, render: (a) => `${a.productos}${a.con_diferencia ? ` <span class="muted">(${a.con_diferencia} con diferencia)</span>` : ''}` },
        { titulo: 'Faltante', num: true, render: (a) => (Number(a.valor_faltante) ? `<span class="error">${cop(a.valor_faltante)}</span>` : '—') },
        { titulo: 'Sobrante', num: true, render: (a) => (Number(a.valor_sobrante) ? cop(a.valor_sobrante) : '—') },
        { titulo: 'Observación', render: (a) => esc(a.observacion || '') },
        { titulo: 'Por', render: (a) => esc(a.usuario || '') },
        columnaAnular('ajuste', (a) => `el ajuste ${a.documento}`),
      ],
      filas,
      vacio: 'Todavía no hay ajustes de inventario.',
      filaAttrs: (a) => `class="clickable${claseAnulado(a)}" data-id="${esc(a.id)}"`,
    });
  }

  let detalleActual = null;
  async function verAjuste(id) {
    const a = await api(`/ajustes-inventario/${id}`);
    detalleActual = a;
    $('#aj-card-detalle').hidden = false;
    $('#aj-titulo-detalle').textContent = `Ajuste ${a.documento} · ${a.empresa} / ${a.bodega}`;
    $('#aj-detalle').innerHTML = html`
      <p class="muted">${esc(dia(a.fecha))} · registrado ${esc(fecha(a.creado_en))}${a.usuario ? ` por ${esc(a.usuario)}` : ''}${a.observacion ? ` · ${esc(a.observacion)}` : ''}
        ${a.estado === 'anulado' ? ` · ${badge('Anulado', 'danger')} ${esc(a.motivo_anulacion || '')}` : ''}</p>
      ${tabla({
        columnas: [
          { titulo: 'Producto', campo: 'producto' },
          { titulo: 'En sistema', num: true, render: (i) => `${num(i.cantidad_sistema)} ${esc(i.unidad_medida)}` },
          { titulo: 'Contado', num: true, render: (i) => num(i.cantidad_contada) },
          { titulo: 'Diferencia', num: true, render: (i) => (Number(i.diferencia) ? `<b class="${Number(i.diferencia) < 0 ? 'error' : 'ok'}">${Number(i.diferencia) > 0 ? '+' : ''}${num(i.diferencia)}</b>` : '—') },
          { titulo: 'Costo u.', num: true, render: (i) => cop(i.costo_unitario) },
          { titulo: 'Valor', num: true, render: (i) => (Number(i.diferencia) ? cop(Math.abs(Number(i.diferencia)) * Number(i.costo_unitario)) : '—') },
          { titulo: 'Motivo', render: (i) => esc(NOMBRE_MOTIVO[i.motivo] || i.motivo) },
        ],
        filas: a.items,
      })}
      <div class="row" style="margin-top:10px"><button type="button" class="btn-secondary" id="aj-excel">Descargar Excel</button></div>`;
    $('#aj-excel').onclick = () => descargarExcel({
      nombreArchivo: `${a.documento}.xlsx`, hoja: a.documento,
      columnas: [
        { titulo: 'Producto', campo: 'producto', ancho: 32 }, { titulo: 'Unidad', campo: 'unidad_medida', ancho: 8 },
        { titulo: 'En sistema', valor: (i) => Number(i.cantidad_sistema) }, { titulo: 'Contado', valor: (i) => Number(i.cantidad_contada) },
        { titulo: 'Diferencia', valor: (i) => Number(i.diferencia) }, { titulo: 'Costo unitario', valor: (i) => Number(i.costo_unitario) },
        { titulo: 'Valor', valor: (i) => Math.round(Number(i.diferencia) * Number(i.costo_unitario) * 100) / 100 },
        { titulo: 'Motivo', valor: (i) => NOMBRE_MOTIVO[i.motivo] || i.motivo, ancho: 28 },
      ],
      filas: a.items,
    });
    $('#aj-card-detalle').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  $('#aj-lista').addEventListener('click', (e) => {
    if (e.target.closest('[data-anular]')) return;
    const tr = e.target.closest('tr[data-id]');
    if (tr) verAjuste(tr.dataset.id).catch((err) => toast(err.message, 'error'));
  });
  activarAnulaciones($('#aj-lista'), async () => {
    await Promise.all([cargarBodega(), cargarLista()]);
    if (detalleActual) await verAjuste(detalleActual.id);
  });

  await Promise.all([cargarBodega(), cargarLista()]);
}
