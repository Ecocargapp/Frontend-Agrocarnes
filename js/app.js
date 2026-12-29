import { api, session, invalidar, filtroEmpresa } from './api.js';
import { toast, datosForm, esc } from './ui.js';
import { vistaInventario } from './views/inventario.js';
import { vistaCompras } from './views/compras.js';
import { vistaTraslados } from './views/traslados.js';
import { vistaAjustes } from './views/ajustes.js';
import { vistaFormulacion } from './views/formulacion.js';
import { vistaVentas } from './views/ventas.js';
import { vistaCartera } from './views/cartera.js';
import { vistaNotasCredito } from './views/notas-credito.js';
import { vistaConfiguracion } from './views/configuracion.js';
import { vistaGastos } from './views/gastos.js';
import { vistaInformes } from './views/informes.js';
import { vistaNomina } from './views/nomina.js';
import { vistaUsuarios } from './views/usuarios.js';
import { vistaBancos } from './views/bancos.js';
import { vistaTerceros } from './views/terceros.js';
import { vistaFacturasRecibidas } from './views/facturas-recibidas.js';
import { vistaVencimientos } from './views/vencimientos.js';

const vistas = {
  inventario: vistaInventario,
  compras: vistaCompras,
  gastos: vistaGastos,
  'facturas-recibidas': vistaFacturasRecibidas,
  traslados: vistaTraslados,
  ajustes: vistaAjustes,
  vencimientos: vistaVencimientos,
  formulacion: vistaFormulacion,
  ventas: vistaVentas,
  cartera: vistaCartera,
  terceros: vistaTerceros,
  bancos: vistaBancos,
  'notas-credito': vistaNotasCredito,
  nomina: vistaNomina,
  informes: vistaInformes,
  configuracion: vistaConfiguracion,
  usuarios: vistaUsuarios,
};

// Vistas que solo ve el administrador (el operador es el punto de venta).
const SOLO_ADMIN = ['ajustes', 'bancos', 'nomina', 'notas-credito', 'configuracion', 'usuarios'];
const esAdmin = () => session.usuario?.rol === 'admin';

const loginView = document.getElementById('login-view');
const contentView = document.getElementById('content-view');
const nav = document.getElementById('nav');
const userBox = document.getElementById('user-box');
const loginForm = document.getElementById('login-form');
const loginError = document.getElementById('login-error');

// Selector de empresa: solo aparece si el usuario ve más de una.
const barraEmpresa = document.getElementById('barra-empresa');
const selFiltro = document.getElementById('filtro-empresa');
let conVariasEmpresas = false;
async function prepararFiltro() {
  conVariasEmpresas = false;
  try {
    const empresas = await api('/empresas', { sinFiltro: true });
    filtroEmpresa.preparar(empresas);
    conVariasEmpresas = empresas.length > 1;
    selFiltro.innerHTML = `<option value="">Todas las empresas</option>${filtroEmpresa.opciones.map((o) => `<option value="${esc(o.valor)}">${esc(o.nombre)}</option>`).join('')}`;
    selFiltro.value = filtroEmpresa.valor;
  } catch { filtroEmpresa.preparar([]); }
  barraEmpresa.classList.toggle('filtrada', Boolean(filtroEmpresa.valor));
}
selFiltro.addEventListener('change', () => {
  filtroEmpresa.elegir(selFiltro.value);
  barraEmpresa.classList.toggle('filtrada', Boolean(filtroEmpresa.valor));
  resumenVenc = null;
  navegar();
});

function mostrarLogin() {
  barraEmpresa.hidden = true;
  loginView.hidden = false;
  contentView.hidden = true;
  nav.hidden = true;
  userBox.hidden = true;
}

async function mostrarApp() {
  loginView.hidden = true;
  contentView.hidden = false;
  nav.hidden = false;
  userBox.hidden = false;
  document.getElementById('user-name').textContent = session.usuario?.nombre || session.usuario?.email || '';
  SOLO_ADMIN.forEach((v) => { const a = nav.querySelector(`[data-view=${v}]`); if (a) a.hidden = !esAdmin(); });
  await prepararFiltro();
  if (session.token) navegar(); // la sesión pudo haber expirado
}

