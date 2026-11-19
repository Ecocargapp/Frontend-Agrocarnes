import { api, apiArchivo, catalogo, invalidar, session } from '../api.js';
import { selectorPago } from '../pago-widget.js';
import { formularioTercero, activarFormularioTercero, leerTercero, bloqueExistente, activarExistente, COLUMNAS_PLANTILLA } from '../tercero-form.js';
import { html, esc, num, cop, fecha, dia, hoy, toast, opciones, tabla, badge, datosForm, alEnviar, descargarExcel } from '../ui.js';
import { botonAnular, activarAnulaciones } from '../anular.js';

// Ya fue enviada a la DIAN: se anula con nota crédito (igual que en el servidor).
const esElectronica = (f) => !f.venta_interna && Boolean(f.arco_factura_id || f.cufe || ['enviada', 'aceptada'].includes(f.estado_dian));
const botonAnularFactura = (f) => (f.estado === 'anulada' ? '' : botonAnular(esElectronica(f) ? 'factura_electronica' : 'factura', f.id, `data-titulo="la factura ${esc(f.consecutivo || '')}"`));

const ESTADO = { pendiente: 'warn', enviada: 'warn', aceptada: 'ok', rechazada: 'danger', error: 'danger', sin_configurar: '', contingencia: 'warn', no_aplica: '' };

