// Facturas electrónicas de proveedores que llegan por correo: se revisan, se
// clasifican una vez por proveedor y el sistema recuerda cómo contabilizarlas.
import { api, catalogo, session, abrirPdf } from '../api.js';
import { html, esc, cop, num, dia, fecha, toast, opciones, tabla, badge, alEnviar } from '../ui.js';

const TABS = [
  ['por_revisar', 'Por revisar'], ['contabilizada', 'Contabilizadas'], ['ya_registrada', 'Ya estaban registradas'],
  ['anterior', 'Anteriores a la fecha de inicio'], ['descartada', 'Descartadas'],
];
const CLASE = { factura: 'Factura', nota_credito: 'Nota crédito', nota_debito: 'Nota débito' };

export async function vistaFacturasRecibidas(contenedor, params) {
  // Elemento propio: el contenedor es el mismo para todas las pantallas y sus eventos se acumularían.
  const root = document.createElement('div');
  const admin = session.usuario?.rol === 'admin';
  const [cat, bodegas, productos] = await Promise.all([api('/gastos/catalogos'), catalogo('bodegas'), catalogo('productos')]);
  const categorias = Object.entries(cat.categorias).map(([id, c]) => ({ id, ...c }));
  let tab = TABS.some(([t]) => t === params?.get('ver')) ? params.get('ver') : 'por_revisar';

  root.innerHTML = html`
    <div class="page-head">
      <h1>Facturas por correo</h1>
      <span class="hint">Facturas electrónicas de proveedores. Quedan como cuenta por pagar; el pago se registra en <a href="#cartera">Cartera</a>.</span>
    </div>
    <div class="row" style="align-items:center;margin-bottom:12px">
      <button type="button" class="btn-primary" style="flex:0 0 auto" id="fr-revisar">Revisar correo ahora</button>
      <button type="button" class="btn-secondary" style="flex:0 0 auto" id="fr-config-btn" ${admin ? '' : 'hidden'}>Configurar buzón</button>
      <span class="muted" id="fr-estado"></span>
    </div>
    <div class="card" id="fr-config" hidden></div>
    <div class="tabs" id="fr-tabs"></div>
    <div class="card" id="fr-detalle" hidden style="margin-bottom:20px"></div>
    <div class="card" id="fr-lista"></div>`;
  contenedor.replaceChildren(root);
  const q = (s) => root.querySelector(s);

  function comoQueda(f) {
    if (f.estado === 'procesando') return badge('Procesando…', 'warn');
    if (f.estado !== 'por_revisar') {
      if (f.compra_id) return f.estado_compra === 'anulado' ? badge('Registro anulado', 'danger') : esc(f.registrada_como === 'gasto' ? 'Gasto' : 'Compra') + (f.automatica ? ` ${badge('automática', '')}` : '');
      return '—';
    }
    if (f.clase !== 'factura') return badge(CLASE[f.clase], 'warn');
    if (!f.regla_clase) return badge('Proveedor nuevo', 'warn');
    return `${esc(f.empresa_destino)} · ${esc(f.regla_clase === 'gasto' ? cat.categorias[f.regla_categoria]?.nombre || 'Gasto' : 'Inventario')}`;
  }

  async function cargar() {
    const { facturas, cuentas } = await api(`/facturas-recibidas?estado=${tab}`);
    q('#fr-tabs').innerHTML = TABS.map(([t, n]) => `<button type="button" data-tab="${t}" class="${t === tab ? 'active' : ''}">${n}${cuentas[t] ? ` (${cuentas[t]})` : ''}</button>`).join('');
    q('#fr-lista').innerHTML = tabla({
      columnas: [
        { titulo: 'Fecha', render: (f) => dia(f.fecha) },
        { titulo: 'Empresa', render: (f) => (f.empresa ? esc(f.empresa) : badge(`NIT ${f.receptor_nit}`, 'danger')) },
        { titulo: 'Proveedor', render: (f) => `${esc(f.proveedor_nombre)}<br><span class="muted">${esc(f.numero)}</span>${f.aviso ? `<br><span class="error">${esc(f.aviso)}</span>` : ''}` },
        { titulo: tab === 'por_revisar' ? 'Va a quedar en' : 'Registrada como', render: comoQueda },
        { titulo: 'IVA', num: true, render: (f) => (Number(f.iva) ? cop(f.iva) : '—') },
        { titulo: 'Total', num: true, render: (f) => cop(f.total) },
        { titulo: '', render: (f) => (f.tiene_pdf ? `<button type="button" class="btn-link" data-pdf="${f.id}" data-numero="${esc(f.numero)}">PDF</button>` : '') },
      ],
      filas: facturas,
      vacio: tab === 'por_revisar' ? 'No hay facturas por revisar.' : 'No hay facturas aquí.',
      filaAttrs: (f) => `class="clickable" data-id="${f.id}"`,
    });
  }

  async function abrir(id) {
    const f = await api(`/facturas-recibidas/${id}`);
    const p = f.propuesta;
    const caja = q('#fr-detalle');
    const pendiente = ['por_revisar', 'anterior'].includes(f.estado);
    const manual = f.clase !== 'factura' || f.datos.moneda !== 'COP' || !f.destinos.length;
    const reabrible = ['descartada', 'anterior'].includes(f.estado) || (['contabilizada', 'ya_registrada'].includes(f.estado) && f.estado_compra !== 'vigente');
    caja.hidden = false;
    caja.innerHTML = html`
      <div class="row" style="align-items:start">
        <h2>${esc(CLASE[f.clase])} ${esc(f.numero)} · ${esc(f.proveedor_nombre)}</h2>
        <button type="button" class="btn-icon w-xs" data-cerrar title="Cerrar">✕</button>
      </div>
      <p class="muted">NIT ${esc(f.proveedor_nit)} · ${dia(f.fecha)} · vence ${dia(f.vencimiento)} · para ${esc(f.datos.receptor.nombre)} · llegó de ${esc(f.correo_de || '—')}
        ${f.tiene_pdf ? `· <button type="button" class="btn-link" data-pdf="${f.id}" data-numero="${esc(f.numero)}">Ver PDF</button>` : ''}</p>
      ${f.aviso ? `<p class="error">${esc(f.aviso)}</p>` : ''}
      <form id="fr-form">
        ${pendiente && !manual ? html`
        <div class="row">
          <label><span>Empresa / centro de costo</span><select name="empresa_id">${opciones(f.destinos, { seleccionado: p.empresa_id })}</select></label>
          <label><span>Es</span><select name="clase"><option value="gasto">Gasto</option><option value="inventario"${p.clase === 'inventario' ? ' selected' : ''}>Mercancía para inventario</option></select></label>
          <label data-solo="gasto"><span>Tipo de gasto</span><select name="categoria">${opciones(categorias, { vacio: 'Selecciona…', seleccionado: p.categoria })}</select></label>
          <label data-solo="inventario"><span>Bodega</span><select name="bodega_id"></select></label>
          <label><span>Retención en la fuente</span><select name="concepto_retencion">${opciones(cat.conceptos_retencion, { valor: 'codigo', seleccionado: p.concepto_retencion || 'ninguna' })}</select></label>
        </div>` : ''}
        <div id="fr-lineas"></div>
        <div class="resumen-doc">
          <div><span>Subtotal</span><b>${cop(f.subtotal)}</b></div>
          ${f.datos.descuentos ? `<div><span>Descuentos</span><b>−${cop(f.datos.descuentos)}</b></div>` : ''}
          ${f.datos.cargos ? `<div><span>Cargos</span><b>${cop(f.datos.cargos)}</b></div>` : ''}
          <div><span>IVA</span><b>${cop(f.iva)}</b></div>
          ${Number(f.otros_impuestos) ? `<div><span>Otros impuestos (van al costo)</span><b>${cop(f.otros_impuestos)}</b></div>` : ''}
          <div class="total"><span>Total factura</span><b>${cop(f.total)}</b></div>
        </div>
        <div class="row">
          ${pendiente && !manual ? '<button type="submit" class="btn-primary">Contabilizar</button>' : ''}
          ${pendiente ? '<button type="button" class="btn-secondary" data-descartar>Descartar</button>' : ''}
          ${reabrible && f.estado !== 'anterior' ? '<button type="button" class="btn-secondary" data-reabrir>Volver a revisar</button>' : ''}
        </div>
        ${pendiente && !manual ? '<p class="muted">El sistema recuerda esta clasificación para la próxima factura del mismo proveedor.</p>' : ''}
      </form>`;
    const form = caja.querySelector('form');
    const lineas = caja.querySelector('#fr-lineas');
    const elegidas = p.lineas.map((l) => ({ ...l }));

    function pintar() {
      const inv = form.clase?.value === 'inventario';
      caja.querySelectorAll('[data-solo]').forEach((l) => { l.hidden = l.dataset.solo !== form.clase.value; });
      const emp = form.empresa_id?.value;
      if (form.bodega_id) {
        const lista = bodegas.filter((b) => b.empresa_id === emp);
        const actual = form.bodega_id.value || p.bodega_id;
        form.bodega_id.innerHTML = opciones(lista, { vacio: lista.length === 1 ? undefined : 'Selecciona…', seleccionado: actual });
      }
      const prods = productos.filter((x) => x.empresa_id === emp && x.maneja_inventario !== false);
      lineas.innerHTML = tabla({
        columnas: [
          { titulo: 'Renglón de la factura', render: (l) => `${esc(l.descripcion)}${l.codigo ? `<br><span class="muted">Cód. ${esc(l.codigo)}</span>` : ''}` },
          { titulo: 'Cantidad', num: true, render: (l) => num(l.cantidad) },
          { titulo: 'Valor', num: true, render: (l) => cop(l.valor) },
          { titulo: 'IVA', num: true, render: (l) => `${l.iva_pct}%` },
          ...(inv && pendiente ? [
            { titulo: 'Entra al inventario como', render: (l) => `<select data-l="${l.i}" data-c="producto_id"><option value="">Elige…</option><option value="repartir"${elegidas[l.i].producto_id === 'repartir' ? ' selected' : ''}>— Repartir en el costo (domicilio, flete) —</option>${opciones(prods, { seleccionado: elegidas[l.i].producto_id, texto: (x) => `${x.nombre} (${x.unidad_medida})` })}</select>
              <div class="row" style="margin-top:6px"><label><span>Unid. por cada una</span><input type="number" min="0.000001" step="any" data-l="${l.i}" data-c="factor" value="${elegidas[l.i].factor}" title="Ej. si la factura dice 2 cajas de 24, escribe 24" /></label>
              <label><span>Vence</span><input type="date" data-l="${l.i}" data-c="fecha_vencimiento" value="${elegidas[l.i].fecha_vencimiento || ''}" /></label></div>` },
          ] : []),
        ],
        filas: f.datos.lineas.map((l, i) => ({ ...l, i })),
      });
    }
    pintar();
    lineas.addEventListener('change', (e) => { const { l, c } = e.target.dataset; if (c) elegidas[l][c] = e.target.value; });
    form.clase?.addEventListener('change', () => { if (form.clase.value === 'inventario' && !p.conocido) form.concepto_retencion.value = 'ninguna'; pintar(); });
    form.empresa_id?.addEventListener('change', () => { form.bodega_id.innerHTML = ''; pintar(); });
    form.categoria?.addEventListener('change', () => { const c = cat.categorias[form.categoria.value]; if (c) form.concepto_retencion.value = c.retencion; });

    alEnviar(form, async () => {
      const r = await api(`/facturas-recibidas/${id}/contabilizar`, {
        method: 'POST',
        body: {
          empresa_id: form.empresa_id.value, clase: form.clase.value, categoria: form.categoria.value, bodega_id: form.bodega_id.value || null,
          concepto_retencion: form.concepto_retencion.value, lineas: elegidas,
        },
      });
      toast(r.estado === 'ya_registrada' ? 'Esta factura ya estaba registrada; no se duplicó' : `Contabilizada: ${cop(r.total)} por pagar${Number(r.retefuente) ? ` (retención ${cop(r.retefuente)})` : ''}`, 'ok');
      caja.hidden = true;
      await cargar();
    });
    caja.onclick = async (e) => {
      try {
        if (e.target.closest('[data-cerrar]')) caja.hidden = true;
        if (e.target.closest('[data-descartar]')) {
          const motivo = prompt('¿Por qué se descarta? (ej. ya se registró a mano)');
          if (motivo === null) return;
          await api(`/facturas-recibidas/${id}/descartar`, { method: 'POST', body: { motivo } });
          caja.hidden = true; await cargar();
        }
        if (e.target.closest('[data-reabrir]')) {
          await api(`/facturas-recibidas/${id}/revisar`, { method: 'POST' });
          tab = 'por_revisar'; await cargar(); await abrir(id);
        }
      } catch (err) { toast(err.message, 'error'); }
    };
    caja.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ---------------------------------------------------------------- buzón
  async function cargarBuzon(mostrar) {
    if (!admin) return;
    let r;
    try { r = await api('/facturas-recibidas/buzon', { sinFiltro: true }); } catch { q('#fr-config-btn').hidden = true; return; }
    const b = r.buzon;
    q('#fr-estado').innerHTML = !b ? 'Falta configurar el buzón.' : b.ultimo_error ? `<span class="error">${esc(b.ultimo_error)}</span>` : `${esc(b.correo)} · ${b.ultima_revision ? `última revisión ${fecha(b.ultima_revision)}` : 'sin revisar todavía'} · se revisa cada hora`;
    const caja = q('#fr-config');
    if (mostrar !== undefined) caja.hidden = !mostrar;
    caja.style.marginBottom = '20px';
    caja.innerHTML = html`
      <h2>Buzón de facturas</h2>
      <form autocomplete="off">
        <div class="row">
          <label><span>Correo de Gmail</span><input type="email" name="correo" required value="${esc(b?.correo || 'facturacionelectronica0105@gmail.com')}" autocomplete="off" /></label>
          <label><span>Contraseña de aplicación (16 letras)</span><input type="password" name="clave" autocomplete="new-password" placeholder="${b ? '(guardada; escribe para cambiarla)' : 'Pégala aquí'}" /></label>
          <label><span>Al llegar una factura</span><select name="modo"><option value="aprobar">Yo apruebo todas</option><option value="automatico"${b?.modo === 'automatico' ? ' selected' : ''}>Contabilizar solos los gastos de proveedores conocidos</option></select></label>
        </div>
        <p class="muted">No es la contraseña del correo: se crea en <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener">myaccount.google.com/apppasswords</a>. Se guarda cifrada. La mercancía para inventario siempre se aprueba a mano.</p>
        <p class="muted">Procesar facturas desde:</p>
        <div class="row">${r.empresas.map((e) => `<label><span>${esc(e.nombre)}</span><input type="date" data-empresa="${e.id}" value="${e.facturas_desde || ''}" /></label>`).join('')}</div>
        <button type="submit" class="btn-primary">Guardar y probar conexión</button>
      </form>
      ${r.correos.length ? `<details style="margin-top:14px"><summary>Correos sin factura legible (${r.correos.length})</summary>${tabla({ columnas: [
        { titulo: 'Fecha', render: (c) => fecha(c.fecha) }, { titulo: 'De', campo: 'de' }, { titulo: 'Asunto', campo: 'asunto' }, { titulo: 'Motivo', campo: 'motivo' }], filas: r.correos })}</details>` : ''}`;
    const form = caja.querySelector('form');
    alEnviar(form, async () => {
      await api('/facturas-recibidas/buzon', {
        method: 'PUT',
        body: { correo: form.correo.value, clave: form.clave.value, modo: form.modo.value, empresas: [...form.querySelectorAll('[data-empresa]')].map((i) => ({ id: i.dataset.empresa, facturas_desde: i.value })) },
      });
      toast('Conexión correcta. Buzón guardado.', 'ok');
      await cargarBuzon(false);
      await revisar();
    });
  }

  async function revisar() {
    const btn = q('#fr-revisar');
    btn.disabled = true; btn.textContent = 'Revisando…';
    try {
      const r = await api('/facturas-recibidas/revisar', { method: 'POST' });
      toast(r.nuevas ? `${r.nuevas} ${r.nuevas === 1 ? 'factura nueva' : 'facturas nuevas'}${r.automaticas ? `, ${r.automaticas} contabilizadas solas` : ''}` : 'No hay facturas nuevas', 'ok');
    } catch (err) { toast(err.message, 'error'); }
    btn.disabled = false; btn.textContent = 'Revisar correo ahora';
    await Promise.all([cargar(), cargarBuzon()]);
  }

  q('#fr-revisar').addEventListener('click', revisar);
  q('#fr-config-btn').addEventListener('click', () => { q('#fr-config').hidden = !q('#fr-config').hidden; });
  q('#fr-tabs').addEventListener('click', (e) => { const t = e.target.closest('[data-tab]')?.dataset.tab; if (t) { tab = t; q('#fr-detalle').hidden = true; cargar().catch((err) => toast(err.message, 'error')); } });
  root.addEventListener('click', (e) => {
    const pdf = e.target.closest('[data-pdf]');
    if (pdf) { e.stopPropagation(); abrirPdf(`/facturas-recibidas/${pdf.dataset.pdf}/pdf`, `${pdf.dataset.numero}.pdf`).catch((err) => toast(err.message, 'error')); return; }
    const tr = e.target.closest('#fr-lista tr[data-id]');
    if (tr) abrir(tr.dataset.id).catch((err) => toast(err.message, 'error'));
  });
  await Promise.all([cargar(), cargarBuzon(false)]);
}
