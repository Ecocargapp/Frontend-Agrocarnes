// Usuarios del sistema (solo administrador).
import { api, catalogo, session } from '../api.js';
import { html, esc, toast, opciones, tabla, badge, alEnviar, datosForm, fecha } from '../ui.js';

const ROLES = {
  operador: 'Punto de venta',
  admin: 'Administrador',
};

const PERMISOS_PDV = [
  'Facturar (ventas) y consultar sus facturas',
  'Registrar compras y gastos',
  'Recibos de caja y comprobantes de egreso (Cartera)',
  'Traslados entre bodegas y formulación/producción',
  'Consultar inventario y la venta diaria (cuadre de caja)',
];
const NO_PDV = 'No puede anular documentos, hacer notas crédito, ver nómina, informes contables, usuarios ni configuración.';

export async function vistaUsuarios(root) {
  const empresas = await catalogo('empresas', true);

  root.innerHTML = html`
    <div class="page-head">
      <h1>Usuarios</h1>
      <span class="hint">Quién puede entrar al sistema y qué puede hacer.</span>
    </div>
    <div class="grid">
      <div class="card">
        <h2>Nuevo usuario</h2>
        <form id="form-usuario" autocomplete="off">
          <label><span>Nombre</span><input name="nombre" required placeholder="Nombre de la persona" /></label>
          <label><span>Correo (con el que entra)</span><input name="email" type="email" required autocomplete="off" /></label>
          <label><span>Contraseña</span><input name="password" type="password" required minlength="4" autocomplete="new-password" /></label>
          <div class="row">
            <label><span>Rol</span>
              <select name="rol">${Object.entries(ROLES).map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select>
            </label>
          </div>
          <fieldset class="empresas-usuario"><legend>Empresas que puede ver</legend>
            <label class="check"><input type="checkbox" name="todas" checked /> Todas (administrador general)</label>
            ${empresas.map((e) => `<label class="check"><input type="checkbox" name="emp" value="${e.id}" /> ${esc(e.nombre)}</label>`).join('')}
          </fieldset>
          <button type="submit" class="btn-primary">Crear usuario</button>
        </form>
      </div>
      <div class="card">
        <h2>Rol "Punto de venta"</h2>
        <ul style="margin:0 0 8px;padding-left:18px">${PERMISOS_PDV.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
        <p class="muted" style="margin:0">${esc(NO_PDV)}</p>
        <p class="muted">Cada usuario solo ve los datos de las empresas que tenga marcadas: productos, inventario, ventas, compras, cartera, contabilidad e informes. Solo el administrador con todas las empresas puede crear usuarios y ver todo.</p>
      </div>
    </div>
    <div class="card"><h2>Usuarios registrados</h2><div id="lista"></div></div>`;

  const lista = root.querySelector('#lista');

  async function cargar() {
    const usuarios = await api('/usuarios');
    lista.innerHTML = tabla({
      columnas: [
        { titulo: 'Nombre', render: (u) => esc(u.nombre) },
        { titulo: 'Correo', render: (u) => esc(u.email) },
        { titulo: 'Rol', render: (u) => `<select data-rol="${u.id}" ${u.id === session.usuario?.id ? 'disabled' : ''}>${Object.entries(ROLES).map(([k, t]) => `<option value="${k}" ${u.rol === k ? 'selected' : ''}>${t}</option>`).join('')}</select>` },
        {
          titulo: 'Empresas que ve',
          render: (u) => {
            const todas = !u.empresas_permitidas;
            const yo = u.id === session.usuario?.id;
            return `<div class="empresas-fila" data-empresas="${u.id}">
              <label class="check"><input type="checkbox" data-todas ${todas ? 'checked' : ''} ${yo ? 'disabled' : ''} /> Todas</label>
              ${empresas.map((e) => `<label class="check"><input type="checkbox" value="${e.id}" ${todas || u.empresas_permitidas.includes(e.id) ? 'checked' : ''} ${todas ? 'disabled' : ''} /> ${esc(e.nombre)}</label>`).join('')}
            </div>`;
          },
        },
        { titulo: 'Estado', render: (u) => (u.activo ? badge('Activo', 'ok') : badge('Inactivo', 'danger')) },
        { titulo: 'Creado', render: (u) => fecha(u.creado_en) },
        {
          titulo: '',
          render: (u) => `<button type="button" class="btn-secondary" data-clave="${u.id}">Cambiar contraseña</button>
            ${u.id === session.usuario?.id ? '' : `<button type="button" class="btn-secondary" data-activo="${u.id}" data-valor="${!u.activo}">${u.activo ? 'Desactivar' : 'Activar'}</button>`}`,
        },
      ],
      filas: usuarios,
    });
  }

  async function actualizar(id, body, msg) {
    try {
      await api(`/usuarios/${id}`, { method: 'PATCH', body });
      toast(msg, 'ok');
    } catch (err) { toast(err.message, 'error'); }
    await cargar();
  }

  lista.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.rol) actualizar(t.dataset.rol, { rol: t.value }, 'Rol actualizado');
    const caja = t.closest('[data-empresas]');
    if (caja) {
      const id = caja.dataset.empresas;
      if (t.hasAttribute('data-todas')) {
        if (t.checked) return actualizar(id, { empresas_permitidas: null }, 'Ahora ve todas las empresas');
        caja.querySelectorAll('input[value]').forEach((i) => { i.disabled = false; i.checked = false; });
        toast('Marca las empresas que puede ver', 'ok');
        return;
      }
      const marcadas = [...caja.querySelectorAll('input[value]:checked')].map((i) => i.value);
      if (!marcadas.length) { toast('Marca al menos una empresa', 'error'); return; }
      actualizar(id, { empresas_permitidas: marcadas, empresa_id: marcadas.length === 1 ? marcadas[0] : null }, 'Empresas actualizadas');
    }
  });

  lista.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.activo) actualizar(t.dataset.activo, { activo: t.dataset.valor === 'true' }, t.dataset.valor === 'true' ? 'Usuario activado' : 'Usuario desactivado');
    if (t.dataset.clave) {
      const fila = t.closest('td');
      if (fila.querySelector('form')) return;
      const f = document.createElement('form');
      f.className = 'row';
      f.innerHTML = '<input type="password" name="password" minlength="4" required autocomplete="new-password" placeholder="Nueva contraseña" /><button type="submit" class="btn-primary">Guardar</button>';
      fila.appendChild(f);
      f.querySelector('input').focus();
      alEnviar(f, async () => { await actualizar(t.dataset.clave, { password: datosForm(f).password }, 'Contraseña actualizada'); });
    }
  });

  const form = root.querySelector('#form-usuario');
  const sincronizarForm = () => form.querySelectorAll('input[name=emp]').forEach((i) => { i.disabled = form.todas.checked; if (form.todas.checked) i.checked = false; });
  form.todas.addEventListener('change', sincronizarForm);
  sincronizarForm();
  alEnviar(form, async () => {
    const d = datosForm(form);
    const todas = form.todas.checked;
    const marcadas = [...form.querySelectorAll('input[name=emp]:checked')].map((i) => i.value);
    if (!todas && !marcadas.length) throw new Error('Marca "Todas" o al menos una empresa');
    delete d.todas; delete d.emp;
    await api('/usuarios', { method: 'POST', body: { ...d, empresas_permitidas: todas ? null : marcadas, empresa_id: !todas && marcadas.length === 1 ? marcadas[0] : null } });
    toast('Usuario creado', 'ok');
    form.reset();
    sincronizarForm();
    await cargar();
  });

  await cargar();
}
