// Control de vencimientos: cada compra con fecha de vencimiento crea un lote.
// Se asume que se vende primero lo que vence primero, así que la existencia de
// cada producto se reparte entre sus lotes más nuevos; los lotes que todavía
// tienen cantidad son los que siguen en la bodega.
import { api, catalogo, session } from '../api.js';
import { html, esc, num, cop, dia, hoy, toast, opciones, tabla, badge, datosForm, alEnviar, descargarExcel } from '../ui.js';

const esAdmin = () => session.usuario?.rol === 'admin';

function textoEstado(l) {
  const d = Number(l.dias);
  if (d < 0) return badge(`Vencido hace ${-d} ${-d === 1 ? 'día' : 'días'}`, 'danger');
  if (d === 0) return badge('Vence hoy', 'danger');
  if (l.estado === 'por_vencer') return badge(`Vence en ${d} ${d === 1 ? 'día' : 'días'}`, 'warn');
  return badge(`${d} días`, 'ok');
}

export async function vistaVencimientos(root) {
  const [bodegas, productos] = await Promise.all([catalogo('bodegas'), catalogo('productos')]);
  const conInventario = productos.filter((p) => p.maneja_inventario !== false);
  let bodegaId = (() => { try { return localStorage.getItem('venc_bodega') || ''; } catch { return ''; } })();
  let datos = { lotes: [], sin_fecha: [], dias_aviso: 10 };

  root.innerHTML = html`
    <div class="page-head">
      <h1>Vencimientos</h1>
      <span class="hint">Carne en inventario por fecha de vencimiento. El sistema avisa desde 10 días antes. Las fechas se ponen en cada línea al registrar la compra.</span>
    </div>
    <div class="row" style="align-items:flex-end;margin-bottom:14px">
      <label><span>Bodega</span><select id="v-bodega"><option value="">Todas las bodegas</option>${opciones(bodegas, { texto: (b) => `${b.empresa} · ${b.nombre}`, grupo: 'empresa', seleccionado: bodegaId })}</select></label>
      <button type="button" class="btn-secondary w-sm" id="v-excel">Excel</button>
    </div>
    <div id="v-kpis" class="kpis"></div>
    <div class="card">
      <h2>Lotes en inventario</h2>
      <p class="muted">Se asume que se vende primero lo que vence primero: la cantidad de cada lote es la parte de la existencia actual que le corresponde. Para sacar del inventario la carne vencida usa <a href="#ajustes">Ajuste inv.</a> con el motivo <b>Pérdida</b>.</p>
      <div id="v-lotes"></div>
      <div id="v-editar" class="aviso" hidden style="margin-top:12px"></div>
    </div>
    <div class="card">
      <h2>Inventario sin fecha de vencimiento</h2>
      <p class="muted">Existencia que no tiene lote registrado (lo que había antes de este control, o compras sin fecha). Registra su fecha abajo para que también entre en los avisos.</p>
      <div id="v-sin-fecha"></div>
    </div>
    <div class="card" id="v-card-lote">
      <h2>Registrar fecha de inventario existente</h2>
      <form id="v-form">
        <div class="row">
          <label><span>Bodega</span><select name="bodega_id" id="v-f-bodega" required>${opciones(bodegas, { texto: (b) => `${b.empresa} · ${b.nombre}`, grupo: 'empresa', seleccionado: bodegaId || bodegas[0]?.id })}</select></label>
          <label><span>Producto</span><select name="producto_id" id="v-f-producto" required></select></label>
        </div>
        <div class="row">
          <label class="w-sm"><span>Cantidad</span><input name="cantidad" type="number" step="0.001" min="0.001" required /></label>
          <label><span>Fecha de empaque</span><input name="fecha_empaque" type="date" /></label>
          <label><span>Fecha de vencimiento</span><input name="fecha_vencimiento" type="date" required /></label>
        </div>
        <label><span>Observación</span><input name="observacion" placeholder="Ej. Lote viejo del conteo del 16-dic" /></label>
        <button type="submit" class="btn-primary">Registrar lote</button>
      </form>
    </div>
  `;

  const $ = (s) => root.querySelector(s);

  function cargarProductosForm() {
    const b = bodegas.find((x) => x.id === $('#v-f-bodega').value);
    const lista = conInventario.filter((p) => !b || p.empresa_id === b.empresa_id);
    $('#v-f-producto').innerHTML = opciones(lista, { vacio: 'Producto…', texto: (p) => `${p.codigo ? `${p.codigo} · ` : ''}${p.nombre} (${p.unidad_medida})` });
  }

  function pintar() {
    const { lotes, sin_fecha: sinFecha, dias_aviso: aviso } = datos;
    const suma = (estado) => lotes.filter((l) => l.estado === estado);
    const valor = (ls) => ls.reduce((a, l) => a + Number(l.en_inventario) * Number(l.costo_promedio), 0);
    const venc = suma('vencido'); const porVencer = suma('por_vencer'); const vig = suma('vigente');
    $('#v-kpis').innerHTML = `
      <div><span>Vencidos</span><b class="${venc.length ? 'neg' : ''}">${venc.length} ${venc.length === 1 ? 'lote' : 'lotes'}</b><span>${cop(valor(venc))}</span></div>
      <div><span>Vencen en ${aviso} días o menos</span><b>${porVencer.length} ${porVencer.length === 1 ? 'lote' : 'lotes'}</b><span>${cop(valor(porVencer))}</span></div>
      <div><span>Vigentes</span><b>${vig.length} ${vig.length === 1 ? 'lote' : 'lotes'}</b><span>${cop(valor(vig))}</span></div>
      <div><span>Productos sin fecha</span><b>${sinFecha.length}</b><span>con existencia</span></div>`;

    $('#v-lotes').innerHTML = tabla({
      columnas: [
        { titulo: 'Estado', render: textoEstado },
        { titulo: 'Producto', campo: 'producto' },
        { titulo: 'Bodega', render: (l) => esc(`${l.empresa} · ${l.bodega}`) },
        { titulo: 'En inventario', num: true, render: (l) => `${num(l.en_inventario)} ${esc(l.unidad_medida)}` },
        { titulo: 'Empaque', render: (l) => (l.empaque ? dia(l.empaque) : '—') },
        { titulo: 'Vence', render: (l) => `<b>${dia(l.vence)}</b>` },
        { titulo: 'Valor', num: true, render: (l) => cop(Number(l.en_inventario) * Number(l.costo_promedio)) },
        { titulo: 'Origen', render: (l) => (l.origen === 'compra' ? esc(`Compra ${l.numero_factura_proveedor || ''} · ${l.proveedor || ''}`) : esc(`Inventario existente${l.observacion ? ` · ${l.observacion}` : ''}`)) },
        ...(esAdmin() ? [{ titulo: '', render: (l) => `<button type="button" class="btn-link" data-editar="${l.id}">Corregir</button> <button type="button" class="btn-link" data-quitar="${l.id}">Quitar</button>` }] : []),
      ],
      filas: lotes,
      vacio: 'No hay lotes con fecha de vencimiento en inventario. Registra las fechas en las compras o abajo.',
      filaAttrs: (l) => (l.estado === 'vencido' ? 'class="fila-vencido"' : l.estado === 'por_vencer' ? 'class="fila-por-vencer"' : ''),
    });

    $('#v-sin-fecha').innerHTML = tabla({
      columnas: [
        { titulo: 'Producto', campo: 'producto' },
        { titulo: 'Bodega', campo: 'bodega' },
        { titulo: 'Sin fecha', num: true, render: (r) => `${num(r.sin_fecha)} ${esc(r.unidad_medida)}` },
        { titulo: '', render: (r) => `<button type="button" class="btn-link" data-registrar="${r.bodega_id}|${r.producto_id}|${Number(r.sin_fecha)}">Registrar fecha</button>` },
      ],
      filas: sinFecha,
      vacio: 'Todo el inventario tiene fecha de vencimiento.',
    });
  }

  async function cargar() {
    const q = bodegaId ? `?bodega_id=${encodeURIComponent(bodegaId)}` : '';
    datos = await api(`/vencimientos${q}`);
    $('#v-editar').hidden = true;
    pintar();
  }

  $('#v-bodega').addEventListener('change', (e) => {
    bodegaId = e.target.value;
    try { localStorage.setItem('venc_bodega', bodegaId); } catch { /* sin almacenamiento */ }
    cargar();
  });
  $('#v-f-bodega').addEventListener('change', cargarProductosForm);
  cargarProductosForm();

  $('#v-excel').addEventListener('click', () => {
    descargarExcel({
      nombreArchivo: `vencimientos-${hoy()}.xlsx`,
      hoja: 'Vencimientos',
      columnas: [
        { titulo: 'Estado', valor: (l) => ({ vencido: 'Vencido', por_vencer: 'Por vencer', vigente: 'Vigente' }[l.estado]) },
        { titulo: 'Días para vencer', valor: (l) => Number(l.dias) },
        { titulo: 'Producto', valor: (l) => l.producto },
        { titulo: 'Bodega', valor: (l) => `${l.empresa} · ${l.bodega}` },
        { titulo: 'En inventario', valor: (l) => Number(l.en_inventario) },
        { titulo: 'Unidad', valor: (l) => l.unidad_medida },
        { titulo: 'Fecha de empaque', valor: (l) => l.empaque || '' },
        { titulo: 'Fecha de vencimiento', valor: (l) => l.vence },
        { titulo: 'Valor', valor: (l) => Math.round(Number(l.en_inventario) * Number(l.costo_promedio)) },
        { titulo: 'Origen', valor: (l) => (l.origen === 'compra' ? `Compra ${l.numero_factura_proveedor || ''} ${l.proveedor || ''}`.trim() : `Inventario existente ${l.observacion || ''}`.trim()) },
      ],
      filas: datos.lotes,
    });
  });

  root.addEventListener('click', async (e) => {
    const reg = e.target.closest('[data-registrar]');
    if (reg) {
      const [b, p, cant] = reg.dataset.registrar.split('|');
      $('#v-f-bodega').value = b;
      cargarProductosForm();
      $('#v-f-producto').value = p;
      $('#v-form').cantidad.value = Math.round(Number(cant) * 1000) / 1000;
      $('#v-card-lote').scrollIntoView({ behavior: 'smooth', block: 'start' });
      $('#v-form').fecha_vencimiento.focus();
      return;
    }
    const ed = e.target.closest('[data-editar]');
    if (ed) {
      const l = datos.lotes.find((x) => x.id === ed.dataset.editar);
      const box = $('#v-editar');
      box.hidden = false;
      box.innerHTML = html`
        <p><b>Corregir fechas</b> · ${l.producto} (${num(l.cantidad)} ${l.unidad_medida})</p>
        <div class="row" style="align-items:flex-end">
          <label><span>Fecha de empaque</span><input type="date" id="v-e-emp" value="${l.empaque || ''}" /></label>
          <label><span>Fecha de vencimiento</span><input type="date" id="v-e-ven" value="${l.vence}" required /></label>
          <button type="button" class="btn-primary w-sm" id="v-e-ok">Guardar</button>
          <button type="button" class="btn-secondary w-sm" id="v-e-no">Cancelar</button>
        </div>`;
      box.querySelector('#v-e-no').onclick = () => { box.hidden = true; };
      box.querySelector('#v-e-ok').onclick = async () => {
        try {
          await api(`/vencimientos/lotes/${l.id}`, { method: 'PATCH', body: { fecha_empaque: box.querySelector('#v-e-emp').value || null, fecha_vencimiento: box.querySelector('#v-e-ven').value } });
          toast('Fechas corregidas', 'ok');
          window.dispatchEvent(new Event('agrocarnes:vencimientos'));
          await cargar();
        } catch (err) { toast(err.message, 'error'); }
      };
      return;
    }
    const qu = e.target.closest('[data-quitar]');
    if (qu) {
      const l = datos.lotes.find((x) => x.id === qu.dataset.quitar);
      const box = $('#v-editar');
      box.hidden = false;
      box.innerHTML = html`
        <p><b>¿Quitar este lote del control de vencimientos?</b> ${l.producto}, vence ${dia(l.vence)}.</p>
        <p class="muted">No mueve el inventario: esa cantidad queda como "sin fecha". Si la carne se botó, regístralo en Ajuste inv. con motivo Pérdida.</p>
        <div class="row"><button type="button" class="btn-primary w-sm" id="v-q-ok">Sí, quitar</button><button type="button" class="btn-secondary w-sm" id="v-q-no">Cancelar</button></div>`;
      box.querySelector('#v-q-no').onclick = () => { box.hidden = true; };
      box.querySelector('#v-q-ok').onclick = async () => {
        try {
          await api(`/vencimientos/lotes/${l.id}`, { method: 'DELETE' });
          toast('Lote quitado', 'ok');
          window.dispatchEvent(new Event('agrocarnes:vencimientos'));
          await cargar();
        } catch (err) { toast(err.message, 'error'); }
      };
    }
  });

  alEnviar($('#v-form'), async (e) => {
    const d = datosForm(e.target);
    if (d.fecha_empaque && d.fecha_empaque > d.fecha_vencimiento) throw new Error('La fecha de empaque no puede ser posterior a la de vencimiento');
    await api('/vencimientos/lotes', { method: 'POST', body: { ...d, cantidad: Number(d.cantidad) } });
    toast('Lote registrado', 'ok');
    e.target.cantidad.value = ''; e.target.fecha_empaque.value = ''; e.target.fecha_vencimiento.value = ''; e.target.observacion.value = '';
    window.dispatchEvent(new Event('agrocarnes:vencimientos'));
    await cargar();
  });

  await cargar();
}
