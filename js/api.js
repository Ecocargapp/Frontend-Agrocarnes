// Cliente HTTP + caché ligera de catálogos (empresas, bodegas, productos, terceros).

export const API_BASE = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
  ? 'http://localhost:4001'
  : 'https://api-agrocarnes.agrofranpabel.com';

const TOKEN_KEY = 'agrocarnes_token';
const USER_KEY = 'agrocarnes_usuario';

export const session = {
  get token() { return localStorage.getItem(TOKEN_KEY); },
  get usuario() { try { return JSON.parse(localStorage.getItem(USER_KEY)); } catch { return null; } },
  set(token, usuario) {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(usuario));
  },
  clear() { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); },
};

// ---- filtro por empresa (selector de la barra superior) ----
// Se guarda en el navegador y viaja en cada consulta (X-Empresas). El servidor
// lo aplica encima de los permisos del usuario; al guardar no se envía.
const FILTRO_KEY = 'agrocarnes_empresa';
const vistaActual = () => (location.hash || '#inventario').slice(1).split('?')[0];
export const filtroEmpresa = {
  opciones: [], // [{ valor: 'id' | 'id,id', nombre }]
  grupos: [],   // ids de las empresas con el mismo NIT (centros de costo)
  valor: '',    // '' = todas
  preparar(empresas) {
    const porNit = new Map();
    empresas.forEach((e) => { const k = e.nit || ''; porNit.set(k, [...(porNit.get(k) || []), e]); });
    const grupos = [...porNit.values()].filter((g) => g.length > 1);
    this.grupos = grupos.map((g) => g.map((e) => e.id));
    this.opciones = [
      ...grupos.filter((g) => g.length < empresas.length).map((g) => ({ valor: g.map((e) => e.id).join(','), nombre: g.map((e) => e.nombre).join(' + ') })),
      ...empresas.map((e) => ({ valor: e.id, nombre: e.nombre })),
    ];
    let guardado = '';
    try { guardado = localStorage.getItem(FILTRO_KEY) || ''; } catch { /* sin storage */ }
    this.valor = empresas.length > 1 && this.opciones.some((o) => o.valor === guardado) ? guardado : '';
  },
  elegir(valor) {
    this.valor = valor;
    try { localStorage.setItem(FILTRO_KEY, valor); } catch { /* sin storage */ }
  },
  // Lo que se envía según la pantalla: Usuarios siempre ve todo, y Traslados,
  // Formulación y Facturas por correo necesitan los dos centros de costo de la misma empresa.
  efectivo() {
    const vista = vistaActual();
    if (!this.valor || vista === 'usuarios') return '';
    if (['traslados', 'formulacion', 'facturas-recibidas'].includes(vista)) {
      const grupo = this.grupos.find((g) => g.includes(this.valor));
      if (grupo) return grupo.join(',');
    }
    return this.valor;
  },
};

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export async function api(path, { method = 'GET', body, sinFiltro = false } = {}) {
  const filtro = method === 'GET' && !sinFiltro ? filtroEmpresa.efectivo() : '';
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(session.token ? { Authorization: `Bearer ${session.token}` } : {}),
      ...(filtro ? { 'X-Empresas': filtro } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401 && !path.startsWith('/auth')) {
    session.clear();
    window.dispatchEvent(new CustomEvent('agrocarnes:logout'));
    throw new ApiError('Sesión expirada, vuelve a entrar', 401);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error || `Error ${res.status}`, res.status);
  return data;
}

// Descarga un archivo (ej. PDF) autenticado y devuelve un Blob.
export async function apiArchivo(path) {
  const res = await fetch(`${API_BASE}${path}`, { headers: session.token ? { Authorization: `Bearer ${session.token}` } : {} });
  if (res.status === 401) {
    session.clear();
    window.dispatchEvent(new CustomEvent('agrocarnes:logout'));
    throw new ApiError('Sesión expirada, vuelve a entrar', 401);
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(data.error || `Error ${res.status}`, res.status);
  }
  return res.blob();
}

// ---- catálogos (se cachean hasta que algo los invalide) ----
const cache = new Map();

export async function catalogo(nombre, force = false) {
  const clave = `${nombre}|${filtroEmpresa.efectivo()}`; // cada filtro tiene su propia lista
  if (!force && cache.has(clave)) return cache.get(clave);
  const rutas = {
    empresas: '/empresas',
    bodegas: '/bodegas',
    productos: '/productos',
    proveedores: '/terceros?tipo=proveedor',
    clientes: '/terceros?tipo=cliente',
    vendedores: '/vendedores',
  };
  const data = await api(rutas[nombre]);
  cache.set(clave, data);
  return data;
}

export function invalidar(...nombres) {
  if (nombres.length === 0) cache.clear();
  [...cache.keys()].filter((k) => nombres.includes(k.split('|')[0])).forEach((k) => cache.delete(k));
}

// Abre un PDF del servidor en una pestaña nueva sin sacar al usuario de la app.
// La pestaña se abre ANTES de pedir el archivo (si no, el navegador la bloquea).
// Si el navegador la bloquea igual (Safari), el PDF se descarga como archivo:
// nunca se navega la pestaña de la app al PDF.
export async function abrirPdf(ruta, nombreArchivo, textoCarga = 'Cargando el documento…') {
  let ventana = null;
  try { ventana = window.open('', '_blank'); } catch { ventana = null; }
  if (ventana) { try { ventana.document.write(`<p style="font-family:sans-serif">${textoCarga}</p>`); } catch { /* sin acceso */ } }
  try {
    const url = URL.createObjectURL(await apiArchivo(ruta));
    if (ventana && !ventana.closed) {
      ventana.location = url;
    } else {
      const a = document.createElement('a');
      a.href = url; a.download = nombreArchivo || 'documento.pdf';
      document.body.appendChild(a); a.click(); a.remove();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (err) {
    if (ventana && !ventana.closed) ventana.close();
    throw err;
  }
}
