import { api, catalogo, invalidar } from '../api.js';
import { formularioTercero, activarFormularioTercero, leerTercero, bloqueExistente, activarExistente, COLUMNAS_PLANTILLA } from '../tercero-form.js';
import { html, esc, num, cop, dia, hoy, toast, opciones, tabla, badge, datosForm, alEnviar, descargarExcel } from '../ui.js';
import { widgetRetencion } from '../retencion-widget.js';
import { selectorPago } from '../pago-widget.js';
import { imprimirEgreso } from '../comprobante-egreso.js';
import { columnaAnular, claseAnulado, activarAnulaciones } from '../anular.js';


export async function vistaCompras(root) {
  const [empresas, bodegas, productos, proveedores] = await Promise.all([
    catalogo('empresas'), catalogo('bodegas'), catalogo('productos'), catalogo('proveedores'),
  ]);

  root.innerHTML = html`
    <div class="page-head">
      <h1>Compras</h1>
      <span class="hint">Mercancía para vender o transformar (entra al inventario y luego al costo de ventas). Arriendos, servicios, nómina y activos fijos van en <a href="#gastos">Gastos</a>.</span>
    </div>
    <div class="grid">
      <div>
        <div class="card">
          <h2>Registrar compra</h2>
          <form id="form-compra">
            <label><span>Empresa que compra</span>
              <select name="empresa_id" id="c-empresa" required>${opciones(empresas)}</select>
            </label>
            <label><span>Bodega que recibe</span>
              <select name="bodega_id" id="c-bodega" required></select>
            </label>
            <label><span>Proveedor</span>
              <div class="row">
                <select name="proveedor_id" id="c-proveedor" required>${opciones(proveedores, { vacio: 'Selecciona…' })}</select>
                <button type="button" class="btn-secondary w-sm" id="btn-nuevo-prov">+ Nuevo</button>
              </div>
            </label>
            <div class="row">
              <label><span>N° factura proveedor</span><input name="numero_factura_proveedor" placeholder="Opcional" /></label>
              <label class="w-sm"><span>Fecha</span><input type="date" name="fecha" value="${hoy()}" /></label>
            </div>
            <div class="row">
              <label class="w-sm"><span>Forma de pago</span>
                <select id="c-forma-pago" name="forma_pago">
                  <option value="contado">Contado</option>
                  <option value="credito">Crédito</option>
                </select>
              </label>
              
              <label id="c-plazo-label" hidden><span>Plazo (días)</span><input type="number" name="dias_plazo" value="30" min="1" /></label>
            </div>
            <div id="c-medio-pago-label" class="pago-box"></div>
            <div>
              <span class="muted">Líneas</span>
              <div class="items" id="c-items"></div>
              <button type="button" class="btn-link" id="btn-linea">+ Agregar línea</button>
            </div>
            <div id="c-retencion"></div>
            <div class="resumen-doc" id="c-total"></div>
            <button type="submit" class="btn-primary">Registrar compra</button>
            <p class="aviso-egreso" id="c-egreso" hidden></p>
          </form>
        </div>
        <div class="card" id="card-prov" hidden>
          <h2>Nuevo proveedor</h2>
          ${bloqueExistente('proveedor')}
          <form id="form-prov">
            ${formularioTercero({}, { rol: 'proveedor' })}
            <div class="row">
              <button type="submit" class="btn-primary">Guardar proveedor</button>
              <button type="button" class="btn-secondary" id="btn-cancelar-prov">Cancelar</button>
            </div>
            <button type="button" class="btn-link" data-exportar-terceros>Descargar terceros en la plantilla de Excel</button>
          </form>
        </div>
      </div>
      <div>
        <div class="card">
          <h2>Últimas compras</h2>
          <div id="lista-compras"></div>
        </div>
        <div class="card" id="card-detalle" hidden>
          <h2 id="titulo-detalle">Detalle</h2>
          <div id="detalle"></div>
        </div>
      </div>
    </div>
  `;

  const form = root.querySelector('#form-compra');
  const selEmpresa = root.querySelector('#c-empresa');
  const selBodega = root.querySelector('#c-bodega');
  const selProv = root.querySelector('#c-proveedor');
  const selFormaPago = root.querySelector('#c-forma-pago');
  const items = root.querySelector('#c-items');
  const totalEl = root.querySelector('#c-total');

  function actualizarFormaPago() {
    const credito = selFormaPago.value === 'credito';
    root.querySelector('#c-medio-pago-label').hidden = credito;
    root.querySelector('#c-plazo-label').hidden = !credito;
  }
  selFormaPago.addEventListener('change', actualizarFormaPago);
  actualizarFormaPago();

  function productosDe(empresaId) {
    return productos.filter((p) => p.empresa_id === empresaId);
  }

  function cargarBodegas() {
    const lista = bodegas.filter((b) => b.empresa_id === selEmpresa.value);
    selBodega.innerHTML = opciones(lista);
    items.innerHTML = '';
    agregarLinea();
  }

  function agregarLinea() {
    const div = document.createElement('div');
    div.className = 'row linea';
    div.innerHTML = html`
      <select data-campo="producto_id" required>${opciones(productosDe(selEmpresa.value), { vacio: 'Producto…', texto: (p) => `${p.nombre} (${p.unidad_medida})` })}</select>
      <button type="button" class="btn-icon w-xs" title="Quitar">✕</button>
      <input class="w-sm" data-campo="cantidad" type="number" step="0.001" min="0.001" placeholder="Cant." required />
      <input class="w-sm" data-campo="costo_unitario" type="number" step="1" min="0" placeholder="Costo u. sin IVA" required />
      <select class="w-sm" data-campo="iva_pct" title="IVA de la línea"><option value="0">IVA 0%</option><option value="5">5%</option><option value="19">19%</option></select>
      <label class="fecha-lote"><span>Fecha de empaque</span><input data-campo="fecha_empaque" type="date" /></label>
      <label class="fecha-lote"><span>Fecha de vencimiento</span><input data-campo="fecha_vencimiento" type="date" /></label>
    `;
    div.querySelector('button').addEventListener('click', () => { div.remove(); calcularTotal(); });
    div.querySelectorAll('input, select').forEach((i) => i.addEventListener('input', calcularTotal));
    items.appendChild(div);
  }

  function leerLineas() {
    return [...items.querySelectorAll('.linea')].map((l) => ({
      producto_id: l.querySelector('[data-campo=producto_id]').value,
      bodega_id: selBodega.value,
      cantidad: Number(l.querySelector('[data-campo=cantidad]').value),
      costo_unitario: Number(l.querySelector('[data-campo=costo_unitario]').value),
      iva_pct: Number(l.querySelector('[data-campo=iva_pct]').value) || 0,
      fecha_empaque: l.querySelector('[data-campo=fecha_empaque]').value || null,
      fecha_vencimiento: l.querySelector('[data-campo=fecha_vencimiento]').value || null,
    }));
  }

  let ret = null;
  function pintarTotales() {
    const ls = leerLineas();
    const sub = ls.reduce((a, l) => a + (l.cantidad || 0) * (l.costo_unitario || 0), 0);
    const iva = ls.reduce((a, l) => a + (l.cantidad || 0) * (l.costo_unitario || 0) * (l.iva_pct || 0) / 100, 0);
    const r = ret ? ret.total() : 0;
    totalEl.innerHTML = `<div><span>Subtotal</span><b>${cop(sub)}</b></div><div><span>IVA descontable</span><b>${cop(iva)}</b></div>`
      + `<div><span>Retenciones</span><b>− ${cop(r)}</b></div><div class="total"><span>Neto a pagar al proveedor</span><b>${cop(sub + iva - r)}</b></div>`;
    return { sub, iva };
  }
  function calcularTotal() {
    const { sub, iva } = pintarTotales();
    ret?.recalcular({ empresa_id: selEmpresa.value, proveedor_id: selProv.value, base: sub, iva });
  }

  async function cargarLista() {
    const compras = await api('/compras');
    root.querySelector('#lista-compras').innerHTML = tabla({
      columnas: [
        { titulo: 'Fecha', render: (c) => dia(c.fecha) },
        { titulo: 'Empresa', campo: 'empresa' },
        { titulo: 'Proveedor', campo: 'proveedor' },
        { titulo: 'Factura', render: (c) => `<span class="mono">${esc(c.numero_factura_proveedor || '—')}</span>` },
        { titulo: 'Líneas', num: true, campo: 'items' },
        { titulo: 'Pago', render: (c) => badge(c.forma_pago === 'credito' ? 'Crédito' : 'Contado', c.forma_pago === 'credito' ? 'warn' : 'ok') },
        { titulo: 'IVA', num: true, render: (c) => (Number(c.iva) ? cop(c.iva) : '—') },
        { titulo: 'Retención', num: true, render: (c) => { const r = Number(c.retefuente) + Number(c.reteiva) + Number(c.reteica); return r ? cop(r) : '—'; } },
        { titulo: 'Neto', num: true, render: (c) => cop(c.total) },
        { titulo: 'Saldo', num: true, render: (c) => (Number(c.saldo) > 0 ? cop(c.saldo) : '—') },
        columnaAnular('compra', (c) => `la compra ${c.numero_factura_proveedor || ''} de ${c.proveedor}`),
      ],
      filas: compras,
      filaAttrs: (c) => `class="clickable${claseAnulado(c)}" data-id="${c.id}" data-titulo="${esc(`${c.proveedor} · ${dia(c.fecha)}`)}"`,
    });
  }

  async function verDetalle(id, titulo) {
    const card = root.querySelector('#card-detalle');
    card.hidden = false;
    root.querySelector('#titulo-detalle').textContent = `Detalle · ${titulo}`;
    const lineas = await api(`/compras/${id}`);
    root.querySelector('#detalle').innerHTML = tabla({
      columnas: [
        { titulo: 'Producto', campo: 'producto' },
        { titulo: 'Bodega', campo: 'bodega' },
        { titulo: 'Cantidad', num: true, render: (l) => `${num(l.cantidad)} ${esc(l.unidad_medida)}` },
        { titulo: 'Costo u.', num: true, render: (l) => cop(l.costo_unitario) },
        { titulo: 'IVA', num: true, render: (l) => `${Number(l.iva_pct || 0)}%` },
        { titulo: 'Empaque', render: (l) => (l.fecha_empaque ? dia(l.fecha_empaque) : '—') },
        { titulo: 'Vence', render: (l) => (l.fecha_vencimiento ? dia(l.fecha_vencimiento) : '—') },
        { titulo: 'Subtotal', num: true, render: (l) => cop(Number(l.cantidad) * Number(l.costo_unitario)) },
      ],
      filas: lineas,
    });
  }

  selEmpresa.addEventListener('change', cargarBodegas);
  root.querySelector('#btn-linea').addEventListener('click', agregarLinea);
  activarAnulaciones(root.querySelector('#lista-compras'), async () => { invalidar('existencias'); await cargarLista(); });
  root.querySelector('#lista-compras').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-id]');
    if (tr) verDetalle(tr.dataset.id, tr.dataset.titulo);
  });

  const cardProv = root.querySelector('#card-prov');
  activarFormularioTercero(root.querySelector('#form-prov'));
  cardProv.querySelector('[data-exportar-terceros]').addEventListener('click', async () => {
    const terceros = await api('/terceros');
    descargarExcel({ nombreArchivo: 'terceros-plantilla.xlsx', hoja: 'Archivo 1', columnas: COLUMNAS_PLANTILLA, filas: terceros });
  });
  root.querySelector('#btn-nuevo-prov').addEventListener('click', () => { cardProv.hidden = false; cardProv.querySelector('input').focus(); });
  root.querySelector('#btn-cancelar-prov').addEventListener('click', () => { cardProv.hidden = true; });
  const usarTercero = (p) => {
    invalidar('clientes', 'proveedores');
    const i = proveedores.findIndex((x) => x.id === p.id);
    if (i >= 0) proveedores[i] = p; else proveedores.push(p);
    selProv.innerHTML = opciones(proveedores, { vacio: 'Selecciona…', seleccionado: p.id });
    cardProv.hidden = true;
    toast(p.existente ? `"${p.nombre}" ya existía${p.promovido ? ' y ahora también es proveedor' : ''}; quedó seleccionado` : `Proveedor "${p.nombre}" creado`, 'ok');
  };
  activarExistente(cardProv, 'proveedor', usarTercero);
  alEnviar(root.querySelector('#form-prov'), async (e) => {
    const p = await api('/terceros', { method: 'POST', body: { tipo: 'proveedor', ...leerTercero(e.target) } });
    e.target.reset();
    activarFormularioTercero(e.target);
    usarTercero(p);
  });

  alEnviar(form, async () => {
    const lineas = leerLineas();
    if (!lineas.length) throw new Error('Agrega al menos una línea');
    if (lineas.some((l) => !l.producto_id || !(l.cantidad > 0) || !(l.costo_unitario >= 0))) {
      throw new Error('Revisa las líneas: producto, cantidad y costo son obligatorios');
    }
    lineas.forEach((l, i) => {
      if (l.fecha_empaque && !l.fecha_vencimiento) throw new Error(`Línea ${i + 1}: pusiste fecha de empaque; falta la de vencimiento`);
      if (l.fecha_empaque && l.fecha_vencimiento && l.fecha_empaque > l.fecha_vencimiento) throw new Error(`Línea ${i + 1}: la fecha de empaque no puede ser posterior a la de vencimiento`);
    });
    const d = datosForm(form);
    const r = await api('/compras', {
      method: 'POST',
      body: {
        empresa_id: d.empresa_id, proveedor_id: d.proveedor_id, numero_factura_proveedor: d.numero_factura_proveedor || null, fecha: d.fecha, items: lineas,
        forma_pago: d.forma_pago, ...ret.leer(),
        ...(d.forma_pago === 'credito' ? { dias_plazo: Number(d.dias_plazo) || 30 } : (({ medio_pago, cuenta_pago_id, referencia }) => ({ medio_pago, cuenta_pago_id, referencia_pago: referencia }))(pago.leer())),
      },
    });
    toast(`Compra registrada · neto a pagar ${cop(r.total)}${r.retefuente ? ` (retención ${cop(r.retefuente)})` : ''}`, 'ok');
    avisoEgreso(r.egreso);
    pago.limpiar();
    ret.reiniciar();
    form.querySelector('[name=numero_factura_proveedor]').value = '';
    items.innerHTML = '';
    agregarLinea();
    calcularTotal();
    cargarLista();
    window.dispatchEvent(new Event('agrocarnes:vencimientos'));
  });

  ret = await widgetRetencion(root.querySelector('#c-retencion'), { alCambiar: pintarTotales });
  const pago = await selectorPago(root.querySelector('#c-medio-pago-label'), { empresa: () => selEmpresa.value, sentido: 'egreso', medioInicial: 'transferencia' });
  selEmpresa.addEventListener('change', pago.recargar);
  const avisoEgreso = (eg) => {
    const box = root.querySelector('#c-egreso');
    if (!eg) { box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = `Comprobante de egreso <b>N.° ${eg.consecutivo}</b> · ${cop(eg.total)} desde ${esc(eg.cuenta || 'caja/banco')} <button type="button" class="btn-link">Imprimir</button>`;
    box.querySelector('button').onclick = () => imprimirEgreso(eg.id);
  };
  selProv.addEventListener('change', calcularTotal);
  selEmpresa.addEventListener('change', calcularTotal);
  cargarBodegas();
  calcularTotal();
  await cargarLista();
}