// Si llegan dos navegaciones seguidas (doble clic, volver atrás), solo la
// última pinta: una pantalla anterior que termine tarde no debe dejar su error.
let turnoNavegacion = 0;
async function navegar() {
  const turno = ++turnoNavegacion;
  const [nombre, query] = (location.hash || '#inventario').slice(1).split('?');
  const vista = (!esAdmin() && SOLO_ADMIN.includes(nombre) ? null : vistas[nombre]) || vistas.inventario;
  const params = new URLSearchParams(query || '');
  nav.querySelectorAll('a').forEach((a) => a.classList.toggle('active', a.dataset.view === nombre));
  barraEmpresa.hidden = !conVariasEmpresas || nombre === 'usuarios';
  contentView.innerHTML = '<p class="muted">Cargando…</p>';
  try {
    await vista(contentView, params);
  } catch (err) {
    if (turno !== turnoNavegacion) return;
    contentView.innerHTML = `<p class="error">${err.message}</p>`;
  }
  if (turno === turnoNavegacion) alertaVencimientos(turno);
}

// Aviso de carne vencida o por vencer (10 días) arriba de cada pantalla.
let resumenVenc = null; let resumenVencEn = 0;
async function alertaVencimientos(turno) {
  try {
    if (!resumenVenc || Date.now() - resumenVencEn > 5 * 60e3) {
      resumenVenc = await api('/vencimientos/resumen');
      resumenVencEn = Date.now();
    }
  } catch { return; }
  if (turno !== turnoNavegacion) return;
  contentView.querySelector('.alerta-venc')?.remove();
  const r = resumenVenc;
  const link = nav.querySelector('[data-view=vencimientos]');
  if (link) link.textContent = r.vencidos + r.por_vencer ? `Vencimientos (${r.vencidos + r.por_vencer})` : 'Vencimientos';
  if (!r.vencidos && !r.por_vencer) return;
  const cop = (v) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(v);
  const partes = [];
  if (r.vencidos) partes.push(`<b>${r.vencidos} ${r.vencidos === 1 ? 'lote vencido' : 'lotes vencidos'}</b> (${cop(r.valor_vencido)})`);
  if (r.por_vencer) partes.push(`<b>${r.por_vencer} ${r.por_vencer === 1 ? 'lote vence' : 'lotes vencen'} en ${r.dias_aviso} días o menos</b> (${cop(r.valor_por_vencer)})`);
  const prox = r.proximo ? ` El próximo: ${r.proximo.producto}, ${r.proximo.dias === 0 ? 'vence hoy' : `en ${r.proximo.dias} ${r.proximo.dias === 1 ? 'día' : 'días'}`}.` : '';
  const a = document.createElement('a');
  a.href = '#vencimientos';
  a.className = `alerta-venc ${r.vencidos ? 'danger' : 'warn'}`;
  a.innerHTML = `⚠ Carne en inventario: ${partes.join(' y ')}.${prox.replace(/[<>&]/g, '')} Ver vencimientos →`;
  contentView.prepend(a);
}
window.addEventListener('agrocarnes:vencimientos', () => { resumenVenc = null; });

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  loginError.hidden = true;
  try {
    const { token, usuario } = await api('/auth/login', { method: 'POST', body: datosForm(loginForm) });
    session.set(token, usuario);
    invalidar(); // los catálogos dependen del usuario (empresa asignada)
    loginForm.reset();
    mostrarApp();
  } catch (err) {
    loginError.textContent = err.message;
    loginError.hidden = false;
  }
});

document.getElementById('logout').addEventListener('click', () => {
  session.clear();
  mostrarLogin();
});

window.addEventListener('hashchange', () => { if (session.token) navegar(); });
window.addEventListener('agrocarnes:logout', () => { toast('Tu sesión expiró, vuelve a entrar', 'error'); mostrarLogin(); });

if (session.token) mostrarApp(); else mostrarLogin();