export async function vistaVentas(root) {
  const [bodegas, clientes, vendedores] = await Promise.all([catalogo('bodegas'), catalogo('clientes'), catalogo('vendedores')]);
  const esAdmin = session.usuario?.rol === 'admin';

  root.innerHTML = html`
    <div class="page-head">
      <h1>Ventas</h1>
      <span class="hint">Venta al cliente final: mostrador de Agrocarnes o consumo del Restaurante. Descuenta inventario y deja la factura lista para la DIAN.</span>
    </div>
    <div class="grid">
      <div>
        <div class="card">
          <h2>Nueva venta</h2>
          <form id="form-venta">
            <label><span>Punto de venta (empresa / bodega)</span>
              <select id="v-bodega" required>${opciones(bodegas, { texto: (b) => `${b.empresa} · ${b.nombre}`, grupo: 'empresa', seleccionado: localStorage.getItem('venta_bodega') })}</select>
            </label>
            <label><span>Cliente</span>
              <div class="row">
                <select id="v-cliente">${opciones(clientes, { vacio: 'Consumidor final' })}</select>
                <button type="button" class="btn-secondary w-sm" id="btn-nuevo-cli">+ Nuevo</button>
              </div>
            </label>
            <label><span>Vendedor</span>
              <div class="row">
                <select id="v-vendedor"></select>
                ${esAdmin ? '<button type="button" class="btn-secondary w-sm" id="btn-nuevo-vend">+ Nuevo</button>' : ''}
              </div>
            </label>
            <div class="row">
              <label class="w-sm"><span>Forma de pago</span>
                <select id="v-forma-pago" name="forma_pago">
                  <option value="contado">Contado</option>
                  <option value="credito">Crédito</option>
                </select>
              </label>
              
              <label id="v-plazo-label" hidden><span>Plazo (días)</span><input type="number" name="dias_plazo" value="30" min="1" /></label>
            </div>
            <div id="v-medio-pago-label" class="pago-box"></div>
            <label class="check" title="Entre centros de costo de la misma razón social (ej. Carnicería → Restaurante): mueve inventario y cartera, pero no genera factura electrónica, porque una empresa no puede facturarse a su propio NIT.">
              <input type="checkbox" name="venta_interna" value="true" /> Venta interna (misma razón social, sin factura electrónica)
            </label>
            <div>
              <span class="muted">Productos</span>
              <div class="items" id="v-items"></div>
              <button type="button" class="btn-link" id="btn-linea">+ Agregar producto</button>
            </div>
            <p class="total" id="v-total">Total: $0</p>
            <button type="submit" class="btn-primary">Facturar</button>
          </form>
        </div>
        <div class="card">
          <h2>Informe de venta diaria</h2>
          <p class="hint">Ventas de contado y a crédito con el medio de pago usado, para descargar a Excel.</p>
          <form id="form-informe">
            <div class="row">
              <label class="w-sm"><span>Desde</span><input type="date" name="desde" value="${hoy()}" /></label>
              <label class="w-sm"><span>Hasta</span><input type="date" name="hasta" value="${hoy()}" /></label>
              <button type="submit" class="btn-secondary">Descargar Excel</button>
            </div>
          </form>
        </div>
        <div class="card" id="card-vend" hidden>
          <h2>Nuevo vendedor</h2>
          <form id="form-vend">
            <label><span>Nombre</span><input name="nombre" required /></label>
            <div class="row">
              <label><span>Cédula</span><input name="documento" placeholder="Opcional" /></label>
              <label><span>Teléfono</span><input name="telefono" placeholder="Opcional" /></label>
              <label class="w-sm"><span>% comisión</span><input type="number" name="comision_pct" step="0.01" min="0" max="100" value="0" /></label>
            </div>
            <label class="check"><input type="checkbox" name="solo_empresa" value="true" checked /> Solo para la empresa de este punto de venta</label>
            <div class="row">
              <button type="submit" class="btn-primary">Guardar vendedor</button>
              <button type="button" class="btn-secondary" id="btn-cancelar-vend">Cancelar</button>
            </div>
            <p class="muted">Para editar el % de comisión o desactivar un vendedor: Configuración → Vendedores.</p>
          </form>
        </div>
        <div class="card" id="card-cli" hidden>
          <h2>Nuevo cliente</h2>
          ${bloqueExistente('cliente')}
          <form id="form-cli">
            ${formularioTercero({}, { rol: 'cliente' })}
            <div class="row">
              <button type="submit" class="btn-primary">Guardar cliente</button>
              <button type="button" class="btn-secondary" id="btn-cancelar-cli">Cancelar</button>
            </div>
            <button type="button" class="btn-link" data-exportar-terceros>Descargar terceros en la plantilla de Excel</button>
          </form>
        </div>
      </div>
      <div>
        <div class="card">
          <h2>Últimas facturas</h2>
          <div id="lista-ventas"></div>
        </div>
        <div class="card" id="card-detalle" hidden>
          <h2 id="titulo-detalle">Factura</h2>
          <div id="detalle"></div>
        </div>
      </div>
    </div>
  `;

  const form = root.querySelector('#form-venta');
  const selBodega = root.querySelector('#v-bodega');
  const selCliente = root.querySelector('#v-cliente');
  const selFormaPago = root.querySelector('#v-forma-pago');
  const selVendedor = root.querySelector('#v-vendedor');
  const claveVendedor = () => `venta_vendedor_${selBodega.value}`;
  // Vendedores activos de la empresa del punto de venta (o de todas); se recuerda el último usado en cada punto.
  function pintarVendedores(seleccionado) {
    const emp = bodegas.find((b) => b.id === selBodega.value)?.empresa_id;
    const lista = vendedores.filter((v) => v.activo !== false && (!v.empresa_id || v.empresa_id === emp));
    let previo = seleccionado;
    if (previo === undefined) { try { previo = localStorage.getItem(claveVendedor()); } catch { previo = null; } }
    selVendedor.innerHTML = opciones(lista, { vacio: 'Sin vendedor', seleccionado: previo });
  }
  selVendedor.addEventListener('change', () => { try { localStorage.setItem(claveVendedor(), selVendedor.value); } catch { /* sin storage */ } });
  const items = root.querySelector('#v-items');
  const totalEl = root.querySelector('#v-total');
  let existencias = [];

  function actualizarFormaPago() {
    const credito = selFormaPago.value === 'credito';
    root.querySelector('#v-medio-pago-label').hidden = credito;
    root.querySelector('#v-plazo-label').hidden = !credito;
  }
  selFormaPago.addEventListener('change', actualizarFormaPago);
  actualizarFormaPago();

  async function cargarBodega() {
    localStorage.setItem('venta_bodega', selBodega.value);
    pintarVendedores();
    const bodega = bodegas.find((b) => b.id === selBodega.value);
    const [stock, productos] = await Promise.all([
      api(`/inventario/existencias?bodega_id=${selBodega.value}`),
      catalogo('productos', true),
    ]);
    const precios = Object.fromEntries(productos.map((p) => [p.id, p.precio_venta]));
    // Productos con existencias en la bodega + platos/servicios de la empresa (no manejan inventario).
    existencias = stock.filter((e) => Number(e.cantidad) > 0).map((e) => ({ ...e, precio_venta: precios[e.producto_id] }));
    productos
      .filter((p) => p.maneja_inventario === false && p.empresa_id === bodega?.empresa_id)
      .forEach((p) => existencias.push({ producto_id: p.id, producto: p.codigo ? `${p.codigo} · ${p.nombre}` : p.nombre, cantidad: null, unidad_medida: p.unidad_medida, precio_venta: p.precio_venta }));
    items.innerHTML = '';
    agregarLinea();
    calcularTotal();
  }

  function agregarLinea() {
    const div = document.createElement('div');
    div.className = 'row linea';
    div.innerHTML = html`
      <select data-campo="producto_id" required>${opciones(existencias, { valor: 'producto_id', vacio: existencias.length ? 'Producto…' : 'Sin existencias en este punto', texto: (e) => e.cantidad === null ? `${e.producto} — menú` : `${e.producto} — ${num(e.cantidad)} ${e.unidad_medida}` })}</select>
      <input class="w-sm" data-campo="cantidad" type="number" step="0.001" min="0.001" placeholder="Cant." required />
      <input class="w-sm" data-campo="precio_unitario" type="number" step="1" min="1" placeholder="Precio u." required />
      <button type="button" class="btn-icon w-xs" title="Quitar">✕</button>
    `;
    div.querySelector('button').addEventListener('click', () => { div.remove(); calcularTotal(); });
    div.querySelectorAll('input').forEach((i) => i.addEventListener('input', calcularTotal));
    div.querySelector('select').addEventListener('change', (e) => {
      const ex = existencias.find((x) => x.producto_id === e.target.value);
      div.querySelector('[data-campo=cantidad]').max = ex && ex.cantidad !== null ? ex.cantidad : '';
      const precio = div.querySelector('[data-campo=precio_unitario]');
      if (ex?.precio_venta != null && !precio.value) { precio.value = Math.round(Number(ex.precio_venta)); calcularTotal(); }
    });
    items.appendChild(div);
  }

  function leerLineas() {
    return [...items.querySelectorAll('.linea')].map((l) => ({
      producto_id: l.querySelector('[data-campo=producto_id]').value,
      cantidad: Number(l.querySelector('[data-campo=cantidad]').value),
      precio_unitario: Number(l.querySelector('[data-campo=precio_unitario]').value),
    }));
  }

  function calcularTotal() {
    const t = leerLineas().reduce((a, l) => a + (l.cantidad || 0) * (l.precio_unitario || 0), 0);
    totalEl.textContent = `Total: ${cop(t)}`;
  }

  async function cargarLista() {
    const filas = await api('/ventas');
    root.querySelector('#lista-ventas').innerHTML = tabla({
      columnas: [
        { titulo: 'Factura', render: (v) => `<span class="mono">${esc(v.consecutivo || '—')}</span>` },
        { titulo: 'Fecha', render: (v) => fecha(v.fecha) },
        { titulo: 'Empresa', campo: 'empresa' },
        { titulo: 'Cliente', render: (v) => esc(v.cliente || 'Consumidor final') },
        { titulo: 'Vendedor', render: (v) => (v.vendedor ? esc(v.vendedor) : '<span class="muted">—</span>') },
        { titulo: 'Pago', render: (v) => badge(v.forma_pago === 'credito' ? 'Crédito' : 'Contado', v.forma_pago === 'credito' ? 'warn' : 'ok') },
        { titulo: 'Total', num: true, render: (v) => cop(v.total) },
        { titulo: 'Saldo', num: true, render: (v) => (Number(v.saldo) > 0 ? cop(v.saldo) : '—') },
        { titulo: 'Estado', render: (v) => v.estado === 'anulada' ? badge('Anulada', 'danger') : (v.venta_interna ? badge('interna', '') : badge(v.estado_dian, ESTADO[v.estado_dian] || '')) + (v.dian_mensaje && ['error', 'rechazada'].includes(v.estado_dian) ? ` <span class="muted" title="${esc(v.dian_mensaje)}">ⓘ</span>` : '') },
        { titulo: '', render: botonAnularFactura },
      ],
      filas,
      filaAttrs: (v) => `class="clickable${v.estado === 'anulada' ? ' anulado' : ''}" data-id="${v.id}"`,
    });
  }

  async function verDetalle(id) {
    const card = root.querySelector('#card-detalle');
    card.hidden = false;
    const f = await api(`/ventas/${id}`);
    root.querySelector('#titulo-detalle').textContent = `Factura ${f.consecutivo || ''} · ${f.empresa}`;
    root.querySelector('#detalle').innerHTML = html`
      <p class="muted">${esc(fecha(f.fecha))} · Cliente: ${esc(f.cliente || 'Consumidor final')} · Vendedor: ${esc(f.vendedor || 'sin vendedor')} ·
        Pago: ${badge(f.forma_pago === 'credito' ? 'Crédito' : 'Contado', f.forma_pago === 'credito' ? 'warn' : 'ok')}
        ${f.forma_pago === 'credito' ? ` · Vence: ${esc(dia(f.fecha_vencimiento))} · Saldo: ${cop(f.saldo)}` : ''}
        ${f.estado === 'anulada' ? ` · ${badge('Anulada', 'danger')}` : ''} · DIAN: ${f.venta_interna ? badge('Venta interna · no aplica', '') : badge(f.estado_dian, ESTADO[f.estado_dian] || '')}${f.arco_factura_id ? ` · Arco #${esc(f.arco_factura_id)}` : ''}
      </p>
      ${f.estado === 'anulada' && f.motivo_anulacion ? `<p class="muted">Motivo de anulación: ${esc(f.motivo_anulacion)}</p>` : ''}
      ${f.cufe ? `<p class="muted">CUFE: <span class="mono" style="word-break:break-all">${esc(f.cufe)}</span>${f.pdf_url ? ` · <a href="${esc(f.pdf_url)}" target="_blank" rel="noopener">Ver representación gráfica</a>` : ''}</p>` : ''}
      ${f.dian_mensaje ? `<p class="${['error', 'rechazada'].includes(f.estado_dian) ? 'error' : 'muted'}">${esc(f.dian_mensaje)}</p>` : ''}
      <p class="row" style="gap:8px">
        ${f.cufe && !f.arco_factura_id ? `<button type="button" class="btn-primary" data-pdf="${f.id}">Ver / imprimir PDF</button>` : ''}
        ${['pendiente', 'error', 'rechazada', 'sin_configurar'].includes(f.estado_dian) ? `<button type="button" class="btn-secondary" data-dian="reenviar" data-id="${f.id}">Reintentar envío a la DIAN</button>` : ''}
        ${f.arco_factura_id && f.estado_dian !== 'aceptada' ? `<button type="button" class="btn-secondary" data-dian="estado" data-id="${f.id}">Actualizar estado</button>` : ''}
        ${f.estado !== 'anulada' ? `<a class="btn-secondary" style="display:inline-block;text-decoration:none" href="#notas-credito?factura=${f.id}">Nota crédito</a> ${botonAnularFactura(f)}` : ''}
      </p>
      ${esAdmin && f.estado !== 'anulada' ? html`
      <div class="row" style="align-items:flex-end">
        <label><span>Cambiar vendedor (solo afecta comisiones)</span>
          <select data-vendedor-factura>${opciones(vendedores.filter((v) => v.activo !== false && (!v.empresa_id || v.empresa_id === f.empresa_id)), { vacio: 'Sin vendedor', seleccionado: f.vendedor_id })}</select>
        </label>
        <button type="button" class="btn-secondary w-sm" data-guardar-vendedor="${f.id}">Guardar</button>
      </div>` : ''}
      ${tabla({
        columnas: [
          { titulo: 'Producto', campo: 'producto' },
          { titulo: 'Cantidad', num: true, render: (l) => `${num(l.cantidad)} ${esc(l.unidad_medida)}` },
          { titulo: 'Precio u.', num: true, render: (l) => cop(l.precio_unitario) },
          { titulo: 'Subtotal', num: true, render: (l) => cop(Number(l.cantidad) * Number(l.precio_unitario)) },
        ],
        filas: f.items,
      })}
      <p class="total">Total: ${cop(f.total)}</p>
    `;
  }

  const empresaVenta = () => bodegas.find((b) => b.id === selBodega.value)?.empresa_id;
  const pago = await selectorPago(root.querySelector('#v-medio-pago-label'), { empresa: empresaVenta, sentido: 'ingreso', medioInicial: 'efectivo' });
  selBodega.addEventListener('change', cargarBodega);
  selBodega.addEventListener('change', pago.recargar);
  root.querySelector('#btn-linea').addEventListener('click', agregarLinea);
  root.querySelector('#detalle').addEventListener('click', async (e) => {
    const pdf = e.target.closest('button[data-pdf]');
    if (pdf) {
      // Se abre la pestaña de una vez (antes del await) para que el navegador no la bloquee.
      const ventana = window.open('', '_blank');
      if (ventana) ventana.document.write('<p style="font-family:sans-serif">Cargando la factura…</p>');
      pdf.disabled = true;
      try {
        const blob = await apiArchivo(`/ventas/${pdf.dataset.pdf}/pdf`);
        const url = URL.createObjectURL(blob);
        if (ventana) ventana.location = url; else window.location = url;
      } catch (err) {
        if (ventana) ventana.close();
        toast(err.message, 'error');
      } finally {
        pdf.disabled = false;
      }
      return;
    }
    const gv = e.target.closest('button[data-guardar-vendedor]');
    if (gv) {
      gv.disabled = true;
      try {
        await api(`/ventas/${gv.dataset.guardarVendedor}/vendedor`, { method: 'PATCH', body: { vendedor_id: root.querySelector('[data-vendedor-factura]').value || null } });
        toast('Vendedor actualizado', 'ok');
        await Promise.all([cargarLista(), verDetalle(gv.dataset.guardarVendedor)]);
      } catch (err) { toast(err.message, 'error'); gv.disabled = false; }
      return;
    }
    const btn = e.target.closest('button[data-dian]');
    if (!btn) return;
    btn.disabled = true;
    try {
      const r = await api(`/ventas/${btn.dataset.id}/dian${btn.dataset.dian === 'estado' ? '/estado' : ''}`, { method: 'POST' });
      toast(r.estado === 'aceptada' ? 'Factura aceptada por la DIAN' : `Estado: ${r.estado}${r.mensaje ? ` · ${r.mensaje}` : ''}`, r.estado === 'aceptada' ? 'ok' : '');
      await Promise.all([cargarLista(), verDetalle(btn.dataset.id)]);
    } catch (err) { toast(err.message, 'error'); btn.disabled = false; }
  });
  activarAnulaciones(root.querySelector('#lista-ventas'), cargarLista);
  activarAnulaciones(root.querySelector('#detalle'), async () => {
    const id = root.querySelector('#detalle [data-anular]')?.dataset.id;
    await Promise.all([cargarLista(), id && verDetalle(id)]);
  });
  root.querySelector('#lista-ventas').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-id]');
    if (tr) verDetalle(tr.dataset.id);
  });

  const cardCli = root.querySelector('#card-cli');
  activarFormularioTercero(root.querySelector('#form-cli'));
  cardCli.querySelector('[data-exportar-terceros]').addEventListener('click', async () => {
    const terceros = await api('/terceros');
    descargarExcel({ nombreArchivo: 'terceros-plantilla.xlsx', hoja: 'Archivo 1', columnas: COLUMNAS_PLANTILLA, filas: terceros });
  });
  root.querySelector('#btn-nuevo-cli').addEventListener('click', () => { cardCli.hidden = false; cardCli.querySelector('input').focus(); });
  root.querySelector('#btn-cancelar-cli').addEventListener('click', () => { cardCli.hidden = true; });
  const usarTercero = (c) => {
    invalidar('clientes', 'proveedores');
    const i = clientes.findIndex((x) => x.id === c.id);
    if (i >= 0) clientes[i] = c; else clientes.push(c);
    selCliente.innerHTML = opciones(clientes, { vacio: 'Consumidor final', seleccionado: c.id });
    cardCli.hidden = true;
    toast(c.existente ? `"${c.nombre}" ya existía${c.promovido ? ' y ahora también es cliente' : ''}; quedó seleccionado` : `Cliente "${c.nombre}" creado`, 'ok');
  };
  activarExistente(cardCli, 'cliente', usarTercero);
  alEnviar(root.querySelector('#form-cli'), async (e) => {
    const c = await api('/terceros', { method: 'POST', body: { tipo: 'cliente', ...leerTercero(e.target) } });
    e.target.reset();
    activarFormularioTercero(e.target);
    usarTercero(c);
  });

  const cardVend = root.querySelector('#card-vend');
  if (esAdmin) {
    root.querySelector('#btn-nuevo-vend').addEventListener('click', () => { cardVend.hidden = false; cardVend.querySelector('input').focus(); });
    root.querySelector('#btn-cancelar-vend').addEventListener('click', () => { cardVend.hidden = true; });
    alEnviar(root.querySelector('#form-vend'), async (e) => {
      const d = datosForm(e.target);
      const empresaId = bodegas.find((b) => b.id === selBodega.value)?.empresa_id;
      const v = await api('/vendedores', {
        method: 'POST',
        body: { nombre: d.nombre, documento: d.documento, telefono: d.telefono, comision_pct: Number(d.comision_pct) || 0, empresa_id: d.solo_empresa === 'true' ? empresaId : null },
      });
      invalidar('vendedores');
      vendedores.push(v);
      e.target.reset();
      cardVend.hidden = true;
      pintarVendedores(v.id);
      try { localStorage.setItem(claveVendedor(), v.id); } catch { /* sin storage */ }
      toast(`Vendedor "${v.nombre}" creado (${Number(v.comision_pct).toLocaleString('es-CO')} % de comisión)`, 'ok');
    });
  }

  alEnviar(form, async () => {
    const lineas = leerLineas();
    if (!lineas.length) throw new Error('Agrega al menos un producto');
    if (lineas.some((l) => !l.producto_id || !(l.cantidad > 0) || !(l.precio_unitario >= 0))) {
      throw new Error('Revisa las líneas: producto, cantidad y precio son obligatorios');
    }
    // La DIAN rechaza líneas en $0.
    const enCero = lineas.findIndex((l) => !(l.precio_unitario > 0));
    if (enCero >= 0) throw new Error(`Línea ${enCero + 1}: el precio debe ser mayor que $0`);
    if (selFormaPago.value === 'credito' && !selCliente.value) {
      throw new Error('Una venta a crédito necesita un cliente identificado');
    }
    const bodega = bodegas.find((b) => b.id === selBodega.value);
    const d = datosForm(form);
    const r = await api('/ventas', {
      method: 'POST',
      body: {
        empresa_id: bodega.empresa_id, bodega_id: bodega.id, cliente_id: selCliente.value || null, vendedor_id: selVendedor.value || null, items: lineas,
        forma_pago: d.forma_pago, venta_interna: d.venta_interna === 'true',
        ...(d.forma_pago === 'credito' ? { dias_plazo: Number(d.dias_plazo) || 30 } : (({ medio_pago, cuenta_pago_id, referencia }) => ({ medio_pago, cuenta_pago_id, referencia_pago: referencia }))(pago.leer())),
      },
    });
    toast(`Factura ${r.consecutivo} registrada`, 'ok');
    pago.limpiar();
    await Promise.all([cargarBodega(), cargarLista()]);
    verDetalle(r.id);
  });

  alEnviar(root.querySelector('#form-informe'), async (e) => {
    const d = datosForm(e.target);
    const bodega = bodegas.find((b) => b.id === selBodega.value);
    const filas = await api(`/ventas/reporte-diario?empresa_id=${bodega.empresa_id}&desde=${d.desde}&hasta=${d.hasta}`);
    if (!filas.length) { toast('No hay ventas en ese rango de fechas', ''); return; }
    descargarExcel({
      nombreArchivo: `venta-diaria_${d.desde}_a_${d.hasta}.xlsx`,
      hoja: 'Venta diaria',
      columnas: [
        { titulo: 'Fecha', valor: (v) => dia(v.fecha), ancho: 12 },
        { titulo: 'Factura', campo: 'consecutivo', ancho: 14 },
        { titulo: 'Empresa', campo: 'empresa', ancho: 14 },
        { titulo: 'Cliente', campo: 'cliente', ancho: 22 },
        { titulo: 'Vendedor', valor: (v) => v.vendedor || '', ancho: 20 },
        { titulo: 'Forma de pago', valor: (v) => (v.forma_pago === 'credito' ? 'Crédito' : 'Contado'), ancho: 13 },
        { titulo: 'Medio de pago', valor: (v) => v.medio_pago || (v.forma_pago === 'credito' ? 'Pendiente' : ''), ancho: 15 },
        { titulo: 'Total', valor: (v) => Number(v.total), ancho: 14 },
        { titulo: 'Saldo', valor: (v) => Number(v.saldo), ancho: 14 },
        { titulo: 'Estado', valor: (v) => (v.estado === 'anulada' ? 'Anulada' : v.estado_dian), ancho: 14 },
      ],
      filas,
    });
  });

  await Promise.all([cargarBodega(), cargarLista()]);
}
