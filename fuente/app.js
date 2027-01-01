/* Fatto in Casa — Gestión de producción. Etapa 1.
   Datos: un solo estado guardado en el dispositivo (IndexedDB), con copia en localStorage.
   Stock = siempre calculado a partir de movimientos (compras, producciones, ajustes). */
'use strict';

const ENVASES = [
  { id: 'pote', nombre: 'Pote ½ kg', corto: 'Potes ½ kg', col: '½ kg', gProv: 500 },
  { id: 'balde', nombre: 'Balde 3 kg', corto: 'Baldes 3 kg', col: '3 kg', gProv: 3000 },
  { id: 'potecito', nombre: 'Potecito 180 g', corto: 'Potecitos 180 g', col: '180 g', gProv: 180 },
];
const APP_VERSION = '2.1 (etapa 3) · v167';

/* ---------- utilidades ---------- */
const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = (p) => p + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const hoy = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const fFecha = (iso) => { if (!iso) return ''; const [y, m, d] = iso.slice(0, 10).split('-'); return `${d}/${m}/${y}`; };
const fNum = (n, dec = 0) => (Number(n) || 0).toLocaleString('es-AR', { minimumFractionDigits: dec, maximumFractionDigits: dec });
const fG = (g) => { const a = Math.abs(g); return a >= 1000 ? fNum(g / 1000, a % 1000 ? 2 : 0) + ' kg' : fNum(g, g % 1 ? 1 : 0) + ' g'; };
const fCant = (g, unidad) => unidad === 'g' ? fG(g) : fNum(g, g % 1 ? 1 : 0) + ' ' + (unidad === 'unidad' ? (Math.abs(g) === 1 ? 'unidad' : 'unidades') : unidad);
/* Dinero siempre con 2 decimales (pedido del usuario 11/12/2026). */
const fPesos = (n) => '$ ' + fNum(n, 2);
const M2 = (x) => Math.round((Number(x) || 0) * 100) / 100;
const esColPesos = (h) => /\$|precio|costo/i.test(h || '') && !/%/.test(h || '');
const r5 = (g) => Math.round(g / 5) * 5;
const num = (v) => { const n = parseFloat(String(v).replace(/\./g, '').replace(',', '.')); return isNaN(n) ? 0 : n; };
const numIn = (v) => { const s = String(v).trim(); if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) return num(s); const n = parseFloat(s.replace(',', '.')); return isNaN(n) ? 0 : n; };

/* ---------- almacenamiento ---------- */
const DBNAME = 'fatto-in-casa', KEY = 'estado';
let S = null;
function idb() {
  return new Promise((res, rej) => {
    try {
      const r = indexedDB.open(DBNAME, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    } catch (e) { rej(e); }
  });
}
async function leer() {
  try { const db = await idb(); const v = await new Promise((res, rej) => { const t = db.transaction('kv').objectStore('kv').get(KEY); t.onsuccess = () => res(t.result); t.onerror = () => rej(t.error); }); if (v) return v; } catch (e) {}
  try { const v = localStorage.getItem(DBNAME); if (v) return JSON.parse(v); } catch (e) {}
  return null;
}
let guardando = null;
let HIST = null;
async function leerHist() {
  try { const db = await idb(); return await new Promise((res, rej) => { const t = db.transaction('kv').objectStore('kv').get('historial'); t.onsuccess = () => res(t.result || null); t.onerror = () => rej(t.error); }); } catch (e) { return null; }
}
async function guardarHist() {
  try { const db = await idb(); await new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(HIST, 'historial'); t.oncomplete = res; t.onerror = () => rej(t.error); }); } catch (e) { toast('No se pudo guardar el historial en este dispositivo', 'err'); }
}
/* Fotos de comprobantes: aparte del estado (no inflan el respaldo .json); se suben a Drive en una carpeta propia. */
async function fotoPut(id, blob) { const db = await idb(); await new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(blob, 'foto:' + id); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
async function fotoGet(id) { try { const db = await idb(); return await new Promise((res) => { const t = db.transaction('kv').objectStore('kv').get('foto:' + id); t.onsuccess = () => res(t.result || null); t.onerror = () => res(null); }); } catch (e) { return null; } }
/* Varias fotos por comprobante (ticket largo): se acumulan en orden cada vez que se elige o se saca una. */
function fotosForm(inSel, hintSel, L = []) {
   const inp = $(inSel), h = $(hintSel); const h0 = h.textContent;
  const pintar = () => { h.innerHTML = L.length ? `${L.length} ${L.length === 1 ? 'foto lista' : 'fotos listas'} (${fNum(L.reduce((a, b) => a + b.size, 0) / 1024, 0)} KB). Podés sumar otra. <button type="button" class="linkbtn" data-fq="1">Quitar las fotos</button>` : esc(h0); const q = h.querySelector('[data-fq]'); if (q) q.onclick = () => { L.length = 0; inp.value = ''; pintar(); }; };
  inp.onchange = async () => { for (const f of [...inp.files]) { if (L.length >= 6) { toast('Máximo 6 fotos por comprobante', 'err'); break; } try { const b = await comprimirFoto(f); if (b.size > 4e6) { toast('Un archivo es muy grande (más de 4 MB)', 'err'); continue; } L.push(b); } catch (er) { toast('No se pudo leer una imagen', 'err'); } } inp.value = ''; pintar(); };
  if (L.length) pintar();
  return { n: () => L.length, blobs: () => L.slice(), async guardar() { if (!L.length) return null; const fs = []; for (const b of L) { const id = uid('cp'); await fotoPut(id, b); fs.push({ id, tipo: b.type || 'image/jpeg', tam: b.size, driveId: null }); } return { ...fs[0], fecha: new Date().toISOString(), ...(fs.length > 1 ? { mas: fs.slice(1) } : {}) }; } };
}
const fotosDe = (comp) => (comp ? [comp, ...(comp.mas || [])] : []);
async function comprimirFoto(file) {
  if (!file.type.startsWith('image/')) return file;
  const img = await new Promise((ok, mal) => { const i = new Image(); i.onload = () => ok(i); i.onerror = mal; i.src = URL.createObjectURL(file); });
  const max = 1600, k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(img.src);
  return await new Promise((ok) => c.toBlob((b) => ok(b || file), 'image/jpeg', 0.72));
}
let NO_PERSIST = false; /* bienvenida: mientras se conecta Drive no se guarda un estado vacío */
function guardar() {
  if (NO_PERSIST) return;
  KGH = new Map();
  S.actualizado = new Date().toISOString();
  /* Cambios sin subir a Drive (pedido del usuario 22/12/2026): se marca acá y se limpia al subir. */
  try { if (!DRV.subiendo && S.config?.drive?.conectado) S.config.drive.pendiente = true; } catch (e) {}
  const copia = JSON.parse(JSON.stringify(S));
  guardando = (async () => {
    try { const db = await idb(); await new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(copia, KEY); t.oncomplete = res; t.onerror = () => rej(t.error); }); } catch (e) {}
    try { localStorage.setItem(DBNAME, JSON.stringify(copia)); } catch (e) {}
  })();
  if (typeof programarDrive === 'function') programarDrive();
}
function estadoInicial(seed = SEED) {
  return {
    esquema: 1, creado: new Date().toISOString(), actualizado: null,
    fuente: seed.fuente,
    mps: seed.mps.map((m) => ({ ...m, alias: [...m.alias] })),
    compras: [],
    bases: seed.bases.map((b) => ({ ...JSON.parse(JSON.stringify(b)), activa: b.activa !== false, creadaEn: b.creadaEn || new Date().toISOString() })),
    helados: (seed.helados || []).map((h) => JSON.parse(JSON.stringify(h))),
    producciones: [], ajustes: [], ventas: [], cierres: [], precios: [],
    config: { ultimoRespaldo: null },
  };
}

/* ---------- cálculos ---------- */
const mpPor = (id) => S.mps.find((m) => m.id === id);
const mpNombre = (id) => mpPor(id)?.nombre || '(materia prima borrada)';
const baseActiva = (id) => S.bases.filter((b) => b.id === id && b.activa).sort((a, b) => b.version - a.version)[0];
const baseVersion = (id, v) => S.bases.find((b) => b.id === id && b.version === v);
const basesActivas = () => [...new Set(S.bases.map((b) => b.id))].sort().map(baseActiva).filter(Boolean);
const heladoPor = (id) => S.helados.find((h) => h.id === id);
const prodsValidas = () => S.producciones.filter((p) => !p.anulada);

function consumosPorCompra() {
  const usado = {};
  for (const p of prodsValidas()) for (const c of p.consumos || []) for (const l of c.lotes || []) usado[l.compra] = (usado[l.compra] || 0) + l.g;
  return usado;
}
function restanteCompra(c, usado) { return c.cantidad - (usado[c.id] || 0); }
function stockMP(mpId) {
  let s = 0;
  for (const c of S.compras) if (c.mp === mpId && !c.anulada) s += c.cantidad;
  for (const p of prodsValidas()) for (const c of p.consumos || []) if (c.mp === mpId) s -= c.g;
  for (const a of S.ajustes) if (a.tipo === 'mp' && a.ref === mpId && !a.anulada) s += a.delta;
  return s;
}
function stockHelado(hId, env) {
  let s = 0;
  for (const p of prodsValidas()) if (p.tipo === 'helado' && p.helado === hId) s += p.envases?.[env] || 0;
  for (const a of S.ajustes) if (a.tipo === 'helado' && a.ref === hId && a.envase === env && !a.anulada) s += a.delta;
  for (const v of S.ventas || []) if (v.helado === hId && v.envase === env && !v.anulada) s -= v.cantidad;
  return s;
}
/* Muestra gratis (esencia de menta, confirmado por el usuario 30/12/2026): stock inicial cargado a mano con precio 0.
   Vale $ 0,00 hasta la primera compra con precio. Un precio vacío, o un 0 en una compra común, sigue siendo "sin precio". */
const esGratis = (c) => !!c && c.inicial === true && c.precioCargado === true && c.precio === 0 && c.cantidad > 0;
let PRECIO_SIM = null; /* {materia prima: $ por kg}: solo para comparar el costo con el precio anterior (aviso de subas) */
function ultimoPrecio(mpId) {
  if (PRECIO_SIM && mpId in PRECIO_SIM) return { porKg: PRECIO_SIM[mpId], fecha: '', marca: '' };
  const cs = S.compras.filter((c) => c.mp === mpId && !c.anulada && (c.precio > 0 || esGratis(c)) && c.cantidad > 0).sort((a, b) => (b.fecha + b.creado).localeCompare(a.fecha + a.creado));
  const c = cs[0] ? { porKg: (cs[0].precio / cs[0].cantidad) * 1000, fecha: cs[0].fecha, marca: cs[0].marca, compra: cs[0].id, ...(esGratis(cs[0]) ? { gratis: true } : {}) } : null;
  /* Precio de referencia (sin compra): vale hasta que haya una compra con precio de esa fecha o posterior */
  const r = mpPor(mpId)?.precioRef; const ref = r?.porKg > 0 ? { porKg: r.porKg, fecha: r.fecha, marca: '', ref: true } : null;
  let best = c && ref ? (ref.fecha > c.fecha || (ref.fecha === c.fecha && r.creado && r.creado > (cs[0].creado || '')) ? ref : c) : c || ref;
  if (FRUTAS.some((x) => x.jugo.id === mpId)) { const d = precioDerivado(mpId); if (d) return d; }
  return best;
}
/* Asigna lotes: la compra más vieja con saldo primero. extraUsado = lo ya asignado en esta misma pantalla. */
function asignarFIFO(mpId, g, usado) {
  const lotes = [];
  let falta = g;
  const cs = S.compras.filter((c) => c.mp === mpId && !c.anulada).sort((a, b) => (a.fecha + a.creado).localeCompare(b.fecha + b.creado));
  for (const c of cs) {
    if (falta <= 0) break;
    const r = restanteCompra(c, usado);
    if (r <= 0) continue;
    const t = Math.min(r, falta);
    lotes.push({ compra: c.id, g: t }); usado[c.id] = (usado[c.id] || 0) + t; falta -= t;
  }
  return { lotes, sinLote: Math.max(0, falta) };
}
/* Tara de envases (pedido del usuario 4/12/2026): peso vacío promedio por tipo, de pesajes de varios envases juntos. Sin pesajes no hay tara (no se inventa). */
function promTara(env) {
  const xs = (S.pesajesEnv || []).filter((x) => x.clase === 'vacio' && x.env === env && !x.anulado && x.unidades > 0 && x.g > 0);
  if (!xs.length) return null;
  const u = xs.reduce((a, x) => a + x.unidades, 0), g = xs.reduce((a, x) => a + x.g, 0);
  return { g: g / u, n: xs.length, unidades: u };
}
/* Envases llenos pesados juntos (peso con envase), de la producción o sueltos. Neto = bruto − unidades × tara. */
/* "548, 552; 561" → pesos uno por uno (g). */
function unoPorUno(t) { const xs = String(t || '').split(/[;\s]+|,(?=\s)|,(?=\d{3})/).map((x) => numIn(x)).filter((x) => x > 0); return xs.length ? { n: xs.length, g: xs.reduce((a, b) => a + b, 0), xs } : null; }
function pesadasLlenos(hId, env) {
  const xs = [];
  for (const p of prodsValidas()) if (p.helado === hId && p.pesajesLlenos?.[env]?.n > 0) xs.push({ unidades: p.pesajesLlenos[env].n, g: p.pesajesLlenos[env].g, fecha: p.fecha, prod: p.id });
  for (const x of S.pesajesEnv || []) if (x.clase === 'lleno' && x.helado === hId && x.env === env && !x.anulado && x.unidades > 0) xs.push(x);
  return xs;
}
function pesoPromedio(hId, env) {
  const ps = [];
  for (const p of prodsValidas()) if (p.helado === hId) for (const x of p.pesajes?.[env] || []) ps.push(x); /* pesajes viejos: ya netos, uno por envase */
  const ll = pesadasLlenos(hId, env); const t = promTara(env);
  let g = ps.reduce((a, b) => a + b, 0), n = ps.length;
  if (t) for (const x of ll) { g += x.g - x.unidades * t.g; n += x.unidades; }
  const faltaTara = !t && ll.length > 0;
  if (!n) return faltaTara ? { faltaTara: true } : null;
  return { g: g / n, n, faltaTara, conTara: !!t && ll.length > 0 };
}
/* Kilos de helado de una producción con el peso REAL (pedido del usuario 8/12/2026): si esa producción tiene pesadas de llenos, su promedio;
   si no, el peso promedio actual del sabor (todas sus pesadas). Se recalcula a medida que hay más pesadas: el helado que está en los potes
   deja de figurar como merma de base. p.kgEstimados (lo calculado al registrar) queda guardado como histórico y no se pisa. */
let KGH = new Map();
function kgHelado(p) {
  if (!p || p.tipo !== 'helado') return 0;
  if (KGH.has(p.id)) return KGH.get(p.id);
  const h = heladoPor(p.helado); let g = 0;
  if (!h) g = p.kgEstimados || 0;
  else for (const e of ENVASES) {
    const n = p.envases?.[e.id] || 0; if (!n) continue;
    const pl = p.pesajesLlenos?.[e.id], t = promTara(e.id), vie = p.pesajes?.[e.id] || [];
    let prom = null;
    if (pl?.n > 0 && pl.g > 0 && t) prom = (pl.g - pl.n * t.g) / pl.n;
    else if (vie.length) prom = vie.reduce((a, b) => a + b, 0) / vie.length;
    g += n * (prom > 0 ? prom : pesoEnvase(h, e.id).g);
  }
  if (!(g > 0)) g = p.kgEstimados || 0;
  KGH.set(p.id, g); return g;
}
function pesoEnvase(h, env) {
  const p = pesoPromedio(h.id, env);
  if (p && p.n) return { g: p.g, prov: false, n: p.n };
  return { g: h.pesos?.[env] || ENVASES.find((e) => e.id === env).gProv, prov: true };
}
const ESTADO_BASE = {
  verificada: { txt: 'Verificada', cls: 'ok' },
  validada: { txt: 'Validada', cls: 'ok' },
  'con aviso': { txt: 'Con aviso', cls: 'warn' },
  incompleta: { txt: 'Incompleta', cls: 'crit' },
};

/* ---------- navegación ---------- */
let pila = [{ v: 'inicio' }];
const vista = () => pila[pila.length - 1];
function ir(v, datos = {}) { pila.push({ v, ...datos }); render(); window.scrollTo(0, 0); }
function atras() { if (pila.length > 1) pila.pop(); render(); window.scrollTo(0, 0); }
/* Atrás con un formulario a medio cargar (pedido del usuario 29/12/2026): pregunta antes de salir. Solo el Atrás que toca él
   (el de arriba y el del celular); después de guardar, la app vuelve sin preguntar. Las pantallas que se guardan solas no preguntan. */
let SUCIO = false, MANTENER_SUCIO = false;
const AUTOGUARDA = new Set(['cierre', 'cierre-prov', 'conteo-mp', 'orden-conteo', 'respaldo']);
function marcarSucio(e) { const t = e.target; if (!t || !t.closest || !t.closest('#main') || t.type === 'search' || !t.closest('form, .form') || AUTOGUARDA.has(vista().v)) return; SUCIO = true; }
document.addEventListener('input', marcarSucio); document.addEventListener('change', marcarSucio);
function atrasUsuario() {
  if (!SUCIO) { atras(); return; }
  confirmar('¿Salir sin guardar?', 'Cargaste datos en esta pantalla y todavía no los guardaste. Si salís, se pierden.', 'Salir sin guardar', () => { SUCIO = false; atras(); }, true);
  const no = $('#m-no'); if (no) no.textContent = 'Seguir cargando';
}
/* Botón Atrás del celular (pedido del usuario 6/12/2026): vuelve a la pantalla anterior de la app; en Inicio pide un segundo toque para salir. */
let atrasSalir = 0;
try { history.replaceState({ fatto: 'base' }, ''); history.pushState({ fatto: 'guarda' }, ''); } catch (e) {}
window.addEventListener('popstate', () => {
  const m = $('#modal');
  if (m && !m.hidden) { m.hidden = true; history.pushState({ fatto: 'guarda' }, ''); return; }
  if (pila.length > 1) { atrasUsuario(); history.pushState({ fatto: 'guarda' }, ''); return; }
  if (driveSinGuardar() && !SALIR_IGUAL) { history.pushState({ fatto: 'guarda' }, ''); modalSalir(); return; } /* pedido del usuario 22/12/2026: no salir sin guardar en Drive */
  if (Date.now() - atrasSalir < 2500) { history.back(); return; }
  /* Pedido del usuario 24/12/2026: a veces la cerraba sin querer. Atrás en Inicio pregunta en un cartel; solo sale con el botón. */
  history.pushState({ fatto: 'guarda' }, '');
  confirmar('¿Querés cerrar la aplicación?', 'Si tocaste Atrás sin querer, seguí en la app.', 'Cerrar la app', () => cerrarApp());
  const no = $('#m-no'); if (no) no.textContent = 'Seguir en la app';
});
/* Cerrar la app solo con todo guardado en Drive (pedido del usuario 22/12/2026).
   Botón "Cerrar la app" en Inicio: activo solo cuando el último cambio ya está en Drive. Con cambios sin guardar, el botón Atrás
   de Android o cerrar la ventana en la PC muestran un cartel en el medio. Sin Internet (o si Drive falla) se puede salir igual:
   los datos quedan guardados en el equipo y se suben la próxima vez. Deslizar la app desde Recientes no se puede impedir:
   al volver a abrirla, el cartel aparece al entrar. */
let SALIR_IGUAL = false;
function driveSinGuardar() { return !!(S?.config?.drive?.conectado && S.config.drive.pendiente); }
function cerrarApp() {
  if (driveSinGuardar()) { modalSalir(); return; }
  try { window.close(); } catch (e) {}
  setTimeout(() => { pila = [{ v: 'inicio' }]; atrasSalir = Date.now(); SALIR_IGUAL = true; history.back(); setTimeout(() => { SALIR_IGUAL = false; toast('Todo guardado en Drive. Ya podés cerrar la app.', 'ok'); }, 800); }, 300);
}
function modalSalir(alAbrir) {
  const m = $('#modal'); const sinRed = navigator.onLine === false; const fallo = !!DRV.error;
  m.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="m-t"><h3 id="m-t">${alAbrir ? 'Quedaron cambios sin guardar en Drive' : 'Todavía no guardaste en Drive'}</h3>
    <p>${alAbrir ? 'La última vez cerraste la app antes de subir los cambios a Drive. Están guardados en este equipo; falta subirlos.' : 'Hay cambios que todavía no están en tu Drive. Guardalos antes de cerrar.'}</p>
    ${sinRed ? '<p class="note warn">Sin Internet: no se puede guardar en Drive ahora. Los cambios quedan guardados en este equipo y se suben cuando vuelvas a tener conexión.</p>' : fallo ? `<p class="note warn">El último intento falló: ${esc(DRV.error)}</p>` : ''}
    <button class="btn primary wide" id="ms-g" ${sinRed ? 'disabled' : ''}>${alAbrir ? 'Guardar en Drive ahora' : 'Guardar en Drive y cerrar'}</button>
    ${!alAbrir && (sinRed || fallo) ? '<button class="btn ghost danger-t wide" id="ms-s">Cerrar igual (quedan en este equipo)</button>' : ''}
    <button class="btn ghost wide" id="ms-v">${alAbrir ? 'Más tarde' : 'Volver a la app'}</button></div>`;
  m.hidden = false; const cerrar = () => (m.hidden = true);
  $('#ms-v').onclick = cerrar;
  $('#ms-g').onclick = () => { cerrar(); sincronizarDrive(alAbrir ? null : () => cerrarApp()); };
  const si = $('#ms-s'); if (si) si.onclick = () => { cerrar(); SALIR_IGUAL = true; try { window.close(); } catch (e) {} setTimeout(() => { pila = [{ v: 'inicio' }]; atrasSalir = Date.now(); history.back(); setTimeout(() => (SALIR_IGUAL = false), 800); }, 300); };
}
/* En la PC (y en el navegador): cerrar la ventana con cambios sin subir pide confirmación (el texto lo pone el navegador). */
window.addEventListener('beforeunload', (e) => { if (driveSinGuardar() && !SALIR_IGUAL && navigator.onLine !== false) { e.preventDefault(); e.returnValue = ''; } });
/* Al redibujar el mismo formulario (elegir un sabor, agregar un ítem) no se vuelve arriba de todo (revisión 29/12/2026: en el celular se perdía dónde estaba). */
function reemplazar(v, datos = {}) { const mismo = pila[pila.length - 1]?.v === v && 'd' in datos, y = window.scrollY; const foco = datos.foco; delete datos.foco; pila[pila.length - 1] = { v, ...datos }; MANTENER_SUCIO = mismo; render(); window.scrollTo(0, mismo ? y : 0);
  if (foco) { const el = document.querySelector(foco); if (el) { el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'nearest' }); } } }

function toast(msg, tipo = '') {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast show ' + tipo;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.className = 'toast'), 2800);
}
/* Confirmación dentro de la página (los diálogos del navegador no siempre funcionan) */
function confirmar(titulo, texto, okTxt, onOk, peligro = false) {
  const m = $('#modal');
  m.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="m-t"><h3 id="m-t">${esc(titulo)}</h3><p>${texto}</p>
    <div class="row-btns"><button class="btn ghost" id="m-no">Cancelar</button><button class="btn ${peligro ? 'danger' : 'primary'}" id="m-ok">${esc(okTxt)}</button></div></div>`;
  m.hidden = false;
  $('#m-no').onclick = () => (m.hidden = true);
  $('#m-ok').onclick = () => { m.hidden = true; onOk(); };
  $('#m-ok').focus();
}

/* ---------- vistas ---------- */
const V = {};

V.inicio = () => {
  const bajos = S.mps.filter((m) => m.controlStock && m.minimo > 0 && stockMP(m.id) < m.minimo).length;
  const negL = S.mps.filter((m) => m.controlStock && stockMP(m.id) < 0), negativos = negL.length;
  /* Revisión 29/12/2026 (ofrecido el 24/12): el aviso dice cuál es y abre la pestaña donde está (la fruta preparada está en Semielaborados). */
  const negJugo = negL.length && negL.every((m) => FRUTAS.some((x) => x.jugo.id === m.id));
  const negTxt = negativos <= 2 ? negL.map((m) => m.nombre).join(' y ') + ' en negativo' : negativos + ' materias primas en negativo';
  const basesPend = prodsValidas().filter(baseAbierta).length;
  const ult = S.config.ultimoRespaldo;
  const dias = ult ? Math.floor((Date.now() - new Date(ult).getTime()) / 864e5) : null;
  return {
    titulo: 'Fatto in Casa', inicio: true, html: `
    <div class="grid-main">
      <button class="tile t-prod" data-go="producir"><span class="tile-k">Producir</span><span class="tile-s">Base, helado o fruta preparada</span></button>
      <button class="tile" data-go="stock"${negativos ? ` data-tab="${negJugo ? 'semi' : 'mp'}"` : ''}><span class="tile-k">Stock</span><span class="tile-s">${negativos ? `<b class="crit-t">${esc(negTxt)}</b>` : bajos ? `<b class="warn-t">${bajos} bajo el mínimo</b>` : 'Materias primas, bases y helado'}</span></button>
      <button class="tile" data-go="compras"><span class="tile-k">Compras</span><span class="tile-s">Registrar lo que entra, con marca</span></button>
      <button class="tile" data-go="vender"><span class="tile-k">Vender</span><span class="tile-s">${cierrePendiente() ? '<b class="warn-t">Falta el cierre del lunes</b>' : 'Gastronomía y cierre del lunes'}</span></button>
    </div>
    ${DRV.otro ? `<button class="aviso" id="in-drive"><b>Otro equipo guardó cambios en Drive.</b> Tocá para sincronizar antes de seguir cargando.</button>` : S.config.drive?.conectado && !driveOk() ? `<button class="aviso" id="in-drive">${S.config.drive.pendiente ? '<b>Hay cambios sin guardar en Drive.</b> Tocá para guardarlos; después se guarda solo mientras la app esté abierta.' : '<b>Drive sin conectar en esta sesión.</b> Tocá para conectar y que se guarde solo.'}</button>` : ''}
    ${conteoMpPendiente() ? `<button class="aviso" data-go="conteo-mp"><b>Falta el conteo mensual de materias primas</b> (${fFecha(conteoMpPendiente())}).</button>` : ''}
    ${basesPend ? `<button class="aviso" data-go="producir" data-tab="helado"><b>${basesPend} ${basesPend === 1 ? 'base hecha espera' : 'bases hechas esperan'}</b> convertirse en helado.</button>` : ''}
    ${avisoSubas()}
    <h2 class="sec">Recetas y datos</h2>
    <div class="list">
      <button class="li" data-go="mps"><span>Materias primas</span><span class="mut">envases, equivalencias y precios</span></button>
      <button class="li" data-go="bases"><span>Bases</span><span class="mut">${basesActivas().length} activas</span></button>
      <button class="li" data-go="helados"><span>Helados terminados</span><span class="mut">${(() => { const n = S.helados.filter((h) => h.activa !== false).length; return n === 1 ? '1 cargado' : n + ' cargados'; })()}</span></button>
      <button class="li" data-go="historial"><span>Historial de producciones</span><span class="mut">${prodsValidas().length}</span></button>
      <button class="li" data-go="reportes"><span>Reportes</span><span class="mut">producción, ventas, compras y mermas</span></button>
      <button class="li" data-go="reportes-guardados"><span>Reportes guardados</span><span class="mut">stock semanal y conteo mensual · PDF</span></button>
      <button class="li" data-go="compras-lista"><span>Lista de compras</span><span class="mut">semana y próximas 4</span></button>
      <button class="li" data-go="respaldo"><span>Respaldo</span><span class="mut ${dias === null || dias > 7 ? 'warn-t' : ''}">${ult ? 'Último: ' + fFecha(ult) : 'Sin respaldo todavía'}</span></button>
    </div>
    <details class="in-mas" id="in-mas"${localStorage.getItem('fatto-inicio-mas') === '1' ? ' open' : ''}><summary class="sec" style="cursor:pointer">Más ▾ <small class="mut" style="text-transform:none;letter-spacing:0;font-weight:400">tocá para ver costos, precios, pesajes, mermas y más</small></summary>
    <div class="list">
      <button class="li" data-go="costos"><span>Costos y márgenes</span><span class="mut">por sabor y envase</span></button>
      <button class="li" data-go="subas"><span>Subas de precio y ganancia</span><span class="mut">qué sabores dejan poco</span></button>
      <button class="li" data-go="nutri"><span>Información nutricional</span><span class="mut">rótulo y balance técnico</span></button>
      <button class="li" data-go="precios"><span>Precios de venta</span><span class="mut">${(() => { const p = precioVigente('pote', hoy()); return p ? 'Pote ' + fPesos(p.precio) : 'sin cargar'; })()}</span></button>
      <button class="li" data-go="hist-ventas"><span>Historial de ventas 2021-2026</span><span class="mut">${HIST ? fNum(HIST.filas.length) + ' registros' : 'sin importar'}</span></button>
      <button class="li" data-go="plan"><span>Plan de producción</span><span class="mut">${planDe(lunesDe(hoy()))?.confirmado ? 'semana confirmada' : 'provisorio'}</span></button>
      <button class="li" data-go="stock-1dic"><span>Stock inicial</span><span class="mut ${(() => { const l = lotesIni(); return l.some((c) => c.cantidad > 0 && !(c.precio > 0) && !esGratis(c)) ? 'warn-t' : ''; })()}">${(() => { const l = lotesIni(); const sp = l.filter((c) => c.cantidad > 0 && !(c.precio > 0) && !esGratis(c)).length; return l.length ? l.length + ' insumos' + (sp ? ', ' + sp + ' sin precio' : '') : 'cargar lo que había al 1/12'; })()}</span></button>
      <button class="li" data-go="reportes" data-tipo="resultados"><span>Hoja de resultados</span><span class="mut">dónde ganás y dónde ajustar</span></button>
      <button class="li" data-go="gastos"><span>Gastos fijos</span><span class="mut">luz, gas, impuestos, limpieza</span></button>
      <button class="li" data-go="equipos"><span>Equipos y su desgaste</span><span class="mut">freezers, máquinas</span></button>
      <button class="li" data-go="equilibrio"><span>Punto de equilibrio</span><span class="mut">cuánto vender para cubrir los gastos</span></button>
      <button class="li" data-go="mermas"><span>Mermas</span><span class="mut">por sabor y por mes</span></button>
      <button class="li" data-go="envases-peso"><span>Pesaje de envases</span><span class="mut">${ENVASES.map((e) => { const t = promTara(e.id); return e.col + ' ' + (t ? fNum(t.g, 1) + ' g' : '–'); }).join(' · ')}</span></button>
      <button class="li" data-go="informe-pesos"><span>Pesos promedio por sabor</span><span class="mut">pote, balde, potecito · PDF ›</span></button>
      <button class="li" data-go="huevos"><span>Pesaje de huevos</span><span class="mut">huevo ${fNum(promHuevo('entero').g, 1)} g · yema ${fNum(promHuevo('yema').g, 1)} g</span></button>
    </div></details>
    ${S.config.drive?.conectado ? (driveSinGuardar() ? `<button class="btn primary wide" id="in-gc" style="margin-top:14px">Guardar en Drive para poder cerrar</button><button class="btn ghost wide" disabled>Cerrar la app</button>` : `<button class="btn ghost wide" id="in-cerrar" style="margin-top:14px">Cerrar la app <small class="mut">(todo guardado en Drive${S.config.drive.ultimaSubida ? ' el ' + fFecha(S.config.drive.ultimaSubida.slice(0, 10)) + ' ' + new Date(S.config.drive.ultimaSubida).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) : ''})</small></button>`) : ''}
    <p class="foot">Versión ${APP_VERSION}. Los datos se guardan en este dispositivo${S.config.drive?.ultimaSubida ? ' y en tu Drive' : ''}.</p>`,
    after() { const mas = $('#in-mas'); if (mas) mas.ontoggle = () => { try { localStorage.setItem('fatto-inicio-mas', mas.open ? '1' : '0'); } catch (e) {} }; const d = $('#in-drive'); if (d) d.onclick = () => sincronizarDrive(); const g = $('#in-gc'); if (g) g.onclick = () => sincronizarDrive(() => cerrarApp()); const c = $('#in-cerrar'); if (c) c.onclick = cerrarApp; } };
};

/* ----- Stock ----- */
V.stock = (st) => {
  const tab = st.tab || 'mp';
  let body = '';
  if (tab === 'mp') {
    const filas = S.mps.filter((m) => m.controlStock && !PREPARADOS.includes(m.id)).map((m) => ({ m, s: stockMP(m.id) })).sort((a, b) => a.m.nombre.localeCompare(b.m.nombre));
    /* Valor en $ del stock de materias primas (pedido del usuario 11/12/2026): al último precio de compra (o de referencia); negativos no suman. */
    filas.forEach((f) => { const pr = ultimoPrecio(f.m.id); f.pr = pr; f.val = pr && f.s > 0 ? (f.s * pr.porKg) / 1000 : 0; });
    const totVal = filas.reduce((a, f) => a + f.val, 0), sinPr = filas.filter((f) => f.s > 0 && !f.pr).length;
    body = `<div class="card"><div class="row-between"><span>Valor de las materias primas en stock</span><b style="white-space:nowrap">${fPesos(totVal)}</b></div><p class="hint" style="margin:4px 0 0">Al último precio de compra de cada una.${sinPr ? ` ${sinPr} con stock sin precio: no suman.` : ''} Lo que está en negativo no suma.</p></div>
    <button class="btn ghost wide" data-go="conteo-mp">${conteoMpPendiente() ? '⚠ ' : ''}Conteo mensual de materias primas (${fFecha(proxConteoMp())})</button>
    <button class="btn ghost wide" data-go="baja-mp">Baja de materias primas (consumo personal, regalo, rotura)</button>
    <p class="hint">Calculado con compras, producciones y ajustes. Tocá una fila para corregir la cantidad o el precio.</p>
    <div class="tbl-wrap"><table class="tbl tbl-mp"><thead><tr><th>Materia prima</th><th class="n">Stock</th><th class="n">Último precio</th><th class="n">Valor</th></tr></thead><tbody>${filas.map(({ m, s, pr, val }) => {
      /* En tabla (pedido del usuario 11/12/2026): nombre, stock, último precio por kg/l/unidad y valor. */
      const cls = s < 0 ? 'crit-t' : m.minimo > 0 && s < m.minimo ? 'warn-t' : ''; const uR = m.unidad === 'g' ? 'kg' : m.unidad === 'ml' ? 'l' : 'u.';
      return `<tr data-go="ajuste" data-tipo="mp" data-ref="${m.id}" style="cursor:pointer"><td>${esc(m.nombre)}${cls ? `<br><small class="${cls}">${s < 0 ? 'negativo' : 'bajo mínimo'}</small>` : ''}</td><td class="n ${cls}" style="white-space:nowrap">${fCant(s, m.unidad)}</td><td class="n" style="white-space:nowrap">${pr ? `${fPesos(m.unidad === 'g' || m.unidad === 'ml' ? pr.porKg : pr.porKg / 1000)}<br><small class="mut">por ${uR}</small>` : '<small class="mut">sin precio</small>'}</td><td class="n" style="white-space:nowrap">${fPesos(val)}</td></tr>`;
    }).join('')}</tbody><tfoot><tr><td>Total</td><td></td><td></td><td class="n" style="white-space:nowrap">${fPesos(totVal)}</td></tr></tfoot></table></div>`;
  } else {
    const hs = S.helados.filter((h) => h.activa !== false || ENVASES.some((e) => stockHelado(h.id, e.id) !== 0)).sort((a, b) => a.nombre.localeCompare(b.nombre));
    body = hs.length || S.helados.length ? `<p class="hint">Unidades por sabor y envase: lo que hay en el freezer${reservasActivas().length ? ' (si hay reservas, abajo dice cuántas y cuántas quedan disponibles)' : ''}. Tocá un número para corregir con el conteo. Para un pote que sale sin venderse: <button class="linkbtn" data-go="baja">Baja de stock</button>.</p>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Sabor</th>${ENVASES.map((e) => `<th class="n">${e.col}</th>`).join('')}</tr></thead><tbody>
      ${hs.map((h) => `<tr><td>${esc(h.nombre)}</td>${ENVASES.map((e) => { const s = stockHelado(h.id, e.id); return `<td class="n"><button class="cell ${s < 0 ? 'crit-t' : ''}" data-go="ajuste" data-tipo="helado" data-ref="${h.id}" data-env="${e.id}" aria-label="${esc(h.nombre)}, ${e.nombre}: ${s}">${s}</button>${reservado(h.id, e.id) ? (() => { const r = reservado(h.id, e.id); return `<br><small class="mut" style="white-space:nowrap">en freezer</small><br><small class="warn-t" style="white-space:nowrap">${r} ${r === 1 ? 'reservado' : 'reservados'}</small><br><small class="${s - r < 0 ? 'crit-t' : 'ok-t'}" style="white-space:nowrap"><b>${s - r}</b> ${s - r === 1 ? 'disponible' : 'disponibles'}</small>`; })() : ''}</td>`; }).join('')}</tr>`).join('')}
      </tbody><tfoot><tr><td>Total</td>${ENVASES.map((e) => `<td class="n">${hs.reduce((a, h) => a + stockHelado(h.id, e.id), 0)}</td>`).join('')}</tr></tfoot></table></div>
      <p class="foot">Aprox. ${fG(hs.reduce((a, h) => a + ENVASES.reduce((b, e) => b + Math.max(0, stockHelado(h.id, e.id)) * pesoEnvase(h, e.id).g, 0), 0))} de helado</p>` : `<div class="empty"><p>Todavía no hay helados terminados cargados.</p><button class="btn primary" data-go="helado-edit">Cargar el primer helado</button></div>`;
  }
  if (tab === 'semi') {
    const pend = prodsValidas().filter(baseAbierta).sort((a, b) => a.fecha.localeCompare(b.fecha));
    const dias = (f) => Math.round((new Date(hoy() + 'T12:00:00') - new Date(f + 'T12:00:00')) / 864e5);
    body = `<p class="hint">Bases (semielaborados) abiertas: cada sabor descuenta lo que usa. Al terminar, cerrá la base: lo que queda es merma y se reparte entre los sabores.</p>
    ${pend.length ? `<div class="list">${pend.map((p) => { const d = dias(p.fecha); return `<button class="li" data-go="prod-ver" data-id="${p.id}"><span>${esc(prodTitulo(p))}<small class="mut"> · lote ${loteDe(p)}</small></span><span class="qty ${d > 1 ? 'warn' : ''}">${conjuntoBases([p.id]).miembros.length ? 'quedan ' : ''}${fG(quedaBase(p))}<small>${d === 0 ? 'de hoy' : d === 1 ? 'de ayer' : 'hace ' + d + ' días'}</small></span></button>`; }).join('')}</div>
      <p class="lbl">¿Pesaste lo que queda y no coincide? Corregilo</p><div class="chips">${pend.map((p) => `<button type="button" class="chip" data-go="ajuste-base" data-id="${p.id}">${esc(baseActiva(p.base)?.nombre || prodTitulo(p))} · lote ${loteDe(p)}</button>`).join('')}</div>
      <p class="lbl">¿Terminaste con una base? Cerrala acá</p><div>${pend.map((p) => `<button class="btn ghost wide cb-semi" style="margin-bottom:.5rem" data-id="${p.id}">Cerrar ${esc(baseActiva(p.base)?.nombre || prodTitulo(p))} · lote ${loteDe(p)}</button>`).join('')}</div>
      <p class="foot">Hecho: ${fG(pend.reduce((a, p) => a + kgBaseProd(p), 0))} en ${pend.length} ${pend.length === 1 ? 'tanda' : 'tandas'}</p>
      <button class="btn primary wide" data-go="producir" data-tab="helado">Convertir en helado</button>`
    : '<div class="empty"><p>No hay bases esperando. Todas las bases ya se convirtieron en helado.</p></div>'}
    <h2 class="sec">Restos de helado</h2>${(() => { const rs = restosDisponibles(); return rs.length ? `<p class="hint">Helado que sobró al envasar y está en el freezer. Se ofrece en la próxima producción del mismo sabor.</p><div class="list">${rs.map((r) => `<button class="li" data-go="prod-ver" data-id="${r.id}" data-resto="1"><span>${esc(heladoPor(r.helado)?.nombre || '?')}<small class="mut"> · lote ${loteDe(r)}</small></span><span class="qty">${fG(restoG(r))}</span></button>`).join('')}</div>` : '<p class="hint">No hay restos guardados. Si al envasar sobra helado, anotalo en la producción ("¿Sobró helado sin envasar?").</p>'; })()}
    <h2 class="sec">Fruta preparada</h2><p class="hint">Jugos y banana pelada: salen de la fruta entera en Producir → Fruta. Su costo es el promedio: lo que costó la fruta ÷ lo que rindió.</p>
    <p class="hint">Tocá uno para corregir con lo que pesaste.</p><div class="list">${FRUTAS.map((f) => { const m = mpPor(f.jugo.id); if (!m) return ''; const s = stockMP(m.id); const pr = ultimoPrecio(m.id); return `<button class="li" data-go="ajuste" data-tipo="mp" data-ref="${m.id}"><span>${esc(m.nombre)}<small class="mut"> · ${pr ? fPesos(pr.porKg) + '/kg' : 'sin costo todavía'}</small></span><span class="qty ${s < 0 ? 'crit' : ''}">${fCant(s, m.unidad)}</span></button>`; }).join('')}</div><button class="btn ghost wide" data-go="producir" data-tab="exprimido">Preparar fruta</button>`;
  }
  const nSemi = prodsValidas().filter(baseAbierta).length + restosDisponibles().length;
  return { titulo: 'Stock', html: `<div class="seg seg3" role="tablist"><button role="tab" aria-selected="${tab === 'mp'}" data-tab-set="mp">Materias primas</button><button role="tab" aria-selected="${tab === 'semi'}" data-tab-set="semi">Semielaborados${nSemi ? ` (${nSemi})` : ''}</button><button role="tab" aria-selected="${tab === 'helado'}" data-tab-set="helado">Terminado</button></div>${body}<button class="btn ghost wide" data-go="cambios-stock" style="margin-top:12px">Resumen de cambios de stock y motivos</button><button class="btn ghost wide" data-go="stock-semanal">Reporte de stock semanal (cierres del lunes, valorizado)</button>`,
    after() { document.querySelectorAll('.cb-semi').forEach((b) => (b.onclick = () => confirmarCierre([b.dataset.id]))); } };
};

/* Resumen de cambios de stock por motivo (pedido del usuario 10/12/2026): ajustes de materias primas, fruta preparada, bases y helado terminado.
   No entra el stock inicial (es la carga de arranque, no un cambio). Valor en $ estimado al último precio (materias primas y jugos). */
function cambiosStock(r) {
  const xs = [];
  for (const a of S.ajustes || []) { if (a.anulada || a.motivo === 'Stock inicial' || !enRango(a.fecha, r)) continue;
    if (a.tipo === 'mp') { const m = mpPor(a.ref); const pr = ultimoPrecio(a.ref); const semi = JUGOS.includes(a.ref) || FRUTAS.some((f) => f.jugo.id === a.ref);
      xs.push({ fecha: a.fecha, cat: semi ? 'Fruta preparada' : 'Materias primas', que: m?.nombre || '?', delta: a.delta, txt: fCant(a.delta, m?.unidad || 'g'), pesos: pr && m?.unidad !== 'u' ? (a.delta * pr.porKg) / 1000 : null, motivo: a.motivo || 'Sin motivo', nota: a.nota || '', calc: fCant(a.calculado, m?.unidad || 'g'), cont: fCant(a.contado, m?.unidad || 'g') }); }
    else if (a.tipo === 'helado') { const e = ENVASES.find((x) => x.id === a.envase);
      xs.push({ fecha: a.fecha, cat: 'Helado terminado', que: `${heladoPor(a.ref)?.nombre || '?'} · ${e?.corto || ''}`, delta: a.delta, txt: `${a.delta > 0 ? '+' : ''}${a.delta} u.`, pesos: null, motivo: a.causa?.motivo || a.motivo || 'Sin motivo', nota: [a.causa ? 'cierre del lunes' : '', a.causa?.nota || '', a.nota || ''].filter(Boolean).join(' · '), calc: a.calculado + ' u.', cont: a.contado + ' u.' }); } }
  for (const p of prodsValidas()) for (const a of p.ajustesKg || []) { if (a.anulado || !enRango(a.fecha, r)) continue;
    xs.push({ fecha: a.fecha, cat: 'Bases', que: `${baseActiva(p.base)?.nombre || prodTitulo(p)} · lote ${loteDe(p)}`, delta: a.delta, txt: `${a.delta > 0 ? '+' : ''}${fG(a.delta)}`, pesos: null, motivo: a.motivo, nota: a.nota || '', calc: fG(a.calculado), cont: fG(a.contado) }); }
  return xs.sort((a, b) => b.fecha.localeCompare(a.fecha));
}
V['cambios-stock'] = (st) => {
  const per = st.per || 'mes', ref = st.ref || hoy(); const r = rangoRep(per, ref); const xs = cambiosStock(r);
  const porMot = {}; for (const x of xs) { const o = (porMot[x.motivo] = porMot[x.motivo] || { n: 0, menos: 0, mas: 0, pesos: 0 }); o.n++; if (x.delta < 0) o.menos++; else o.mas++; if (x.pesos != null) o.pesos += x.pesos; }
  const CATS = ['Materias primas', 'Fruta preparada', 'Bases', 'Helado terminado'];
  const sgn = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + fPesos(Math.abs(v));
  return { titulo: 'Cambios de stock', html: `
    <div class="chips" role="group" aria-label="Período">${[...REP_PER, ['todo', 'Todo']].map(([k, t]) => `<button type="button" class="chip" aria-pressed="${k === per}" data-cp="${k}">${t}</button>`).join('')}</div>
    ${per === 'todo' ? '' : `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin:8px 0"><button type="button" class="btn ghost" data-cr="${r.prev}" aria-label="Anterior">‹</button><b>${esc(r.txt)}</b><button type="button" class="btn ghost" data-cr="${r.next}" aria-label="Siguiente">›</button></div>`}
    <p class="hint">Cada vez que corregiste el stock a mano (materias primas, fruta preparada, bases o helado), con su motivo. No incluye el stock inicial. El valor en $ es aproximado, al último precio de compra.</p>
    ${xs.length ? `<p class="lbl">Por motivo</p><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Motivo</th><th class="n">Cambios</th><th class="n">Faltó</th><th class="n">Sobró</th><th class="n">Valor $</th></tr></thead><tbody>${Object.entries(porMot).sort((a, b) => b[1].n - a[1].n).map(([m, o]) => `<tr><td>${esc(m)}</td><td class="n">${o.n}</td><td class="n">${o.menos}</td><td class="n">${o.mas}</td><td class="n">${o.pesos ? sgn(o.pesos) : '–'}</td></tr>`).join('')}</tbody></table></div>
    <p class="lbl">Por tipo</p><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Tipo</th><th class="n">Cambios</th><th class="n">Valor $</th></tr></thead><tbody>${CATS.map((c) => { const ys = xs.filter((x) => x.cat === c); const v = ys.reduce((a, x) => a + (x.pesos || 0), 0); return `<tr><td>${c}</td><td class="n">${ys.length}</td><td class="n">${v ? sgn(v) : '–'}</td></tr>`; }).join('')}</tbody></table></div>
    ${CATS.filter((c) => xs.some((x) => x.cat === c)).map((c) => `<h2 class="sec">${c}</h2><div class="list">${xs.filter((x) => x.cat === c).map((x) => `<div class="li static"><span>${esc(x.que)}<small class="mut"> · ${fFecha(x.fecha)} · ${esc(x.motivo)}${x.nota ? ' · ' + esc(x.nota) : ''}<br>calculado ${x.calc} → contado ${x.cont}</small></span><span class="qty ${x.delta < 0 ? 'crit' : ''}">${x.txt}${x.pesos ? `<small>${sgn(x.pesos)}</small>` : ''}</span></div>`).join('')}</div>`).join('')}`
    : '<div class="empty"><p>No hubo cambios de stock en este período.</p></div>'}`,
    after() {
      document.querySelectorAll('[data-cp]').forEach((b) => (b.onclick = () => reemplazar('cambios-stock', { per: b.dataset.cp, ref })));
      document.querySelectorAll('[data-cr]').forEach((b) => (b.onclick = () => reemplazar('cambios-stock', { per, ref: b.dataset.cr })));
    } };
};
V['ajuste-base'] = (st) => {
  const p = S.producciones.find((x) => x.id === st.id); if (!p) return { titulo: 'Corregir base', html: '<p>No encontrada.</p>' };
  const actual = quedaBase(p); const nom = baseActiva(p.base)?.nombre || prodTitulo(p);
  return { titulo: 'Corregir base', html: `<form id="f-ab" class="form">
      <p class="big-name">${esc(nom)} <small class="mut">· lote ${loteDe(p)}</small></p>
      <p>La app calcula que quedan <b>${fG(actual)}</b> (la tanda: ${fG(kgBaseProd(p))} según la fórmula${ajusteKgBase(p) ? ' y las correcciones' : ''}).</p>
      <label for="ab-c">Lo que quedó de verdad (kg)</label><input id="ab-c" inputmode="decimal" required autocomplete="off" placeholder="ej.: 4,8">
      <label for="ab-f">Fecha</label><input id="ab-f" type="date" value="${hoy()}" required>
      <label for="ab-m">Motivo</label><select id="ab-m"><option>Ajuste de stock</option><option>Pesé y rindió distinto</option><option>Jugo o fruta distinta a la fórmula</option><option>Error de carga</option><option>Otro</option></select>
      <label for="ab-n">Nota (opcional)</label><input id="ab-n" autocomplete="off">
      <p class="hint">Cambia el rendimiento real de esta tanda: los sabores descuentan de lo que quedó y, al cerrar la base, lo que sobre es merma. Las materias primas usadas no cambian, así que el costo de la tanda se reparte sobre los kilos reales.</p>
      <button class="btn primary wide" type="submit">Guardar</button></form>
    ${(p.ajustesKg || []).length ? `<h2 class="sec">Correcciones</h2><div class="list">${p.ajustesKg.slice().reverse().map((a) => `<div class="li static"><span>${fFecha(a.fecha)} · ${esc(a.motivo)}${a.anulado ? ' <small class="mut">(anulada)</small>' : ''}<small class="mut"> · calculado ${fG(a.calculado)} → ${fG(a.contado)}</small></span><span class="mut">${a.delta > 0 ? '+' : ''}${fG(a.delta)}${a.anulado ? '' : ` <button type="button" class="linkbtn ab-del" data-id="${a.id}">anular</button>`}</span></div>`).join('')}</div>` : ''}`,
    after() {
      $('#f-ab').onsubmit = (e) => { e.preventDefault(); const c = Math.round(numIn($('#ab-c').value) * 1000); if (!(c >= 0) || $('#ab-c').value.trim() === '') { toast('Anotá los kilos', 'err'); return; }
        const delta = Math.round(c - actual); if (!delta) { toast('Coincide con lo calculado'); atras(); return; }
        p.ajustesKg = [...(p.ajustesKg || []), { id: uid('ab'), fecha: $('#ab-f').value || hoy(), contado: c, calculado: Math.round(actual), delta, motivo: $('#ab-m').value, nota: $('#ab-n').value.trim(), creado: new Date().toISOString() }];
        guardar(); toast(`Base corregida (${delta > 0 ? '+' : ''}${fG(delta)})`, 'ok'); atras(); };
      document.querySelectorAll('.ab-del').forEach((b) => (b.onclick = () => confirmar('Anular corrección', 'La base vuelve a lo calculado sin esta corrección. Queda en la lista como anulada.', 'Anular', () => { const a = p.ajustesKg.find((x) => x.id === b.dataset.id); if (a) a.anulado = true; guardar(); render(); }, true)));
    } };
};
V.ajuste = (st) => {
  const esMp = st.tipo === 'mp';
  const nombre = esMp ? mpNombre(st.ref) : heladoPor(st.ref)?.nombre + ' · ' + ENVASES.find((e) => e.id === st.env).nombre;
  const actual = esMp ? stockMP(st.ref) : stockHelado(st.ref, st.env);
  const unidad = esMp ? mpPor(st.ref).unidad : 'unidades';
  const enKg = esMp && unidad === 'g';
  const hist = S.ajustes.filter((a) => a.tipo === st.tipo && a.ref === st.ref && (!st.env || a.envase === st.env)).slice(-5).reverse();
  return { titulo: 'Corregir stock', html: `
    <form id="f-ajuste" class="form">
      <p class="big-name">${esc(nombre)}</p>
      <p>La app calcula <b>${esMp ? fCant(actual, unidad) : actual + ' unidades'}</b>.</p>
      ${esMp ? (() => { const pr = ultimoPrecio(st.ref); const m = mpPor(st.ref); const uR = m.unidad === 'g' ? 'kg' : m.unidad === 'ml' ? 'l' : 'unidad'; const v = pr ? (m.unidad === 'g' || m.unidad === 'ml' ? pr.porKg : pr.porKg / 1000) : null;
        /* Corregir el precio (pedido del usuario 11/12/2026): sale de la última compra con precio o del precio de referencia, el más nuevo. */
        return `<div class="card"><p class="lbl" style="margin-top:0">Precio</p><p style="margin:0"><b>${v != null ? fPesos(v) + ' por ' + uR : 'sin precio'}</b>${pr ? `<br><small class="mut">${pr.compra ? `de la compra del ${fFecha(pr.fecha)}${pr.marca ? ' (' + esc(pr.marca) + ')' : ''}` : pr.ref ? `precio de referencia del ${fFecha(pr.fecha)}` : 'calculado de la fruta'}</small>` : ''}</p>
          <p class="hint">Si está mal: ${pr?.compra ? 'si la compra se cargó mal, corregila (pide huella o PIN). Si la compra está bien pero querés usar otro precio, poné un precio de referencia: vale desde hoy hasta la próxima compra.' : 'poné un precio de referencia: vale desde hoy hasta la próxima compra con precio.'}</p>
          <div class="chips">${pr?.compra ? `<button type="button" class="chip" data-go="compra-ver" data-id="${pr.compra}">Corregir esa compra</button>` : ''}<button type="button" class="chip" data-go="mp-edit" data-id="${st.ref}">Poner precio de referencia</button></div></div>`; })() : ''}
      <label for="aj-c">Cantidad contada ${enKg ? '(kg)' : esMp ? `(${unidad})` : '(unidades)'}</label>
      <input id="aj-c" inputmode="decimal" required autocomplete="off" placeholder="${enKg ? 'ej.: 12,5' : 'ej.: 8'}">
      <label for="aj-f">Fecha</label><input id="aj-f" type="date" value="${hoy()}" required>
      <label for="aj-m">Motivo</label>
      <select id="aj-m"><option>Ajuste de stock</option><option>Conteo físico</option><option>Merma o descarte</option><option>Error de carga</option><option>Stock inicial</option><option>Otro</option></select>
      <label for="aj-n">Nota (opcional)</label><input id="aj-n" autocomplete="off">
      <button class="btn primary wide" type="submit">Guardar conteo</button>
    </form>
    ${hist.length ? `<h2 class="sec">Correcciones anteriores</h2><div class="list">${hist.map((a) => `<div class="li static"><span>${fFecha(a.fecha)} · ${esc(a.motivo)}</span><span class="mut">${a.delta > 0 ? '+' : ''}${esMp ? fCant(a.delta, unidad) : a.delta}</span></div>`).join('')}</div>` : ''}`,
    after() {
      $('#f-ajuste').onsubmit = (e) => {
        e.preventDefault();
        let c = numIn($('#aj-c').value); if (enKg) c = c * 1000;
        const delta = Math.round((c - actual) * 100) / 100;
        S.ajustes.push({ id: uid('aj'), tipo: st.tipo, ref: st.ref, envase: st.env || null, fecha: $('#aj-f').value, contado: c, calculado: actual, delta, motivo: $('#aj-m').value, nota: $('#aj-n').value.trim(), creado: new Date().toISOString() });
        guardar(); toast(delta === 0 ? 'Coincide con lo calculado' : 'Stock corregido (' + (delta > 0 ? '+' : '') + (esMp ? fCant(delta, unidad) : delta) + ')'); atras();
      };
    } };
};

/* ----- Compras ----- */
/* ----- Presentaciones de compra (bolsa, lata, maple…). El stock sigue en la unidad base. ----- */
const presDe = (m) => (m?.presentaciones || []).filter((x) => x.cant > 0);
const fPresUna = (m, x) => `${x.nombre} de ${contEnv(x, m.unidad)}`;
const singular = (t) => ENV_NOMBRES.find((x) => plural(x) === t || x === t) || (/[aeiou]s$/i.test(t) ? t.slice(0, -1) : t);
const plural = (t) => (/[aeiou]$/i.test(t) || /et$/i.test(t) ? t + 's' : /ón$/i.test(t) ? t.replace(/ón$/i, 'ones') : t + 'es');
/* Envases de compra (pedido del usuario 30/12/2026): la fórmula usa la unidad básica (g, ml o unidad); la factura se carga por envase.
   m.presentaciones = [{ nombre, cant (en unidad básica), trae?: { n, nombre } }]. "trae" es lo que viene adentro: caja de 8 kg con 10 bolsas (de 800 g). */
const ENV_NOMBRES = ['bolsa', 'caja', 'tarro', 'balde', 'bidón', 'lata', 'paquete', 'botella', 'sachet', 'maple', 'frasco', 'pote', 'tira'];
const fEx = (g, u) => (u !== 'unidad' && Math.abs(g) >= 1000 ? (g / 1000).toLocaleString('es-AR', { maximumFractionDigits: 3 }) + (u === 'ml' ? '\u00a0l' : '\u00a0kg') : g.toLocaleString('es-AR', { maximumFractionDigits: 3 }) + ' ' + (u === 'unidad' ? (g === 1 ? 'unidad' : 'unidades') : u));
/* Líquidos que la fórmula usa en gramos (esencias, Marsala): el envase viene en litros. x.vol = ml del envase; x.cant = gramos.
   volProv = todavía no se pesó: true = 1 litro = 1 kg provisorio; 'web' = densidad de referencia (m.densidad { v en kg/l, ref }). Se corrige en la ficha. */
const pesoVol = (vol, dens) => (dens > 0 ? { cant: r5(vol * dens), vol, volProv: 'web' } : { cant: vol, vol, volProv: true });
const contEnv = (x, u) => (x.vol ? fEx(x.vol, 'ml') : fEx(x.cant, u));
const provTxt = (x) => (x.vol ? `${x.volProv === 'web' ? 'referencia web: ' : x.volProv ? 'provisorio: ' : ''}pesa ${fEx(x.cant, 'g')}` : '');
const datosEnv = (x) => ({ nombre: x.nombre, cant: x.cant, ...(x.vol ? { vol: x.vol, ...(x.volProv ? { volProv: x.volProv } : {}) } : {}) });
const nEnvC = (n, nombre) => `${n.toLocaleString('es-AR', { maximumFractionDigits: 3 })} ${n === 1 ? nombre : plural(nombre)}`;
const traeTxt = (m, x) => (x.trae?.n > 0 ? `${nEnvC(x.trae.n, x.trae.nombre)} de ${fEx(x.cant / x.trae.n, m.unidad)}` : '');
const uBasica = (m) => (m.unidad === 'g' ? 'gramos' : m.unidad === 'ml' ? 'mililitros' : 'unidades');
const uGrande = (m) => (m.unidad === 'g' ? 'kg' : m.unidad === 'ml' ? 'litro' : 'unidad');
/* pr = lo que devuelve ultimoPrecio. porKg = $ cada 1000 g, 1000 ml o 1000 unidades. */
const precioGrande = (m, pr) => (m.unidad === 'unidad' ? pr.porKg / 1000 : pr.porKg);
const precioEnv = (x, pr) => (x.cant * pr.porKg) / 1000;
const mismoEnv = (a, b) => !!a && !!b && a.nombre === b.nombre && a.cant === b.cant;
function guardarEnvs(m, ps) {
  const limpio = (xs) => JSON.stringify((xs || []).map((x) => [x.nombre, x.cant, x.trae?.n || 0, x.trae?.nombre || '', x.vol || 0, x.volProv || '']));
  if (limpio(ps) === limpio(m.presentaciones)) return false;
  m.presentacionesHist = [...(m.presentacionesHist || []), { hasta: new Date().toISOString(), presentaciones: m.presentaciones || [] }]; m.presentaciones = ps; return true;
}
/* Cómo se cargó una compra: "2 tarros de 12 kg". */
const compraEnvTxt = (c, m) => (c.presentacion?.n ? `${nEnvC(c.presentacion.n, c.presentacion.nombre)} de ${contEnv(c.presentacion, m?.unidad || 'g')}` : '');
const unidadesEnv = (u) => (u === 'g' ? [['kg', 'kg'], ['g', 'g'], ['l', 'litros'], ['ml', 'ml']] : u === 'ml' ? [['l', 'litros'], ['ml', 'ml']] : [['unidad', 'unidades']]);
/* Lee un envase escrito en pantalla. Devuelve { env } o { error }. */
function armarEnv(d, um, dens) {
  const nombre = d.nombre.trim().toLowerCase(), q = numIn(d.q), tn = numIn(d.tn), tnom = d.tnom.trim().toLowerCase();
  if (!nombre) return { error: 'Escribí el nombre del envase' }; if (!(q > 0)) return { error: `Poné cuánto trae ${nombre}` };
  if (String(d.tn).trim() && !(tn > 0)) return { error: `Revisá cuántos trae adentro ${nombre}` };
  if (!!tnom !== tn > 0) return { error: `En ${nombre}, poné cuántos trae adentro y de qué (ej.: 10 bolsas)` };
  const vol = um === 'g' && (d.u === 'l' || d.u === 'ml') ? (d.u === 'l' ? q * 1000 : q) : 0, pe = numIn(d.pe || ''); if (vol && String(d.pe || '').trim() && !(pe > 0)) return { error: `Revisá cuánto pesa ${nombre}` };
  const sing = singular(tnom);
  return { env: { nombre: singular(nombre), cant: vol && pe > 0 ? Math.round(pe * 1000) : Math.round((d.u === 'kg' || d.u === 'l' ? q * 1000 : q) * 1000) / 1000, ...(vol ? (pe > 0 ? { vol } : pesoVol(vol, dens)) : {}), ...(tn > 0 ? { trae: { n: tn, nombre: sing } } : {}) } };
}
const envFila = (x0, u) => { const x = x0?.vol ? { ...x0, cant: x0.vol } : x0; return { pe: x0?.vol && !x0.volProv ? String(x0.cant / 1000).replace('.', ',') : '', nombre: x?.nombre || '', q: x ? String(u !== 'unidad' && x.cant >= 1000 ? x.cant / 1000 : x.cant).replace('.', ',') : '', u: u === 'unidad' ? 'unidad' : x?.vol ? (x.vol < 1000 ? 'ml' : 'l') : x && x.cant < 1000 ? u : u === 'ml' ? 'l' : 'kg', tn: x?.trae ? String(x.trae.n).replace('.', ',') : '', tnom: x?.trae ? (x.trae.n === 1 ? x.trae.nombre : plural(x.trae.nombre)) : '' }; };
function camposEnv(d, u, k, dens) {
  return `<div class="three"><div><label for="ev-n-${k}">Envase</label><input id="ev-n-${k}" class="ev-n" list="envs-l" value="${esc(d.nombre)}" autocomplete="off" placeholder="ej.: caja"></div>
    <div><label for="ev-q-${k}">Trae en total</label><input id="ev-q-${k}" class="ev-q" inputmode="decimal" value="${esc(d.q)}" autocomplete="off" placeholder="ej.: ${u === 'unidad' ? '30' : '8'}"></div>
    <div><label for="ev-u-${k}">Unidad</label><select id="ev-u-${k}" class="ev-u">${unidadesEnv(u).map(([v, t]) => `<option value="${v}" ${d.u === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div></div>
    <div class="two"><div><label for="ev-tn-${k}">Adentro trae</label><input id="ev-tn-${k}" class="ev-tn" inputmode="decimal" value="${esc(d.tn)}" autocomplete="off" placeholder="ej.: 10"></div>
    <div><label for="ev-tm-${k}">¿De qué? (si aplica)</label><input id="ev-tm-${k}" class="ev-tm" list="envs-l" value="${esc(d.tnom)}" autocomplete="off" placeholder="ej.: bolsas"></div></div>
    ${u === 'g' ? `<div class="ev-pw" ${d.u === 'l' || d.u === 'ml' ? '' : 'hidden'}><label for="ev-pe-${k}">Cuánto pesa lo que trae, en kg (opcional)</label><input id="ev-pe-${k}" class="ev-pe" inputmode="decimal" value="${esc(d.pe || '')}" autocomplete="off" placeholder="si no lo sabés, dejalo vacío"><p class="hint">${dens > 0 ? `Vacío: se toma 1 litro = ${dens.toLocaleString('es-AR', { maximumFractionDigits: 3 })} kg, referencia web.` : 'Vacío: se toma 1 litro = 1 kg, como dato provisorio.'}</p></div>` : ''}
    <p class="hint ev-eq"></p>`;
}
const verPeso = (el) => { const w = el.querySelector('.ev-pw'); if (w) w.hidden = !['l', 'ml'].includes(el.querySelector('.ev-u').value); };
const DL_ENVS = `<datalist id="envs-l">${ENV_NOMBRES.map((x) => `<option value="${x}">`).join('')}</datalist>`;
const leerFilaEnv = (el) => ({ nombre: el.querySelector('.ev-n').value, q: el.querySelector('.ev-q').value, u: el.querySelector('.ev-u').value, tn: el.querySelector('.ev-tn').value, tnom: el.querySelector('.ev-tm').value, pe: el.querySelector('.ev-pe')?.value || '' });
/* Editor de envases de una materia prima, dentro de #ev-box. unidad() y precio() se leen en el momento. */
function editorEnvs(m, unidad, precio) {
  const box = $('#ev-box'); let filas = presDe(m).map((x) => envFila(x, m.unidad)); if (!filas.length) filas = [envFila(null, unidad())];
  const leer = () => [...box.querySelectorAll('.ev-f')].map(leerFilaEnv);
  const eq = () => box.querySelectorAll('.ev-f').forEach((el) => { verPeso(el); const r = armarEnv(leerFilaEnv(el), unidad(), m.densidad?.v), pr = precio(); el.querySelector('.ev-eq').textContent = r.env ? [`1 ${r.env.nombre} = ${r.env.vol ? fEx(r.env.vol, 'ml') + ', ' + provTxt(r.env) : fEx(r.env.cant, unidad())}`, traeTxt({ unidad: unidad() }, r.env), pr ? fPesos(precioEnv(r.env, pr)) + ' cada uno a precio de hoy' : ''].filter(Boolean).join(' · ') : ''; });
  const pintar = () => { box.innerHTML = DL_ENVS + filas.map((d, k) => `<fieldset class="ev-f"><legend>Envase ${k + 1}${k === 0 && filas.length > 1 ? ' (el de la lista de compras)' : ''}</legend>${camposEnv(d, unidad(), k, m.densidad?.v)}<div class="chips">${k > 0 ? `<button type="button" class="linkbtn ev-1" data-k="${k}">Poner primero</button>` : ''}<button type="button" class="linkbtn ev-x" data-k="${k}">Quitar este envase</button></div></fieldset>`).join('') + '<button type="button" class="btn ghost" id="ev-add">Agregar otro envase</button>';
    box.querySelectorAll('.ev-x').forEach((b) => (b.onclick = () => { filas = leer(); filas.splice(+b.dataset.k, 1); SUCIO = true; pintar(); }));
    box.querySelectorAll('.ev-1').forEach((b) => (b.onclick = () => { filas = leer(); filas.unshift(filas.splice(+b.dataset.k, 1)[0]); SUCIO = true; pintar(); }));
    $('#ev-add').onclick = () => { filas = [...leer(), envFila(null, unidad())]; pintar(); $('#ev-n-' + (filas.length - 1)).focus(); }; eq(); };
  box.addEventListener('input', eq); box.addEventListener('change', eq); pintar();
  return { repintar: () => { filas = leer().map((d) => ({ ...d, u: unidadesEnv(unidad())[0][0] })); pintar(); },
    leer: () => { const ps = []; for (const d of leer()) { if (![d.nombre, d.q, d.tn, d.tnom].some((t) => t.trim())) continue; const r = armarEnv(d, unidad(), m.densidad?.v); if (r.error) return r; if (ps.some((x) => mismoEnv(x, r.env))) return { error: `${r.env.nombre} de ${fEx(r.env.cant, unidad())} está dos veces` }; ps.push(r.env); } return { ps }; } };
}
/* Cuántas presentaciones hacen falta para cubrir una cantidad (redondeando para arriba, con la presentación más chica que alcance la mejor) */
function enPres(m, cant) { const ps = presDe(m); if (!ps.length || !(cant > 0)) return ''; const x = ps[0]; const n = Math.ceil(cant / x.cant - 1e-9); return `${n} ${n === 1 ? x.nombre : plural(x.nombre)} de ${contEnv(x, m.unidad)}`; }
V.compras = () => {
  const usado = consumosPorCompra();
  const cs = S.compras.filter((c) => !c.anulada).sort((a, b) => (b.fecha + b.creado).localeCompare(a.fecha + a.creado)).slice(0, 60);
  return { titulo: 'Compras', html: `
    <button class="btn primary wide" data-go="compra-multi">Registrar compra</button>
    <button class="li" data-go="compras-resumen"><span>Resumen de compras</span><span class="mut">semana, mes, temporada · PDF y Excel ›</span></button>
    <button class="li" data-go="mps"><span>Materias primas</span><span class="mut">envases, equivalencias y precios ›</span></button>
    <p class="hint">Cada compra es un lote: guarda la marca y el precio. Las producciones usan primero el lote más viejo.</p>
    ${(() => { const hg = comprasHuevoEnGramos(); return hg.length ? `<div class="note warn"><b>${hg.length === 1 ? 'Una compra de huevos quedó' : hg.length + ' compras de huevos quedaron'} en gramos</b> (como "${esc(HUEVOS.entero.nombre)}" o "Yema"). Los huevos se compran como <b>Huevos</b>, en unidades. Abrila, tocá Modificar, elegí "Huevos" y poné la cantidad en unidades:<br>${hg.map((c) => `<button class="chip" data-go="compra-ver" data-id="${c.id}">${fFecha(c.fecha)} · ${fCant(c.cantidad, 'g')}</button>`).join(' ')}</div>` : ''; })()}
    ${cs.length ? `<div class="list">${cs.map((c) => { const m = mpPor(c.mp); const r = restanteCompra(c, usado); return `<button class="li" data-go="compra-ver" data-id="${c.id}"><span>${esc(m?.nombre)}<small class="mut"> · ${c.inicial ? 'stock inicial' + (c.precio > 0 ? '' : esGratis(c) ? ', muestra gratis' : ', sin precio') : esc(c.marca || 'sin marca')}${c.proveedor ? ' · ' + esc(c.proveedor) : ''} · ${fFecha(c.fecha)}${c.comprobante ? ' · 📎' : ''}</small></span><span class="qty">${fCant(c.cantidad, m?.unidad)}<small>${c.presentacion?.n ? esc(compraEnvTxt(c, m)) + '<br>' : ''}${r <= 0 ? 'usado' : 'quedan ' + fCant(r, m?.unidad)}</small></span></button>`; }).join('')}</div>`
      : `<div class="empty"><p>Todavía no hay compras. Los precios se empiezan a cargar con cada compra desde el 1/12/2026.</p></div>`}` };
};
/* Huevos (error del 23/12/2026): "Huevo entero" y "Yema" son de las recetas, en gramos. Lo que se compra es "Huevos", en unidades.
   Mientras Huevos controle stock, esas dos no se ofrecen en las compras (para no cargar huevos en kilos). */
function seCompra(m, sel) { return m.id === sel || !(mpPor(HUEVOS_ID)?.controlStock && (m.id === HUEVOS.entero.mp || m.id === HUEVOS.yema.mp)); }
function comprasHuevoEnGramos() { return mpPor(HUEVOS_ID)?.controlStock ? S.compras.filter((c) => !c.anulada && !c.inicial && (c.mp === HUEVOS.entero.mp || c.mp === HUEVOS.yema.mp)) : []; }
V['compra-nueva'] = (st) => {
  const ed = st.edit ? S.compras.find((x) => x.id === st.edit) : null; const mpSel = ed ? ed.mp : st.mp;
  const opts = [...S.mps].filter((m) => seCompra(m, mpSel)).sort((a, b) => a.nombre.localeCompare(b.nombre)).map((m) => `<option value="${m.id}" ${mpSel === m.id ? 'selected' : ''}>${esc(m.nombre)}</option>`).join('');
  return { titulo: ed ? 'Modificar compra' : 'Registrar compra', html: `
    ${ed ? '<p class="note">Estás modificando una compra. La versión anterior queda guardada en el historial de la compra. Stock, costos y lotes se recalculan solos.</p>' : ''}
    <form id="f-compra" class="form">
      <label for="c-mp">Materia prima</label>
      <select id="c-mp" required><option value="">Elegí…</option>${opts}<option value="__nueva">+ Nueva materia prima…</option></select>
      <div id="c-nueva" hidden><label for="c-nn">Nombre de la nueva materia prima</label><input id="c-nn" autocomplete="off" placeholder="ej.: Coco rallado"></div>
      <label for="c-marca">Marca</label><input id="c-marca" autocomplete="off" list="marcas" placeholder="ej.: La Paulina">
      <datalist id="marcas">${[...new Set(S.compras.map((c) => c.marca).filter(Boolean))].map((m) => `<option value="${esc(m)}">`).join('')}</datalist>
      <div class="two"><div><label for="c-cant">Cantidad</label><input id="c-cant" inputmode="decimal" required autocomplete="off" placeholder="ej.: 5"></div>
      <div><label for="c-u">Unidad</label><select id="c-u"><option value="kg">kg</option><option value="g">g</option><option value="l">litros</option><option value="ml">ml</option><option value="unidad">unidades</option><option value="otro-env">otro envase…</option></select></div></div>
      <div id="c-env" class="card" hidden><p class="lbl" style="margin-top:0">¿En qué envase vino?</p>
        <div class="two"><div><label for="c-en">Envase</label><input id="c-en" list="envs-c" autocomplete="off" placeholder="ej.: bolsa"><datalist id="envs-c">${['bolsa', 'caja', 'bidón', 'balde', 'lata', 'paquete', 'botella', 'sachet', 'maple', 'frasco', 'pote'].map((x) => `<option value="${x}">`).join('')}</datalist></div>
        <div><label for="c-ec">Cuánto trae cada uno</label><div style="display:flex;gap:6px"><input id="c-ec" inputmode="decimal" autocomplete="off" placeholder="ej.: 25" style="min-width:0"><select id="c-eu" aria-label="Unidad del envase" style="width:auto"><option value="kg">kg</option><option value="g">g</option><option value="l">litros</option><option value="ml">ml</option><option value="unidad">unidades</option></select></div></div></div>
        <label class="check"><input type="checkbox" id="c-eg" checked> Guardarlo en los envases de esta materia prima</label></div>
      <label for="c-p">Precio total pagado ($)</label><input id="c-p" inputmode="decimal" autocomplete="off" placeholder="ej.: 42000">
      <p class="hint" id="c-eq"></p><p class="hint" id="c-pk"></p>
      <label for="c-f">Fecha</label><input id="c-f" type="date" value="${hoy()}" required>
      <label for="c-n">Nota (opcional)</label><input id="c-n" autocomplete="off" placeholder="proveedor, lote del envase, vencimiento…">
      <label for="c-foto">Foto del recibo o factura (opcional)</label><input id="c-foto" type="file" accept="image/*,application/pdf" multiple>
      <p class="hint" id="c-foto-h">${ed?.comprobante ? 'Ya tiene comprobante. Si elegís otro, reemplaza al actual (el anterior queda guardado).' : 'Sacale una o varias fotos (un ticket largo, en partes) o elegilas de la galería. Se achican para que no ocupen tanto.'}</p>
      <button class="btn primary wide" type="submit">${ed ? 'Guardar cambios' : 'Guardar compra'}</button>
    </form>`,
    after() {
      const sel = $('#c-mp');
      if (ed) {
        const m0 = mpPor(ed.mp); $('#c-marca').value = ed.marca || ''; $('#c-p').value = ed.precio ? String(ed.precio).replace('.', ',') : ed.precioCargado ? '0' : ''; $('#c-f').value = ed.fecha; $('#c-n').value = ed.nota || '';
        $('#c-cant').value = String(m0?.unidad === 'unidad' ? ed.cantidad : ed.cantidad / 1000).replace('.', ',');
      }
      /* Envase que no estaba cargado (pedido del usuario 8/12/2026): nombre + cuánto trae + unidad. Se guarda en la compra y, si querés, en "Cómo viene". */
      const envOtro = () => { const n = $('#c-en').value.trim().toLowerCase(), q = numIn($('#c-ec').value), eu = $('#c-eu').value; if (!n || !(q > 0)) return null; if (mpPor(sel.value)?.unidad === 'g' && (eu === 'l' || eu === 'ml')) { const v = eu === 'l' ? q * 1000 : q; return { nombre: n, ...pesoVol(v, mpPor(sel.value).densidad?.v), u: 'g' }; } return { nombre: n, cant: eu === 'kg' || eu === 'l' ? q * 1000 : q, u: eu }; };
      const upd = () => {
        $('#c-nueva').hidden = sel.value !== '__nueva';
        const m = mpPor(sel.value);
        if (m && sel.dataset.prev !== sel.value) { sel.dataset.prev = sel.value; const us = $('#c-u'); us.querySelectorAll('.opt-pres').forEach((o) => o.remove()); presDe(m).forEach((x, i) => { const o = document.createElement('option'); o.value = 'pres:' + i; o.className = 'opt-pres'; o.textContent = plural(x.nombre) + ' de ' + contEnv(x, m.unidad); us.appendChild(o); }); us.value = presDe(m).length ? 'pres:0' : m.unidad === 'g' ? 'kg' : m.unidad === 'ml' ? 'l' : m.unidad; }
        const c = numIn($('#c-cant').value), p = numIn($('#c-p').value); let u = $('#c-u').value;
        $('#c-env').hidden = u !== 'otro-env';
        if (u === 'otro-env' && m && sel.dataset.prevEu !== sel.value) { sel.dataset.prevEu = sel.value; $('#c-eu').value = m.unidad === 'g' ? 'kg' : m.unidad === 'ml' ? 'l' : 'unidad'; }
        const pr = u.startsWith('pres:') ? presDe(m)[+u.slice(5)] : u === 'otro-env' ? envOtro() : null;
        let base = u === 'kg' || u === 'l' ? c * 1000 : c;
        if (pr) { base = c * pr.cant; u = m.unidad === 'g' ? 'kg' : m.unidad === 'ml' ? 'l' : 'unidad'; }
        $('#c-eq').textContent = pr && c ? `= ${fCant(base, m?.unidad || (pr.u === 'kg' || pr.u === 'g' ? 'g' : pr.u === 'unidad' ? 'unidad' : 'ml'))} en total` : '';
        $('#c-pk').textContent = (pr && c && p ? `${fPesos(p / c)} cada ${pr.nombre} · ` : '') + (c && p && u !== 'unidad' ? `Precio por ${u === 'l' || u === 'ml' ? 'litro' : 'kg'}: ${fPesos((p / base) * 1000)}` : c && p ? `Precio por unidad: ${fPesos(p / (pr ? base : c))}` : '');
      };
      ['change', 'input'].forEach((ev) => $('#f-compra').addEventListener(ev, upd)); upd();
      if (ed) { const m0 = mpPor(ed.mp); const k = ed.presentacion ? presDe(m0).findIndex((x) => x.nombre === ed.presentacion.nombre && x.cant === ed.presentacion.cant) : -1; const us = $('#c-u'); if (k >= 0) { us.value = 'pres:' + k; $('#c-cant').value = String(ed.presentacion.n).replace('.', ','); } else if (ed.presentacion?.n) { us.value = 'otro-env'; $('#c-cant').value = String(ed.presentacion.n).replace('.', ','); $('#c-en').value = ed.presentacion.nombre; const kg = m0?.unidad !== 'unidad'; $('#c-ec').value = String(kg ? ed.presentacion.cant / 1000 : ed.presentacion.cant).replace('.', ','); sel.dataset.prevEu = sel.value; $('#c-eu').value = m0?.unidad === 'g' ? 'kg' : m0?.unidad === 'ml' ? 'l' : 'unidad'; $('#c-eg').checked = false; } else us.value = m0?.unidad === 'g' ? 'kg' : m0?.unidad === 'ml' ? 'l' : 'unidad'; upd(); }
      const FOTOS = fotosForm('#c-foto', '#c-foto-h');
      const conFoto = async (datos) => { const comp = await FOTOS.guardar(); return comp ? { ...datos, comprobante: comp } : datos; };
      $('#f-compra').onsubmit = async (e) => {
        e.preventDefault();
        let mpId = sel.value;
        let u = $('#c-u').value; const esOtro = u === 'otro-env'; const prSel = u.startsWith('pres:') ? presDe(mpPor(mpId))[+u.slice(5)] : esOtro ? envOtro() : null;
        if (esOtro && !prSel) { toast('Escribí el envase y cuánto trae cada uno', 'err'); return; }
        if (esOtro && mpPor(mpId)) { const mu = mpPor(mpId).unidad, eb = prSel.u === 'kg' || prSel.u === 'g' ? 'g' : prSel.u === 'l' || prSel.u === 'ml' ? 'ml' : 'unidad'; if (mu !== eb) { toast(`${mpPor(mpId).nombre} se maneja en ${mu === 'g' ? 'kilos' : mu === 'ml' ? 'litros' : 'unidades'}: poné el contenido del envase en esa unidad`, 'err'); return; } }
        if (prSel) u = esOtro ? (prSel.u === 'kg' || prSel.u === 'g' ? 'g' : prSel.u === 'l' || prSel.u === 'ml' ? 'ml' : 'unidad') : mpPor(mpId).unidad === 'g' ? 'g' : mpPor(mpId).unidad === 'ml' ? 'ml' : 'unidad';
        const unidadBase = u === 'kg' || u === 'g' ? 'g' : u === 'l' || u === 'ml' ? 'ml' : 'unidad';
        if (!ed && mpId && (mpId !== '__nueva' || $('#c-nn').value.trim()) && numIn($('#c-cant').value) > 0 && !(numIn($('#c-p').value) > 0) && !e.sinPrecioOk) { confirmar('Falta el precio', 'No pusiste el precio total pagado. Se guarda igual, y para el costo se sigue usando el precio de la compra anterior. Podés ponérselo después con Modificar.', 'Guardar sin precio', () => setTimeout(() => { const ev = new Event('submit', { cancelable: true }); ev.sinPrecioOk = true; $('#f-compra').dispatchEvent(ev); }, 50)); return; }
        if (mpId === '__nueva') {
          const n = $('#c-nn').value.trim(); if (!n) { toast('Escribí el nombre de la materia prima', 'err'); return; }
          const ex = S.mps.find((m) => m.nombre.toLowerCase() === n.toLowerCase() || m.alias.some((a) => a.toLowerCase() === n.toLowerCase()));
          if (ex) mpId = ex.id; else { mpId = uid('mp'); S.mps.push({ id: mpId, nombre: n, alias: [], unidad: unidadBase, controlStock: true, minimo: 0, unificado: false, nota: '' }); }
        }
        if (!mpId) { toast('Elegí la materia prima', 'err'); return; }
        const c = numIn($('#c-cant').value); if (c <= 0) { toast('La cantidad tiene que ser mayor que cero', 'err'); return; }
        const cantidad = prSel ? c * prSel.cant : u === 'kg' || u === 'l' ? c * 1000 : c;
        const m = mpPor(mpId);
        if (m.unidad !== unidadBase) { toast(`Ojo: ${m.nombre} se maneja en ${m.unidad}. Guardé igual.`, 'warn'); }
        if (esOtro && $('#c-eg').checked && !presDe(m).some((x) => x.nombre === prSel.nombre && x.cant === prSel.cant)) { m.presentacionesHist = [...(m.presentacionesHist || []), { hasta: new Date().toISOString(), presentaciones: m.presentaciones || [] }]; m.presentaciones = [...presDe(m), datosEnv(prSel)]; }
        let datos = { mp: mpId, marca: $('#c-marca').value.trim(), cantidad, precio: numIn($('#c-p').value), fecha: $('#c-f').value, nota: $('#c-n').value.trim(), ...(prSel ? { presentacion: { ...datosEnv(prSel), n: c } } : {}) };
        const fc = $('#f-compra'); if (fc.dataset.busy) return; fc.dataset.busy = '1';
        try { datos = await conFoto(datos); } catch (er) { delete fc.dataset.busy; toast('No se pudo guardar la foto en este dispositivo', 'err'); return; } delete fc.dataset.busy;
        if (ed && !datos.comprobante && ed.comprobante) datos.comprobante = ed.comprobante;
        if (ed) {
          const usado = prodsValidas().reduce((a, p) => a + (p.consumos || []).reduce((b, k) => b + (k.lotes || []).filter((l) => l.compra === ed.id).reduce((x, l) => x + l.g, 0), 0), 0);
          if (datos.mp !== ed.mp && usado > 0) { toast('Este lote ya se usó en producciones: no se puede cambiar la materia prima. Anulala y cargala de nuevo.', 'err'); return; }
          const campos = ['mp', 'marca', 'cantidad', 'precio', 'fecha', 'nota'];
          const cambios = campos.filter((k) => String(ed[k] ?? '') !== String(datos[k] ?? '')).concat(JSON.stringify(ed.presentacion || null) !== JSON.stringify(datos.presentacion || null) ? ['presentacion'] : []).concat((ed.comprobante?.id || null) !== (datos.comprobante?.id || null) ? ['comprobante'] : []);
          if (!cambios.length) { toast('No cambiaste nada'); atras(); return; }
          const aplicar = () => {
            const ant = JSON.parse(JSON.stringify(ed)); delete ant.historial;
            ed.historial = [...(ed.historial || []), { ...ant, hasta: new Date().toISOString(), cambios }];
            if (!datos.presentacion) delete ed.presentacion; if (cambios.some((k) => k === 'precio' || k === 'cantidad' || k === 'presentacion')) delete ed.precioCadaUno;
            Object.assign(ed, datos, { editado: new Date().toISOString() }); if (ed.inicial) ed.precioCargado = $('#c-p').value.trim() !== '';
            guardar(); toast('Compra modificada. Stock y costos recalculados.', 'ok'); atras();
          };
          if (datos.cantidad < usado) confirmar('Ojo con la cantidad', `De este lote ya se usaron ${fCant(usado, mpPor(ed.mp).unidad)} en producciones y ahora queda en ${fCant(datos.cantidad, mpPor(ed.mp).unidad)}. El stock de ${esc(mpPor(ed.mp).nombre)} puede quedar en negativo. ¿Guardar igual?`, 'Guardar', aplicar);
          else aplicar();
          return;
        }
        S.compras.push({ id: uid('co'), ...datos, creado: new Date().toISOString() });
        guardar(); toast('Compra guardada. Stock y precio actualizados.', 'ok'); atras();
      };
    } };
};
V['compra-ver'] = (st) => {
  const c = S.compras.find((x) => x.id === st.id); if (!c) return V.compras();
  const m = mpPor(c.mp);
  const usos = prodsValidas().flatMap((p) => (p.consumos || []).flatMap((k) => (k.lotes || []).filter((l) => l.compra === c.id).map((l) => ({ p, g: l.g }))));
  return { titulo: 'Compra', html: `
    <div class="card"><p class="big-name">${esc(m?.nombre)}</p>
      <dl class="dl"><dt>Marca</dt><dd>${esc(c.marca || 'sin marca')}</dd><dt>Fecha</dt><dd>${fFecha(c.fecha)}</dd><dt>Cantidad</dt><dd>${c.presentacion?.n ? esc(compraEnvTxt(c, m)) + ' = ' : ''}${fCant(c.cantidad, m?.unidad)}</dd>
      <dt>Precio</dt><dd>${c.precio ? fPesos(c.precio) + (m?.unidad !== 'unidad' ? ` (${fPesos((c.precio / c.cantidad) * 1000)} por ${m?.unidad === 'ml' ? 'litro' : 'kg'})` : ` (${fPesos(c.precio / c.cantidad)} por unidad)`) + (c.presentacion?.n ? `<br>${fPesos(c.precio / c.presentacion.n)} cada ${esc(c.presentacion.nombre)}` : '') : esGratis(c) ? '$ 0,00 (muestra gratis)' : 'sin precio'}</dd>${c.nota ? `<dt>Nota</dt><dd>${esc(c.nota)}</dd>` : ''}</dl></div>
    ${c.recibo ? (() => { const n = S.compras.filter((x) => x.recibo === c.recibo).length; return `<button class="li" data-go="recibo-ver" data-id="${c.recibo}"><span>Parte de un recibo${c.proveedor ? ' de ' + esc(c.proveedor) : ''}${c.compTipo ? ' · ' + esc(TIPO_COMP[c.compTipo]) + (c.compNro ? ' Nº ' + esc(c.compNro) : '') : ''}</span><span class="mut">${n} ${n === 1 ? 'ítem' : 'ítems'} ›</span></button>`; })() : ''}
    <h2 class="sec">Comprobante</h2>
    ${c.comprobante ? `<div class="card" id="cp-box"><p class="mut">Cargando…</p></div>` : `<p class="hint">Sin foto del recibo.${c.anulada ? '' : ' Tocá Modificar para agregarla.'}</p>`}
    <h2 class="sec">Dónde se usó este lote</h2>
    ${usos.length ? `<div class="list">${usos.map((u) => `<button class="li" data-go="prod-ver" data-id="${u.p.id}"><span>${fFecha(u.p.fecha)} · ${esc(prodTitulo(u.p))}</span><span class="mut">${fCant(u.g, m?.unidad)}</span></button>`).join('')}</div>` : '<p class="hint">Todavía no se usó en ninguna producción.</p>'}
    ${(c.historial || []).length ? `<h2 class="sec">Cambios</h2><div class="list">${c.historial.slice().reverse().map((h) => `<div class="li"><span>${fFecha(h.hasta.slice(0, 10))} · cambió ${esc(h.cambios.map((k) => ({ mp: 'materia prima', cantidad: 'cantidad', precio: 'precio', fecha: 'fecha', nota: 'nota', marca: 'marca', presentacion: 'presentación', comprobante: 'comprobante' }[k] || k)).join(', '))}</span><span class="mut">antes: ${esc([h.cambios.includes('marca') ? h.marca || 'sin marca' : '', h.cambios.includes('cantidad') ? fCant(h.cantidad, m?.unidad) : '', h.cambios.includes('precio') ? (h.precio ? fPesos(h.precio) : 'sin precio') : '', h.cambios.includes('fecha') ? fFecha(h.fecha) : '', h.cambios.includes('mp') ? mpNombre(h.mp) : ''].filter(Boolean).join(' · '))}</span></div>`).join('')}</div>` : ''}
    ${c.anulada ? '<p class="note warn">Compra anulada.</p>' : `<button class="btn primary wide" id="modif">Modificar</button>
    <button class="btn ghost danger-t wide" id="anular">Anular esta compra</button>`}`,
    after() {
      if (c.comprobante) mostrarComprobante(c);
      if (c.anulada) return;
      $('#modif').onclick = () => verificarIdentidad('Modificar compra', () => ir('compra-nueva', { edit: c.id }));
      $('#anular').onclick = () => confirmar('Anular compra', usos.length ? 'Este lote ya se usó en producciones. Si lo anulás, esas producciones quedan sin este lote asignado y el stock baja. ¿Seguro?' : 'La compra deja de contar para el stock y el precio. Queda en el respaldo como anulada.', 'Anular', () => { c.anulada = true; guardar(); toast('Compra anulada'); atras(); }, true);
    } };
};

/* ----- Lectura de recibos con IA (pedido del usuario 4/12/2026, opción "IA de visión con tu clave") -----
   La clave de Anthropic vive SOLO en este dispositivo (localStorage aparte): no entra en S, ni en el respaldo .json, ni en Drive.
   Lo que lee la IA es una PROPUESTA: llena el formulario y el usuario revisa y corrige antes de guardar. */
/* Modelo económico con buena visión (Haiku 5.5, ~0,2 centavos de USD por ticket); si se niega o la respuesta no sirve, reintenta una vez con Sonnet 5.5. */
const IA_KEY = 'fatto-ia-clave', IA_MODELO = 'claude-haiku-5-5', IA_MODELO_2 = 'claude-sonnet-5-5';
const IA_PRECIO = { 'claude-haiku-5-5': [0.10, 0.50], 'claude-sonnet-5-5': [2, 10], 'claude-opus-5-5': [4, 20] }; /* USD por millón de tokens (entrada, salida) */
const iaCosto = (modelo, u) => { const k = Object.keys(IA_PRECIO).find((x) => (modelo || '').startsWith(x)); const p = IA_PRECIO[k] || [4, 20]; return ((u?.input_tokens || 0) + (u?.cache_creation_input_tokens || 0) + (u?.cache_read_input_tokens || 0)) * p[0] / 1e6 + (u?.output_tokens || 0) * p[1] / 1e6; };
const iaLog = () => { try { return JSON.parse(localStorage.getItem('fatto-ia-uso') || '[]'); } catch (e) { return []; } };
function iaAnotar(modelo, u, ok) { try { const L = iaLog(); L.push({ f: new Date().toISOString(), m: modelo, usd: iaCosto(modelo, u), ok }); localStorage.setItem('fatto-ia-uso', JSON.stringify(L.slice(-50))); } catch (e) {} }
const fUsd = (x) => 'US$ ' + x.toLocaleString('es-AR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const iaClave = () => { try { return localStorage.getItem(IA_KEY) || ''; } catch (e) { return ''; } };
const blobB64 = (b) => new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = () => mal(r.error); r.readAsDataURL(b); });
const IA_ESQUEMA = { type: 'object', additionalProperties: false, required: ['proveedor', 'fecha', 'tipo', 'numero', 'total', 'items', 'otros'], properties: {
  proveedor: { type: 'string', description: 'Nombre del comercio o proveedor; "" si no se lee' },
  fecha: { type: 'string', description: 'Fecha del comprobante AAAA-MM-DD; "" si no se lee' },
  tipo: { type: 'string', enum: ['factura', 'remito', 'ticket', 'sin'] },
  numero: { type: 'string', description: 'Número del comprobante; "" si no hay' },
  total: { type: 'number', description: 'Total final del comprobante en pesos; 0 si no se lee' },
  items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['mp', 'texto', 'marca', 'cantidad', 'unidad', 'precio', 'duda'], properties: {
    mp: { type: 'string', description: 'id de la materia prima de la lista, o "" si no corresponde a ninguna con seguridad' },
    texto: { type: 'string', description: 'El renglón tal como figura en el comprobante' },
    marca: { type: 'string' },
    cantidad: { type: 'number' },
    unidad: { type: 'string', description: 'Uno de los códigos de unidad válidos para esa materia prima' },
    precio: { type: 'number', description: 'Importe total del renglón en pesos, con descuentos e impuestos del renglón; 0 si no se lee' },
    duda: { type: 'string', description: 'Qué no está claro y conviene revisar; "" si todo es legible' } } } },
  otros: { type: 'array', description: 'Renglones que no son materias primas (limpieza, bolsas, etc.)', items: { type: 'string' } } } };
function iaPrompt() {
  const lista = [...S.mps].filter((m) => !m.inactiva && seCompra(m)).sort((a, b) => a.nombre.localeCompare(b.nombre)).map((m) => `- ${m.id}: ${m.nombre} (se mide en ${m.unidad}) · unidades: ${unidadesDe(m).map(([v, t]) => `${v} = ${t}`).join('; ')}`).join('\n');
  const marcas = [...new Set(S.compras.map((c) => c.marca).filter(Boolean))].slice(0, 80).join(', ');
  return `Sos asistente de compras de una heladería artesanal argentina. Las imágenes son fotos de UN comprobante de compra (factura, remito o ticket de supermercado; si son varias fotos, son partes del mismo ticket en orden: no dupliques renglones que se repiten entre fotos).

Leé el comprobante y armá los ítems de compra usando SOLO estas materias primas:
${lista}

Reglas:
- "mp": el id de la lista. Si el renglón es claramente una materia prima de la lista pero no estás seguro de cuál, poné tu mejor opción y explicá en "duda". Si no es ninguna, va en "otros".
- "cantidad" y "unidad": elegí la unidad entre los códigos válidos de esa materia prima. Si compró bolsas, cajas o envases y hay una unidad "pres:N" con ese tamaño, usala con la cantidad de bultos. Si no, pasá a kg, g, l, ml o unidades (por ejemplo 2 × 1 kg = 2 kg; 30 huevos = 30 unidades).
- "precio": importe total del renglón en pesos argentinos (cantidad × precio unitario, con su descuento si lo hay). Los números argentinos usan punto de miles y coma decimal: "12.345,50" = 12345.5.
- "marca": la marca si figura; marcas ya usadas: ${marcas || 'ninguna'}.
- No inventes nada: si un dato no se lee, dejalo en "" o 0 y decilo en "duda".
- "fecha" en formato AAAA-MM-DD. "tipo": factura (dice FACTURA A/B/C), remito, ticket (ticket o ticket factura de supermercado), sin.`;
}
async function iaLeerRecibo(blobs) {
  const clave = iaClave(); if (!clave) throw new Error('SIN_CLAVE');
  const content = [];
  for (const b of blobs) { const data = await blobB64(b); content.push(b.type === 'application/pdf' ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } } : { type: 'image', source: { type: 'base64', media_type: b.type && b.type.startsWith('image/') ? b.type : 'image/jpeg', data } }); }
  content.push({ type: 'text', text: iaPrompt() });
  try { return await iaPedir(clave, content, IA_MODELO); }
  catch (e) { if (!e.reintentar) throw e; return await iaPedir(clave, content, IA_MODELO_2); }
}
async function iaPedir(clave, content, modelo) {
  const reint = (msg) => Object.assign(new Error(msg), { reintentar: true });
  const conFallback = modelo !== 'claude-haiku-5-5'; /* Haiku no tiene respaldo del lado del servidor */
  let r;
  try {
    r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': clave, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true', ...(conFallback ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {}) },
      body: JSON.stringify({ model: modelo, max_tokens: 8000, ...(conFallback ? { fallbacks: 'default' } : {}), output_config: { effort: 'low', format: { type: 'json_schema', schema: IA_ESQUEMA } }, messages: [{ role: 'user', content }] }) });
  } catch (e) { throw new Error('Sin conexión a Internet o no se pudo llegar al servicio. Cargá la compra a mano o probá de nuevo con señal.'); }
  let j = null; try { j = await r.json(); } catch (e) {}
  if (j?.usage) iaAnotar(j.model || modelo, j.usage, r.ok && j.stop_reason !== 'refusal');
  if (!r.ok) {
    const m = j?.error?.message || '';
    if (r.status === 401) throw new Error('La clave no es válida. Revisala en Respaldo → Lectura de recibos con IA.');
    if (r.status === 402 || /credit|balance|billing/i.test(m)) throw new Error('Anthropic dice que la cuenta no tiene saldo disponible (el pedido no se cobró). Revisá en console.anthropic.com → Billing que la carga de crédito esté acreditada.');
    if (r.status === 429) throw new Error('Demasiados pedidos seguidos. Esperá un minuto y probá de nuevo.');
    if (r.status === 529 || r.status >= 500) throw new Error('El servicio está saturado o caído. Probá en unos minutos.');
    if (r.status === 404 && /model/i.test(m)) throw reint('Modelo no disponible');
    throw new Error('El servicio rechazó el pedido (' + r.status + (m ? ': ' + m : '') + ').');
  }
  if (j.stop_reason === 'refusal') throw reint('La IA no quiso leer esta imagen. Cargá la compra a mano.');
  if (j.stop_reason === 'max_tokens') throw new Error('El comprobante es muy largo para leerlo de una vez. Probá con menos fotos.');
  const txt = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).pop();
  try { const res = JSON.parse(txt); res._uso = j.usage; res._modelo = j.model || modelo; return res; } catch (e) { throw reint('La respuesta de la IA vino incompleta. Probá de nuevo.'); }
}
/* Pasa lo leído al formulario: valida cada dato contra la app, nunca completa lo que no vino. */
function iaALineas(res) {
  const ok = (v) => S.mps.some((m) => m.id === v);
  const lineas = (res.items || []).map((it) => {
    const m = ok(it.mp) ? mpPor(it.mp) : null; const us = unidadesDe(m).map((x) => x[0]); const dudas = [];
    if (it.mp && !m) dudas.push('la materia prima que propuso no existe en la app');
    if (!m) dudas.push('elegí la materia prima');
    const uOk = us.includes(it.unidad); const u = uOk ? it.unidad : us[0] || '';
    if (m && !uOk) dudas.push(`leyó ${it.cantidad || '?'} ${/^pres:/.test(it.unidad || '') ? 'bultos' : it.unidad || '?'} y esa unidad no está cargada para esta materia prima: poné la cantidad y la unidad`);
    if (!(it.cantidad > 0)) dudas.push('no leyó la cantidad');
    if (!(it.precio > 0)) dudas.push('no leyó el importe');
    if (it.duda) dudas.unshift(it.duda);
    return { mp: m ? m.id : '', marca: it.marca || '', cant: it.cantidad > 0 && (uOk || !m) ? String(+it.cantidad.toFixed(3)).replace('.', ',') : '', u, precio: it.precio > 0 ? String(Math.round(it.precio * 100) / 100).replace('.', ',') : '', ia: { texto: it.texto || '', duda: dudas.join('; ') } };
  });
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(res.fecha || '') && !isNaN(new Date(res.fecha)) ? res.fecha : '';
  return { lineas, fecha, proveedor: (res.proveedor || '').trim(), tipo: TIPO_COMP[res.tipo] ? res.tipo : '', nro: (res.numero || '').trim(), total: res.total > 0 ? res.total : 0, otros: res.otros || [] };
}
V['ia-config'] = () => {
  const k = iaClave();
  return { titulo: 'Lectura de recibos con IA', html: `
    <div class="card"><p>Al cargar una compra de varios ítems, la app manda las fotos del recibo a la IA de Anthropic (Claude), que propone proveedor, fecha, materias primas, cantidades e importes. <b>Vos revisás y corregís todo antes de guardar.</b></p>
    <p class="mut">Usa una clave tuya: queda guardada <b>solo en este equipo</b>. No va en los respaldos ni en Drive, así que en la PC y en el celular se carga por separado. Cada lectura cuesta menos de 1 centavo de dólar, que se descuenta de tu saldo en Anthropic (no del abono mensual de Claude).</p></div>
    <p class="${k ? 'ok-t' : 'mut'}">${k ? 'Clave cargada: …' + esc(k.slice(-4)) : 'Todavía no hay clave en este equipo.'}</p>
    <form id="f-ia" class="form"><label for="ia-k">${k ? 'Reemplazar la clave' : 'Clave de Anthropic (empieza con sk-ant-)'}</label><input id="ia-k" type="password" autocomplete="off" spellcheck="false" placeholder="sk-ant-…">
    <button class="btn primary wide" type="submit">Guardar clave</button></form>
    ${k ? '<button class="btn ghost danger-t wide" id="ia-del">Borrar la clave de este equipo</button>' : ''}
    ${(() => { const L = iaLog(); if (!L.length) return ''; const t = L.reduce((a, x) => a + x.usd, 0); return `<h2 class="sec">Lecturas en este equipo</h2><p class="hint">${L.length} ${L.length === 1 ? 'pedido' : 'pedidos'} a la IA, costo total aprox. ${fUsd(t)}. El saldo real lo ves en console.anthropic.com → Billing.</p><div class="list">${L.slice(-10).reverse().map((x) => `<div class="li"><span>${fFecha(x.f.slice(0, 10))} ${new Date(x.f).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })} · ${esc(x.m.replace('claude-', ''))}${x.ok ? '' : ' (sin resultado)'}</span><span class="mut">${fUsd(x.usd)}</span></div>`).join('')}</div>`; })()}
    <h2 class="sec">Cómo sacar la clave</h2>
    <ol class="hint"><li>Entrá a <b>console.anthropic.com</b> y creá una cuenta (es distinta de la de claude.ai).</li><li>En <b>Billing</b>, cargá crédito (con 5 dólares alcanza para muchos recibos).</li><li>En <b>API keys</b>, tocá <b>Create key</b>, ponele de nombre "Fatto celular" y copiala.</li><li>Pegala acá arriba y tocá Guardar.</li></ol>`,
    after() {
      $('#f-ia').onsubmit = (e) => { e.preventDefault(); const v = $('#ia-k').value.trim(); if (!/^sk-ant-[\w-]{20,}$/.test(v)) { toast('Eso no parece una clave de Anthropic (empieza con sk-ant-)', 'err'); return; } try { localStorage.setItem(IA_KEY, v); toast('Clave guardada en este equipo', 'ok'); atras(); } catch (er) { toast('No se pudo guardar la clave', 'err'); } };
      if (k) $('#ia-del').onclick = () => confirmar('Borrar clave', 'La lectura con IA deja de funcionar en este equipo hasta que cargues otra clave.', 'Borrar', () => { try { localStorage.removeItem(IA_KEY); } catch (e) {} toast('Clave borrada'); render(); }, true);
    } };
};
/* ----- Compra con varios ítems en un solo recibo (pedido del usuario 4/12/2026) -----
   Cada renglón se guarda como una compra (un lote) con el mismo "recibo": así stock, costos y lotes siguen igual. */
const TIPO_COMP = { factura: 'Factura', remito: 'Remito', ticket: 'Ticket', sin: 'Sin comprobante' };
const unidadesDe = (m) => [...(m ? presDe(m).map((x, i) => ['pres:' + i, plural(x.nombre) + ' de ' + contEnv(x, m.unidad) + (x.trae ? ` (${traeTxt(m, x)} c/u)` : '')]) : []), ...(m?.unidad === 'unidad' ? [['unidad', 'unidades']] : m?.unidad === 'ml' ? [['l', 'litros'], ['ml', 'ml']] : [['kg', 'kg'], ['g', 'g']])];
function cantBase(m, c, u) { if (u.startsWith('pres:')) { const pr = presDe(m)[+u.slice(5)]; return { cantidad: c * pr.cant, presentacion: { ...datosEnv(pr), n: c } }; } return { cantidad: u === 'kg' || u === 'l' ? c * 1000 : c }; }
/* Con qué se carga una materia prima: el envase de su última compra; si no hay, el primero de su lista; si no tiene, kg, litros o unidades. */
function uDefecto(m) {
  if (!m) return ''; const ps = presDe(m);
  const c = S.compras.filter((x) => x.mp === m.id && !x.anulada && x.presentacion?.n).sort((a, b) => (b.fecha + (b.creado || '')).localeCompare(a.fecha + (a.creado || '')))[0];
  const k = c ? ps.findIndex((x) => mismoEnv(x, c.presentacion)) : -1; return k >= 0 ? 'pres:' + k : unidadesDe(m)[0]?.[0] || '';
}
/* De qué es el precio cuando se carga "de cada uno". */
const porCual = (m, u) => (u.startsWith('pres:') ? presDe(m)[+u.slice(5)]?.nombre || 'envase' : { kg: 'kg', g: 'gramo', l: 'litro', ml: 'ml', unidad: 'unidad' }[u] || '');
/* Importe total del renglón: el precio puede cargarse como total o de cada envase (l.pt === 'cada'). */
const totalLinea = (l) => (l.pt === 'cada' ? M2(numIn(l.precio) * numIn(l.cant)) : numIn(l.precio));
V['compra-multi'] = (st) => {
  const FL = st.fotos || []; const IA = st.ia || null;
  const d = st.d || { proveedor: '', fecha: hoy(), tipo: 'factura', nro: '', nota: '', lineas: [{ mp: '', marca: '', cant: '', u: '', precio: '' }] };
  const mopts = (sel) => `<option value="">Elegí…</option>` + [...S.mps].filter((m) => seCompra(m, sel)).sort((a, b) => a.nombre.localeCompare(b.nombre)).map((m) => `<option value="${m.id}" ${m.id === sel ? 'selected' : ''}>${esc(m.nombre)}</option>`).join('');
  const provs = [...new Set(S.compras.map((c) => c.proveedor).filter(Boolean))];
  return { titulo: 'Registrar compra', html: `
    <form id="f-cm" class="form">
      <label for="cm-foto">Foto del recibo o factura (opcional)</label><input id="cm-foto" type="file" accept="image/*,application/pdf" multiple>
      <p class="hint" id="cm-foto-h">Fotos para todo el recibo: si es un ticket largo, sacá varias, en orden.</p>
      <button type="button" class="btn ghost wide" id="cm-ia">✨ Leer el recibo con IA</button>
      ${IA ? `<div class="note${IA.dudas ? ' warn' : ''}">${IA.resumen}</div>` : ''}
      <label for="cm-pv">Proveedor</label><input id="cm-pv" value="${esc(d.proveedor)}" list="provs" autocomplete="off" placeholder="ej.: Distribuidora X">
      <datalist id="provs">${provs.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      <div class="two"><div><label for="cm-f">Fecha</label><input id="cm-f" type="date" value="${esc(d.fecha)}" required></div>
      <div><label for="cm-t">Comprobante</label><select id="cm-t">${Object.entries(TIPO_COMP).map(([k, v]) => `<option value="${k}" ${d.tipo === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div></div>
      <label for="cm-nro">Número de comprobante (opcional)</label><input id="cm-nro" value="${esc(d.nro)}" autocomplete="off">
      ${d.lineas.map((l, k) => { const m = mpPor(l.mp); const us = unidadesDe(m); return `<fieldset><legend>Ítem ${k + 1}</legend>
        ${l.ia ? `<p class="hint">Leído: «${esc(l.ia.texto || '…')}»</p>${l.ia.duda ? `<p class="note warn">Revisar: ${esc(l.ia.duda)}</p>` : ''}` : ''}
        <label for="cm-mp-${k}">Materia prima</label><select id="cm-mp-${k}" data-k="${k}" class="cm-mp">${mopts(l.mp)}<option value="__nueva">+ Nueva materia prima…</option></select>
        <label for="cm-ma-${k}">Marca</label><input id="cm-ma-${k}" value="${esc(l.marca)}" list="marcas" autocomplete="off">
        <div class="two cm-ce"><div><label for="cm-c-${k}">Cuántos</label><input id="cm-c-${k}" inputmode="decimal" value="${esc(l.cant)}" autocomplete="off" placeholder="ej.: 2"></div>
        <div><label for="cm-u-${k}">Envase o medida</label><select id="cm-u-${k}" class="cm-u" data-k="${k}">${us.map(([v, t]) => `<option value="${v}" ${l.u === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}${m ? '<option value="otro-env">otro envase…</option>' : ''}</select></div>
        </div>
        <div class="two"><div><label for="cm-p-${k}">Precio ($)</label><input id="cm-p-${k}" inputmode="decimal" value="${esc(l.precio)}" autocomplete="off"></div>
        <div><label for="cm-pt-${k}">Ese precio es</label><select id="cm-pt-${k}"><option value="">el total del ítem</option><option value="cada" ${l.pt === 'cada' ? 'selected' : ''}>de cada uno</option></select></div></div>
        <p class="hint cm-pk" id="cm-pk-${k}"></p>
        ${d.lineas.length > 1 ? `<button type="button" class="linkbtn cm-del" data-k="${k}">Quitar este ítem</button>` : ''}</fieldset>`; }).join('')}
      <datalist id="marcas">${[...new Set(S.compras.map((c) => c.marca).filter(Boolean))].map((m) => `<option value="${esc(m)}">`).join('')}</datalist>
      <button type="button" class="btn ghost" id="cm-add">Agregar otro ítem</button>
      <p class="hint" id="cm-tot"></p>
      <label for="cm-n">Nota (opcional)</label><input id="cm-n" value="${esc(d.nota)}" autocomplete="off">
      <button class="btn primary wide" type="submit">Guardar compra</button>
    </form>`,
    after() {
      const leer = () => ({ proveedor: $('#cm-pv').value, fecha: $('#cm-f').value, tipo: $('#cm-t').value, nro: $('#cm-nro').value, nota: $('#cm-n').value, lineas: d.lineas.map((l0, k) => ({ mp: $('#cm-mp-' + k).value, marca: $('#cm-ma-' + k).value, cant: $('#cm-c-' + k).value, u: $('#cm-u-' + k).value, precio: $('#cm-p-' + k).value, pt: $('#cm-pt-' + k).value, ...(l0.ia ? { ia: l0.ia } : {}) })) });
      const tot = () => { const n = leer(); const t = n.lineas.reduce((a, l) => a + totalLinea(l), 0); $('#cm-tot').innerHTML = `Total del recibo: ${fPesos(t)} (${n.lineas.length} ${n.lineas.length === 1 ? 'ítem' : 'ítems'})` + (IA?.total ? (Math.abs(IA.total - t) < 1 ? ' <span class="ok-t">· coincide con el total leído</span>' : ` <span class="warn-t">· el comprobante dice ${fPesos(IA.total)}: revisá</span>`) : ''); };
      $('#f-cm').addEventListener('input', tot); tot();
      /* Una sola pantalla de compra (pedido del usuario 29/12/2026): lo que tenía "Registrar compra" de a un ítem también está acá. */
      const pk = () => leer().lineas.forEach((l, k) => { const el = $('#cm-pk-' + k), m = mpPor(l.mp), c = numIn(l.cant), t = totalLinea(l); if (!el) return;
        const op = $('#cm-pt-' + k).options[1], cu = m && l.u && l.u !== 'otro-env' ? porCual(m, l.u) : ''; op.textContent = cu ? 'de cada ' + cu : 'de cada uno';
        if (!m || !(c > 0) || !l.u || l.u === 'otro-env') { el.textContent = ''; return; }
        const q = cantBase(m, c, l.u), g = q.cantidad; const a = [q.presentacion ? `${compraEnvTxt(q, m)} = ${fEx(g, m.unidad)}${q.presentacion.volProv === 'web' ? ' (peso de referencia web)' : q.presentacion.volProv ? ' (provisorio)' : ''}` : fEx(g, m.unidad)];
        if (t > 0) { if (l.pt === 'cada') a.push(`total ${fPesos(t)}`); if (q.presentacion) a.push(`${fPesos(t / c)} cada ${q.presentacion.nombre}`); a.push(`${fPesos((t / g) * (m.unidad === 'unidad' ? 1 : 1000))} por ${uGrande(m)}`); }
        el.textContent = a.join(' · '); });
      $('#f-cm').addEventListener('input', pk); $('#f-cm').addEventListener('change', pk); pk();
      const nuevaMp = (k) => { const n0 = leer(); n0.lineas[k].mp = ''; confirmar('Nueva materia prima', `<label for="nm-n" style="display:block">Nombre</label><input id="nm-n" style="width:100%" autocomplete="off" placeholder="ej.: Coco rallado"><label for="nm-u" style="display:block;margin-top:8px">Se maneja en</label><select id="nm-u" style="width:100%"><option value="g">kilos</option><option value="ml">litros</option><option value="unidad">unidades</option></select>`, 'Agregar', () => {
          const nom = (document.getElementById('nm-n')?.value || '').trim(), u = document.getElementById('nm-u')?.value || 'g';
          if (!nom) { toast('Escribí el nombre de la materia prima', 'err'); reemplazar('compra-multi', { d: n0, fotos: FL, ia: IA }); return; }
          const ex = S.mps.find((m) => m.nombre.toLowerCase() === nom.toLowerCase() || (m.alias || []).some((a) => a.toLowerCase() === nom.toLowerCase()));
          let id = ex?.id; if (!ex) { id = uid('mp'); S.mps.push({ id, nombre: nom, alias: [], unidad: u, controlStock: true, minimo: 0, unificado: false, nota: '', creado: new Date().toISOString() }); guardar(); toast('Materia prima agregada', 'ok'); } else toast(`Ya existía: ${ex.nombre}`);
          n0.lineas[k].mp = id; n0.lineas[k].u = uDefecto(mpPor(id)); reemplazar('compra-multi', { d: n0, fotos: FL, ia: IA, foco: '#cm-c-' + k }); });
        setTimeout(() => document.getElementById('nm-n')?.focus(), 50); };
      const otroEnv = (k, d0) => { const n0 = leer(); const m = mpPor(n0.lineas[k].mp); n0.lineas[k].u = uDefecto(m); const volver = (foco) => reemplazar('compra-multi', { d: n0, fotos: FL, ia: IA, ...(foco ? { foco } : {}) });
        confirmar('¿En qué envase vino?', `</p>${DL_ENVS}<div id="oe" class="form">${camposEnv(d0 || envFila(null, m.unidad), m.unidad, 'x', m.densidad?.v).replace('<p class="hint ev-eq"></p>', '')}</div><p class="hint">Queda guardado en los envases de ${esc(m.nombre)}.`, 'Usar este envase', () => {
          const d1 = leerFilaEnv(document.getElementById('oe')), r = armarEnv(d1, m.unidad, m.densidad?.v);
          if (r.error) { toast(r.error, 'err'); setTimeout(() => otroEnv(k, d1), 0); return; }
          let i = presDe(m).findIndex((x) => mismoEnv(x, r.env));
          if (i < 0) { guardarEnvs(m, [...presDe(m), r.env]); guardar(); i = presDe(m).length - 1; }
          n0.lineas[k].u = 'pres:' + i; volver('#cm-c-' + k); });
        const no = $('#m-no'); if (no) no.onclick = () => { $('#modal').hidden = true; volver(); };
        const oe = document.getElementById('oe'); if (oe) oe.onchange = () => verPeso(oe); setTimeout(() => document.getElementById('ev-n-x')?.focus(), 50); };
      document.querySelectorAll('.cm-u').forEach((s) => s.addEventListener('change', () => { if (s.value === 'otro-env') otroEnv(+s.dataset.k); }));
      document.querySelectorAll('.cm-mp').forEach((s) => (s.onchange = () => { if (s.value === '__nueva') { nuevaMp(+s.dataset.k); return; } const n = leer(); const k = +s.dataset.k; n.lineas[k].u = uDefecto(mpPor(n.lineas[k].mp)); reemplazar('compra-multi', { d: n, fotos: FL, ia: IA, foco: '#cm-c-' + k }); }));
      $('#cm-add').onclick = () => { const n = leer(); n.lineas.push({ mp: '', marca: '', cant: '', u: '', precio: '' }); reemplazar('compra-multi', { d: n, fotos: FL, ia: IA, foco: '#cm-mp-' + (n.lineas.length - 1) }); };
      document.querySelectorAll('.cm-del').forEach((b) => (b.onclick = () => { const n = leer(); n.lineas.splice(+b.dataset.k, 1); reemplazar('compra-multi', { d: n, fotos: FL, ia: IA }); }));
      const FOTOS = fotosForm('#cm-foto', '#cm-foto-h', FL);
      $('#cm-ia').onclick = async () => {
        if (!iaClave()) { toast('Primero cargá tu clave de Anthropic'); ir('ia-config'); return; }
        if (!FOTOS.n()) { toast('Sacá o elegí primero la foto del recibo', 'err'); $('#cm-foto').click(); return; }
        const actual = leer(); const habia = actual.lineas.some((l) => l.mp || l.cant || l.precio);
        const correr = async () => {
          const b = $('#cm-ia'); b.disabled = true; b.textContent = 'Leyendo el recibo… (puede tardar hasta un minuto)';
          try {
            const raw = await iaLeerRecibo(FOTOS.blobs()); const r = iaALineas(raw); const costo = iaCosto(raw._modelo, raw._uso);
            if (!r.lineas.length) { toast('No encontró materias primas en el recibo. Cargalas a mano.', 'err'); b.disabled = false; b.textContent = '✨ Leer el recibo con IA'; return; }
            const nd = r.lineas.filter((l) => l.ia.duda).length;
            const n = { ...actual, proveedor: r.proveedor || actual.proveedor, fecha: r.fecha || actual.fecha, tipo: r.tipo || actual.tipo, nro: r.nro || actual.nro, lineas: r.lineas };
            const resumen = `<b>Leído con IA: ${r.lineas.length} ${r.lineas.length === 1 ? 'ítem' : 'ítems'}.</b> Revisá cada dato contra el recibo antes de guardar${nd ? `: <b>${nd} ${nd === 1 ? 'ítem tiene' : 'ítems tienen'} dudas</b> marcadas` : ''}.${r.fecha ? '' : ' No leyó la fecha: quedó la que estaba.'}<br><span class="mut">Costo de esta lectura: ${fUsd(costo)} aprox.</span>${r.otros.length ? `<br>No son materias primas (no se cargan): ${esc(r.otros.join(', '))}.` : ''}`;
            toast('Recibo leído: revisá los datos', 'ok');
            reemplazar('compra-multi', { d: n, fotos: FL, ia: { resumen, dudas: nd > 0, total: r.total } });
          } catch (er) {
            b.disabled = false; b.textContent = '✨ Leer el recibo con IA';
            if (er.message === 'SIN_CLAVE') { ir('ia-config'); return; }
            toast(er.message, 'err');
          }
        };
        if (habia) confirmar('Leer con IA', 'Los ítems que ya cargaste se reemplazan por lo que lea la IA. ¿Seguir?', 'Leer', correr); else correr();
      };
      $('#f-cm').onsubmit = async (e) => {
        e.preventDefault(); const n = leer();
        /* Ningún ítem se descarta en silencio (revisión 29/12/2026): uno con solo precio o marca también se revisa. */
        const lk = n.lineas.map((l, k) => ({ l, k })).filter(({ l }) => l.mp || String(l.cant).trim() || String(l.precio).trim() || l.marca.trim()); const ls = lk.map((x) => x.l);
        if (!ls.length) { toast('Cargá al menos un ítem', 'err'); return; }
        for (const { k, l } of lk) { if (!mpPor(l.mp)) { toast(`Ítem ${k + 1}: elegí la materia prima`, 'err'); return; } if (!(numIn(l.cant) > 0)) { toast(`Ítem ${k + 1}: la cantidad tiene que ser mayor que cero`, 'err'); return; } if (l.u === 'otro-env') { toast(`Ítem ${k + 1}: elegí la unidad`, 'err'); return; } }
        const sinP = lk.filter(({ l }) => !(numIn(l.precio) > 0));
        const grabar = async () => {
        const f = $('#f-cm'); if (!f || f.dataset.busy) return; f.dataset.busy = '1';
        let comp = null;
        try { comp = await FOTOS.guardar(); } catch (er) { delete f.dataset.busy; toast('No se pudo guardar la foto en este dispositivo', 'err'); return; }
        const rid = uid('rc'); const ahora = new Date().toISOString();
        for (const l of ls) { const m = mpPor(l.mp); S.compras.push({ id: uid('co'), mp: m.id, marca: l.marca.trim(), ...cantBase(m, numIn(l.cant), l.u || unidadesDe(m)[0][0]), precio: totalLinea(l), ...(l.pt === 'cada' && numIn(l.precio) > 0 ? { precioCadaUno: numIn(l.precio) } : {}), fecha: n.fecha, nota: n.nota.trim(), recibo: rid, proveedor: n.proveedor.trim(), compTipo: n.tipo, compNro: n.nro.trim(), ...(comp ? { comprobante: comp } : {}), creado: ahora }); }
        guardar(); toast(`Compra guardada: ${ls.length} ${ls.length === 1 ? 'ítem' : 'ítems'}. Stock y precios actualizados.`, 'ok'); reemplazar('recibo-ver', { id: rid });
        };
        if (sinP.length) confirmar('Falta el precio', `${sinP.length === ls.length ? (ls.length === 1 ? 'El ítem no tiene' : 'Ningún ítem tiene') : 'Ítem ' + sinP.map((x) => x.k + 1).join(', ') + (sinP.length === 1 ? ' no tiene' : ' no tienen')} precio. Se guarda igual, y para el costo se sigue usando el precio de la compra anterior. Podés ponérselo después con Modificar.`, 'Guardar sin precio', () => setTimeout(grabar, 50)); else grabar();
      };
    } };
};
V['recibo-ver'] = (st) => {
  const ls = S.compras.filter((c) => c.recibo === st.id); if (!ls.length) return V.compras();
  const c0 = ls[0]; const act = ls.filter((c) => !c.anulada);
  return { titulo: 'Recibo de compra', html: `
    <div class="card"><p class="big-name">${esc(c0.proveedor || 'Sin proveedor')}</p>
      <dl class="dl"><dt>Fecha</dt><dd>${fFecha(c0.fecha)}</dd><dt>Comprobante</dt><dd>${esc(TIPO_COMP[c0.compTipo] || '—')}${c0.compNro ? ' Nº ' + esc(c0.compNro) : ''}</dd><dt>Total</dt><dd>${fPesos(act.reduce((a, c) => a + (c.precio || 0), 0))}</dd>${c0.nota ? `<dt>Nota</dt><dd>${esc(c0.nota)}</dd>` : ''}</dl></div>
    <h2 class="sec">Ítems</h2>
    <div class="list">${ls.map((c) => { const m = mpPor(c.mp); return `<button class="li" data-go="compra-ver" data-id="${c.id}"><span>${esc(m?.nombre)}<small class="mut"> · ${esc(c.marca || 'sin marca')}${c.anulada ? ' · anulada' : ''}</small></span><span class="qty">${fCant(c.cantidad, m?.unidad)}<small>${c.presentacion?.n ? esc(compraEnvTxt(c, m)) + '<br>' : ''}${c.precio ? fPesos(c.precio) : 'sin precio'}</small></span></button>`; }).join('')}</div>
    <p class="hint">Tocá un ítem para verlo o modificarlo (con huella).</p>
    <h2 class="sec">Comprobante</h2>
    ${c0.comprobante ? '<div class="card" id="cp-box"><p class="mut">Cargando…</p></div>' : '<p class="hint">Sin foto del recibo.</p>'}
    <button class="btn ghost wide" id="rc-mod">Modificar proveedor, fecha, comprobante o foto</button>`,
    after() {
      if (c0.comprobante) mostrarComprobante(c0);
      $('#rc-mod').onclick = () => verificarIdentidad('Modificar recibo', () => ir('recibo-edit', { id: st.id }));
    } };
};
V['recibo-edit'] = (st) => {
  const ls = S.compras.filter((c) => c.recibo === st.id); const c0 = ls[0];
  return { titulo: 'Modificar recibo', html: `
    <p class="note">Se aplica a los ${ls.length} ítems del recibo. La versión anterior de cada uno queda en su historial.</p>
    <form id="f-re" class="form">
      <label for="re-pv">Proveedor</label><input id="re-pv" value="${esc(c0.proveedor || '')}" autocomplete="off">
      <div class="two"><div><label for="re-f">Fecha</label><input id="re-f" type="date" value="${esc(c0.fecha)}" required></div>
      <div><label for="re-t">Comprobante</label><select id="re-t">${Object.entries(TIPO_COMP).map(([k, v]) => `<option value="${k}" ${c0.compTipo === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div></div>
      <label for="re-nro">Número de comprobante</label><input id="re-nro" value="${esc(c0.compNro || '')}" autocomplete="off">
      <label for="re-foto">Foto del recibo${c0.comprobante ? ' (reemplaza la actual; la anterior queda guardada)' : ''}</label><input id="re-foto" type="file" accept="image/*,application/pdf" multiple>
      <p class="hint" id="re-foto-h"></p>
      <button class="btn primary wide" type="submit">Guardar cambios</button>
    </form>`,
    after() {
      const FOTOS = fotosForm('#re-foto', '#re-foto-h');
      $('#f-re').onsubmit = async (e) => {
        e.preventDefault();
        const comp = await FOTOS.guardar();
        const nv = { proveedor: $('#re-pv').value.trim(), fecha: $('#re-f').value, compTipo: $('#re-t').value, compNro: $('#re-nro').value.trim() };
        const ahora = new Date().toISOString(); let n = 0;
        for (const c of ls) {
          const cambios = Object.keys(nv).filter((k) => String(c[k] ?? '') !== String(nv[k] ?? '')).concat(comp ? ['comprobante'] : []);
          if (!cambios.length) continue;
          const ant = JSON.parse(JSON.stringify(c)); delete ant.historial;
          c.historial = [...(c.historial || []), { ...ant, hasta: ahora, cambios }];
          Object.assign(c, nv, comp ? { comprobante: comp } : {}, { editado: ahora }); n++;
        }
        if (!n) { toast('No cambiaste nada'); atras(); return; }
        guardar(); toast('Recibo modificado', 'ok'); atras();
      };
    } };
};

/* ----- Materias primas ----- */
/* Lista de materias primas (pedido del usuario 30/12/2026): unidad básica de la fórmula, envases de compra con su equivalencia y el precio en cada una. */
const seCompraEnv = (m) => m.controlStock !== false && !PREPARADOS.includes(m.id);
const esFrutaPeso = (m) => (m.porPeso && !presDe(m).length) || FRUTAS.some((f) => f.fruta.id === m.id);
V.mps = () => {
  const ms = [...S.mps].sort((a, b) => a.nombre.localeCompare(b.nombre)); const sin = ms.filter((m) => seCompraEnv(m) && !esFrutaPeso(m) && !presDe(m).length);
  const fila = (m) => { const p = ultimoPrecio(m.id), ps = seCompraEnv(m) ? presDe(m) : [], n = Math.max(1, ps.length);
    const pg = p ? `<b>${fPesos(precioGrande(m, p))}</b><small class="mut">por ${uGrande(m)}</small>${m.unidad === 'unidad' ? '' : `<small class="mut">${fPesos(p.porKg / 1000)} por ${m.unidad === 'g' ? 'gramo' : 'ml'}</small>`}${p.ref ? '<small class="mut">de referencia</small>' : p.gratis ? '<small class="mut">muestra gratis</small>' : ''}` : `<small class="mut">${seCompraEnv(m) ? 'sin precio' : '–'}</small>`;
    const env = (x) => (x ? `<td>${esc(x.nombre[0].toUpperCase() + x.nombre.slice(1))} de ${contEnv(x, m.unidad)}${x.vol ? `<small class="${x.volProv ? 'warn-t' : 'mut'}">${provTxt(x)}</small>` : ''}${x.trae ? `<small class="mut">${esc(traeTxt(m, x))}</small>` : ''}</td><td class="n">${p ? fPesos(precioEnv(x, p)) : '<small class="mut">sin precio</small>'}</td>`
      : `<td colspan="2"><small class="mut">${!m.controlStock ? 'no se compra o no lleva stock' : PREPARADOS.includes(m.id) ? 'la preparás vos' : esFrutaPeso(m) ? 'se compra por ' + (m.unidad === 'g' ? 'kilo' : uGrande(m)) : `<span class="warn-t">sin envase cargado</span> (se carga por ${uGrande(m)})`}</small></td>`);
    const go = `data-go="mp-edit" data-id="${m.id}"`;
    const nom = `<button class="linkbtn mpl-n" ${go}>${esc(m.nombre)}</button>`, un = `<small class="mut">fórmula en ${uBasica(m)}</small>`;
    return `<tbody ${go}><tr class="mpl-ang"><td colspan="3">${nom} ${un}</td></tr><tr><td class="mpl-anc" rowspan="${n}">${nom}${un}</td><td class="n mpl-p" rowspan="${n}">${pg}</td>${env(ps[0])}</tr>${ps.slice(1).map((x) => `<tr>${env(x)}</tr>`).join('')}</tbody>`; };
  return { titulo: 'Materias primas', html: `
    <header class="inf-top solo-print"><img src="icon-192.png" alt="" onerror="this.remove()"><div><p class="inf-marca">Fatto in Casa · Chascomús</p><h2 class="inf-tit">Materias primas, envases y precios</h2><p class="inf-per">Al ${fFecha(hoy())} · ${esc(APP_VERSION)}</p></div></header>
    <div class="no-print"><p class="hint">La fórmula usa gramos, mililitros o unidades. La factura se carga por envase y la app hace la cuenta. Tocá una para cambiarle los envases o el precio.</p>
    ${sin.length ? `<p class="note warn"><b>${sin.length} sin envase cargado</b> (en amarillo en la lista). Se pueden comprar igual, por peso o por unidad.</p>` : ''}</div>
    <div class="tbl-wrap"><table class="tbl mpl"><thead><tr><th class="mpl-anc">Materia prima</th><th class="n mpl-p">Precio</th><th>Envase</th><th class="n">Precio del envase</th></tr></thead>${ms.map(fila).join('')}</table></div>
    <p class="foot">Precio de la última compra o de referencia, el más nuevo. El del envase sale de ese precio por lo que trae: si comprás el mismo producto en dos tamaños, los dos usan el precio de la última compra.</p>
    <button class="btn primary wide no-print" id="mpl-pdf">Guardar PDF</button>
    <button class="btn ghost wide no-print" data-go="mp-edit" data-id="">Agregar materia prima</button>`,
    after() { $('#mpl-pdf').onclick = () => { const pg = document.createElement('style'); pg.textContent = '@page{size:A4 landscape;margin:9mm}'; document.head.appendChild(pg); const t0 = document.title; document.title = `Fatto in Casa - Materias primas ${fFecha(hoy())}`.replace(/\//g, '-'); const fin = () => { document.title = t0; pg.remove(); window.removeEventListener('afterprint', fin); }; window.addEventListener('afterprint', fin); setTimeout(() => window.print(), 50); }; } };
};
const uRef = (m) => (m.unidad === 'ml' ? 'litro' : m.unidad === 'unidad' ? 'unidad' : 'kg');
V['mp-edit'] = (st) => {
  const m = st.id ? mpPor(st.id) : { id: '', nombre: '', alias: [], unidad: 'g', controlStock: true, minimo: 0, nota: '' };
  const usos = st.id ? S.bases.filter((b) => b.activa && b.ingredientes.some((i) => i.mp === m.id)).map((b) => b.id + ' ' + b.nombre) : [];
  const otros = S.mps.filter((x) => x.id !== m.id).sort((a, b) => a.nombre.localeCompare(b.nombre));
  return { titulo: st.id ? 'Materia prima' : 'Nueva materia prima', html: `
    <form id="f-mp" class="form">
      <label for="mp-n">Nombre genérico</label><input id="mp-n" value="${esc(m.nombre)}" required autocomplete="off">
      <label for="mp-a">Otros nombres (separados por coma)</label><input id="mp-a" value="${esc(m.alias.join(', '))}" autocomplete="off">
      <div class="two"><div><label for="mp-u">Unidad</label><select id="mp-u">${['g', 'ml', 'unidad'].map((u) => `<option ${m.unidad === u ? 'selected' : ''}>${u}</option>`).join('')}</select></div>
      <div><label for="mp-min">Stock mínimo (${m.unidad === 'g' ? 'kg' : m.unidad})</label><input id="mp-min" inputmode="decimal" value="${m.minimo ? (m.unidad === 'g' ? m.minimo / 1000 : m.minimo) : ''}" autocomplete="off"></div></div>
      <p class="lbl">Envases en que la comprás</p>
      <p class="hint">La fórmula sigue igual. Con esto cargás la factura como "2 tarros" y la app lo pasa sola. Ejemplo: caja, 8 kg, adentro 10 bolsas (son de 800 g).</p>
      <label class="check"><input type="checkbox" id="mp-pk" ${m.porPeso ? 'checked' : ''}> Por ahora la compro suelta, por kilo o por unidad</label>
      <div id="ev-box"></div>
      <label for="mp-pr">Precio de referencia ($, opcional)</label><div class="two"><input id="mp-pr" inputmode="decimal" value="${m.precioRef?.porKg ? (m.unidad === 'unidad' ? m.precioRef.porKg / 1000 : m.precioRef.porKg) : ''}" autocomplete="off" placeholder="si no hay compra"><select id="mp-pr-u" aria-label="El precio es por"><option value="">por ${uRef(m)}</option>${presDe(m).map((x, k) => `<option value="${k}">por ${esc(x.nombre)} de ${contEnv(x, m.unidad)}</option>`).join('')}</select></div>
      <p class="hint">${m.precioRef?.porKg ? 'Cargado el ' + fFecha(m.precioRef.fecha) + '. ' : ''}Se usa para costear hasta que registres una compra con precio más nueva.</p>
      <label class="check"><input type="checkbox" id="mp-cs" ${m.controlStock ? 'checked' : ''}> Controlar stock (desmarcá para el agua de la canilla)</label>
      <label for="mp-nota">Nota</label><input id="mp-nota" value="${esc(m.nota || '')}" autocomplete="off">
      ${m.unidad === 'unidad' ? '' : htmlNutriMP(m)}
      <button class="btn primary wide" type="submit">Guardar</button>
    </form>
    ${usos.length ? `<p class="hint">Se usa en: ${esc(usos.join(', '))}.</p>` : ''}
    ${st.id ? `<h2 class="sec">Unificar</h2><p class="hint">Si "${esc(m.nombre)}" es el mismo producto que otra materia prima, pasan a ser una sola. Recetas, compras y producciones quedan apuntando a la que elijas.</p>
    <div class="form"><label for="mp-u2">Es lo mismo que…</label><select id="mp-u2"><option value="">Elegí…</option>${otros.map((o) => `<option value="${o.id}">${esc(o.nombre)}</option>`).join('')}</select>
    <button class="btn ghost wide" id="unir">Unificar</button></div>` : ''}`,
    after() {
      if ($('#nu-az')) $('#nu-az').onchange = (e) => { $('#nu-pp').hidden = e.target.value !== 'otro'; };
      if (st.nut && $('#nut')) setTimeout(() => $('#nut')?.scrollIntoView(), 50);
      const EV = editorEnvs(m, () => $('#mp-u').value, () => (st.id && $('#mp-u').value === m.unidad ? ultimoPrecio(m.id) : null)); $('#mp-u').onchange = () => EV.repintar();
      /* Al pasar el precio de referencia de kg a envase (o al revés) se convierte solo, sin cambiar lo que vale. */
      const prU = $('#mp-pr-u'), refCant = (v) => (v === '' ? (m.unidad === 'unidad' ? 1 : 1000) : presDe(m)[+v].cant); prU.dataset.prev = '';
      prU.onchange = () => { const v = numIn($('#mp-pr').value); if (v > 0) $('#mp-pr').value = String(Math.round((v / refCant(prU.dataset.prev)) * refCant(prU.value) * 100) / 100).replace('.', ','); prU.dataset.prev = prU.value; };
      $('#f-mp').onsubmit = (e) => {
        e.preventDefault();
        const u = $('#mp-u').value; const evs = EV.leer(); if (evs.error) { toast(evs.error, 'err'); return; }
        const datos = { nombre: $('#mp-n').value.trim(), alias: $('#mp-a').value.split(',').map((s) => s.trim()).filter(Boolean), unidad: u, controlStock: $('#mp-cs').checked, minimo: numIn($('#mp-min').value) * (m.unidad === 'g' ? 1000 : 1), nota: $('#mp-nota').value.trim() };
        if (!datos.nombre) return;
        const prV = numIn($('#mp-pr').value), porMil = prU.value === '' ? (u === 'unidad' ? prV * 1000 : prV) : (prV / presDe(m)[+prU.value].cant) * 1000; const ant = m.precioRef;
        const igual = ant && Math.abs(ant.porKg - porMil) * refCant(prU.value) / 1000 < 0.006; datos.precioRef = prV > 0 ? (igual ? ant : { porKg: porMil, fecha: hoy(), creado: new Date().toISOString() }) : null;
        let obj = m; if (st.id) Object.assign(m, datos); else { obj = { id: uid('mp'), unificado: false, ...datos }; S.mps.push(obj); }
        obj.porPeso = $('#mp-pk').checked;
        if (st.id) guardarEnvs(obj, evs.ps); else if (evs.ps.length) obj.presentaciones = evs.ps;
        leerNutriMP(obj);
        guardar(); toast('Guardado', 'ok'); atras();
      };
      if (st.id) $('#unir').onclick = () => {
        const dest = mpPor($('#mp-u2').value); if (!dest) { toast('Elegí con cuál unificar', 'err'); return; }
        confirmar('Unificar', `"${esc(m.nombre)}" pasa a ser "${esc(dest.nombre)}". Su nombre queda como otro nombre de "${esc(dest.nombre)}". Las recetas no cambian sus cantidades.`, 'Unificar', () => {
          const rep = (o) => { if (o && o.mp === m.id) o.mp = dest.id; };
          S.bases.forEach((b) => { b.ingredientes.forEach(rep); (b.extrasSugeridos || []).forEach(rep); });
          S.helados.forEach((h) => (h.extras || []).forEach(rep));
          S.compras.forEach(rep);
          S.producciones.forEach((p) => (p.consumos || []).forEach(rep));
          S.ajustes.forEach((a) => { if (a.tipo === 'mp' && a.ref === m.id) a.ref = dest.id; });
          dest.alias = [...new Set([...dest.alias, m.nombre, ...m.alias])];
          S.mps = S.mps.filter((x) => x.id !== m.id);
          guardar(); toast('Unificado', 'ok'); pila.pop(); reemplazar('mp-edit', { id: dest.id });
        });
      };
    } };
};

/* ----- Bases ----- */
V.bases = () => ({ titulo: 'Bases', html: `
  <p class="hint">Precargadas del ${esc(S.fuente)}. Cambiar una receta crea una versión nueva; la anterior queda como histórica.</p>
  <button class="btn ghost wide" data-go="bases-validadas">Cargar bases validadas (Desarrollo de helados)</button>
  <div class="list">${basesActivas().map((b) => { const e = ESTADO_BASE[b.estado] || { txt: b.estado, cls: '' }; return `<button class="li" data-go="base-ver" data-id="${b.id}" data-ver="${b.version}"><span><small class="mut mono">${b.id}</small> ${esc(b.nombre.replace(/^Base /, ''))}${b.version > 1 ? `<small class="mut"> · v${b.version}</small>` : ''}</span><span class="pill ${e.cls}">${e.txt}</span></button>`; }).join('')}</div>` });

V['base-ver'] = (st) => {
  const b = baseVersion(st.id, st.ver) || baseActiva(st.id);
  const e = ESTADO_BASE[b.estado] || { txt: b.estado, cls: '' };
  const tot = b.ingredientes.filter((i) => i.sumaTotal && i.unidad === 'g').reduce((a, i) => a + i.cant, 0);
  const versiones = S.bases.filter((x) => x.id === b.id).sort((a, c) => c.version - a.version);
  return { titulo: b.nombre, html: `
    <div class="card">
      <div class="row-between"><span class="mono mut">${b.id} · versión ${b.version}${b.activa ? '' : ' (histórica)'}</span><span class="pill ${e.cls}">${e.txt}</span></div>
      <p class="mut">${esc(b.uso || '')}</p>
      ${b.validada ? `<p class="note ok">Validada el ${esc(fFecha(b.validada.fecha))} en ${esc(b.validada.origen || 'Desarrollo de helados')}${b.validada.sinCambios ? ', sin cambios' : ''}.${b.validada.notas ? ' ' + esc(b.validada.notas) : ''}</p>` : ''}
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Ingrediente</th><th class="n">Cantidad</th></tr></thead><tbody>
      ${b.ingredientes.map((i) => `<tr><td>${esc(mpNombre(i.mp))}${i.nombreOriginal && i.nombreOriginal !== mpNombre(i.mp) ? `<small class="mut"> (en receta: ${esc(i.nombreOriginal)})</small>` : ''}${!i.sumaTotal ? '<small class="mut"> · no suma al total</small>' : ''}${i.nota ? `<small class="mut"> · ${esc(i.nota)}</small>` : ''}</td><td class="n">${fNum(i.cant, i.cant % 1 ? 1 : 0)} ${esc(i.unidad)}${i.unidad === 'g' ? equivHuevo(i.mp, i.cant) : ''}</td></tr>`).join('')}
      </tbody><tfoot><tr><td>Suma</td><td class="n">${fNum(tot)} g</td></tr><tr><td>Rendimiento declarado</td><td class="n">${b.rendimiento ? fNum(b.rendimiento) + ' g' : '<span class="warn-t">sin dato</span>'}</td></tr></tfoot></table></div>
      ${b.activa && usoHuevosN(b.id) ? `<p class="note ok">Huevos usados por tanda, promedio: <b>${usoHuevosTxt(b.id)}</b>. Sale de ${usoHuevosN(b.id)} ${usoHuevosN(b.id) === 1 ? 'base confirmada' : 'bases confirmadas'}.</p>` : ''}
      ${b.rendimiento && b.rendimiento !== tot ? `<p class="note warn">Diferencia de ${fG(b.rendimiento - tot)} entre lo declarado y la suma. Se conservan ambos valores como histórico.</p>` : ''}
      ${(b.pendientes || []).length ? `<p class="note crit">${b.pendientes.map(esc).join('<br>')}</p>` : ''}
      ${(b.extrasSugeridos || []).length ? `<p class="note">Va al helado terminado, no a la base: ${b.extrasSugeridos.map((x) => esc(mpNombre(x.mp)) + ' ' + x.cant + ' ' + x.unidad).join(', ')}.</p>` : ''}
      ${b.obs ? `<details><summary>Observaciones originales</summary><p class="mut">${esc(b.obs)}</p>${b.notas ? `<p class="mut">${esc(b.notas)}</p>` : ''}</details>` : ''}
    </div>
    ${b.activa ? `<div class="row-btns"><button class="btn primary" data-go="producir" data-tab="base" data-base="${b.id}">Producir esta base</button><button class="btn ghost" data-go="base-edit" data-id="${b.id}">Nueva versión</button></div>` : ''}
    ${versiones.length > 1 ? `<h2 class="sec">Versiones</h2><div class="list">${versiones.map((x) => `<button class="li" data-go="base-ver" data-id="${x.id}" data-ver="${x.version}"><span>Versión ${x.version}${x.motivo ? ` · ${esc(x.motivo)}` : ''}</span><span class="mut">${x.activa ? 'activa' : 'histórica'} · ${fFecha(x.creadaEn)}</span></button>`).join('')}</div>` : ''}` };
};
V['base-edit'] = (st) => {
  const b = baseActiva(st.id);
  const filas = st.filas || b.ingredientes.map((i) => ({ ...i }));
  const opts = (sel) => [...S.mps].sort((a, c) => a.nombre.localeCompare(c.nombre)).map((m) => `<option value="${m.id}" ${m.id === sel ? 'selected' : ''}>${esc(m.nombre)}</option>`).join('');
  return { titulo: 'Nueva versión', html: `
    <p class="hint">${esc(b.nombre)}: la versión ${b.version} queda guardada como histórica. Escalados nuevos: redondeá a 5 g.</p>
    <form id="f-be" class="form">
      ${filas.map((i, k) => `<div class="ing-row"><select aria-label="Ingrediente ${k + 1}" data-k="${k}" data-f="mp">${opts(i.mp)}</select><input aria-label="Cantidad ${k + 1}" data-k="${k}" data-f="cant" inputmode="decimal" value="${i.cant ?? ''}"><span class="mut">${esc(i.unidad || 'g')}</span><button type="button" class="x" data-del="${k}" aria-label="Quitar ingrediente">×</button></div>`).join('')}
      <button type="button" class="btn ghost" id="add">Agregar ingrediente</button>
      <label for="be-r">Rendimiento declarado (g)</label><input id="be-r" inputmode="decimal" value="${b.rendimiento ?? ''}" placeholder="vacío si no hay dato">
      <label for="be-e">Estado</label><select id="be-e">${Object.entries(ESTADO_BASE).map(([k, v]) => `<option value="${k}" ${b.estado === k ? 'selected' : ''}>${v.txt}</option>`).join('')}</select>
      <label for="be-m">Motivo del cambio</label><input id="be-m" required autocomplete="off" placeholder="ej.: más cremosa, menos azúcar">
      <button class="btn primary wide" type="submit">Guardar versión ${b.version + 1}</button>
    </form>`,
    after() {
      const leerFilas = () => filas.map((f, k) => ({ ...f, mp: $(`[data-k="${k}"][data-f="mp"]`).value, cant: numIn($(`[data-k="${k}"][data-f="cant"]`).value) }));
      $('#add').onclick = () => { const f = leerFilas(); f.push({ mp: S.mps[0].id, cant: 0, unidad: 'g', sumaTotal: true }); reemplazar('base-edit', { id: st.id, filas: f }); };
      document.querySelectorAll('[data-del]').forEach((x) => (x.onclick = () => { const f = leerFilas(); f.splice(+x.dataset.del, 1); reemplazar('base-edit', { id: st.id, filas: f }); }));
      $('#f-be').onsubmit = (e) => {
        e.preventDefault();
        const ings = leerFilas().filter((f) => f.cant > 0).map((f) => { const m = mpPor(f.mp); return { ...f, unidad: f.unidad || m.unidad, nombreOriginal: f.mp === (b.ingredientes.find((o) => o.mp === f.mp) || {}).mp ? f.nombreOriginal : m.nombre, sumaTotal: f.sumaTotal !== false }; });
        const r = $('#be-r').value.trim();
        const nueva = { ...JSON.parse(JSON.stringify(b)), version: b.version + 1, ingredientes: ings, rendimiento: r ? numIn(r) : null, suma: ings.filter((i) => i.sumaTotal && i.unidad === 'g').reduce((a, i) => a + i.cant, 0), estado: $('#be-e').value, uso: '', motivo: $('#be-m').value.trim(), origen: 'Editada en la app', activa: true, creadaEn: new Date().toISOString() };
        b.activa = false;
        S.bases.push(nueva); guardar(); toast(`Versión ${nueva.version} guardada`, 'ok'); pila.pop(); reemplazar('base-ver', { id: b.id, ver: nueva.version });
      };
    } };
};

/* ----- Bases validadas desde el proyecto "Desarrollo de helados" (4/12/2026) -----
   Archivo fatto-bases-validadas-AAAA-MM-DD.json. Se elige con el selector del celular/PC (incluye Google Drive),
   se muestra qué cambia y cada base elegida entra como versión nueva; la anterior queda histórica. */
let VAL = null;
const sinPar = (t) => norm(String(t).replace(/\s*\([^)]*\)\s*/g, ' ').trim());
const mpPorNombre = (n) => S.mps.find((m) => [m.nombre, ...(m.alias || [])].some((x) => norm(x) === norm(n))) || S.mps.find((m) => [m.nombre, ...(m.alias || [])].some((x) => sinPar(x) === sinPar(n)));
function analizarValidadas(d) {
  const out = [];
  for (const b of d.bases || []) {
    const err = [], av = [];
    const id = String(b.id || '').trim().toUpperCase();
    if (!/^BAS-\d{3}$/.test(id)) { out.push({ b, id: id || '?', err: ['Falta el código BAS-0NN'], av }); continue; }
    const act = baseActiva(id);
    if (out.some((o) => o.id === id)) err.push(`${id} aparece dos veces en el archivo: se toma solo la primera`);
    if (!act && !b.nombre) err.push('Base nueva sin nombre');
    const ings = (b.ingredientes || []).map((i) => {
      const m = (i.mp && mpPor(i.mp)) || (i.nombre && mpPorNombre(i.nombre)) || (i.mp && mpPorNombre(i.mp));
      if (!m) { err.push(`No encuentro la materia prima "${i.nombre || i.mp}"`); return null; }
      const cant = Number(String(i.cant ?? i.cantidad ?? '').replace(',', '.'));
      if (!(cant > 0)) { err.push(`Cantidad inválida en ${m.nombre}`); return null; }
      const unidad = i.unidad || m.unidad;
      if (unidad === 'g' && cant % 5) av.push(`${m.nombre}: ${fNum(cant, cant % 1 ? 1 : 0)} g no es múltiplo de 5`);
      return { mp: m.id, nombreOriginal: i.nombre || m.nombre, cant, unidad, sumaTotal: i.sumaTotal !== false, ...(i.nota ? { nota: i.nota } : {}) };
    }).filter(Boolean);
    if (!ings.length) err.push('Sin ingredientes');
    const suma = ings.filter((i) => i.sumaTotal && i.unidad === 'g').reduce((a, i) => a + i.cant, 0);
    const traeRend = b.rendimiento != null && b.rendimiento !== '';
    const cambios = [];
    if (act) {
      const ant = {}, nue = {};
      for (const i of act.ingredientes) ant[i.mp] = (ant[i.mp] || 0) + i.cant;
      for (const i of ings) nue[i.mp] = (nue[i.mp] || 0) + i.cant;
      for (const mp of new Set([...Object.keys(ant), ...Object.keys(nue)])) if ((ant[mp] || 0) !== (nue[mp] || 0)) cambios.push({ mp, antes: ant[mp] || 0, ahora: nue[mp] || 0 });
    }
    /* Sin rendimiento en el archivo: si la receta no cambió se mantiene el actual; si cambió, queda sin rendimiento (no se arrastra el de otra receta) y se usa la suma */
    const rend = traeRend ? Number(b.rendimiento) : act && !cambios.length ? act.rendimiento ?? null : null;
    if (!traeRend && act?.rendimiento) av.push(cambios.length ? `El archivo no trae rendimiento medido y la receta cambió: queda sin rendimiento declarado (antes ${fNum(act.rendimiento)} g). Hasta que lo midas, la app usa la suma: ${fNum(suma)} g` : `El archivo no trae rendimiento: se mantiene el actual (${fNum(act.rendimiento)} g)`);
    if (rend && Math.abs(rend - suma) > 0.5) av.push(`Rendimiento declarado ${fNum(rend)} g y suma de ingredientes ${fNum(suma)} g`);
    if (act && (act.rendimiento ?? null) !== rend) cambios.push({ rend: true, antes: act.rendimiento, ahora: rend });
    const igual = act && !cambios.length;
    out.push({ b, id, act, ings, suma, rend, err, av, cambios, igual, nueva: !act });
  }
  return out;
}
V['bases-validadas'] = () => {
  const lista = VAL ? analizarValidadas(VAL.d) : null;
  const fila = (x, k) => {
    const nom = x.act ? x.act.nombre : x.b.nombre || x.id;
    const ok = !x.err.length;
    return `<div class="card"><label class="check" style="margin:0"><input type="checkbox" class="bv-c" data-k="${k}" ${ok ? 'checked' : 'disabled'}> <b>${esc(x.id)} ${esc(nom)}</b>${x.act ? (x.igual ? ` <small class="mut">v${x.act.version}</small> <span class="pill ok">sin cambios</span>` : ` <small class="mut">v${x.act.version} → v${x.act.version + 1}</small>`) : ' <span class="pill ok">nueva</span>'}</label>
      ${x.err.length ? `<p class="note crit">${x.err.map(esc).join('<br>')}<br>No se puede cargar: corregilo en el archivo.</p>` : ''}
      ${x.igual ? `<p class="hint">Igual a la versión activa: no se crea versión nueva, solo se marca la v${x.act.version} como validada${x.act.validada ? ` (ya estaba validada el ${esc(fFecha(x.act.validada.fecha))})` : ''}.</p>` : ''}
      ${x.cambios?.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Cambia</th><th class="n">Antes</th><th class="n">Ahora</th></tr></thead><tbody>${x.cambios.map((c) => c.rend ? `<tr><td>Rendimiento</td><td class="n">${c.antes ? fNum(c.antes) + ' g' : 'sin dato'}</td><td class="n"><b>${c.ahora ? fNum(c.ahora) + ' g' : 'sin dato'}</b></td></tr>` : `<tr><td>${esc(mpNombre(c.mp))}</td><td class="n">${c.antes ? fNum(c.antes, c.antes % 1 ? 1 : 0) : '—'}</td><td class="n"><b>${c.ahora ? fNum(c.ahora, c.ahora % 1 ? 1 : 0) : 'se quita'}</b></td></tr>`).join('')}</tbody></table></div>` : ''}
      ${x.nueva && !x.err.length ? `<p class="hint">${x.ings.map((i) => esc(mpNombre(i.mp)) + ' ' + fNum(i.cant, i.cant % 1 ? 1 : 0) + ' ' + i.unidad).join(' · ')}</p>` : ''}
      ${!x.err.length && !x.igual ? `<p class="hint">Suma ${fNum(x.suma)} g${x.rend ? ' · rendimiento ' + fNum(x.rend) + ' g' : ''}${x.b.motivo ? ' · ' + esc(x.b.motivo) : ''}</p>` : ''}
      ${(() => { const av = x.igual ? x.av.filter((t) => !t.startsWith('El archivo no trae rendimiento')) : x.av; return av.length ? `<p class="note warn">${av.map(esc).join('<br>')}</p>` : ''; })()}</div>`;
  };
  return { titulo: 'Bases validadas', html: `
    <p class="hint">Cargá el archivo <b>fatto-bases-validadas-….json</b> que prepara el proyecto "Desarrollo de helados". En el celular, el selector te deja elegirlo directo de Google Drive. Ves qué cambia y cada base que marques entra como <b>versión nueva</b>; la anterior queda como histórica.</p>
    <div class="form"><label for="bv-f">Archivo de bases validadas</label><input type="file" id="bv-f" accept=".json,application/json"></div>
    ${VAL ? `<p class="mut">${esc(VAL.nombre)}${VAL.d.fecha ? ' · del ' + esc(fFecha(VAL.d.fecha)) : ''}${VAL.d.origen ? ' · ' + esc(VAL.d.origen) : ''}</p>${lista.length ? lista.map(fila).join('') : '<p class="note warn">El archivo no trae bases.</p>'}
      ${lista.some((x) => !x.err.length) ? '<button class="btn primary wide" id="bv-ok">Cargar las marcadas</button>' : ''}` : ''}`,
    after() {
      $('#bv-f').onchange = (e) => { const f = e.target.files[0]; if (!f) return; const r = new FileReader(); r.onload = () => { let d; try { d = JSON.parse(r.result); } catch (er) { toast('El archivo no es válido', 'err'); return; } if (!Array.isArray(d?.bases)) { toast('El archivo no trae "bases"', 'err'); return; } VAL = { d, nombre: f.name }; render(); }; r.readAsText(f); };
      const ok = $('#bv-ok'); if (ok) ok.onclick = () => {
        const marc = [...document.querySelectorAll('.bv-c:checked')].map((c) => lista[+c.dataset.k]); if (!marc.length) { toast('No marcaste ninguna', 'err'); return; }
        const nuevas = marc.filter((x) => !x.igual), iguales = marc.filter((x) => x.igual);
        confirmar('Cargar bases validadas', `${nuevas.length ? `Versión nueva de: ${nuevas.map((x) => esc(x.id)).join(', ')} (las actuales quedan como históricas). ` : ''}${iguales.length ? `Se marcan como validadas, sin cambiar la receta: ${iguales.map((x) => esc(x.id)).join(', ')}. ` : ''}No toca stock, compras ni ventas.`, 'Cargar', () => {
          const ahora = new Date().toISOString();
          for (const x of iguales) { const a = x.act; a.historialEstado = [...(a.historialEstado || []), { estado: a.estado, validada: a.validada || null, hasta: ahora }]; a.estado = 'validada'; a.validada = { fecha: VAL.d.fecha || hoy(), archivo: VAL.nombre, origen: VAL.d.origen || 'Desarrollo de helados', sinCambios: true, ...(x.b.notas ? { notas: x.b.notas } : {}) }; }
          for (const x of nuevas) {
            const base = x.act ? JSON.parse(JSON.stringify(x.act)) : { id: x.id, nombre: x.b.nombre, categoria: x.b.categoria || '', extrasSugeridos: [], pendientes: [] };
            if (x.act) x.act.activa = false;
            S.bases.push({ ...base, nombre: x.b.nombre || base.nombre, version: x.act ? x.act.version + 1 : 1, ingredientes: x.ings, suma: x.suma, rendimiento: x.rend, estado: x.err.length ? 'incompleta' : x.av.length ? 'con aviso' : 'validada', uso: '', obs: x.b.notas || '', notas: '', motivo: x.b.motivo || 'Validada en Desarrollo de helados', origen: `Desarrollo de helados · ${VAL.nombre}${VAL.d.fecha ? ' (' + VAL.d.fecha + ')' : ''}`, validada: { fecha: VAL.d.fecha || hoy(), archivo: VAL.nombre }, activa: true, creadaEn: ahora });
          }
          guardar(); VAL = null; toast(`Listo: ${nuevas.length} ${nuevas.length === 1 ? 'versión nueva' : 'versiones nuevas'}, ${iguales.length} ${iguales.length === 1 ? 'validada' : 'validadas'} sin cambios`, 'ok'); pila.pop(); reemplazar('bases');
        });
      };
    } };
};

/* ----- Helados terminados ----- */
V.helados = () => {
  const hs = S.helados.filter((h) => h.activa !== false);
  const fuera = S.helados.filter((h) => h.activa === false).sort((a, b) => a.nombre.localeCompare(b.nombre));
  return { titulo: 'Helados terminados', html: `
    <button class="btn primary wide" data-go="helado-edit">Cargar helado</button>
    <p class="hint">Cada helado usa una base entera más sus ingredientes extra. El peso por envase es provisorio hasta tener el promedio de pesajes de diciembre.</p>
    ${hs.length ? `<div class="list">${hs.map((h) => { const b = baseActiva(h.base); return `<button class="li" data-go="helado-edit" data-id="${h.id}"><span>${esc(h.nombre)}<small class="mut"> · ${esc(b ? b.nombre : 'sin base')}${h.extras.length ? ' + ' + h.extras.length + ' extra' + (h.extras.length > 1 ? 's' : '') : ''}</small></span><span class="mut">${ENVASES.map((e) => { const p = pesoEnvase(h, e.id); return `${fNum(p.g)}${p.prov ? '*' : ''}`; }).join(' / ')} g</span></button>`; }).join('')}</div><p class="foot">* peso provisorio (pote / balde / potecito)</p>` : '<div class="empty"><p>Todavía no cargaste helados. Empezá por el que más vendés.</p></div>'}
    ${fuera.length ? `<p class="lbl">Fuera de circulación</p><div class="list">${fuera.map((h) => `<button class="li" data-go="helado-edit" data-id="${h.id}"><span>${esc(h.nombre)}</span><span class="mut">no se produce</span></button>`).join('')}</div><p class="foot">Su historial de ventas se conserva. Entrá al sabor para volver a ponerlo en circulación.</p>` : ''}` };
};
V['helado-edit'] = (st) => {
  const h = st.id ? heladoPor(st.id) : null;
  const d = st.d || (h ? JSON.parse(JSON.stringify(h)) : { nombre: '', base: st.base || '', extras: [], pesos: { pote: 500, balde: 3000, potecito: 180 }, nota: '' });
  const bopts = basesActivas().map((b) => `<option value="${b.id}" ${d.base === b.id ? 'selected' : ''}>${b.id} · ${esc(b.nombre)}${b.estado === 'incompleta' ? ' (incompleta)' : ''}</option>`).join('');
  const mopts = (sel) => [...S.mps].sort((a, c) => a.nombre.localeCompare(c.nombre)).map((m) => `<option value="${m.id}" ${m.id === sel ? 'selected' : ''}>${esc(m.nombre)}</option>`).join('');
  /* Ajuste de la fórmula con lo real (pedido del usuario 8/12/2026): peso neto promedio por envase (pesadas) y rinde real por tanda.
     Se guarda como versión nueva del helado; la anterior queda en el historial. */
  const aj = h && !st.d ? ENVASES.map((e) => { const pp = pesoPromedio(h.id, e.id), rr = rindeReal(h.id, e.id);
    const pN = pp?.n ? Math.round(pp.g / 5) * 5 : null, rN = rr ? Math.round(rr.porTanda * 10) / 10 : null;
    const pA = h.pesos?.[e.id] ?? e.gProv, rA = h.rinde?.[e.id] || null;
    return { e, pp, rr, pN: pN && Math.abs(pN - pA) >= 5 ? pN : null, rN: rN && rN !== rA ? rN : null, pA, rA }; }).filter((x) => x.pN || x.rN) : [];
  const ajHtml = aj.length ? `<div class="card"><p class="lbl" style="margin-top:0">Ajustar la fórmula con lo real</p>
    <div class="list">${aj.map((x) => `<div class="li static"><span><b>${x.e.nombre}</b>${x.pN ? `<br>Peso por envase: ${fNum(x.pA)} g → <b>${fNum(x.pN)} g</b> <small class="mut">(promedio de ${x.pp.n} ${x.pp.n === 1 ? 'envase pesado' : 'envases pesados'}${x.pp.n < 6 ? ', todavía pocas' : ''})</small>` : ''}${x.rN ? `<br>Rinde por tanda: ${x.rA ? fNum(x.rA, x.rA % 1 ? 1 : 0) : '—'} → <b>${fNum(x.rN, x.rN % 1 ? 1 : 0)}</b> <small class="mut">(${x.rr.producciones} ${x.rr.producciones === 1 ? 'producción' : 'producciones'})</small>` : ''}</span></div>`).join('')}</div>
    <p class="hint">Con el peso real, el helado que va en los potes cuenta como producto y no como merma de base. El costo por envase sale del rinde por tanda: si rinde menos envases, cada uno cuesta más (es el costo real). Se guarda como versión nueva; la anterior queda en el historial.</p>
    <button type="button" class="btn primary wide" id="aj-ok">Guardar como versión nueva</button></div>` : '';
  return { titulo: h ? h.nombre : 'Nuevo helado', html: `${ajHtml}
    <form id="f-h" class="form">
      <label for="h-n">Sabor</label><input id="h-n" value="${esc(d.nombre)}" required autocomplete="off" placeholder="ej.: Pistacho">
      <label for="h-b">Base</label><select id="h-b" required><option value="">Elegí…</option>${bopts}</select>
      <p class="hint" id="h-sug"></p>
      <fieldset><legend>Ingredientes extra por tanda</legend>
      ${d.extras.map((x, k) => `<div class="ing-row"><select aria-label="Extra ${k + 1}" data-k="${k}" data-f="mp">${mopts(x.mp)}</select><input aria-label="Gramos extra ${k + 1}" data-k="${k}" data-f="cant" inputmode="decimal" value="${x.cant ?? ''}"><span class="mut">g</span><button type="button" class="x" data-del="${k}" aria-label="Quitar extra">×</button></div>`).join('') || '<p class="mut">Sin extras.</p>'}
      <button type="button" class="btn ghost" id="add">Agregar extra</button></fieldset>
      <fieldset><legend>Rinde por tanda de base</legend>
      <div class="three">${ENVASES.map((e) => `<div><label for="h-r-${e.id}">${e.corto}</label><input id="h-r-${e.id}" inputmode="numeric" value="${d.rinde?.[e.id] ? fNum(d.rinde[e.id], d.rinde[e.id] % 1 ? 1 : 0) : ''}" placeholder="—"></div>`).join('')}</div>
      <label for="h-vt">Vueltas de máquina por tanda</label><input id="h-vt" inputmode="numeric" value="${d.vueltasPorTanda || ''}" placeholder="ej.: 3">
      <p class="hint">Cuántos envases salen de una tanda de base (valor de la fórmula, provisorio). Sirve para comparar con lo que sale de verdad y seguir la merma.</p>
      ${h ? (() => { const rr = ENVASES.map((e) => ({ e, r: rindeReal(h.id, e.id) })).filter((x) => x.r); return rr.length ? `<div class="note ok"><b>Rinde real registrado</b><br>${rr.map(({ e, r }) => `${e.corto}: <b>${fNum(r.porTanda, 1)}</b> por tanda <small class="mut">(promedio de ${r.producciones} ${r.producciones === 1 ? 'producción' : 'producciones'}, ${fNum(r.tandas, r.tandas % 1 ? 1 : 0)} tandas; fórmula: ${d.rinde?.[e.id] ? fNum(d.rinde[e.id], 1) : '—'})</small> <button type="button" class="linkbtn rr-usar" data-e="${e.id}" data-v="${Math.round(r.porTanda * 10) / 10}">usar este valor</button>`).join('<br>')}<br><small class="mut">Cuenta solo producciones de un sabor y un tipo de envase con la base vinculada. Guardá el helado para que quede.</small></div>` : '<p class="hint">Todavía no hay producciones registradas para calcular el rinde real.</p>'; })() : ''}</fieldset>
      <fieldset><legend>Peso de helado por envase</legend>
      <div class="three">${ENVASES.map((e) => `<div><label for="h-p-${e.id}">${e.nombre} (g)</label><input id="h-p-${e.id}" inputmode="decimal" value="${d.pesos?.[e.id] ?? e.gProv}"></div>`).join('')}</div>
      <p class="hint">Se reemplaza por el promedio real (sin el envase) cuando pesás envases llenos.${h ? ' ' + ENVASES.map((e) => { const p = pesoPromedio(h.id, e.id); return p?.n ? `${e.nombre}: promedio neto ${fNum(p.g)} g (${p.n} envases)` : p?.faltaTara ? `${e.nombre}: hay pesadas de llenos, falta pesar envases vacíos` : ''; }).filter(Boolean).join(' · ') : ''}</p></fieldset>
      ${d.temporada ? `<p class="note">De temporada: se hace de ${MESES[d.temporada.desde - 1].toLowerCase()} a ${MESES[d.temporada.hasta - 1].toLowerCase()}${d.temporada.motivo ? ' (' + esc(d.temporada.motivo) + ')' : ''}. La planificación lo va a sugerir solo en esos meses.</p>` : ''}
      <label for="h-nota">Nota</label><input id="h-nota" value="${esc(d.nota || '')}" autocomplete="off">
      <button class="btn primary wide" type="submit">Guardar helado</button>
    </form>
    ${h && h.activa === false ? '<p class="note warn"><b>Fuera de circulación.</b> No aparece para producir, vender ni en el stock. Su historial de ventas se conserva.</p><button class="btn ghost wide" id="alta">Volver a ponerlo en circulación</button>' : h ? '<button class="btn ghost danger-t wide" id="baja">Sacar de circulación</button>' : ''}`,
    after() {
      const ajb = $('#aj-ok'); if (ajb) ajb.onclick = () => confirmar('Ajustar la fórmula', `Se crea la versión ${(h.version || 1) + 1} de ${esc(h.nombre)} con ${aj.map((x) => [x.pN ? `${x.e.nombre.toLowerCase()} ${fNum(x.pN)} g` : '', x.rN ? `rinde ${fNum(x.rN, x.rN % 1 ? 1 : 0)} ${x.e.corto.toLowerCase()} por tanda` : ''].filter(Boolean).join(', ')).join('; ')}. Cambian los costos por envase y los kilos de los próximos cálculos.`, 'Guardar versión', () => {
        h.historial = [...(h.historial || []), { ...JSON.parse(JSON.stringify(h)), historial: undefined, hasta: new Date().toISOString() }];
        h.pesos = { ...(h.pesos || {}) }; h.rinde = { ...(h.rinde || {}) };
        for (const x of aj) { if (x.pN) h.pesos[x.e.id] = x.pN; if (x.rN) h.rinde[x.e.id] = x.rN; }
        h.version = (h.version || 1) + 1; h.motivo = 'Ajuste con peso real y rinde real (pesadas y producciones registradas)'; h.ajusteReal = hoy();
        guardar(); toast(`Versión ${h.version} guardada`, 'ok'); render(); });
      document.querySelectorAll('.rr-usar').forEach((b) => { b.onclick = () => { $('#h-r-' + b.dataset.e).value = String(b.dataset.v).replace('.', ','); toast('Valor cargado. Tocá Guardar helado para que quede.'); }; });
      const leer = () => ({ ...d, nombre: $('#h-n').value, base: $('#h-b').value, nota: $('#h-nota').value, extras: d.extras.map((x, k) => ({ mp: $(`[data-k="${k}"][data-f="mp"]`).value, cant: numIn($(`[data-k="${k}"][data-f="cant"]`).value) })), pesos: Object.fromEntries(ENVASES.map((e) => [e.id, numIn($('#h-p-' + e.id).value) || e.gProv])), vueltasPorTanda: Math.round(numIn($('#h-vt').value)) || 0, rinde: Object.fromEntries(ENVASES.map((e) => [e.id, numIn($('#h-r-' + e.id).value) || 0]).filter(([, v]) => v > 0)) });
      const sug = () => { const b = baseActiva($('#h-b').value); const x = b?.extrasSugeridos || []; $('#h-sug').innerHTML = x.length ? `La receta de esta base indica para el helado: ${x.map((e) => esc(mpNombre(e.mp)) + ' ' + e.cant + ' g').join(', ')}. <button type="button" class="linkbtn" id="usar-sug">Agregar como extra</button>` : ''; const u = $('#usar-sug'); if (u) u.onclick = () => { const n = leer(); x.forEach((e) => { if (!n.extras.some((y) => y.mp === e.mp)) n.extras.push({ mp: e.mp, cant: e.cant }); }); reemplazar('helado-edit', { id: st.id, d: n }); }; };
      $('#h-b').onchange = sug; sug();
      $('#add').onclick = () => { const n = leer(); n.extras.push({ mp: S.mps[0].id, cant: 0 }); reemplazar('helado-edit', { id: st.id, d: n }); };
      document.querySelectorAll('[data-del]').forEach((x) => (x.onclick = () => { const n = leer(); n.extras.splice(+x.dataset.del, 1); reemplazar('helado-edit', { id: st.id, d: n }); }));
      $('#f-h').onsubmit = (e) => {
        e.preventDefault();
        const n = leer(); n.extras = n.extras.filter((x) => x.cant > 0); n.nombre = n.nombre.trim();
        if (!n.nombre || !n.base) { toast('Completá sabor y base', 'err'); return; }
        if (h) { h.historial = [...(h.historial || []), { ...JSON.parse(JSON.stringify(h)), historial: undefined, hasta: new Date().toISOString() }]; Object.assign(h, n, { version: (h.version || 1) + 1 }); }
        else S.helados.push({ id: uid('he'), version: 1, activa: true, creado: new Date().toISOString(), ...n });
        guardar(); toast('Helado guardado', 'ok'); atras();
      };
      if (h && $('#baja')) $('#baja').onclick = () => confirmar('Sacar de circulación', `"${esc(h.nombre)}" deja de aparecer para producir, vender y en el stock. Su historial se conserva y lo podés volver a poner en circulación cuando quieras.`, 'Sacar de circulación', () => { h.activa = false; h.fueraDesde = hoy(); guardar(); atras(); }, true);
      if (h && $('#alta')) $('#alta').onclick = () => { h.activa = true; delete h.fueraDesde; guardar(); toast(`"${h.nombre}" vuelve a estar en circulación`, 'ok'); render(); };
    } };
};

/* ----- Producir ----- */
function lineasBase(b, mult) {
  return b.ingredientes.map((i) => {
    const exacto = i.cant * mult;
    const g = mult === 1 ? i.cant : i.unidad === 'g' ? r5(exacto) : Math.round(exacto * 10) / 10;
    return { mp: i.mp, nombreOriginal: i.nombreOriginal, g, unidad: i.unidad, chico: i.unidad === 'g' && g < 5, nota: i.nota };
  });
}
/* Huevos: la receta sigue en gramos (huevo entero y yema), el stock en unidades. Se convierte con el promedio del pesaje. */
const HUEVOS_ID = 'mp-huevos';
/* Huevos usados de verdad (pedido del usuario 21/12/2026): la receta manda en gramos, pero la cantidad de huevos que hacen falta para llegar a ese peso
   varía. Al cargar la base se confirma cuántos se usaron; eso se descuenta del stock y define el costo. Los gramos de la tanda no cambian. */
const txtHuevos = (e, y) => [e ? `${fNum(e)} ${e === 1 ? 'entero' : 'enteros'}` : '', y ? `${fNum(y)} ${y === 1 ? 'yema' : 'yemas'}` : ''].filter(Boolean).join(' + ') || '0';
const lineaHuevos = (p) => (p.consumos || []).find((c) => c.mp === HUEVOS_ID && c.huevos);
/* Promedio y desvío estándar de huevos por tanda de una base, solo con las cantidades confirmadas y llevado a los gramos de la receta activa */
function usoHuevos(bid) {
  const b = baseActiva(bid), out = {}; if (!b) return out;
  const ps = prodsValidas().filter((p) => p.tipo === 'base' && p.base === bid && lineaHuevos(p)?.huevos.confirmado);
  for (const [k, h] of Object.entries(HUEVOS)) {
    const G = b.ingredientes.filter((i) => i.mp === h.mp && i.unidad === 'g').reduce((a, i) => a + i.cant, 0); if (!(G > 0)) continue;
    const xs = ps.map((p) => ({ g: p.consumos.filter((c) => c.mp === h.mp).reduce((a, c) => a + c.g, 0), n: lineaHuevos(p).huevos[k === 'entero' ? 'enteros' : 'yemas'] || 0 })).filter((x) => x.g > 0);
    if (!xs.length) continue;
    const porG = xs.reduce((a, x) => a + x.n, 0) / xs.reduce((a, x) => a + x.g, 0), vs = xs.map((x) => (x.n / x.g) * G), m = vs.reduce((a, v) => a + v, 0) / vs.length;
    out[k] = { n: xs.length, porG, prom: porG * G, desv: vs.length > 1 ? Math.sqrt(vs.reduce((a, v) => a + (v - m) ** 2, 0) / (vs.length - 1)) : null };
  }
  return out;
}
const usoHuevosTxt = (bid) => { const u = usoHuevos(bid); return Object.entries(HUEVOS).filter(([k]) => u[k]).map(([k, h]) => `${fNum(u[k].prom, 1)} ${k === 'entero' ? 'enteros' : h.plural}${u[k].desv != null ? ` (desvío ± ${fNum(u[k].desv, 1)})` : ''}`).join(' + '); };
const usoHuevosN = (bid) => Math.max(0, ...Object.values(usoHuevos(bid)).map((x) => x.n));
/* Con base: usa el promedio confirmado de esa base; si todavía no hay, los gramos divididos por el promedio del pesaje */
function huevosDeLineas(lineas, bid) {
  const u = bid ? usoHuevos(bid) : {};
  let e = 0, y = 0;
  for (const l of lineas) { if (l.unidad !== 'g') continue; if (l.mp === HUEVOS.entero.mp) e += l.g; if (l.mp === HUEVOS.yema.mp) y += l.g; }
  const ne = e > 0 ? Math.max(1, Math.round(u.entero ? e * u.entero.porG : e / promHuevo('entero').g)) : 0, ny = y > 0 ? Math.max(1, Math.round(u.yema ? y * u.yema.porG : y / promHuevo('yema').g)) : 0;
  return { ne, ny, total: ne + ny };
}
function lineasConLotes(lineas, overrides, bid, usados) {
  const usado = consumosPorCompra();
  const llevaHuevo = lineas.some((l) => l.unidad === 'g' && l.g > 0 && (l.mp === HUEVOS.entero.mp || l.mp === HUEVOS.yema.mp));
  const hv = !mpPor(HUEVOS_ID)?.controlStock || !llevaHuevo ? { total: 0 } : usados ? { ne: usados.enteros, ny: usados.yemas, total: usados.enteros + usados.yemas } : huevosDeLineas(lineas, bid);
  if (hv.total) lineas = [...lineas, { mp: HUEVOS_ID, g: hv.total, unidad: 'unidad', huevos: { enteros: hv.ne, yemas: hv.ny, gEntero: promHuevo('entero').g, gYema: promHuevo('yema').g, ...(usados ? { confirmado: true } : {}) } }];
  return lineas.map((l, k) => {
    const m = mpPor(l.mp);
    if (!m?.controlStock) return { ...l, lotes: [], sinLote: 0, sinControl: true };
    if (m.unidad !== l.unidad) return { ...l, lotes: [], sinLote: 0, sinControl: true, otraUnidad: true };
    const ov = overrides[k];
    if (ov) { const c = S.compras.find((x) => x.id === ov); usado[ov] = (usado[ov] || 0) + l.g; return { ...l, lotes: [{ compra: ov, g: l.g }], sinLote: 0, manual: true, marca: c?.marca }; }
    const a = asignarFIFO(l.mp, l.g, usado);
    return { ...l, ...a };
  });
}
const marcaDe = (compraId) => { const c = S.compras.find((x) => x.id === compraId); return c ? `${c.inicial ? 'stock inicial' : c.marca || 'sin marca'} (${fFecha(c.fecha)})` : ''; };

V.producir = (st) => {
  const tab = st.tab || 'base';
  const seg = `<div class="form"><label for="pr-tipo">¿Qué producís?</label><select id="pr-tipo" class="pr-tipo">${[['base', 'Base'], ['helado', 'Helado'], ['exprimido', 'Fruta preparada (jugo o banana)']].map(([k, t]) => `<option value="${k}" ${tab === k ? 'selected' : ''}>${t}</option>`).join('')}</select></div>`;
  const v = tab === 'base' ? prodBase(st, seg) : tab === 'exprimido' ? prodExprimido(st, seg) : prodHelado(st, seg);
  const a0 = v.after; v.after = function () { const t = $('#pr-tipo'); if (t) t.onchange = () => reemplazar('producir', { tab: t.value }); if (a0) return a0.apply(this, arguments); };
  return v;
};
function prodBase(st, seg) {
  const bs = basesActivas();
  const b = st.base ? baseActiva(st.base) : null;
  const mult = st.mult ?? 1;
  const ov = st.ov || {};
  let detalle = '';
  if (b) {
    const ls = lineasConLotes(lineasBase(b, mult), ov, b.id, st.hv);
    const lh = ls.find((l) => l.huevos);
    const campoHuevo = (mp) => { if (!lh) return ''; const k = mp === HUEVOS.entero.mp ? 'enteros' : mp === HUEVOS.yema.mp ? 'yemas' : ''; return k ? `<label class="hv-l" for="hv-${k}">Usé <input class="cnt" id="hv-${k}" inputmode="numeric" autocomplete="off" value="${lh.huevos[k]}"> ${k === 'enteros' ? 'huevos' : 'yemas'}</label>` : ''; };
    const tot = ls.filter((l) => l.unidad === 'g').reduce((a, l) => a + l.g, 0);
    /* Base por kilos (pedido del usuario 9/12/2026): 1 tanda = rendimiento de la fórmula (o la suma de sus ingredientes en g). */
    const kgTanda = (b.rendimiento || b.ingredientes.filter((i) => i.unidad === 'g').reduce((a, i) => a + (i.cant || 0), 0)) / 1000;
    const cantV = st.uM === 'vueltas' ? mult * 3 : st.uM === 'kilos' ? mult * kgTanda : mult;
    detalle = `
      ${b.estado === 'incompleta' ? `<div class="note crit"><b>Base incompleta.</b> Faltan ingredientes en la receta (${esc((b.pendientes || []).join(' '))}). <label class="check"><input type="checkbox" id="pb-ok" ${st.okInc ? 'checked' : ''}> Entiendo, registrar igual</label></div>` : b.estado === 'con aviso' ? `<p class="note warn">${esc(b.uso)}</p>` : ''}
      <div class="two"><div><label for="pb-m">Cantidad</label><input id="pb-m" inputmode="decimal" autocomplete="off" value="${fNum(cantV, cantV % 1 ? 2 : 0)}"></div>
      <div><label for="pb-u">En</label><select id="pb-u"><option value="tandas" ${st.uM !== 'vueltas' ? 'selected' : ''}>tandas</option><option value="vueltas" ${st.uM === 'vueltas' ? 'selected' : ''}>vueltas</option><option value="kilos" ${st.uM === 'kilos' ? 'selected' : ''}>kilos de base</option></select></div></div>
      <p class="hint">1 tanda = 3 vueltas de máquina = ${fNum(kgTanda, 2)} kg de base.${st.uM === 'kilos' ? ` ${fNum(cantV, 2)} kg = ${fNum(mult, 2)} tandas.` : ''}</p>
      ${(() => {
        const cands = b.ingredientes.filter((i) => i.unidad === 'g' && i.cant > 0 && i.mp !== 'mp-agua');
        if (!cands.length) return '';
        const pref = cands.find((i) => JUGOS.includes(i.mp) && i.cant >= 1000) || cands.find((i) => i.mp === 'mp-frutilla') || cands.slice().sort((x, y) => y.cant - x.cant)[0];
        const sel = cands.find((i) => i.mp === st.ajMp) || pref;
        const stk = mpPor(sel.mp)?.controlStock ? stockMP(sel.mp) : 0;
        const tStk = Math.floor((stk / sel.cant) * 100) / 100;
        const bolsas = sel.mp === 'mp-frutilla' ? [3, 4, 5].map((n) => `<button type="button" class="chip" data-mult="${(n * 400) / sel.cant}">${n} bolsas (${fNum(n * 400)} g)</button>`).join('') : '';
        return `<details class="aj" ${st.ajMp ? 'open' : ''}><summary>Ajustar la tanda a lo que tenés</summary>
          <label for="aj-mp">Ingrediente que manda</label><select id="aj-mp">${cands.map((i) => `<option value="${i.mp}" ${i.mp === sel.mp ? 'selected' : ''}>${esc(mpNombre(i.mp))} (receta: ${fG(i.cant)})</option>`).join('')}</select>
          ${bolsas ? `<div class="chips">${bolsas}</div>` : ''}
          <label for="aj-g">Cantidad que tenés (g)</label><div class="row"><input id="aj-g" inputmode="decimal" autocomplete="off" placeholder="ej.: ${fNum(sel.cant)}"><button type="button" class="btn ghost" id="aj-ok">Calcular</button></div>
          ${stk > 0 ? `<p class="hint">En stock: ${fG(stk)}, alcanza para ${fNum(tStk, 2)} tandas. <button type="button" class="linkbtn" data-mult="${tStk}">Usar todo el stock</button></p>` : ''}
          <p class="hint">Los demás ingredientes se recalculan en proporción y se redondean a 5 g.</p></details>`;
      })()}
      <p class="hint">${mult === 1 ? 'Receta original, sin redondear.' : 'Escalado: cada ingrediente redondeado a 5 g.'}</p>
      <div class="tbl-wrap"><table class="tbl prod"><thead><tr><th>Ingrediente y lote</th><th class="n">Pesar</th></tr></thead><tbody>
      ${ls.map((l, k) => { const m = mpPor(l.mp); const stock = m?.controlStock ? stockMP(l.mp) : null; const opciones = S.compras.filter((c) => c.mp === l.mp && !c.anulada);
        const pesar = l.unidad === 'g' ? fNum(l.g) + ' g' + equivHuevo(l.mp, l.g) : fCant(l.g, l.unidad);
        return `<tr><td><span class="ing-n">${esc(m?.nombre)}</span>${l.huevos ? `<small class="mut" id="hv-det"> · ${txtHuevos(l.huevos.enteros, l.huevos.yemas)}</small>` : ''}${(l.mp === HUEVOS.entero.mp || l.mp === HUEVOS.yema.mp) && mpPor(HUEVOS_ID)?.controlStock ? '<small class="mut"> · se descuenta en Huevos (unidades)</small>' : ''}${l.otraUnidad ? `<small class="warn-t"> · receta en ${esc(l.unidad)}, se maneja en ${esc(m.unidad)}: pendiente de pesar, no se descuenta</small>` : ''}${l.chico ? '<small class="warn-t"> · menos de 5 g: pendiente de balanza precisa</small>' : ''}${stock !== null && stock < l.g ? `<small class="crit-t"> · stock: ${fCant(stock, m.unidad)}</small>` : ''}
        <div class="lote-w">${l.sinControl ? '' : opciones.length ? `<select class="lote" data-ov="${k}" aria-label="Lote de ${esc(m?.nombre)}"><option value="">${l.lotes.length ? 'Lote auto: ' + esc(l.lotes.map((x) => marcaDe(x.compra)).join(' + ')) : 'Sin lote'}</option>${opciones.map((c) => `<option value="${c.id}" ${ov[k] === c.id ? 'selected' : ''}>${esc(c.marca || 'sin marca')} · ${fFecha(c.fecha)}</option>`).join('')}</select>${l.sinLote > 0 || l.huevos ? `<small class="warn-t"${l.huevos ? ' id="hv-sl"' : ''}>${l.sinLote > 0 ? fCant(l.sinLote, m.unidad) + ' sin compra registrada' : ''}</small>` : ''}` : '<small class="warn-t">sin compras registradas</small>'}</div></td><td class="n strong">${l.huevos ? `<span id="hv-tot">${pesar}</span>` : pesar}${campoHuevo(l.mp)}</td></tr>`; }).join('')}
      </tbody><tfoot><tr><td>Total</td><td class="n">${fNum(tot)} g</td></tr></tfoot></table></div>
      ${lh ? `<div class="note"><label class="check"><input type="checkbox" id="hv-ok" ${st.hvOk ? 'checked' : ''}> <span>Confirmo los huevos usados: <b id="hv-res">${txtHuevos(lh.huevos.enteros, lh.huevos.yemas)}</b></span></label>
        <p class="hint" style="margin:4px 0 0">Los gramos son los de la receta; poné cuántos huevos abriste para llegar a ese peso. Cada yema cuenta como un huevo. ${usoHuevosN(b.id) ? `La cantidad sugerida sale de tus últimas bases confirmadas (${usoHuevosN(b.id)}).` : 'La cantidad sugerida sale del pesaje de huevos.'}</p></div>` : ''}
      <label for="pb-f">Fecha</label><input id="pb-f" type="date" value="${st.fecha || hoy()}">
      <label for="pb-n">Nota (opcional)</label><input id="pb-n" autocomplete="off" value="${esc(st.nota || '')}">
      <button class="btn primary wide" id="pb-save">Registrar base hecha</button>`;
  }
  return { titulo: 'Producir', html: `${seg}
    <div class="form"><label for="pb-b">Base</label>
    <select id="pb-b"><option value="">Elegí la base…</option>${bs.map((x) => `<option value="${x.id}" ${st.base === x.id ? 'selected' : ''}>${x.id} · ${esc(x.nombre)}${!['verificada', 'validada'].includes(x.estado) ? ' · ' + (ESTADO_BASE[x.estado]?.txt || x.estado).toLowerCase() : ''}</option>`).join('')}</select>
    ${detalle}</div>`,
    after() {
      const keep = () => ({ ...st, fecha: $('#pb-f')?.value, nota: $('#pb-n')?.value, okInc: $('#pb-ok')?.checked, ...($('#hv-ok') ? { hvOk: $('#hv-ok').checked } : {}) });
      /* Al cambiar la cantidad de base, los huevos se vuelven a sugerir y hay que confirmarlos de nuevo */
      const keepCant = () => ({ ...keep(), hv: undefined, hvOk: false });
      const leerHv = () => { const v = (k) => { const el = $('#hv-' + k); if (!el) return 0; const t = el.value.trim(); return /^\d+$/.test(t) ? +t : NaN; }; return { enteros: v('enteros'), yemas: v('yemas') }; };
      document.querySelectorAll('#hv-enteros,#hv-yemas').forEach((el) => (el.oninput = () => { const h = leerHv(), ok = Number.isFinite(h.enteros + h.yemas); $('#hv-ok').checked = false; if (!ok) { $('#hv-res').textContent = 'falta la cantidad'; return; } st.hv = h;
        $('#hv-res').textContent = txtHuevos(h.enteros, h.yemas); $('#hv-det').textContent = ' · ' + txtHuevos(h.enteros, h.yemas); $('#hv-tot').textContent = fCant(h.enteros + h.yemas, 'unidad'); const sl = $('#hv-sl'); if (sl) { const f = asignarFIFO(HUEVOS_ID, h.enteros + h.yemas, consumosPorCompra()).sinLote; sl.textContent = f > 0 ? fCant(f, 'unidad') + ' sin compra registrada' : ''; } }));
      $('#pb-b').onchange = (e) => reemplazar('producir', { tab: 'base', base: e.target.value, mult: 1, ov: {} });
      document.querySelectorAll('[data-mult]').forEach((x) => (x.onclick = () => reemplazar('producir', { ...keepCant(), mult: +x.dataset.mult, ov: {} })));
      const ajm = $('#aj-mp'); if (ajm) { ajm.onchange = () => reemplazar('producir', { ...keep(), ajMp: ajm.value }); $('#aj-ok').onclick = () => { const i = b.ingredientes.find((x) => x.mp === ajm.value); const g = numIn($('#aj-g').value); if (!(g > 0)) { toast('Anotá cuántos gramos tenés', 'err'); return; } reemplazar('producir', { ...keepCant(), ajMp: ajm.value, mult: g / i.cant, ov: {} }); }; }
      const mi = $('#pb-m'), mu = $('#pb-u'); if (mi) { const ap = () => { const v = numIn(mi.value); if (v > 0) reemplazar('producir', { ...keepCant(), mult: mu.value === 'vueltas' ? v / 3 : mu.value === 'kilos' ? v / ((b.rendimiento || b.ingredientes.filter((i) => i.unidad === 'g').reduce((a, i) => a + (i.cant || 0), 0)) / 1000) : v, uM: mu.value, ov: {} }); else toast('Poné una cantidad mayor que cero', 'err'); }; mi.onchange = ap; mu.onchange = () => reemplazar('producir', { ...keep(), uM: mu.value }); }
      document.querySelectorAll('[data-ov]').forEach((x) => (x.onchange = () => reemplazar('producir', { ...keep(), ov: { ...ov, [x.dataset.ov]: x.value || undefined } })));
      const sv = $('#pb-save'); if (sv) sv.onclick = () => {
        if (b.estado === 'incompleta' && !$('#pb-ok').checked) { toast('Marcá "registrar igual" para usar una base incompleta', 'err'); return; }
        let hvU; if ($('#hv-ok')) { hvU = leerHv();
          if (!(hvU.enteros + hvU.yemas > 0)) { toast('Anotá cuántos huevos usaste (número entero)', 'err'); return; }
          if (!$('#hv-ok').checked) { toast('Confirmá los huevos usados antes de registrar', 'err'); $('#hv-ok').focus(); return; } }
        const ls = lineasConLotes(lineasBase(b, mult), ov, b.id, hvU);
        const negs = ls.filter((l) => !l.sinControl && stockMP(l.mp) - l.g < 0).map((l) => mpNombre(l.mp));
        const hacer = () => {
          const p = { id: uid('pr'), tipo: 'base', fecha: $('#pb-f').value || hoy(), base: b.id, baseVersion: b.version, mult, ...(st.uM === 'kilos' ? { cargadaEn: 'kilos' } : {}), rendimientoEsperado: b.rendimiento ? (mult === 1 ? b.rendimiento : r5(b.rendimiento * mult)) : null,
            consumos: ls.filter((l) => !l.otraUnidad).map((l) => ({ mp: l.mp, g: l.g, unidad: l.unidad, lotes: l.lotes, sinLote: l.sinLote, manual: !!l.manual, chico: l.chico, ...(l.huevos ? { huevos: l.huevos } : {}) })), sinDescontar: ls.filter((l) => l.otraUnidad).map((l) => ({ mp: l.mp, cant: l.g, unidad: l.unidad })), nota: $('#pb-n').value.trim(), usadaEn: null, creado: new Date().toISOString() };
          S.producciones.push(p); guardar(); toast('Base registrada. Materias primas descontadas.', 'ok'); pila = [{ v: 'inicio' }]; ir('prod-ver', { id: p.id });
        };
        if (negs.length) confirmar('Stock insuficiente', `Según la app no alcanza: ${esc(negs.join(', '))}. Puede ser que falte cargar una compra. Si registrás igual, ese stock queda negativo hasta que cargues la compra o corrijas el conteo.`, 'Registrar igual', hacer);
        else hacer();
      };
    } };
}
const basesDe = (p) => p.prodBases || (p.prodBase ? [p.prodBase] : []);
/* Ajustes de lo que queda de una base (pedido del usuario 9/12/2026): corrigen el rendimiento real de la tanda (pb.ajustesKg, delta en g). */
const ajusteKgBase = (pb) => (pb.ajustesKg || []).filter((a) => !a.anulado).reduce((a, x) => a + x.delta, 0);
function kgBaseProd(pb) { return Math.max(0, (pb.rendimientoEsperado || (pb.consumos || []).filter((c) => c.unidad === 'g').reduce((a, c) => a + c.g, 0)) + ajusteKgBase(pb)); }
const quedaBase = (p) => { const c = conjuntoBases([p.id]); return c.miembros.length ? Math.max(0, (c.queda * kgBaseProd(p)) / (c.gBase || 1)) : kgBaseProd(p); };
const grupoDe = (p) => (p.grupo ? S.producciones.filter((x) => x.grupo === p.grupo && !x.anulada) : [p]);
function mermaDe(p) {
  const miembros = grupoDe(p); if (!miembros.length) miembros.push(p);
  const bs = [...new Set(miembros.flatMap(basesDe))].map((id) => S.producciones.find((x) => x.id === id)).filter((x) => x && !x.anulada);
  if (!bs.length) return null;
  const gBase = bs.reduce((a, b) => a + kgBaseProd(b), 0);
  const gExtras = miembros.flatMap((m) => m.consumos || []).filter((c) => c.unidad === 'g').reduce((a, c) => a + c.g, 0);
  const entra = gBase + gExtras + miembros.reduce((a, m) => a + restosUsadosG(m), 0), sale = miembros.reduce((a, m) => a + kgHelado(m) + restoG(m), 0);
  return { entra, sale, merma: entra - sale, pct: gBase ? (entra - sale) / gBase : 0, gBase, gExtras, sabores: miembros.length, abierta: bs.some(baseAbierta), ids: bs.map((b) => b.id) };
}
/* Rinde real por tanda: producciones de un solo sabor y un solo tipo de envase, con la base vinculada */
function rindeReal(hId, envId) {
  const xs = prodsValidas().filter((p) => p.tipo === 'helado' && p.helado === hId && !p.grupo && basesDe(p).length && ENVASES.every((e) => e.id === envId ? p.envases[e.id] > 0 : !p.envases[e.id]))
    .map((p) => ({ n: p.envases[envId], t: basesDe(p).reduce((a, id) => a + (S.producciones.find((x) => x.id === id)?.mult || 1), 0) })).filter((x) => x.t > 0);
  if (!xs.length) return null;
  const n = xs.reduce((a, x) => a + x.n, 0), t = xs.reduce((a, x) => a + x.t, 0);
  return { porTanda: n / t, producciones: xs.length, tandas: t };
}
/* Fracción de tanda que representan unos envases según el rinde de la fórmula (null si no hay rinde para esos envases) */
function fraccionTanda(h, env) {
  let f = 0, ok = false;
  for (const e of ENVASES) { if (!env[e.id]) continue; const r = h?.rinde?.[e.id]; if (!(r > 0)) return null; f += env[e.id] / r; ok = true; }
  return ok ? f : 0;
}
/* Regla de base (pedido del usuario 4/12/2026, "regla 2"): las tandas quedan como stock de base en kilos; cada sabor descuenta lo que usa
   (helado envasado − agregados) y todos los sabores de esas tandas forman un grupo. Al "cerrar la base", lo que queda es merma y se reparte
   entre los sabores en proporción a la base que usó cada uno (costoRealHelado ya reparte así). Las bases marcadas usadaEn son de la regla anterior. */
/* Lote = fecha de producción en 8 cifras DDMMAAAA (pedido del usuario 4/12/2026) */
const loteDe = (p) => (p?.fecha ? p.fecha.slice(8, 10) + p.fecha.slice(5, 7) + p.fecha.slice(0, 4) : '');
const baseAbierta = (pb) => pb && pb.tipo === 'base' && !pb.anulada && !pb.usadaEn && !pb.cerrada;
const extrasGProd = (m) => (m.consumos || []).filter((c) => !c.envase && c.unidad === 'g').reduce((a, c) => a + c.g, 0);
/* Resto de helado (pedido del usuario 6/12/2026): helado que sobra al envasar y se guarda en el freezer para la próxima producción del mismo sabor.
   No es merma: cuenta como helado que salió de la base. La próxima producción lo usa como insumo y su costo pasa a ese helado. Si se tira, vuelve a ser merma. */
const restoG = (m) => (m.resto && !m.resto.tirado ? m.resto.g || 0 : 0);
const restosUsadosG = (m) => (m.restosUsados || []).reduce((a, r) => a + (r.g || 0), 0);
const restoUsadoPor = (src) => prodsValidas().find((x) => (x.restosUsados || []).some((r) => r.prod === src.id));
const restosDisponibles = (hid, excluir) => prodsValidas().filter((p) => p.tipo === 'helado' && p.id !== excluir && restoG(p) > 0 && (!hid || p.helado === hid) && !restoUsadoPor(p)).sort((a, b) => a.fecha.localeCompare(b.fecha));
const baseUsadaProd = (m) => Math.max(0, kgHelado(m) + restoG(m) - extrasGProd(m) - restosUsadosG(m));
/* Conjunto de tandas conectadas a estas (por sabores ya registrados) y los sabores que las usan */
function conjuntoBases(ids, excluir) {
  let set = new Set(ids), miembros = [], cambio = true;
  while (cambio) { cambio = false; miembros = prodsValidas().filter((x) => x.tipo === 'helado' && x.id !== excluir && basesDe(x).some((id) => set.has(id))); for (const m of miembros) for (const id of basesDe(m)) if (!set.has(id)) { set.add(id); cambio = true; } }
  const bases = [...set].map((id) => S.producciones.find((x) => x.id === id)).filter((x) => x && !x.anulada);
  const gBase = bases.reduce((a, b) => a + kgBaseProd(b), 0), usada = miembros.reduce((a, m) => a + baseUsadaProd(m), 0);
  return { ids: bases.map((b) => b.id), bases, miembros, gBase, usada, queda: gBase - usada, abierta: bases.some(baseAbierta) };
}
function vincularBases(p, ids) {
  for (const id of basesDe(p)) { const pb = S.producciones.find((x) => x.id === id); if (pb && pb.usadaEn === p.id) pb.usadaEn = null; }
  delete p.prodBase;
  if (!ids.length) { p.prodBases = []; return; }
  const c = conjuntoBases(ids, p.id);
  const g = p.grupo || c.miembros.find((x) => x.grupo)?.grupo || (c.miembros.length ? uid('gr') : null);
  p.prodBases = c.ids; p.reglaBase = 2; if (g) p.grupo = g;
  for (const m of c.miembros) { m.prodBases = [...c.ids]; if (g) m.grupo = g; }
}
/* Corregir con qué versión de la receta se hizo una tanda (pedido del usuario 4/12/2026). No borra: lo anterior queda en p.correcciones. */
function corregirVersionBase(p, ver) {
  const b = S.bases.find((x) => x.id === p.base && x.version === ver); if (!b) return false;
  const antes = { baseVersion: p.baseVersion, consumos: p.consumos, rendimientoEsperado: p.rendimientoEsperado, sinDescontar: p.sinDescontar || [] };
  const an = p.anulada; p.anulada = true; /* que sus propios lotes no cuenten al reasignar */
  let ls; try { const h = lineaHuevos(p)?.huevos; ls = lineasConLotes(lineasBase(b, p.mult || 1), {}, p.base, h?.confirmado ? { enteros: h.enteros, yemas: h.yemas } : undefined); } finally { p.anulada = an; }
  p.baseVersion = b.version; p.rendimientoEsperado = b.rendimiento ? ((p.mult || 1) === 1 ? b.rendimiento : r5(b.rendimiento * p.mult)) : null;
  p.consumos = ls.filter((l) => !l.otraUnidad).map((l) => ({ mp: l.mp, g: l.g, unidad: l.unidad, lotes: l.lotes, sinLote: l.sinLote, chico: l.chico, ...(l.huevos ? { huevos: l.huevos } : {}) }));
  p.sinDescontar = ls.filter((l) => l.otraUnidad).map((l) => ({ mp: l.mp, cant: l.g, unidad: l.unidad }));
  p.correcciones = [...(p.correcciones || []), { fecha: new Date().toISOString(), motivo: `se hizo con la versión ${ver} de la receta`, antes }]; p.editado = new Date().toISOString();
  return true;
}
/* Confirmar o corregir los huevos de una base ya registrada. No borra: si cambia la cantidad, lo anterior queda en p.correcciones. */
function ponerHuevosUsados(p, enteros, yemas) {
  const c = lineaHuevos(p); if (!c || !(enteros + yemas > 0)) return false;
  const cambia = enteros !== c.huevos.enteros || yemas !== c.huevos.yemas;
  if (!cambia) { c.huevos = { ...c.huevos, confirmado: true }; return true; }
  const antes = { baseVersion: p.baseVersion, consumos: p.consumos, rendimientoEsperado: p.rendimientoEsperado, sinDescontar: p.sinDescontar || [] };
  const an = p.anulada; p.anulada = true; /* que sus propios lotes no cuenten al reasignar */
  let a; try { a = asignarFIFO(HUEVOS_ID, enteros + yemas, consumosPorCompra()); } finally { p.anulada = an; }
  p.consumos = p.consumos.map((x) => (x === c ? { ...c, ...a, g: enteros + yemas, manual: false, huevos: { ...c.huevos, enteros, yemas, confirmado: true } } : x));
  p.correcciones = [...(p.correcciones || []), { fecha: new Date().toISOString(), motivo: `huevos usados: ${txtHuevos(c.huevos.enteros, c.huevos.yemas)} → ${txtHuevos(enteros, yemas)}`, antes }]; p.editado = new Date().toISOString();
  return true;
}
/* Corregir ingredientes de una base ya registrada (pedido del usuario 24/12/2026: hizo la Base Frutilla sin jugo de limón porque no consiguió).
   gs = gramos de verdad, en el orden de ingrBaseEditables(p); 0 = no se usó. Reasigna lotes y corrige stock y costo. El peso de la tanda
   (rendimiento esperado) baja o sube lo mismo que cambian los ingredientes. La receta no se toca. Lo anterior queda en p.correcciones. */
const ingrBaseEditables = (p) => (p.consumos || []).filter((c) => c.mp !== HUEVOS_ID && (c.unidad === 'g' || c.unidad === 'ml'));
function ponerIngredientesBase(p, gs, motivo) {
  const eds = ingrBaseEditables(p); const cambiados = eds.filter((c, k) => gs[k] !== c.g); if (!cambiados.length) return null;
  const antes = { baseVersion: p.baseVersion, consumos: p.consumos, rendimientoEsperado: p.rendimientoEsperado, sinDescontar: p.sinDescontar || [] };
  const dif = eds.reduce((a, c, k) => a + (c.unidad === 'g' ? gs[k] - c.g : 0), 0);
  const an = p.anulada; p.anulada = true; let nuevos;
  try { const usado = consumosPorCompra(); nuevos = p.consumos.map((c) => { const k = eds.indexOf(c); if (k < 0 || !cambiados.includes(c)) return c; return gs[k] > 0 ? { ...c, g: gs[k], ...asignarFIFO(c.mp, gs[k], usado), chico: c.unidad === 'g' && gs[k] < 5, editado: true } : null; }).filter(Boolean); } finally { p.anulada = an; }
  p.consumos = nuevos; if (p.rendimientoEsperado) p.rendimientoEsperado = Math.max(0, p.rendimientoEsperado + dif);
  const txt = cambiados.map((c) => { const k = eds.indexOf(c); return `${mpNombre(c.mp)} ${fCant(c.g, c.unidad)} → ${gs[k] ? fCant(gs[k], c.unidad) : 'no se usó'}`; }).join(', ');
  p.correcciones = [...(p.correcciones || []), { fecha: new Date().toISOString(), motivo: `ingredientes: ${txt}${motivo ? ' (' + motivo + ')' : ''}`, antes }]; p.editado = new Date().toISOString();
  return { txt, dif };
}
/* Pesada cargada en un envase que esta producción no tiene, cuando se ve a cuál corresponde (uno solo, hecho y sin pesar). */
function pesadaMalUbicada(p) {
  const de = ENVASES.filter((e) => p.pesajesLlenos?.[e.id] && !(p.envases?.[e.id] > 0)), a = ENVASES.filter((e) => p.envases?.[e.id] > 0 && !p.pesajesLlenos?.[e.id]);
  return de.length === 1 && a.length === 1 && p.pesajesLlenos[de[0].id].n <= p.envases[a[0].id] ? { de: de[0], a: a[0], w: p.pesajesLlenos[de[0].id] } : null;
}
/* Agregados del helado terminado (baño, dulce de leche, almendras…): lo que descontó la producción sin contar envases. */
const agregadosDe = (p) => (p.consumos || []).filter((c) => !c.envase);
/* Corregir cuánto agregado se usó (pedido del usuario 21/12/2026): gs en el orden de agregadosDe. Reasigna lotes; 0 = no se usó. */
function ponerAgregados(p, gs) {
  const ags = agregadosDe(p), envs = (p.consumos || []).filter((c) => c.envase); const cambiados = ags.filter((c, k) => gs[k] !== c.g);
  p.consumos = [...ags.filter((c) => !cambiados.includes(c)), ...envs]; /* se sacan antes de asignar lotes de nuevo */
  const usado = consumosPorCompra();
  p.consumos = [...ags.map((c, k) => (cambiados.includes(c) ? { ...c, g: gs[k], ...asignarFIFO(c.mp, gs[k], usado), chico: false, editado: true } : c)).filter((c) => c.g > 0), ...envs];
}
/* Control de mermas (aprobado por el usuario 30/12/2026): una merma mayor al límite (15 %, editable), o más helado que el que entró
   (menos de −5 %), es "fuera de lo común": se avisa al cerrar y no entra en el costo normal. Queda a la vista en Mermas, con su causa.
   Si la causa es "Es normal", vuelve a contar. Nada se borra: la causa anterior queda en b.mermaCausaHist. */
const MERMA_NEG = -0.05, CAUSA_NORMAL = 'Es normal: contarla en el costo';
const CAUSAS_MERMA = ['Pérdida real (se tiró, se rompió)', 'Faltó cargar algo (envases, agregados o resto)', 'Error de pesada o de cantidad', CAUSA_NORMAL, 'Otra'];
const mermaLimite = () => (S.config?.mermaLimite > 0 ? S.config.mermaLimite : 15) / 100;
const mermaRara = (pct) => pct > mermaLimite() + 1e-9 || pct < MERMA_NEG - 1e-9;
const causaMerma = (bases) => bases.find((b) => b.mermaCausa)?.mermaCausa || null;
function ponerCausaMerma(bases, motivo, nota) {
  const b = bases.find((x) => x.mermaCausa) || bases[0]; if (!b) return; const ahora = new Date().toISOString();
  if (b.mermaCausa) b.mermaCausaHist = [...(b.mermaCausaHist || []), b.mermaCausa];
  b.mermaCausa = { motivo, nota: nota || '', creado: ahora }; b.editado = ahora;
}
function cerrarBases(ids, fecha) { for (const id of ids) { const pb = S.producciones.find((x) => x.id === id); if (pb && !pb.usadaEn && !pb.cerrada) pb.cerrada = { fecha: fecha || hoy(), creado: new Date().toISOString() }; } }
/* Reabrir una base cerrada (pedido del usuario 17/12/2026: la cerró y le faltaba cargar un sabor). Con huella/PIN.
   No borra nada: el cierre anterior queda en p.reaperturas; la merma vuelve a quedar abierta hasta que la cierre de nuevo
   (se recalcula con todos los sabores). Reabre todas las tandas que se cerraron juntas. */
function reabrirBase(ids) {
  const c = conjuntoBases(ids); const bs = c.bases.filter((b) => b.cerrada && !b.anulada); if (!bs.length) { toast('Esta base no está cerrada', 'err'); return; }
  const usadas = c.bases.filter((b) => b.usadaEn); if (usadas.length) { toast('Esta base es de la regla anterior (entera por sabor): no se puede reabrir', 'err'); return; }
  confirmar('Reabrir la base', `Se reabre${bs.length > 1 ? 'n las ' + bs.length + ' tandas' : ''} ${esc(bs.map((b) => (baseActiva(b.base)?.nombre || prodTitulo(b)) + ' lote ' + loteDe(b)).join(', '))}. Quedan ${fG(Math.max(0, c.queda))} disponibles para cargar el sabor que falta. La merma deja de contar hasta que la vuelvas a cerrar; ahí se recalcula y se reparte entre todos los sabores. El cierre anterior queda registrado.`, 'Reabrir', () => setTimeout(() => verificarIdentidad('Reabrir base', () => {
    const ahora = new Date().toISOString();
    for (const b of bs) { b.reaperturas = b.reaperturas || []; b.reaperturas.push({ fecha: hoy(), cerrada: b.cerrada, creado: ahora }); delete b.cerrada; if (b.mermaCausa) { b.mermaCausaHist = [...(b.mermaCausaHist || []), b.mermaCausa]; delete b.mermaCausa; } }
    guardar(); toast('Base reabierta. Cargá el sabor que faltaba y después cerrala de nuevo.', 'ok'); render();
  }), 80));
}
function confirmarCierre(ids, luego) {
  const c = conjuntoBases(ids); const sab = [...new Set(c.miembros.map((m) => heladoPor(m.helado)?.nombre).filter(Boolean))];
  const mm = c.miembros.length ? mermaDe(c.miembros[0]) : null, rara = mm && mermaRara(mm.pct);
  const av = !rara ? '' : `<br><br><b class="crit-t">${mm.merma > 0 ? `Merma fuera de lo común: ${fNum(mm.pct * 100, 1)} %.` : `Salió más helado del que entró: ${fG(-mm.merma)} de más.`}</b><br>Antes de cerrar, fijate si ${mm.merma > 0 ? 'falta cargar un sabor, envases o un resto' : 'hay envases de más, una pesada mal o un agregado sin cargar'}. Si cerrás igual, no entra en el costo normal y queda en Mermas para anotar la causa.`;
  confirmar('Cerrar la base', c.miembros.length ? `Quedan ${fG(Math.max(0, c.queda))} de ${fG(c.gBase)}. Eso pasa a merma y se reparte entre ${sab.length === 1 ? esc(sab[0]) : sab.length + ' sabores (' + esc(sab.join(', ')) + ')'} según la base que usó cada uno. Después ya no se puede usar para otro sabor.${av}` : `Esta base no se usó en ningún helado: los ${fG(c.gBase)} quedan sin convertir. Si se tiró, conviene anularla.`, rara ? 'Cerrar igual' : 'Cerrar', () => { cerrarBases(c.ids); guardar(); toast('Base cerrada. Merma repartida.', 'ok'); if (luego) luego(); else render(); });
}
const LIMON_ID = 'mp-limon', JUGO_ID = 'mp-jugo-de-limon';
const FRUTAS = [
  { id: 'limon', nombre: 'Limón', fruta: { id: LIMON_ID, nombre: 'Limón (fruta)', alias: ['Limones'] }, jugo: { id: JUGO_ID, nombre: 'Jugo de limón' } },
  { id: 'mandarina', nombre: 'Mandarina criolla', fruta: { id: 'mp-mandarina', nombre: 'Mandarina criolla (fruta)', alias: ['Mandarinas'] }, jugo: { id: 'mp-jugo-de-mandarina', nombre: 'Jugo de mandarina' } },
  { id: 'naranja', nombre: 'Naranja', fruta: { id: 'mp-naranja', nombre: 'Naranja (fruta)', alias: ['Naranjas'] }, jugo: { id: 'mp-jugo-de-naranja', nombre: 'Jugo de naranja' } },
  { id: 'banana', nombre: 'Banana', pelado: true, fruta: { id: 'mp-banana-entera', nombre: 'Banana entera (con cáscara)', alias: ['Bananas'] }, jugo: { id: 'mp-banana', nombre: 'Banana' } },
];
const JUGOS = FRUTAS.filter((f) => !f.pelado).map((f) => f.jugo.id);
/* Rendimiento promedio fruta → jugo (o pelada) con todos los registros; null si no hay datos */
function rendFruta(fid) { const ex = exprimidos(fid); const l = ex.reduce((a, p) => a + p.limonG, 0), j = ex.reduce((a, p) => a + p.jugoG, 0); return l > 0 && j > 0 ? { r: j / l, n: ex.length } : null; }
/* Precio derivado del jugo / fruta pelada: precio de la fruta ÷ rendimiento */
const PREPARADOS = FRUTAS.map((f) => f.jugo.id);
/* Costo promedio del jugo / fruta pelada: Σ costo de la fruta usada ÷ Σ jugo obtenido (precio promedio ÷ rendimiento promedio).
   Si todavía no hay registros con precio: precio de la fruta ÷ rendimiento promedio. */
function precioDerivado(mpId) {
  const f = FRUTAS.find((x) => x.jugo.id === mpId); if (!f) return null;
  const ex = exprimidos(f.id).map((p) => ({ p, c: S.compras.find((x) => x.id === p.compraJugo) })).filter((x) => x.c && !x.c.anulada && x.c.precio > 0);
  if (ex.length) { const g = ex.reduce((a, x) => a + x.c.cantidad, 0), pr = ex.reduce((a, x) => a + x.c.precio, 0); return { porKg: (pr / g) * 1000, fecha: ex[0].p.fecha, marca: '', derivado: true, n: ex.length }; }
  const pf = ultimoPrecio(f.fruta.id), rd = rendFruta(f.id); if (!pf || !rd) return null;
  return { porKg: pf.porKg / rd.r, fecha: pf.fecha, marca: '', derivado: true, rend: rd.r };
}
function asegurarMPsLimon() {
  for (const f of FRUTAS) {
    if (!mpPor(f.fruta.id)) S.mps.push({ ...f.fruta, unidad: 'g', controlStock: true, minimo: 0, unificado: false, nota: 'Se compra por kilo y se exprime para jugo (Producir → Exprimido)' });
    if (!mpPor(f.jugo.id)) S.mps.push({ ...f.jugo, alias: [], unidad: 'g', controlStock: true, minimo: 0, unificado: false, nota: '' });
  }
}
const frutaDe = (p) => FRUTAS.find((f) => f.id === (p.fruta || 'limon'));
const exprimidos = (fid) => prodsValidas().filter((p) => p.tipo === 'exprimido' && p.jugoG > 0 && p.limonG > 0 && (!fid || (p.fruta || 'limon') === fid)).sort((a, b) => b.fecha.localeCompare(a.fecha));
function prodExprimido(st, seg) {
  const fr = FRUTAS.find((f) => f.id === st.fruta) || FRUTAS[0];
  const ex = exprimidos(fr.id);
  const tot = ex.reduce((a, p) => ({ l: a.l + p.limonG, j: a.j + p.jugoG }), { l: 0, j: 0 });
  const porMes = {}; for (const p of ex) { const k = p.fecha.slice(5, 7); const r = (porMes[k] = porMes[k] || { l: 0, j: 0, n: 0 }); r.l += p.limonG; r.j += p.jugoG; r.n++; }
  const stL = mpPor(fr.fruta.id) ? stockMP(fr.fruta.id) : 0;
  const W = fr.pelado ? { hecho: 'pelaste', prod: 'banana pelada', Prod: 'Banana pelada', reg: 'pelado', regs: 'pelados', Reg: 'Registrar pelado', de: 'aprovechable' } : { hecho: 'exprimiste', prod: 'jugo', Prod: 'Jugo', reg: 'exprimido', regs: 'exprimidos', Reg: 'Registrar exprimido', de: 'de jugo' };
  return { titulo: 'Producir', html: `${seg}
    <div class="chips" role="group" aria-label="Fruta">${FRUTAS.map((f) => `<button type="button" class="chip" aria-pressed="${f.id === fr.id}" data-fruta="${f.id}">${esc(f.nombre)}</button>`).join('')}</div>
    <form id="f-ex" class="form">
      <p class="hint">Anotá cuántos kilos de ${esc(fr.nombre.toLowerCase())} ${W.hecho} y cuánto ${W.prod} sacaste. La fruta se descuenta del stock (de la compra más vieja), ${W.prod === 'jugo' ? 'el jugo' : 'la banana pelada'} entra al stock con el costo de esa fruta, y se arma el rendimiento promedio, que también se usa para costear cuando no hay ${W.prod} registrado.</p>
      <label for="ex-l">${esc(fr.fruta.nombre)} (kg)</label><input id="ex-l" inputmode="decimal" required autocomplete="off" placeholder="ej.: 10">
      <p class="hint">${esc(fr.fruta.nombre)} en stock: ${fG(stL)}</p>
      <label for="ex-j">${W.Prod} obtenido (g)</label><input id="ex-j" inputmode="decimal" required autocomplete="off" placeholder="ej.: 3500">
      <p class="big-name" id="ex-r"></p>
      <label for="ex-f">Fecha</label><input id="ex-f" type="date" value="${hoy()}">
      <label for="ex-n">Nota (opcional)</label><input id="ex-n" autocomplete="off" placeholder="ej.: fruta muy jugosa">
      <button class="btn primary wide" type="submit">${W.Reg}</button>
    </form>
    ${ex.length ? `<h2 class="sec">Rendimiento: ${esc(fr.nombre)}</h2>
    <div class="card"><p class="big-name">${fPct(tot.j / tot.l)} ${W.de}</p><p class="mut">${fG(tot.j)} de ${W.prod} de ${fG(tot.l)} de fruta en ${ex.length} ${ex.length === 1 ? W.reg : W.regs}. Para 1 kg de ${W.prod} hacen falta ${fG(tot.l / tot.j * 1000)} de fruta${(() => { const pf = ultimoPrecio(fr.fruta.id); return pf ? `: a ${fPesos(pf.porKg)}/kg de fruta, el kg de ${W.prod} sale ${fPesos(pf.porKg / (tot.j / tot.l))}` : ''; })()}.</p></div>
    <p class="lbl">Por mes (todas las temporadas)</p><div class="list">${Object.keys(porMes).sort().map((k) => `<div class="li static"><span>${MESES[+k - 1]}<small class="mut"> · ${porMes[k].n}</small></span><span class="qty">${fPct(porMes[k].j / porMes[k].l)}</span></div>`).join('')}</div>
    <p class="lbl">Últimos</p><div class="list">${ex.slice(0, 15).map((p) => `<button class="li" data-go="prod-ver" data-id="${p.id}"><span><small class="mut">${fFecha(p.fecha)}</small><br>${fG(p.limonG)} → ${fG(p.jugoG)}</span><span class="qty">${fPct(p.jugoG / p.limonG)}</span></button>`).join('')}</div>` : ''}`,
    after() {
      document.querySelectorAll('[data-fruta]').forEach((x) => (x.onclick = () => reemplazar('producir', { tab: 'exprimido', fruta: x.dataset.fruta })));
      const rr = () => { const l = numIn($('#ex-l').value) * 1000, j = numIn($('#ex-j').value); $('#ex-r').textContent = l > 0 && j > 0 ? `Rendimiento: ${fPct(j / l)} ${W.de}` : ''; };
      $('#ex-l').oninput = rr; $('#ex-j').oninput = rr;
      $('#f-ex').onsubmit = (e) => {
        e.preventDefault();
        const l = Math.round(numIn($('#ex-l').value) * 1000), j = Math.round(numIn($('#ex-j').value));
        if (!(l > 0) || !(j > 0)) { toast(`Anotá los kilos de fruta y los gramos de ${W.prod}`, 'err'); return; }
        const hacer = () => {
          asegurarMPsLimon();
          const [ll] = lineasConLotes([{ mp: fr.fruta.id, g: l, unidad: 'g' }], {});
          const p = { id: uid('pr'), tipo: 'exprimido', fruta: fr.id, fecha: $('#ex-f').value || hoy(), limonG: l, jugoG: j, consumos: [{ mp: fr.fruta.id, g: l, unidad: 'g', lotes: ll.lotes, sinLote: ll.sinLote }], nota: $('#ex-n').value.trim(), creado: new Date().toISOString() };
          const cst = costoConsumos(p.consumos);
          const c = { id: uid('co'), fecha: p.fecha, mp: fr.jugo.id, marca: fr.pelado ? 'Pelado propio' : 'Exprimido propio', cantidad: j, precio: cst.faltan.length ? 0 : Math.round(cst.total), nota: `${fr.pelado ? 'Pelado' : 'Exprimido'} de ${fG(l)} de ${fr.nombre.toLowerCase()}${cst.faltan.length ? ' (sin precio de la fruta)' : ''}`, exprimido: p.id, creado: new Date().toISOString() };
          p.compraJugo = c.id; S.producciones.push(p); S.compras.push(c); guardar();
          toast(`${fr.pelado ? 'Pelado' : 'Exprimido'} registrado: ${fPct(j / l)} ${W.de}`, 'ok'); reemplazar('producir', { tab: 'exprimido', fruta: fr.id });
        };
        const r = j / l; if (r > (fr.pelado ? 0.95 : 0.8) || r < 0.1) confirmar('Revisá los números', `${fG(l)} de fruta y ${fG(j)} de jugo da ${fPct(r)}, que es raro. ¿Lo registro igual?`, 'Registrar', hacer); else hacer();
      };
    } };
}
/* ----- Pesaje de huevos ----- */
const HUEVOS = { entero: { mp: 'mp-huevo-entero', nombre: 'Huevo entero', plural: 'huevos', ref: 57.25 }, yema: { mp: 'mp-yema', nombre: 'Yema', plural: 'yemas', ref: 18.25 } };
function promHuevo(tipo) {
  const xs = (S.pesajesHuevos || []).filter((x) => x.tipo === tipo && !x.anulado && x.unidades > 0 && x.g > 0);
  if (!xs.length) return { g: HUEVOS[tipo].ref, n: 0, unidades: 0, ref: true };
  const u = xs.reduce((a, x) => a + x.unidades, 0), g = xs.reduce((a, x) => a + x.g, 0);
  return { g: g / u, n: xs.length, unidades: u, ref: false };
}
function equivHuevo(mpId, g) {
  const t = Object.keys(HUEVOS).find((k) => HUEVOS[k].mp === mpId); if (!t || !(g > 0)) return '';
  const p = promHuevo(t); const n = g / p.g;
  /* En bloque y con corte de línea: si no, en el celular ensanchaba la columna y las demás cantidades quedaban fuera de la pantalla (arreglo 13/12/2026). */
  return `<small class="mut" style="display:block;white-space:normal;min-width:7em">≈ ${fNum(n, n < 10 ? 1 : 0)} ${HUEVOS[t].plural} (${fNum(p.g, 1)} g c/u${p.ref ? ', pesaje 21/10/2026' : ', promedio real'})</small>`;
}
V.huevos = (st) => {
  const tipo = st.tipo || 'yema';
  const xs = (S.pesajesHuevos || []).filter((x) => !x.anulado).sort((a, b) => b.fecha.localeCompare(a.fecha) || b.creado.localeCompare(a.creado));
  const porMes = (t) => { const r = {}; for (const x of xs.filter((y) => y.tipo === t)) { const k = x.fecha.slice(5, 7); const o = (r[k] = r[k] || { u: 0, g: 0 }); o.u += x.unidades; o.g += x.g; } return r; };
  return { titulo: 'Pesaje de huevos', html: `
    <div class="grid2">${Object.entries(HUEVOS).map(([k, h]) => { const p = promHuevo(k); return `<div class="card"><p class="lbl">${h.nombre}</p><p class="big-name">${fNum(p.g, 1)} g</p><p class="mut">${p.ref ? 'Pesaje del 21/10/2026 (todavía sin pesajes en la app)' : `promedio de ${fNum(p.unidades)} ${h.plural} en ${p.n} ${p.n === 1 ? 'pesaje' : 'pesajes'}`}</p></div>`; }).join('')}</div>
    ${(() => { const bs = basesActivas().filter((b) => usoHuevosN(b.id)); return bs.length ? `<p class="lbl">Huevos usados por tanda</p><div class="list">${bs.map((b) => `<div class="li static"><span>${esc(b.nombre.replace(/^Base /, ''))}<br><small class="mut">${usoHuevosN(b.id)} ${usoHuevosN(b.id) === 1 ? 'base confirmada' : 'bases confirmadas'}</small><br><b>${usoHuevosTxt(b.id)}</b></span></div>`).join('')}</div>` : ''; })()}
    <form id="f-hu" class="form">
      <div class="chips" role="group" aria-label="Qué pesás">${Object.entries(HUEVOS).map(([k, h]) => `<button type="button" class="chip" aria-pressed="${k === tipo}" data-tipo="${k}">${k === 'entero' ? 'Huevos enteros (sin cáscara)' : 'Yemas solas'}</button>`).join('')}</div>
      <label for="hu-u">Cantidad de ${HUEVOS[tipo].plural}</label><input id="hu-u" inputmode="numeric" required autocomplete="off" placeholder="ej.: 12">
      <label for="hu-g">Peso total (g)</label><input id="hu-g" inputmode="decimal" required autocomplete="off" placeholder="ej.: 220">
      <p class="big-name" id="hu-r"></p>
      <label for="hu-f">Fecha</label><input id="hu-f" type="date" value="${hoy()}">
      <label for="hu-n">Nota (opcional)</label><input id="hu-n" autocomplete="off" placeholder="ej.: maple de huevos grandes">
      <button class="btn primary wide" type="submit">Guardar pesaje</button>
      <p class="hint">Pesá sin cáscara (y sin clara, si son yemas). Con más pesajes el promedio es más preciso. Las bases muestran cuántos huevos o yemas equivalen a los gramos de la receta usando este promedio.</p>
    </form>
    ${xs.length ? `${Object.entries(HUEVOS).map(([k, h]) => { const pm = porMes(k); const ks = Object.keys(pm).sort(); return ks.length > 1 ? `<p class="lbl">${h.nombre}: por mes</p><div class="list">${ks.map((m) => `<div class="li static"><span>${MESES[+m - 1]}</span><span class="qty">${fNum(pm[m].g / pm[m].u, 1)} g</span></div>`).join('')}</div>` : ''; }).join('')}
    <p class="lbl">Pesajes</p><div class="list">${xs.slice(0, 30).map((x) => `<div class="li static"><span><small class="mut">${fFecha(x.fecha)}</small><br>${fNum(x.unidades)} ${HUEVOS[x.tipo].plural} = ${fG(x.g)}${x.nota ? `<small class="mut"> · ${esc(x.nota)}</small>` : ''}</span><span class="qty">${fNum(x.g / x.unidades, 1)} g<button type="button" class="linkbtn danger-t hu-del" data-id="${x.id}">anular</button></span></div>`).join('')}</div>` : ''}`,
    after() {
      document.querySelectorAll('[data-tipo]').forEach((b) => (b.onclick = () => reemplazar('huevos', { tipo: b.dataset.tipo })));
      const rr = () => { const u = numIn($('#hu-u').value), g = numIn($('#hu-g').value); $('#hu-r').textContent = u > 0 && g > 0 ? `${fNum(g / u, 1)} g por ${tipo === 'entero' ? 'huevo' : 'yema'}` : ''; };
      $('#hu-u').oninput = rr; $('#hu-g').oninput = rr;
      $('#f-hu').onsubmit = (e) => {
        e.preventDefault();
        const u = Math.round(numIn($('#hu-u').value)), g = numIn($('#hu-g').value);
        if (!(u > 0) || !(g > 0)) { toast('Anotá la cantidad y el peso', 'err'); return; }
        const guardarP = () => { S.pesajesHuevos = S.pesajesHuevos || []; S.pesajesHuevos.push({ id: uid('hu'), tipo, unidades: u, g, fecha: $('#hu-f').value || hoy(), nota: $('#hu-n').value.trim(), creado: new Date().toISOString() }); guardar(); toast('Pesaje guardado', 'ok'); reemplazar('huevos', { tipo }); };
        const c = g / u, ref = HUEVOS[tipo].ref; if (c > ref * 1.6 || c < ref * 0.5) confirmar('Revisá los números', `Da ${fNum(c, 1)} g por ${tipo === 'entero' ? 'huevo' : 'yema'}, muy distinto de lo habitual (${fNum(ref, 1)} g). ¿Lo guardo igual?`, 'Guardar', guardarP); else guardarP();
      };
      document.querySelectorAll('.hu-del').forEach((b) => (b.onclick = () => confirmar('Anular pesaje', 'Deja de contar para el promedio.', 'Anular', () => { const x = S.pesajesHuevos.find((y) => y.id === b.dataset.id); if (x) x.anulado = true; guardar(); render(); }, true)));
    } };
};
/* ----- Pesaje de envases: vacíos (tara) y llenos por sabor ----- */
V['envases-peso'] = (st) => {
  const clase = st.clase || 'vacio'; const env = st.env || 'pote';
  const hs = S.helados.filter((h) => h.activa !== false).sort((a, b) => a.nombre.localeCompare(b.nombre));
  const xs = (S.pesajesEnv || []).filter((x) => !x.anulado).sort((a, b) => b.fecha.localeCompare(a.fecha) || b.creado.localeCompare(a.creado));
  const envN = (id) => ENVASES.find((e) => e.id === id).nombre;
  return { titulo: 'Pesaje de envases', html: `
    <p class="lbl">Envase vacío (tara)</p>
    <div class="three">${ENVASES.map((e) => { const t = promTara(e.id); return `<div class="card"><p class="lbl">${e.nombre}</p><p class="big-name">${t ? fNum(t.g, 1) + ' g' : '–'}</p><p class="mut">${t ? `promedio de ${fNum(t.unidades)} envases` : 'sin pesar'}</p></div>`; }).join('')}</div>
    <button class="btn ghost wide" data-go="informe-pesos" style="margin:8px 0">Informe de pesos por sabor (PDF)</button>
    <form id="f-pe" class="form">
      <div class="chips" role="group" aria-label="Qué pesás"><button type="button" class="chip" aria-pressed="${clase === 'vacio'}" data-cl="vacio">Envases vacíos</button><button type="button" class="chip" aria-pressed="${clase === 'lleno'}" data-cl="lleno">Envases llenos de un sabor</button></div>
      <label for="pe-e">Envase</label><select id="pe-e">${ENVASES.map((e) => `<option value="${e.id}" ${e.id === env ? 'selected' : ''}>${e.nombre}</option>`).join('')}</select>
      ${clase === 'lleno' ? `<label for="pe-h">Sabor</label><select id="pe-h"><option value="">Elegí el sabor…</option>${hs.map((h) => `<option value="${h.id}" ${st.helado === h.id ? 'selected' : ''}>${esc(h.nombre)}</option>`).join('')}</select>` : ''}
      <div class="two"><div><label for="pe-u">Cuántos envases</label><input id="pe-u" inputmode="numeric" required autocomplete="off" placeholder="ej.: 10"></div>
      <div><label for="pe-g">Peso total (g)</label><input id="pe-g" inputmode="decimal" required autocomplete="off"></div></div>
      <p class="big-name" id="pe-r"></p>
      <label for="pe-f">Fecha</label><input id="pe-f" type="date" value="${hoy()}">
      <label for="pe-n">Nota (opcional)</label><input id="pe-n" autocomplete="off" placeholder="${clase === 'vacio' ? 'ej.: con tapa, lote nuevo' : ''}">
      <button class="btn primary wide" type="submit">Guardar pesaje</button>
      <p class="hint">${clase === 'vacio' ? 'Pesá varios juntos (por ejemplo 10) <b>como se usan</b>: si el pote lleva tapa, con tapa. La app guarda el promedio por envase y lo descuenta de todas las pesadas de envases llenos, también de las que ya cargaste.' : 'Pesá varios juntos, con el envase. La app descuenta el envase vacío y el promedio neto pasa a ser el peso por envase de ese sabor (stock en kilos y merma por tanda). También podés cargar estas pesadas al registrar la producción.'}</p>
    </form>
    ${xs.length ? `<p class="lbl">Pesajes</p><div class="list">${xs.slice(0, 40).map((x) => { const t = promTara(x.env); const neto = x.clase === 'lleno' && t ? x.g / x.unidades - t.g : null; return `<div class="li static"><span><small class="mut">${fFecha(x.fecha)} · ${x.clase === 'vacio' ? 'vacíos' : esc(heladoPor(x.helado)?.nombre || '?')}</small><br>${fNum(x.unidades)} × ${esc(envN(x.env))} = ${fG(x.g)}${x.nota ? `<small class="mut"> · ${esc(x.nota)}</small>` : ''}</span><span class="qty">${x.clase === 'vacio' ? fNum(x.g / x.unidades, 1) + ' g c/u' : neto != null ? fNum(neto) + ' g netos' : 'falta tara'}<button type="button" class="linkbtn danger-t pe-del" data-id="${x.id}">anular</button></span></div>`; }).join('')}</div>` : ''}`,
    after() {
      const leerSt = () => ({ clase, env: $('#pe-e').value, helado: $('#pe-h')?.value || st.helado });
      document.querySelectorAll('[data-cl]').forEach((b) => (b.onclick = () => reemplazar('envases-peso', { ...leerSt(), clase: b.dataset.cl })));
      const rr = () => { const u = numIn($('#pe-u').value), g = numIn($('#pe-g').value), e = $('#pe-e').value; if (!(u > 0 && g > 0)) { $('#pe-r').textContent = ''; return; } if (clase === 'vacio') { $('#pe-r').textContent = `${fNum(g / u, 1)} g por envase vacío`; return; } const t = promTara(e); $('#pe-r').textContent = t ? `${fNum(g / u - t.g)} g de helado por envase (${fNum(g / u)} − ${fNum(t.g, 1)} del envase)` : `${fNum(g / u)} g por envase con el envase. Falta pesar los vacíos para descontarlo.`; };
      $('#pe-u').oninput = rr; $('#pe-g').oninput = rr; $('#pe-e').onchange = rr;
      $('#f-pe').onsubmit = (e) => {
        e.preventDefault();
        const u = Math.round(numIn($('#pe-u').value)), g = numIn($('#pe-g').value), en = $('#pe-e').value, h = clase === 'lleno' ? $('#pe-h').value : null;
        if (clase === 'lleno' && !h) { toast('Elegí el sabor', 'err'); return; }
        if (!(u > 0) || !(g > 0)) { toast('Anotá cuántos envases y el peso total', 'err'); return; }
        const guardarP = () => { S.pesajesEnv = S.pesajesEnv || []; S.pesajesEnv.push({ id: uid('pe'), clase, env: en, ...(h ? { helado: h } : {}), unidades: u, g, fecha: $('#pe-f').value || hoy(), nota: $('#pe-n').value.trim(), creado: new Date().toISOString() }); guardar(); toast('Pesaje guardado', 'ok'); reemplazar('envases-peso', { clase, env: en, helado: h }); };
        const c = g / u, ref = ENVASES.find((x) => x.id === en).gProv;
        const raro = clase === 'vacio' ? c > ref * 0.3 : (c < ref * 0.5 || c > ref * 1.8);
        if (raro) confirmar('Revisá los números', `Da ${fNum(c, 1)} g por ${clase === 'vacio' ? 'envase vacío' : 'envase lleno'}, que parece ${clase === 'vacio' ? 'mucho para un envase vacío' : 'muy distinto de lo esperable'}. ¿Lo guardo igual?`, 'Guardar', guardarP); else guardarP();
      };
      document.querySelectorAll('.pe-del').forEach((b) => (b.onclick = () => confirmar('Anular pesaje', 'Deja de contar para el promedio.', 'Anular', () => { const x = S.pesajesEnv.find((y) => y.id === b.dataset.id); if (x) x.anulado = true; guardar(); render(); }, true)));
    } };
};
const MULTS = [[1 / 3, '1 vuelta'], [2 / 3, '2 vueltas'], [1, '1'], [1.5, '1,5'], [2, '2'], [3, '3']];
const fMult = (m) => (Math.abs(m - 1 / 3) < 1e-9 ? '⅓' : Math.abs(m - 2 / 3) < 1e-9 ? '⅔' : fNum(m, m % 1 ? 1 : 0));
function prodHelado(st, seg) {
  const hs = S.helados.filter((h) => h.activa !== false);
  if (!hs.length) return { titulo: 'Producir', html: `${seg}<div class="empty"><p>Para registrar helado, primero cargá el sabor: qué base usa y qué extras lleva.</p><button class="btn primary" data-go="helado-edit">Cargar helado</button></div>` };
  const h = st.helado ? heladoPor(st.helado) : null;
  const pend = prodsValidas().filter(baseAbierta).sort((a, b) => (a.base === h?.base ? -1 : 0) - (b.base === h?.base ? -1 : 0) || b.fecha.localeCompare(a.fecha));
  let detalle = '';
  if (h) {
    const sel = st.sel || pend.filter((p) => p.base === h.base).map((p) => p.id);
    const ls = lineasConLotes(h.extras.map((x) => ({ mp: x.mp, g: x.cant, unidad: mpPor(x.mp)?.unidad || 'g', chico: x.cant < 5 })), st.ov || {});
    detalle = `
      <fieldset><legend>Lote de base que se usa</legend>
      ${pend.length ? pend.map((p) => `<label class="check"><input type="checkbox" class="pb-sel" value="${p.id}" ${sel.includes(p.id) ? 'checked' : ''}> Lote ${loteDe(p)} · ${esc(baseActiva(p.base)?.nombre || p.base)}${p.mult !== 1 ? ' × ' + fMult(p.mult) : ''} <small class="mut">(${fG(kgBaseProd(p))})</small></label>`).join('') : '<p class="note warn">No hay bases registradas sin usar. Podés seguir: el helado suma stock, pero no se calcula la merma.</p>'}
      <p class="hint">Este sabor descuenta la base que usa; lo que sobra queda para otro sabor. Cuando termines con esa base, cerrala: lo que quede es merma y se reparte entre todos los sabores.</p></fieldset>
      ${ls.length ? `<p class="lbl">Extras de ${esc(h.nombre)}</p><div class="list">${ls.map((l, k) => `<div class="li static"><span>${esc(mpNombre(l.mp))}${l.lotes.length ? `<small class="mut"> · ${esc(l.lotes.map((x) => marcaDe(x.compra)).join(' + '))}</small>` : ''}</span><span class="qty"><input class="px-x" id="ph-x-${k}" data-k="${k}" inputmode="decimal" aria-label="${esc(mpNombre(l.mp))} real" value="${l.g}" style="width:6em;text-align:right"> ${l.unidad}</span></div>`).join('')}</div><p class="hint">La fórmula indica ${h.extras.map((x) => fCant(x.cant, mpPor(x.mp)?.unidad || 'g') + ' de ' + esc(mpNombre(x.mp))).join(', ')} por tanda; se propone según las tandas que van a este sabor. <b>Si pusiste otra cantidad, corregila acá</b>: se descuenta del stock y entra en el costo y la merma.</p>` : ''}
      <fieldset><legend>Envases llenados</legend>
      <p class="hint">Cuántos hiciste de cada envase y, al lado, el peso total de esos envases llenos (<b>con el envase</b>). El peso es opcional.</p>
      ${ENVASES.map((e) => { const t = promTara(e.id); return `<p class="lbl">${e.nombre} <small class="mut">${t ? '· vacío ' + fNum(t.g, 1) + ' g' : '· falta pesar el envase vacío'}</small></p><div class="ph-vs" id="ph-vs-${e.id}" data-e="${e.id}"></div><p class="hint" id="ph-wi-${e.id}"></p>`; }).join('')}
      <p class="hint">Con los pesos sale el peso promedio de cada sabor (descuenta el envase vacío de Inicio → Pesaje de envases).</p>
      <p class="hint" id="ph-esp"></p></fieldset>
      <fieldset><legend>Resto de helado</legend>
      ${restosDisponibles(h.id).map((r) => `<label class="check"><input type="checkbox" class="rs-sel" value="${r.id}" checked> Usar el resto guardado, lote ${loteDe(r)} <small class="mut">(${fG(restoG(r))})</small></label>`).join('')}
      <label for="ph-r">¿Sobró helado sin envasar? Gramos que guardás</label><input id="ph-r" inputmode="decimal" autocomplete="off" placeholder="ej.: 250 (medio pote)">
      <p class="hint">Lo que guardes queda en Stock → Semielaborados como resto de ${esc(h.nombre)}, con su lote, y se ofrece en la próxima producción de este sabor. No es merma; si lo tirás, pasa a merma.</p></fieldset>
      <fieldset><legend>¿Salió otro sabor de la misma base?</legend>
      <div id="ph-otros"></div>
      <button type="button" class="btn ghost" id="ph-add">Agregar otro sabor</button>
      <p class="hint">Ej.: 2 tandas de Base Chocolate → 2 baldes de Chocolate y 1 balde de Chocolate con Almendras. Los extras del otro sabor se calculan por la parte de tanda que le toca (podés corregirlos). La merma se calcula sobre el total.</p></fieldset>
      <p class="big-name" id="ph-merma"></p>
      <label for="ph-f">Fecha</label><input id="ph-f" type="date" value="${hoy()}">
      <label for="ph-n">Nota (opcional)</label><input id="ph-n" autocomplete="off">
      <button class="btn primary wide" id="ph-save">Registrar helado</button>`;
  }
  return { titulo: 'Producir', html: `${seg}<div class="form">
    <label for="ph-h">Sabor</label><select id="ph-h"><option value="">Elegí el sabor…</option>${hs.map((x) => `<option value="${x.id}" ${st.helado === x.id ? 'selected' : ''}>${esc(x.nombre)}</option>`).join('')}</select>${detalle}</div>`,
    after() {
      $('#ph-h').onchange = (e) => reemplazar('producir', { tab: 'helado', helado: e.target.value });
      const sv = $('#ph-save'); if (!sv) return;
      const leerSel = () => [...document.querySelectorAll('.pb-sel')].filter((c) => c.checked).map((c) => c.value);
      const filasV = (eid) => [...document.querySelectorAll(`#ph-vs-${eid} .ph-v`)].map((r) => ({ n: Math.max(0, Math.round(numIn(r.querySelector('.ph-vn').value))), g: Math.max(0, numIn(r.querySelector('.ph-vg').value)) }));
      const leerEnv = () => Object.fromEntries(ENVASES.map((e) => [e.id, filasV(e.id).reduce((a, v) => a + v.n, 0)]));
      const infoPeso = (eid) => { const el = $('#ph-wi-' + eid); const vs = filasV(eid), tot = vs.reduce((a, v) => a + v.n, 0), pes = vs.filter((v) => v.n > 0 && v.g > 0), n = pes.reduce((a, v) => a + v.n, 0), g = pes.reduce((a, v) => a + v.g, 0), t = promTara(eid); const malas = vs.filter((v) => !v.n && v.g > 0).length; el.innerHTML = (n ? `Promedio ${fNum(g / n - (t ? t.g : 0), 0)} g ${t ? 'de helado' : 'con envase'}` : '') + (malas ? ` <span class="crit-t">· hay un peso sin cantidad</span>` : ''); };
      const agregarV = (eid) => { const d = document.createElement('div'); d.className = 'two ph-v'; const e = ENVASES.find((x) => x.id === eid); d.innerHTML = `<div><label>Cuántos</label><input class="ph-vn" inputmode="numeric" placeholder="0" autocomplete="off" aria-label="${e.nombre}, cantidad"></div><div><label>Peso total (g)</label><input class="ph-vg" inputmode="decimal" autocomplete="off" placeholder="opcional" aria-label="${e.nombre}, peso total"></div>`; $('#ph-vs-' + eid).appendChild(d); d.querySelectorAll('input').forEach((x) => x.addEventListener('input', () => { infoPeso(eid); calc(); })); return d; };
      ENVASES.forEach((e) => agregarV(e.id));
      const otrosOpts = hs.filter((x) => x.id !== h.id).sort((a, b) => (a.base === h.base ? -1 : 0) - (b.base === h.base ? -1 : 0) || a.nombre.localeCompare(b.nombre));
      const filasOtros = () => [...document.querySelectorAll('.ot-row')];
      const leerOtro = (row) => { const oh = heladoPor(row.querySelector('.ot-h').value); const env = Object.fromEntries(ENVASES.map((e) => [e.id, Math.max(0, Math.round(numIn(row.querySelector(`.ot-e[data-e="${e.id}"]`).value)))])); const xs = oh ? oh.extras.map((x, k) => { const inp = row.querySelector(`.ot-x[data-k="${k}"]`); return { mp: x.mp, g: inp ? numIn(inp.value) : 0, unidad: mpPor(x.mp)?.unidad || 'g' }; }) : []; return { oh, env, xs }; };
      const sugerirOtro = (row) => { const { oh, env } = leerOtro(row); if (!oh) return; const f = fraccionTanda(oh, env); row.querySelectorAll('.ot-x').forEach((inp) => { if (inp.dataset.manual) return; const x = oh.extras[+inp.dataset.k]; inp.value = f == null ? x.cant : r5(x.cant * f); }); const av = row.querySelector('.ot-av'); av.textContent = f == null && oh.extras.length ? 'Sin rinde cargado para ese envase: revisá los gramos de extras.' : ''; };
      const pintarExtrasOtro = (row) => { const oh = heladoPor(row.querySelector('.ot-h').value); row.querySelector('.ot-xs').innerHTML = oh && oh.extras.length ? oh.extras.map((x, k) => `<label>${esc(mpNombre(x.mp))} (${mpPor(x.mp)?.unidad || 'g'})</label><input class="ot-x" data-k="${k}" inputmode="decimal" value="${x.cant}">`).join('') : oh ? '<p class="hint">Este sabor no lleva extras.</p>' : ''; row.querySelectorAll('.ot-x').forEach((i) => i.addEventListener('input', () => { i.dataset.manual = '1'; calc(); })); sugerirOtro(row); };
      $('#ph-add').onclick = () => {
        const div = document.createElement('div'); div.className = 'ot-row card';
        div.innerHTML = `<label>Sabor</label><select class="ot-h"><option value="">Elegí…</option>${otrosOpts.map((x) => `<option value="${x.id}">${esc(x.nombre)}</option>`).join('')}</select>
          <div class="three">${ENVASES.map((e) => `<div><label>${e.corto}</label><input class="ot-e" data-e="${e.id}" inputmode="numeric" placeholder="0" autocomplete="off"></div>`).join('')}</div>
          <div class="ot-xs"></div><p class="hint warn-t ot-av"></p><button type="button" class="linkbtn ot-del">Quitar este sabor</button>`;
        $('#ph-otros').appendChild(div);
        div.querySelector('.ot-h').onchange = () => { pintarExtrasOtro(div); calc(); };
        div.querySelectorAll('.ot-e').forEach((i) => i.addEventListener('input', () => { sugerirOtro(div); calc(); }));
        div.querySelector('.ot-del').onclick = () => { div.remove(); calc(); };
      };
      const leerRestos = () => [...document.querySelectorAll('.rs-sel')].filter((c) => c.checked).map((c) => { const src = S.producciones.find((x) => x.id === c.value); return { prod: c.value, g: restoG(src), lote: loteDe(src) }; });
      const tandasSel = () => leerSel().reduce((a, id) => a + (S.producciones.find((x) => x.id === id)?.mult || 1), 0);
      const factorPrincipal = () => { const t = tandasSel() || 1; const otros = filasOtros().map(leerOtro).filter((o) => o.oh); const fp0 = fraccionTanda(h, leerEnv()); if (fp0 > 0) return fp0; /* regla 2: los extras van según los envases de este sabor */ if (!otros.length) return t; const usado = otros.reduce((a, o) => a + (fraccionTanda(o.oh, o.env) || 0), 0); const fp = fraccionTanda(h, leerEnv()); return Math.max(0, fp != null && !h.extras.length ? fp : Math.min(t, Math.max(0, t - usado))); };
      const extrasPrincipal = () => { const f = factorPrincipal(); return h.extras.map((x) => ({ mp: x.mp, g: f === 1 ? x.cant : r5(x.cant * f), unidad: mpPor(x.mp)?.unidad || 'g', chico: x.cant < 5 })); };
      const extrasReales = () => extrasPrincipal().map((x, k) => { const el = $('#ph-x-' + k); return el && el.dataset.manual ? { ...x, g: Math.max(0, numIn(el.value)), editado: true } : x; });
      document.querySelectorAll('.px-x').forEach((i) => i.addEventListener('input', () => { i.dataset.manual = '1'; calc(); }));
      const calc = () => {
        const ids0 = leerSel(); const env = leerEnv(); const cj = conjuntoBases(ids0); const ids = ids0.length ? cj.ids : [];
        const gBase = ids0.length ? cj.queda : 0;
        extrasPrincipal().forEach((x, k) => { const el = $('#ph-x-' + k); if (el && !el.dataset.manual) el.value = x.g; }); const xp = extrasReales();
        const otros = filasOtros().map(leerOtro).filter((o) => o.oh);
        const rG = Math.max(0, numIn($('#ph-r').value)), rU = leerRestos().reduce((a, r) => a + r.g, 0);
        const sale = rG + ENVASES.reduce((a, e) => a + env[e.id] * pesoEnvase(h, e.id).g, 0) + otros.reduce((a, o) => a + ENVASES.reduce((b, e) => b + o.env[e.id] * pesoEnvase(o.oh, e.id).g, 0), 0);
        const entra = gBase + rU + xp.filter((x) => x.unidad === 'g').reduce((a, x) => a + x.g, 0) + otros.reduce((a, o) => a + o.xs.filter((x) => x.unidad === 'g').reduce((b, x) => b + x.g, 0), 0);
        const tandas = tandasSel();
        const rin = Object.entries(h.rinde || {}).filter(([, v]) => v > 0);
        $('#ph-esp').innerHTML = rin.length && tandas ? 'Según la fórmula: ' + rin.map(([k, v]) => { const n = Math.round(v * tandas * 10) / 10; const e = ENVASES.find((x) => x.id === k); return `${fNum(n, n % 1 ? 1 : 0)} ${(n === 1 ? e.nombre : e.corto).toLowerCase()}`; }).join(' o ') + ` con ${fMult(tandas)} ${tandas === 1 ? 'tanda' : 'tandas'}${h.vueltasPorTanda ? ` (${fNum(tandas * h.vueltasPorTanda, 0)} vueltas de máquina)` : ''}.` : '';
        $('#ph-merma').innerHTML = !ids.length || !sale ? '' : `Usa ${fG(sale - (entra - gBase))} de base${cj.usada > 0 ? ` (había ${fG(cj.gBase)}, otros sabores ya usaron ${fG(cj.usada)})` : ` de ${fG(gBase)}`}<br><small class="mut">helado ${fG(sale)}${rG ? ' (con ' + fG(rG) + ' de resto guardado)' : ''} − agregados ${fG(entra - gBase - rU)}${rU ? ' − resto anterior ' + fG(rU) : ''}</small><br><span class="${entra - sale < 0 ? 'crit-t' : ''}">${entra - sale < 0 ? 'Falta base: ' + fG(sale - entra) + ' más de lo que queda. Revisá los envases o el peso.' : 'Queda ' + fG(entra - sale) + ' de base para otro sabor o merma al cerrar'}</span>${ENVASES.some((e) => env[e.id] && pesoEnvase(h, e.id).prov) ? '<br><small class="mut">con peso provisorio de envase</small>' : ''}`;
      };
      document.querySelectorAll('.pb-sel, #ph-r').forEach((x) => x.addEventListener('input', calc)); document.querySelectorAll('.rs-sel').forEach((x) => x.addEventListener('change', calc)); document.querySelectorAll('.pb-sel').forEach((x) => x.addEventListener('change', calc)); calc();
      sv.onclick = () => {
        const envases = leerEnv();
        if (!Object.values(envases).some((n) => n > 0)) { toast('Anotá cuántos envases llenaste', 'err'); return; }
        const pesajesLlenos = {};
        for (const e of ENVASES) { const vs = filasV(e.id); if (vs.some((v) => !v.n && v.g > 0)) { toast(`${e.nombre}: hay un peso sin la cantidad de envases`, 'err'); return; } const pes = vs.filter((v) => v.n > 0 && v.g > 0); if (pes.length) pesajesLlenos[e.id] = { n: pes.reduce((a, v) => a + v.n, 0), g: pes.reduce((a, v) => a + v.g, 0) }; }
        const ids = leerSel(); const rG = Math.round(Math.max(0, numIn($('#ph-r').value))), rUs = leerRestos();
        const otros = filasOtros().map(leerOtro).filter((o) => o.oh && Object.values(o.env).some((n) => n > 0));
        if (filasOtros().some((r) => !r.querySelector('.ot-h').value)) { toast('Elegí el sabor de cada fila o quitala', 'err'); return; }
        if (filasOtros().length !== otros.length) { toast('Anotá los envases del otro sabor', 'err'); return; }
        const xp = extrasReales().filter((x) => x.g > 0);
        const todas = lineasConLotes([...xp, ...otros.flatMap((o) => o.xs.filter((x) => x.g > 0))], {});
        const ls = todas.slice(0, xp.length); let pos = xp.length;
        const kg = ENVASES.reduce((a, e) => a + envases[e.id] * pesoEnvase(h, e.id).g, 0);
        const p = { id: uid('pr'), tipo: 'helado', fecha: $('#ph-f').value || hoy(), helado: h.id, heladoVersion: h.version || 1, prodBases: [], envases, pesajes: {}, pesajesLlenos, kgEstimados: kg, ...(rG > 0 ? { resto: { g: rG } } : {}), ...(rUs.length ? { restosUsados: rUs } : {}),
          consumos: [...ls.map((l) => ({ mp: l.mp, g: l.g, unidad: l.unidad, lotes: l.lotes, sinLote: l.sinLote, chico: l.chico, editado: !!l.editado })), ...consumosEnvases(envases)], nota: $('#ph-n').value.trim(), creado: new Date().toISOString() };
        vincularBases(p, ids);
        if (!h.base && ids.length) { const b0 = S.producciones.find((x) => x.id === ids[0]); if (b0) h.base = b0.base; }
        S.producciones.push(p);
        if (otros.length) {
          p.grupo = p.grupo || uid('gr');
          for (const o of otros) {
            const n = o.xs.filter((x) => x.g > 0).length; const lo = todas.slice(pos, pos + n); pos += n;
            S.producciones.push({ id: uid('pr'), tipo: 'helado', fecha: p.fecha, helado: o.oh.id, heladoVersion: o.oh.version || 1, prodBases: [...p.prodBases], reglaBase: p.prodBases.length ? 2 : undefined, grupo: p.grupo, envases: o.env, pesajes: {}, kgEstimados: ENVASES.reduce((a, e) => a + o.env[e.id] * pesoEnvase(o.oh, e.id).g, 0),
              consumos: [...lo.map((l) => ({ mp: l.mp, g: l.g, unidad: l.unidad, lotes: l.lotes, sinLote: l.sinLote })), ...consumosEnvases(o.env)], nota: p.nota, creado: new Date().toISOString() });
          }
        }
        guardar(); toast(otros.length ? `Registrados ${otros.length + 1} sabores de la misma base. Stock actualizado.` : 'Helado registrado. Base usada y stock actualizado.', 'ok'); pila = [{ v: 'inicio' }]; ir('prod-ver', { id: p.id });
      };
    } };
}

/* ----- Historial ----- */
function prodTitulo(p) {
  if (p.tipo === 'exprimido') return `${frutaDe(p).pelado ? 'Pelado' : 'Exprimido'} de ${frutaDe(p).nombre.toLowerCase()} (${fG(p.limonG)} → ${fG(p.jugoG)})`;
  if (p.tipo === 'base') { const b = baseVersion(p.base, p.baseVersion) || baseActiva(p.base); return `${b?.nombre || p.base}${p.mult !== 1 ? ' × ' + fMult(p.mult) : ''}`; }
  return `Helado ${heladoPor(p.helado)?.nombre || ''}`;
}
function historialLista() {
  const ps = [...S.producciones].sort((a, b) => (b.fecha + b.creado).localeCompare(a.fecha + a.creado));
  const nRc = planRecalculo().length;
  return (nRc ? `<div class="note warn">Hay ${nRc} ${nRc === 1 ? 'grupo' : 'grupos'} de producciones con la regla anterior de base (entera por sabor). <button class="linkbtn" data-go="recalc-base">Recalcular con la regla nueva</button></div>` : '') + (ps.length ? `<div class="list">${ps.map((p) => `<button class="li ${p.anulada ? 'anul' : ''}" data-go="prod-ver" data-id="${p.id}"><span><small class="mut">Lote ${loteDe(p)} · ${p.tipo === 'base' ? 'Base' : p.tipo === 'exprimido' ? 'Fruta preparada' : 'Helado'}</small><br>${esc(prodTitulo(p))}</span><span class="mut">${p.anulada ? 'anulada' : p.tipo === 'helado' ? ENVASES.filter((e) => p.envases[e.id]).map((e) => p.envases[e.id] + ' ' + e.corto.toLowerCase()).join(', ') : p.tipo === 'exprimido' ? fPct(p.jugoG / p.limonG) + (frutaDe(p).pelado ? ' aprovechable' : ' de jugo') : p.usadaEn || p.cerrada ? 'cerrada' : conjuntoBases([p.id]).miembros.length ? 'abierta' : 'espera helado'}</span></button>`).join('')}</div>` : '<div class="empty"><p>Todavía no hay producciones registradas.</p><button class="btn primary" data-go="producir">Producir</button></div>');
}
/* ----- Resumen de producción por día, semana (lunes a domingo), mes y temporada (pedido del usuario 6/12/2026) -----
   Temporada: empieza el lunes de la primera semana registrada en el historial de ventas de esa temporada (dato real, no calculado por Pascua).
   La que está en curso no tiene fin confirmado: llega hasta hoy (el usuario va a confirmar la fecha de cierre de la 26-27). */
/* Domingo de Pascua (algoritmo de Gauss/Meeus, calendario gregoriano) */
function pascua(y) { const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1; return `${y}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`; }
/* Regla confirmada por el usuario 6/12/2026: la temporada va del lunes siguiente a Pascua hasta el domingo de Pascua del año siguiente
   (26-27 cierra el 28/3/2027; 27-28 arranca el 29/3/2027). Las temporadas pasadas usan el inicio real del historial de ventas. */
function temporadasDef() {
  const ini = {}; for (const f of HIST?.filas || []) if (!ini[f[0]] || f[3] < ini[f[0]]) ini[f[0]] = f[3];
  const yUlt = Math.max(2026, ...Object.keys(ini).map((k) => 2000 + +k.slice(0, 2)));
  for (let y = yUlt + 1; y <= +hoy().slice(0, 4) + 1; y++) { const k = `${String(y % 100).padStart(2, '0')}-${String((y + 1) % 100).padStart(2, '0')}`; if (!ini[k]) ini[k] = sumarDias(pascua(y), 1); }
  for (const [k, v] of Object.entries(S.config.temporadas || {})) ini[k] = v.desde;
  return Object.entries(ini).sort((a, b) => a[1].localeCompare(b[1])).map(([k, d], n, arr) => ({ id: k, desde: d, hasta: S.config.temporadas?.[k]?.hasta || (arr[n + 1] ? sumarDias(arr[n + 1][1], -1) : pascua(+d.slice(0, 4) + 1)) }));
}
const sumarDias = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
function periodoDe(modo, f) {
  if (modo === 'dia') return { desde: f, hasta: f, nom: new Date(f + 'T12:00:00').toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) };
  if (modo === 'semana') { const l = lunesDe(f), d = sumarDias(l, 6); return { desde: l, hasta: d, nom: `Semana del ${fFecha(l)} al ${fFecha(d)}` }; }
  if (modo === 'mes') { const d = f.slice(0, 8) + '01'; const h = new Date(+f.slice(0, 4), +f.slice(5, 7), 0); return { desde: d, hasta: `${f.slice(0, 8)}${String(h.getDate()).padStart(2, '0')}`, nom: `${['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'][+f.slice(5, 7) - 1]} ${f.slice(0, 4)}` }; }
  const ts = temporadasDef(); const t = [...ts].reverse().find((x) => x.desde <= f);
  if (!t) return { desde: '0000-01-01', hasta: sumarDias(ts[0]?.desde || f, -1), nom: 'Antes de las temporadas registradas' };
  return { desde: t.desde, hasta: t.hasta || '9999-12-31', nom: `Temporada ${t.id}`, sub: `desde el ${fFecha(t.desde)}${' hasta el ' + fFecha(t.hasta)}${t.desde <= hoy() && hoy() <= t.hasta ? ' · en curso' : ''}`, t };
}
function resumenProd(desde, hasta) {
  const ps = prodsValidas().filter((p) => p.fecha >= desde && p.fecha <= hasta);
  const bases = {}, hel = {}, fruta = {}, huevos = { u: 0, e: 0, y: 0 };
  for (const p of ps) {
    if (p.tipo === 'base') { const n = (baseVersion(p.base, p.baseVersion) || baseActiva(p.base))?.nombre || p.base; const o = (bases[n] = bases[n] || { t: 0, kg: 0, n: 0 }); o.t += p.mult || 1; o.kg += kgBaseProd(p); o.n++; }
    else if (p.tipo === 'helado') { const n = heladoPor(p.helado)?.nombre || '?'; const o = (hel[n] = hel[n] || { env: {}, kg: 0 }); for (const e of ENVASES) o.env[e.id] = (o.env[e.id] || 0) + (p.envases?.[e.id] || 0); o.kg += kgHelado(p); }
    for (const c of p.consumos || []) if (c.mp === HUEVOS_ID) { huevos.u += c.g; if (c.huevos) { huevos.e += c.huevos.enteros || 0; huevos.y += c.huevos.yemas || 0; } }
    if (p.tipo === 'exprimido') { const n = frutaDe(p).nombre; const o = (fruta[n] = fruta[n] || { in: 0, out: 0, pel: frutaDe(p).pelado }); o.in += p.limonG || 0; o.out += p.jugoG || 0; }
  }
  const vistos = new Set(); let mermaG = 0, baseCerr = 0, abiertas = 0;
  for (const p of ps.filter((x) => x.tipo === 'helado')) { const k = p.grupo || p.id; if (vistos.has(k)) continue; vistos.add(k); const m = mermaDe(p); if (!m) continue; if (m.abierta) { abiertas++; continue; } mermaG += m.merma; baseCerr += m.gBase; }
  const dias = new Set(ps.map((p) => p.fecha)).size;
  return { ps, bases, hel, fruta, huevos, mermaG, baseCerr, abiertas, dias };
}
function historialResumen(st) {
  const modo = st.tab; const f = st.f || hoy(); const per = periodoDe(modo, f);
  const r = resumenProd(per.desde, per.hasta);
  const totEnv = Object.fromEntries(ENVASES.map((e) => [e.id, Object.values(r.hel).reduce((a, o) => a + (o.env[e.id] || 0), 0)]));
  const kgH = Object.values(r.hel).reduce((a, o) => a + o.kg, 0), tB = Object.values(r.bases).reduce((a, o) => a + o.t, 0), kgB = Object.values(r.bases).reduce((a, o) => a + o.kg, 0);
  const envTxt = (env) => ENVASES.filter((e) => env[e.id]).map((e) => `${env[e.id]} ${(env[e.id] === 1 ? e.nombre : e.corto).toLowerCase()}`).join(' · ') || '0';
  const ultimo = modo === 'temporada' ? per.hasta >= hoy() : per.hasta >= hoy();
  return `<div style="display:grid;grid-template-columns:52px 1fr 52px;gap:8px;align-items:center;margin-bottom:10px"><button class="btn ghost" id="hr-prev" aria-label="Anterior" style="padding:10px 0">‹</button><div style="text-align:center"><b>${esc(per.nom)}</b>${per.sub ? `<br><small class="mut">${esc(per.sub)}</small>` : ''}</div><button class="btn ghost" id="hr-next" aria-label="Siguiente" style="padding:10px 0" ${ultimo ? 'disabled' : ''}>›</button></div>
    <div style="display:grid;grid-template-columns:1fr auto;gap:8px;align-items:end;margin-bottom:12px"><div><label for="hr-f">Ir a la fecha</label><input id="hr-f" type="date" value="${esc(f)}" max="${hoy()}"></div><button class="btn ghost" id="hr-xls">Bajar a Excel</button></div>
    <button class="btn primary wide" data-go="informe" data-tipo="prod" data-per="${modo}" data-ref="${f}" style="margin-bottom:12px">Ver informe visual (PDF)</button>
    <div class="grid2"><div class="card"><p class="lbl">Bases</p><p class="big-name">${fNum(tB, tB % 1 ? 1 : 0)} ${tB === 1 ? 'tanda' : 'tandas'}</p><p class="mut">${fG(kgB)}</p></div>
    <div class="card"><p class="lbl">Helado</p><p class="big-name">${fG(kgH)}</p><p class="mut">${envTxt(totEnv)}</p></div></div>
    <p class="hint">${r.dias} ${r.dias === 1 ? 'día' : 'días'} con producción. Merma de bases cerradas: <b>${fG(r.mermaG)}</b>${r.baseCerr ? ` (${fPct(r.mermaG / r.baseCerr)} de ${fG(r.baseCerr)})` : ''}${r.abiertas ? ` · ${r.abiertas} ${r.abiertas === 1 ? 'base abierta' : 'bases abiertas'}, sin merma todavía` : ''}. Los kilos de helado usan el peso por envase (provisorio hasta tener pesadas).</p>
    <h2 class="sec">Helado por sabor</h2>
    ${Object.keys(r.hel).length ? `<div class="list">${Object.entries(r.hel).sort((a, b) => b[1].kg - a[1].kg).map(([n, o]) => `<div class="li static"><span>${esc(n)}<br><small class="mut">${envTxt(o.env)}</small></span><span class="qty">${fG(o.kg)}</span></div>`).join('')}</div>` : '<p class="hint">Sin helado en este período.</p>'}
    <h2 class="sec">Bases</h2>
    ${Object.keys(r.bases).length ? `<div class="list">${Object.entries(r.bases).sort((a, b) => b[1].kg - a[1].kg).map(([n, o]) => `<div class="li static"><span>${esc(n)}<br><small class="mut">${fNum(o.t, o.t % 1 ? 2 : 0)} ${o.t === 1 ? 'tanda' : 'tandas'}</small></span><span class="qty">${fG(o.kg)}</span></div>`).join('')}</div>` : '<p class="hint">Sin bases en este período.</p>'}
    ${Object.keys(r.fruta).length ? `<h2 class="sec">Fruta preparada</h2><div class="list">${Object.entries(r.fruta).map(([n, o]) => `<div class="li static"><span>${esc(n)}<br><small class="mut">${fG(o.in)} → ${fG(o.out)}</small></span><span class="qty">${fPct(o.in ? o.out / o.in : 0)}</span></div>`).join('')}</div>` : ''}
    ${(() => { const bj = bajasDe(per.desde, per.hasta); if (!bj.length) return ''; const g = {}; for (const a of bj) { const k = a.motivo; const o = (g[k] = g[k] || {}); o[a.envase] = (o[a.envase] || 0) - a.delta; } return `<h2 class="sec">Bajas de stock (sin venta)</h2><div class="list">${Object.entries(g).map(([m, o]) => `<div class="li static"><span>${esc(m)}</span><span class="qty">${envTxt(o)}</span></div>`).join('')}</div>`; })()}
    ${r.huevos.u ? `<h2 class="sec">Huevos usados</h2><div class="list"><div class="li static"><span>${fNum(r.huevos.e)} enteros + ${fNum(r.huevos.y)} para yemas</span><span class="qty">${fNum(r.huevos.u)} huevos</span></div></div>` : ''}
    ${modo === 'dia' && r.ps.length ? `<h2 class="sec">Producciones del día</h2><div class="list">${r.ps.map((p) => `<button class="li" data-go="prod-ver" data-id="${p.id}"><span>${esc(prodTitulo(p))}<br><small class="mut">Lote ${loteDe(p)}</small></span><span class="mut">›</span></button>`).join('')}</div>` : ''}`;
}
function excelResumen(modo, f) {
  const per = periodoDe(modo, f); const r = resumenProd(per.desde, per.hasta);
  const hojas = [
    ['Resumen', ['Dato', 'Valor'], [['Período', per.nom], ['Desde', fFecha(per.desde)], ['Hasta', fFecha(per.hasta)], ['Días con producción', r.dias], ['Tandas de base', Object.values(r.bases).reduce((a, o) => a + o.t, 0)], ['Kg de base', Object.values(r.bases).reduce((a, o) => a + o.kg, 0) / 1000], ...ENVASES.map((e) => [e.corto, Object.values(r.hel).reduce((a, o) => a + (o.env[e.id] || 0), 0)]), ['Kg de helado (estimado)', Object.values(r.hel).reduce((a, o) => a + o.kg, 0) / 1000], ['Merma de bases cerradas (kg)', r.mermaG / 1000], ['Huevos usados (unidades)', r.huevos.u], ['Bases abiertas (sin merma todavía)', r.abiertas]]],
    ['Helado por sabor', ['Sabor', ...ENVASES.map((e) => e.corto), 'Kg (estimado)'], Object.entries(r.hel).sort((a, b) => a[0].localeCompare(b[0])).map(([n, o]) => [n, ...ENVASES.map((e) => o.env[e.id] || 0), o.kg / 1000])],
    ['Bajas de stock', ['Fecha', 'Sabor', 'Envase', 'Cantidad', 'Motivo', 'Nota'], bajasDe(per.desde, per.hasta).map((a) => [fFecha(a.fecha), heladoPor(a.ref)?.nombre || '', ENVASES.find((e) => e.id === a.envase)?.nombre || '', -a.delta, a.motivo, a.nota || ''])],
    ['Fruta preparada', ['Fruta', 'Kg fruta', 'Kg obtenidos', 'Rendimiento'], Object.entries(r.fruta).map(([n, o]) => [n, o.in / 1000, o.out / 1000, o.in ? o.out / o.in : 0])],
    ['Bases', ['Base', 'Tandas', 'Kg'], Object.entries(r.bases).sort((a, b) => a[0].localeCompare(b[0])).map(([n, o]) => [n, o.t, o.kg / 1000])],
    ['Producciones', ['Fecha', 'Lote', 'Tipo', 'Producto', 'Tandas', ...ENVASES.map((e) => e.corto), 'Kg', 'Nota'], [...r.ps].sort((a, b) => (a.fecha + (a.creado || '')).localeCompare(b.fecha + (b.creado || ''))).map((p) => [fFecha(p.fecha), loteDe(p), p.tipo === 'base' ? 'Base' : p.tipo === 'exprimido' ? 'Fruta' : 'Helado', prodTitulo(p), p.tipo === 'base' ? p.mult || 1 : '', ...ENVASES.map((e) => p.envases?.[e.id] || 0), (p.tipo === 'base' ? kgBaseProd(p) : p.tipo === 'helado' ? kgHelado(p) : p.jugoG || 0) / 1000, p.nota || ''])],
  ];
  const sufijo = modo === 'dia' ? per.desde : modo === 'semana' ? 'semana-' + per.desde : modo === 'mes' ? per.desde.slice(0, 7) : 'temporada-' + (per.t?.id || per.desde);
  bajarXlsx(`produccion-${sufijo}.xlsx`, hojas); toast('Planilla bajada', 'ok');
}
/* ----- Resumen de compras (pedido del usuario 6/12/2026): día, semana, mes, temporada y general; bajable a Excel. Sin stock inicial ni jugos internos. ----- */
function periodoCompras(modo, f) { return modo === 'general' ? { desde: '0000-01-01', hasta: '9999-12-31', nom: 'Todas las compras' } : periodoDe(modo, f); }
function resumenCompras(desde, hasta) {
  const cs = S.compras.filter((c) => !c.anulada && !c.inicial && !c.exprimido && c.fecha >= desde && c.fecha <= hasta);
  const porMp = {}, porProv = {};
  for (const c of cs) { const m = mpPor(c.mp); const n = m?.nombre || c.mp; const o = (porMp[n] = porMp[n] || { cant: 0, u: m?.unidad || '', pesos: 0, n: 0, sinP: 0 }); o.cant += c.cantidad; o.pesos += c.precio || 0; o.n++; if (!(c.precio > 0)) o.sinP++;
    const pv = c.proveedor || 'Sin proveedor'; const q = (porProv[pv] = porProv[pv] || { pesos: 0, recibos: new Set(), n: 0 }); q.pesos += c.precio || 0; q.recibos.add(c.recibo || c.id); q.n++; }
  return { cs, porMp, porProv, total: cs.reduce((a, c) => a + (c.precio || 0), 0), sinPrecio: cs.filter((c) => !(c.precio > 0)).length, recibos: new Set(cs.map((c) => c.recibo || c.id)).size };
}
function excelCompras(modo, f) {
  const per = periodoCompras(modo, f); const r = resumenCompras(per.desde, per.hasta);
  const hojas = [
    ['Resumen', ['Dato', 'Valor'], [['Período', per.nom], ...(modo === 'general' ? [] : [['Desde', fFecha(per.desde)], ['Hasta', fFecha(per.hasta)]]), ['Compras (renglones)', r.cs.length], ['Recibos', r.recibos], ['Total $', r.total], ['Renglones sin precio', r.sinPrecio]]],
    ['Por materia prima', ['Materia prima', 'Cantidad', 'Unidad', 'Total $', 'Precio promedio por kg/l/unidad', 'Compras', 'Sin precio'], Object.entries(r.porMp).sort((a, b) => b[1].pesos - a[1].pesos).map(([n, o]) => [n, o.u === 'unidad' ? o.cant : o.cant / 1000, o.u === 'unidad' ? 'unidades' : o.u === 'ml' ? 'litros' : 'kg', o.pesos, o.cant ? Math.round(o.pesos / (o.u === 'unidad' ? o.cant : o.cant / 1000)) : '', o.n, o.sinP])],
    ['Por proveedor', ['Proveedor', 'Total $', 'Recibos', 'Renglones'], Object.entries(r.porProv).sort((a, b) => b[1].pesos - a[1].pesos).map(([n, o]) => [n, o.pesos, o.recibos.size, o.n])],
    ['Compras', ['Fecha', 'Proveedor', 'Comprobante', 'Número', 'Materia prima', 'Marca', 'Cantidad', 'Unidad', 'Total $', 'Nota'], [...r.cs].sort((a, b) => (a.fecha + (a.creado || '')).localeCompare(b.fecha + (b.creado || ''))).map((c) => { const m = mpPor(c.mp); return [fFecha(c.fecha), c.proveedor || '', c.compTipo ? TIPO_COMP[c.compTipo] : '', c.compNro || '', m?.nombre || c.mp, c.marca || '', m?.unidad === 'unidad' ? c.cantidad : c.cantidad / 1000, m?.unidad === 'unidad' ? 'unidades' : m?.unidad === 'ml' ? 'litros' : 'kg', c.precio || 0, c.nota || '']; })],
  ];
  const suf = modo === 'general' ? 'todas-' + hoy() : modo === 'dia' ? per.desde : modo === 'semana' ? 'semana-' + per.desde : modo === 'mes' ? per.desde.slice(0, 7) : 'temporada-' + (per.t?.id || per.desde);
  bajarXlsx(`compras-${suf}.xlsx`, hojas); toast('Planilla bajada', 'ok');
}
V['compras-resumen'] = (st) => {
  const tab = st.tab || 'semana', f = st.f || hoy(); const per = periodoCompras(tab, f); const r = resumenCompras(per.desde, per.hasta);
  const seg = `<div class="seg" role="tablist" style="margin-bottom:12px">${[['dia', 'Día'], ['semana', 'Semana'], ['mes', 'Mes'], ['temporada', 'Temp.'], ['general', 'Todo']].map(([k, t]) => `<button role="tab" aria-selected="${tab === k}" data-tab-set="${k}">${t}</button>`).join('')}</div>`;
  const ultimo = per.hasta >= hoy();
  const cantTxt = (o) => o.u === 'unidad' ? fNum(o.cant) + ' unidades' : fCant(o.cant, o.u);
  /* PDF en hoja horizontal (pedido del usuario 22/12/2026, como los demás reportes): encabezado y detalle de cada compra solo al imprimir. */
  const detalle = [...r.cs].sort((a, b) => (a.fecha + (a.creado || '')).localeCompare(b.fecha + (b.creado || '')));
  const encab = `<div class="solo-print" style="flex-direction:column;margin-bottom:8px"><p class="lbl" style="margin:0">Fatto in Casa · Resumen de compras</p><p class="big-name" style="margin:2px 0">${esc(per.nom)}${tab === 'general' || per.nom.includes(fFecha(per.desde)) ? '' : ` <small class="mut">(${fFecha(per.desde)} al ${fFecha(per.hasta)})</small>`}</p><small class="mut">Generado el ${fFecha(hoy())} · ${esc(APP_VERSION)}</small></div>`;
  const tablaDet = detalle.length ? `<div class="solo-print" style="flex-direction:column"><h2 class="sec">Detalle de compras</h2><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Fecha</th><th>Proveedor</th><th>Comprobante</th><th>Materia prima</th><th>Marca</th><th class="n">Cantidad</th><th class="n">Total</th></tr></thead><tbody>${detalle.map((c) => { const m = mpPor(c.mp); return `<tr><td>${fFecha(c.fecha)}</td><td>${esc(c.proveedor || '')}</td><td>${c.compTipo ? esc(TIPO_COMP[c.compTipo] || '') : ''}${c.compNro ? ' ' + esc(c.compNro) : ''}</td><td>${esc(m?.nombre || c.mp)}</td><td>${esc(c.marca || '')}</td><td class="n">${m?.unidad === 'unidad' ? fNum(c.cantidad) + ' u.' : fCant(c.cantidad, m?.unidad || 'g')}</td><td class="n">${c.precio > 0 ? fPesos(c.precio) : '<small class="warn-t">sin precio</small>'}</td></tr>`; }).join('')}</tbody><tfoot><tr><td colspan="6">Total</td><td class="n"><b>${fPesos(r.total)}</b></td></tr></tfoot></table></div></div>` : '';
  return { titulo: 'Resumen de compras', html: encab + '<div class="no-print">' + seg + (tab === 'general' ? `<p class="big-name" style="text-align:center">${esc(per.nom)}</p>` : `<div style="display:grid;grid-template-columns:52px 1fr 52px;gap:8px;align-items:center;margin-bottom:10px"><button class="btn ghost" id="cr-prev" aria-label="Anterior" style="padding:10px 0">‹</button><div style="text-align:center"><b>${esc(per.nom)}</b>${per.sub ? `<br><small class="mut">${esc(per.sub)}</small>` : ''}</div><button class="btn ghost" id="cr-next" aria-label="Siguiente" style="padding:10px 0" ${ultimo ? 'disabled' : ''}>›</button></div>`) + `
    <div style="display:grid;grid-template-columns:1fr auto;gap:8px;align-items:end;margin-bottom:12px"><div>${tab === 'general' ? '' : `<label for="cr-f">Ir a la fecha</label><input id="cr-f" type="date" value="${esc(f)}" max="${hoy()}">`}</div><button class="btn ghost" id="cr-xls">Bajar a Excel</button></div>
    <button class="btn primary wide" id="cr-pdf" style="margin-bottom:12px">Guardar PDF</button></div>
    <div class="grid2"><div class="card"><p class="lbl">Total</p><p class="big-name">${fPesos(r.total)}</p><p class="mut">${r.recibos} ${r.recibos === 1 ? 'recibo' : 'recibos'} · ${r.cs.length} ${r.cs.length === 1 ? 'renglón' : 'renglones'}</p></div>
    <div class="card"><p class="lbl">Sin precio</p><p class="big-name">${r.sinPrecio}</p><p class="mut">renglones sin importe</p></div></div>
    <p class="hint">No incluye el stock inicial ni los jugos y fruta preparada (salen de la fruta comprada). Las compras anuladas no cuentan.</p>
    <h2 class="sec">Por materia prima</h2>
    ${Object.keys(r.porMp).length ? `<div class="list">${Object.entries(r.porMp).sort((a, b) => b[1].pesos - a[1].pesos).map(([n, o]) => `<div class="li static"><span>${esc(n)}<br><small class="mut">${cantTxt(o)}${o.sinP ? ` · <span class="warn-t">${o.sinP} sin precio</span>` : ''}</small></span><span class="qty">${fPesos(o.pesos)}</span></div>`).join('')}</div>` : '<p class="hint">Sin compras en este período.</p>'}
    ${Object.keys(r.porProv).length ? `<h2 class="sec">Por proveedor</h2><div class="list">${Object.entries(r.porProv).sort((a, b) => b[1].pesos - a[1].pesos).map(([n, o]) => `<div class="li static"><span>${esc(n)}<br><small class="mut">${o.recibos.size} ${o.recibos.size === 1 ? 'recibo' : 'recibos'}</small></span><span class="qty">${fPesos(o.pesos)}</span></div>`).join('')}</div>` : ''}${tablaDet}`,
    after() {
      $('#cr-xls').onclick = () => excelCompras(tab, f);
      $('#cr-pdf').onclick = () => imprimirHorizontal(`Fatto in Casa - Compras ${per.nom}`);
      if (tab === 'general') return;
      $('#cr-f').onchange = (e) => { if (e.target.value) reemplazar('compras-resumen', { tab, f: e.target.value }); };
      $('#cr-prev').onclick = () => reemplazar('compras-resumen', { tab, f: moverPeriodo(tab, f, -1) });
      const nx = $('#cr-next'); if (nx) nx.onclick = () => { const n = moverPeriodo(tab, f, 1); reemplazar('compras-resumen', { tab, f: n > hoy() ? hoy() : n }); };
    } };
};
function moverPeriodo(modo, f, dir) {
  if (modo === 'dia') return sumarDias(f, dir);
  if (modo === 'semana') return sumarDias(lunesDe(f), 7 * dir);
  if (modo === 'mes') { const d = new Date(+f.slice(0, 4), +f.slice(5, 7) - 1 + dir, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`; }
  const per = periodoDe('temporada', f); return dir < 0 ? sumarDias(per.desde, -1) : sumarDias(per.hasta, 1);
}
V.historial = (st) => {
  const tab = st.tab || 'lista';
  const seg = `<div class="seg" role="tablist" style="margin-bottom:12px">${[['lista', 'Lista'], ['dia', 'Día'], ['semana', 'Semana'], ['mes', 'Mes'], ['temporada', 'Temp.']].map(([k, t]) => `<button role="tab" aria-selected="${tab === k}" data-tab-set="${k}">${t}</button>`).join('')}</div>`;
  return { titulo: 'Historial', html: seg + (tab === 'lista' ? historialLista() : historialResumen(st)),
    after() { if (tab === 'lista') return; const f = st.f || hoy();
      $('#hr-prev').onclick = () => reemplazar('historial', { tab, f: moverPeriodo(tab, f, -1) });
      $('#hr-f').onchange = (e) => { if (e.target.value) reemplazar('historial', { tab, f: e.target.value }); };
      $('#hr-xls').onclick = () => excelResumen(tab, f);
      const nx = $('#hr-next'); if (nx) nx.onclick = () => { const n = moverPeriodo(tab, f, 1); reemplazar('historial', { tab, f: n > hoy() ? hoy() : n }); }; } };
};

V['prod-ver'] = (st) => {
  const p = S.producciones.find((x) => x.id === st.id); if (!p) return V.historial();
  const h = p.helado ? heladoPor(p.helado) : null;
  return { titulo: p.tipo === 'base' ? 'Base hecha' : p.tipo === 'exprimido' ? (frutaDe(p).pelado ? 'Pelado' : 'Exprimido') : 'Helado hecho', html: `
    <div class="card"><p class="big-name">${esc(prodTitulo(p))}</p><p class="mut">Lote ${loteDe(p)}${p.anulada ? ' · <b class="crit-t">ANULADA</b>' : ''}${p.tipo === 'base' ? ` · versión ${p.baseVersion}` : ''}</p>
    ${p.tipo === 'helado' ? `<dl class="dl">${ENVASES.filter((e) => p.envases[e.id]).map((e) => `<dt>${e.corto}</dt><dd>${p.envases[e.id]}</dd>`).join('')}<dt>Kilos de helado</dt><dd>${fG(kgHelado(p))}${Math.abs(kgHelado(p) - (p.kgEstimados || 0)) > 1 ? `<br><small class="mut">con el peso real promedio; al registrarla se calcularon ${fG(p.kgEstimados || 0)}</small>` : ''}</dd>
      <dt>Base usada</dt><dd>${basesDe(p).length ? basesDe(p).map((id) => { const pb = S.producciones.find((x) => x.id === id); return pb ? `<button class="linkbtn" data-go="prod-ver" data-id="${pb.id}">${esc(prodTitulo(pb))}, lote ${loteDe(pb)}</button>` : ''; }).join('<br>') : '<span class="warn-t">sin vincular</span>'}</dd>
      ${p.grupo ? `<dt>Misma base que</dt><dd>${grupoDe(p).filter((x) => x.id !== p.id).map((x) => `<button class="linkbtn" data-go="prod-ver" data-id="${x.id}">${esc(prodTitulo(x))}: ${ENVASES.filter((e) => x.envases[e.id]).map((e) => x.envases[e.id] + ' ' + e.corto.toLowerCase()).join(', ')}</button>`).join('<br>') || '—'}</dd>` : ''}
      ${(() => { const m = mermaDe(p); return m && m.abierta ? `<dt>Base abierta</dt><dd><b>Quedan ${fG(Math.max(0, m.merma))}</b> de ${fG(m.gBase)}${m.sabores > 1 ? ' (' + m.sabores + ' sabores la usan)' : ''}<br><small class="mut">Cuando termines con esta base, cerrala: lo que quede es merma repartida entre los sabores.</small>${p.anulada ? '' : '<br><button class="btn ghost" id="cerrar-b">Cerrar la base</button>'}</dd>` : m ? `<dt>Merma${m.sabores > 1 ? ' de la tanda completa (' + m.sabores + ' sabores)' : ''}</dt><dd class="${m.merma < 0 ? 'crit-t' : ''}">${p.anulada ? '' : '<button class="btn ghost" id="reabrir-b" style="float:right">Reabrir la base</button>'}<b>${fG(m.merma)} (${fPct(m.pct)})</b><br><small class="mut">base hecha ${fG(m.gBase)} · base usada ${fG(m.sale - m.gExtras)} (helado ${fG(m.sale)}${m.gExtras ? ' − agregados ' + fG(m.gExtras) : ''})</small></dd>` : ''; })()}
      ${(p.restosUsados || []).length ? `<dt>Usó resto anterior</dt><dd>${p.restosUsados.map((r) => `<button class="linkbtn" data-go="prod-ver" data-id="${r.prod}">${fG(r.g)}, lote ${r.lote || loteDe(S.producciones.find((x) => x.id === r.prod))}</button>`).join('<br>')}</dd>` : ''}
      ${p.resto ? `<dt>Resto guardado</dt><dd>${fG(p.resto.g)}, lote ${loteDe(p)}<br><small class="mut">${p.resto.tirado ? 'tirado el ' + fFecha(p.resto.tirado.fecha) + ': pasó a merma' : (() => { const u = restoUsadoPor(p); return u ? `usado en <button class="linkbtn" data-go="prod-ver" data-id="${u.id}">${esc(prodTitulo(u))} del ${fFecha(u.fecha)}</button>` : 'en el freezer, para la próxima producción'; })()}</small></dd>` : ''}
      ${ENVASES.some((e) => p.pesajesLlenos?.[e.id]) ? `<dt>Pesados llenos</dt><dd>${ENVASES.filter((e) => p.pesajesLlenos?.[e.id]).map((e) => { const x = p.pesajesLlenos[e.id], t = promTara(e.id); return `${e.nombre}: ${x.n} = ${fG(x.g)} con envase` + (t ? ` → ${fNum(x.g / x.n - t.g)} g netos c/u` : ' (falta la tara)'); }).join('<br>')}</dd>` : ''}
      ${ENVASES.some((e) => p.pesajes?.[e.id]?.length) ? `<dt>Pesajes</dt><dd>${ENVASES.filter((e) => p.pesajes[e.id]?.length).map((e) => `${e.nombre}: ${p.pesajes[e.id].join(', ')} g`).join('<br>')}</dd>` : ''}</dl>`
      : p.tipo === 'exprimido' ? `<dl class="dl"><dt>${esc(frutaDe(p).nombre)}</dt><dd>${fG(p.limonG)}</dd><dt>${frutaDe(p).pelado ? 'Pelada' : 'Jugo'}</dt><dd>${fG(p.jugoG)}</dd><dt>Rendimiento</dt><dd><b>${fPct(p.jugoG / p.limonG)}</b></dd><dt>Costo ${frutaDe(p).pelado ? 'de la pelada' : 'del jugo'}</dt><dd>${(() => { const c = S.compras.find((x) => x.id === p.compraJugo); return c && c.precio > 0 ? fPesos(c.precio) + ' (' + fPesos(c.precio / c.cantidad * 1000) + '/kg)' : 'sin precio de la fruta'; })()}</dd></dl>`
      : `<dl class="dl"><dt>Rendimiento esperado</dt><dd>${p.rendimientoEsperado ? fG(p.rendimientoEsperado) : 'sin dato'}</dd>${ajusteKgBase(p) ? `<dt>Rendimiento real</dt><dd>${fG(kgBaseProd(p))} <small class="mut">(corregido ${ajusteKgBase(p) > 0 ? '+' : ''}${fG(ajusteKgBase(p))})</small></dd>` : ''}${baseAbierta(p) ? `<dt>Lo que queda</dt><dd>${fG(quedaBase(p))} <button class="linkbtn" data-go="ajuste-base" data-id="${p.id}">corregir</button></dd>` : ''}<dt>Estado</dt><dd>${p.usadaEn ? `<button class="linkbtn" data-go="prod-ver" data-id="${p.usadaEn}">usada en helado</button> <small class="mut">(regla anterior: entera)</small>` : (() => { const c = conjuntoBases([p.id]); const sab = c.miembros.map((m) => `<button class="linkbtn" data-go="prod-ver" data-id="${m.id}">${esc(prodTitulo(m))}</button>`).join(', '); return p.cerrada ? `cerrada el ${fFecha(p.cerrada.fecha)}${p.cerrada.retro ? ' (recálculo)' : ''}${sab ? '<br>usada en ' + sab : ''}${p.anulada ? '' : '<br><button class="btn ghost" id="reabrir-b">Reabrir la base</button>'}${(p.reaperturas || []).length ? `<br><small class="mut">Reabierta antes: ${p.reaperturas.map((r) => fFecha(r.fecha)).join(', ')}</small>` : ''}` : c.miembros.length ? `abierta: quedan ${fG(Math.max(0, c.queda))} de ${fG(c.gBase)}${c.bases.length > 1 ? ' (' + c.bases.length + ' tandas juntas)' : ''}<br>usada en ${sab}${p.anulada ? '' : '<br><button class="btn ghost" id="cerrar-b">Cerrar la base</button>'}` : `espera convertirse en helado${p.anulada ? '' : '<br><button class="btn ghost" id="cerrar-b">Cerrar la base</button>'}`; })()}</dd></dl>`}
    ${p.tipo === 'base' && !p.anulada ? (() => { const vs = S.bases.filter((x) => x.id === p.base && x.version !== p.baseVersion).sort((a, c) => c.version - a.version); return vs.length ? `<details class="card"><summary>¿Se hizo con otra versión de la receta?</summary><p class="hint">Cambia los ingredientes descontados y el peso de esta tanda a la versión elegida. Los helados que la usan siguen vinculados. Lo anterior queda guardado.</p><label for="cv-v">Versión</label><select id="cv-v">${vs.map((x) => `<option value="${x.version}">v${x.version}${x.activa ? ' (activa)' : ''} · ${fG(x.ingredientes.filter((i) => i.unidad === 'g' && i.sumaTotal !== false).reduce((a, i) => a + i.cant, 0) * (p.mult || 1))}${x.validada || x.estado === 'validada' ? ' · validada' : ''}</option>`).join('')}</select><button class="btn ghost" id="cv-ok">Corregir la versión</button></details>` : ''; })() : ''}
    ${p.tipo === 'base' && !p.anulada && lineaHuevos(p) ? (() => { const h = lineaHuevos(p).huevos, lleva = (k) => p.consumos.some((c) => c.mp === HUEVOS[k].mp && c.g > 0); return `<details class="card" ${h.confirmado ? '' : 'open'}><summary>Huevos usados: <b>${txtHuevos(h.enteros, h.yemas)}</b> <small class="${h.confirmado ? 'mut' : 'warn-t'}">(${h.confirmado ? 'confirmado' : 'calculado, sin confirmar'})</small></summary>
      <p class="hint">Poné los que usaste de verdad. Corrige el stock y el costo; el peso de la base no cambia.</p>
      <div class="two">${lleva('entero') ? `<div><label for="hc-e">Huevos enteros</label><input id="hc-e" inputmode="numeric" autocomplete="off" value="${h.enteros}"></div>` : ''}${lleva('yema') ? `<div><label for="hc-y">Yemas</label><input id="hc-y" inputmode="numeric" autocomplete="off" value="${h.yemas}"></div>` : ''}</div>
      <button class="btn primary" id="hc-ok">${h.confirmado ? 'Corregir' : 'Confirmar'}</button></details>`; })() : ''}
    ${p.tipo === 'base' && !p.anulada && ingrBaseEditables(p).length ? `<details class="card"><summary><b>Corregir ingredientes usados</b> <small class="mut">(si faltó o sobró algo)</small></summary><div class="form">
      <p class="hint">Poné lo que usaste de verdad en esta tanda; 0 = no se usó. Corrige el stock, el costo y el peso de la base (y con eso la merma y el costo de los helados hechos con ella). La receta no cambia.</p>
      ${ingrBaseEditables(p).map((c, k) => `<label for="ib-${k}">${esc(mpNombre(c.mp))} <small class="mut">(${c.unidad})</small></label><input id="ib-${k}" inputmode="decimal" autocomplete="off" value="${fNum(c.g)}">`).join('')}
      <label for="ib-m">Motivo</label><input id="ib-m" autocomplete="off" placeholder="ej.: no conseguí limones">
      <button class="btn primary" id="ib-ok">Guardar corrección</button></div></details>` : ''}
    ${(p.correcciones || []).length ? `<p class="lbl">Correcciones</p><div class="list">${p.correcciones.map((c) => `<div class="li static"><span>${fFecha(c.fecha.slice(0, 10))} · ${esc(c.motivo)}</span><span class="mut">antes v${c.antes.baseVersion} · ${fG(c.antes.rendimientoEsperado || c.antes.consumos.filter((x) => x.unidad === 'g').reduce((a, x) => a + x.g, 0))}</span></div>`).join('')}</div>` : ''}
    ${p.consumos?.length ? `<p class="lbl">Materias primas y lotes</p><div class="tbl-wrap"><table class="tbl"><tbody>${p.consumos.map((c) => `<tr><td>${esc(mpNombre(c.mp))}${c.chico ? '<small class="warn-t"> · &lt;5 g</small>' : ''}<br><small class="mut">${c.lotes?.length ? esc(c.lotes.map((l) => marcaDe(l.compra)).join(' + ')) : mpPor(c.mp)?.controlStock === false ? 'sin control de stock' : 'sin lote'}${c.sinLote > 0 ? ' · ' + fCant(c.sinLote, c.unidad) + ' sin compra' : ''}</small></td><td class="n">${fCant(c.g, c.unidad)}</td></tr>`).join('')}</tbody></table></div>` : ''}
    ${p.nota ? `<p>${esc(p.nota)}</p>` : ''}</div>
    ${p.tipo === 'helado' && !p.anulada && !restoUsadoPor(p) ? `<details class="card" ${st.resto ? 'open' : ''}><summary>${p.resto && !p.resto.tirado ? 'Corregir o tirar el resto guardado' : p.resto ? 'Resto tirado' : '¿Sobró helado sin envasar?'}</summary>
      ${p.resto?.tirado ? `<p class="hint">Se tiró el ${fFecha(p.resto.tirado.fecha)} y cuenta como merma.</p><button class="btn ghost" id="rs-vuelve">No se tiró: volver a guardarlo</button>` : `<p class="hint">Gramos de ${esc(h?.nombre || 'helado')} que quedaron sin envasar y guardaste en el freezer. No es merma: se usa en la próxima producción de este sabor.</p>
      <label for="rs-g">Gramos guardados</label><input id="rs-g" inputmode="decimal" autocomplete="off" value="${p.resto?.g || ''}" placeholder="ej.: 250">
      <button class="btn primary" id="rs-ok">Guardar</button>${p.resto ? ' <button class="btn ghost danger-t" id="rs-tirar">Se tiró (pasa a merma)</button>' : ''}`}</details>` : ''}
    ${p.tipo === 'helado' && !p.anulada ? (() => { const pend = prodsValidas().filter(baseAbierta); return pend.length ? `<div class="card"><p class="lbl">${basesDe(p).length ? 'Agregar otra base usada' : 'Vincular la base que se usó'}</p>${pend.map((x) => `<label class="check"><input type="checkbox" class="vb" value="${x.id}"> Lote ${loteDe(x)} · ${esc(prodTitulo(x))} <small class="mut">(${fG(kgBaseProd(x))})</small></label>`).join('')}<button class="btn primary" id="vb-ok">Vincular</button></div>` : ''; })() : ''}
    ${p.tipo === 'helado' && (p.historial || []).length ? `<p class="lbl">Modificaciones</p><div class="list">${p.historial.slice().reverse().map((x) => `<div class="li static"><span>${fFecha(x.hasta.slice(0, 10))} · cambió ${esc(x.cambios.join(', '))}</span><span class="mut">antes: ${esc(ENVASES.filter((e) => x.envases?.[e.id]).map((e) => x.envases[e.id] + ' ' + e.corto.toLowerCase()).join(', ') || '0')}${x.cambios.includes('fecha') ? ' · ' + fFecha(x.fecha) : ''}${x.cambios.includes('agregados') ? ' · ' + esc(agregadosDe(x).map((c) => `${mpNombre(c.mp)} ${fCant(c.g, c.unidad)}`).join(', ')) : ''}${x.cambios.includes('pesadas') ? ' · pesadas: ' + esc(ENVASES.filter((e) => x.pesajesLlenos?.[e.id]).map((e) => `${x.pesajesLlenos[e.id].n} ${e.corto.toLowerCase()} = ${fNum(x.pesajesLlenos[e.id].g)} g`).join(', ')) : ''}</span></div>`).join('')}</div>` : ''}
    ${p.tipo === 'helado' && !p.anulada ? `<details class="card" ${ENVASES.some((e) => p.pesajesLlenos?.[e.id]) ? '' : 'open'}><summary><b>Pesar envases llenos</b> <small class="mut">(para el peso promedio del sabor)</small></summary><div class="form">
      <p class="hint">Si pesaste potes de esta producción y no los cargaste, anotalos acá: cuántos y el peso total con envase, o los pesos uno por uno. Se suman a lo que ya tenga.</p>
      ${ENVASES.filter((e) => p.envases?.[e.id] > 0).map((e) => `<p class="lbl">${e.nombre}${p.pesajesLlenos?.[e.id] ? ` <small class="mut">· ya cargados ${p.pesajesLlenos[e.id].n}</small>` : ''}</p><div class="two"><div><label for="pv-wn-${e.id}">Cuántos</label><input id="pv-wn-${e.id}" inputmode="numeric" autocomplete="off"></div><div><label for="pv-wg-${e.id}">Peso total (g)</label><input id="pv-wg-${e.id}" inputmode="decimal" autocomplete="off"></div></div><label for="pv-wl-${e.id}">o uno por uno (g, con envase)</label><input id="pv-wl-${e.id}" inputmode="decimal" autocomplete="off" placeholder="ej.: 548, 552, 561">`).join('')}
      <button type="button" class="btn primary" id="pv-w-ok">Guardar pesadas</button></div></details>
    <details class="card"><summary><b>Modificar esta producción</b> <small class="mut">(envases, agregados, pesadas, fecha o nota)</small></summary><div class="form">
      <div class="three">${ENVASES.map((e) => `<div><label for="pm-e-${e.id}">${e.corto}</label><input id="pm-e-${e.id}" class="pm-e" data-e="${e.id}" inputmode="numeric" value="${p.envases?.[e.id] || 0}"></div>`).join('')}</div>
      ${agregadosDe(p).length ? `<p class="lbl">Agregados usados <small class="mut">(en total, para toda esta producción)</small></p>${agregadosDe(p).map((c, k) => `<label for="pm-x-${k}">${esc(mpNombre(c.mp))} (${c.unidad === 'unidad' ? 'unidades' : c.unidad})</label><input id="pm-x-${k}" inputmode="decimal" autocomplete="off" value="${String(c.g).replace('.', ',')}">`).join('')}` : ''}
      ${(() => { const m = pesadaMalUbicada(p); return m ? `<div class="note warn" id="pm-mal">El peso de ${m.w.n} = ${fG(m.w.g)} está cargado en <b>${m.de.corto.toLowerCase()}</b>, pero esta producción tiene ${p.envases[m.a.id]} ${m.a.corto.toLowerCase()}.<br><button type="button" class="linkbtn" id="pm-pasar">Pasar el peso a ${m.a.corto.toLowerCase()}</button></div>` : ''; })()}
      ${ENVASES.map((e) => { const w = p.pesajesLlenos?.[e.id] || {}; return `<div id="pm-w-${e.id}" ${w.n || p.envases?.[e.id] > 0 ? '' : 'hidden'}><p class="lbl">Pesadas de ${e.nombre.toLowerCase()} llenos <small class="mut">(con envase)</small></p><div class="two"><div><label for="pm-wn-${e.id}">Cuántos</label><input id="pm-wn-${e.id}" inputmode="numeric" autocomplete="off" value="${w.n || ''}"></div><div><label for="pm-wg-${e.id}">Peso total (g)</label><input id="pm-wg-${e.id}" inputmode="decimal" autocomplete="off" value="${w.g || ''}"></div></div><label for="pm-wl-${e.id}">o uno por uno (g)</label><input id="pm-wl-${e.id}" inputmode="decimal" autocomplete="off" value="${w.uno?.length && w.uno.length === w.n ? esc(w.uno.join(', ')) : ''}" placeholder="ej.: 3250, 3310"></div>`; }).join('')}
      <p class="hint">Las pesadas son opcionales. Para borrar una mal hecha, dejá vacíos sus tres casilleros.</p>
      <label for="pm-f">Fecha</label><input id="pm-f" type="date" value="${esc(p.fecha)}" max="${hoy()}">
      <label for="pm-n">Nota</label><input id="pm-n" value="${esc(p.nota || '')}" autocomplete="off">
      <p class="hint">Corrige el stock de helado terminado y de envases, los kilos y la merma de la base. Si cambiás los agregados, se corrigen su stock y el costo. La versión anterior queda guardada en "Modificaciones". Si ya hiciste el cierre del lunes después de esta producción, la venta de ese cierre no se recalcula.</p>
      <button type="button" class="btn primary" id="pm-ok">Guardar cambios</button></div></details>` : ''}
    ${p.anulada ? '<button class="btn ghost wide" id="rean">Volver a activar</button>' : '<button class="btn ghost danger-t wide" id="anular">Anular esta producción</button>'}`,
    after() {
      const a = $('#anular'); if (a) a.onclick = () => confirmar('Anular producción', 'Deja de contar: las materias primas vuelven al stock' + (p.tipo === 'helado' ? ' y los envases se restan' : '') + '. Queda en el historial como anulada y se puede volver a activar.', 'Anular', () => { p.anulada = true; if (p.tipo === 'exprimido') { const c = S.compras.find((x) => x.id === p.compraJugo); if (c) c.anulada = true; } if (p.tipo === 'helado' && p.reglaBase !== 2) { const prev = basesDe(p); vincularBases(p, []); const otro = p.grupo && S.producciones.find((x) => x.grupo === p.grupo && x.id !== p.id && !x.anulada); if (otro) prev.forEach((id) => { const pb = S.producciones.find((x) => x.id === id); if (pb && !pb.usadaEn) pb.usadaEn = otro.id; }); } if (p.tipo === 'base' && p.usadaEn) { const ph = S.producciones.find((x) => x.id === p.usadaEn); if (ph) vincularBases(ph, basesDe(ph).filter((id) => id !== p.id)); p.usadaEn = null; } guardar(); render(); }, true);
      const rok = $('#rs-ok'); if (rok) rok.onclick = () => { const g = Math.round(Math.max(0, numIn($('#rs-g').value))); if (g > 0) p.resto = { ...(p.resto || {}), g, creado: p.resto?.creado || new Date().toISOString() }; else delete p.resto; guardar(); toast(g > 0 ? 'Resto guardado' : 'Resto borrado', 'ok'); render(); };
      const rti = $('#rs-tirar'); if (rti) rti.onclick = () => confirmar('Tirar el resto', `Los ${fG(p.resto.g)} pasan a merma de esta producción.`, 'Se tiró', () => { p.resto.tirado = { fecha: hoy(), creado: new Date().toISOString() }; guardar(); render(); }, true);
      const rvu = $('#rs-vuelve'); if (rvu) rvu.onclick = () => { delete p.resto.tirado; guardar(); render(); };
      const vb = $('#vb-ok'); if (vb) vb.onclick = () => { const ids = [...document.querySelectorAll('.vb')].filter((c) => c.checked).map((c) => c.value); if (!ids.length) { toast('Marcá la base', 'err'); return; } vincularBases(p, [...basesDe(p), ...ids]); const h = heladoPor(p.helado); if (h && !h.base) h.base = S.producciones.find((x) => x.id === ids[0]).base; guardar(); toast('Base vinculada', 'ok'); render(); };
      const ib = $('#ib-ok'); if (ib) ib.onclick = () => {
        const eds = ingrBaseEditables(p); const gs = eds.map((c, k) => { const t = $('#ib-' + k).value.trim(); return t === '' ? NaN : numIn(t); });
        if (gs.some((g) => !(g >= 0))) { toast('Completá cada ingrediente con un número (0 si no se usó)', 'err'); return; }
        const cambios = eds.map((c, k) => ({ c, g: gs[k] })).filter((x) => x.g !== x.c.g); if (!cambios.length) { toast('No cambiaste nada'); return; }
        const motivo = $('#ib-m').value.trim();
        /* Si ya había corregido el stock a mano por esto (ej.: lo puso en 0), ese ajuste quedaría de más: se ofrece anularlo. */
        const ajs = cambios.map((x) => { const dev = x.c.g - x.g; if (!(dev > 0)) return null; const a = (S.ajustes || []).filter((y) => y.tipo === 'mp' && y.ref === x.c.mp && !y.anulada && y.fecha >= p.fecha && y.delta > 0 && Math.abs(y.delta - dev) <= Math.max(5, dev * 0.05)).sort((a1, b1) => b1.fecha.localeCompare(a1.fecha))[0]; return a ? { a, dev, mp: x.c.mp } : null; }).filter(Boolean);
        const lista = cambios.map((x) => `${esc(mpNombre(x.c.mp))}: ${fCant(x.c.g, x.c.unidad)} → <b>${x.g ? fCant(x.g, x.c.unidad) : 'no se usó'}</b>`).join('<br>');
        confirmar('Corregir ingredientes de esta tanda', `${lista}${ajs.length ? `<p class="note warn" style="margin-top:8px">Ya habías corregido el stock a mano:</p>${ajs.map((x, i) => `<label class="check"><input type="checkbox" id="ib-aj-${i}" checked> Anular el ajuste de ${esc(mpNombre(x.mp))} del ${fFecha(x.a.fecha)} (${fCant(x.a.delta, mpPor(x.mp)?.unidad || 'g')}${x.a.motivo ? ', ' + esc(x.a.motivo) : ''}). Si no, el stock queda con eso de más.</label>`).join('')}` : ''}<br><small>Lo anterior queda en "Correcciones".</small>`, 'Corregir', () => {
          const anular = ajs.filter((x, i) => document.getElementById('ib-aj-' + i)?.checked);
          setTimeout(() => verificarIdentidad('Corregir ingredientes', () => {
            const r = ponerIngredientesBase(p, gs, motivo); if (!r) return;
            for (const x of anular) { x.a.anulada = true; x.a.editado = new Date().toISOString(); x.a.anuladaPor = { motivo: 'corrección de ingredientes de la base ' + loteDe(p), fecha: new Date().toISOString() }; }
            guardar(); toast('Ingredientes corregidos' + (anular.length ? ' y ajuste anulado' : ''), 'ok'); render();
          }), 80);
        });
      };
      const hc = $('#hc-ok'); if (hc) hc.onclick = () => { const v = (id) => { const el = $(id); return !el ? 0 : /^\d+$/.test(el.value.trim()) ? +el.value : NaN; }; const e = v('#hc-e'), y = v('#hc-y'); if (!(e + y > 0)) { toast('Anotá cuántos huevos usaste (número entero)', 'err'); return; } ponerHuevosUsados(p, e, y); guardar(); toast('Huevos confirmados: ' + txtHuevos(e, y), 'ok'); render(); };
      const cv = $('#cv-ok'); if (cv) cv.onclick = () => { const ver = +$('#cv-v').value; confirmar('Corregir la versión', `Esta tanda pasa a la versión ${ver}: se devuelven al stock los ingredientes de la v${p.baseVersion} y se descuentan los de la v${ver}. Cambian el peso de la base, lo que queda para los sabores y la merma. Lo anterior queda guardado en "Correcciones".`, 'Corregir', () => { corregirVersionBase(p, ver); guardar(); toast('Tanda corregida', 'ok'); render(); }); };
      const pw = $('#pv-w-ok'); if (pw) pw.onclick = () => { let k = 0;
        for (const e of ENVASES.filter((x) => p.envases?.[x.id] > 0)) { const ul = unoPorUno($('#pv-wl-' + e.id).value); let n = 0, g = 0, xs = null; if (ul) ({ n, g, xs } = ul); else { n = Math.round(numIn($('#pv-wn-' + e.id).value)); g = numIn($('#pv-wg-' + e.id).value); if (!n && !g) continue; if (!(n > 0) || !(g > 0)) { toast(`${e.nombre}: anotá cuántos y el peso total`, 'err'); return; } }
          p.pesajesLlenos = p.pesajesLlenos || {}; const a = p.pesajesLlenos[e.id] || { n: 0, g: 0 }; p.pesajesLlenos[e.id] = { ...a, n: a.n + n, g: a.g + g, ...(xs ? { uno: [...(a.uno || []), ...xs] } : {}) };
          p.pesadasAgregadas = [...(p.pesadasAgregadas || []), { env: e.id, n, g, fecha: new Date().toISOString() }]; k += n; }
        if (!k) { toast('Anotá alguna pesada', 'err'); return; } guardar(); toast(`${k} ${k === 1 ? 'envase pesado' : 'envases pesados'} guardados`, 'ok'); render(); };
      /* Las pesadas de cada envase aparecen al anotar cuántos se hicieron; una pesada en el envase equivocado se pasa con un toque (31/12/2026). */
      document.querySelectorAll('.pm-e').forEach((i) => i.addEventListener('input', () => { const b = $('#pm-w-' + i.dataset.e); if (numIn(i.value) > 0) b.hidden = false; else if (![...b.querySelectorAll('input')].some((x) => x.value.trim())) b.hidden = true; }));
      const pp = $('#pm-pasar'); if (pp) pp.onclick = () => { const m = pesadaMalUbicada(p); $('#pm-w-' + m.a.id).hidden = false; for (const c of ['wn', 'wg', 'wl']) { $(`#pm-${c}-${m.a.id}`).value = $(`#pm-${c}-${m.de.id}`).value; $(`#pm-${c}-${m.de.id}`).value = ''; } $('#pm-mal').innerHTML = `Peso pasado a ${m.a.corto.toLowerCase()}. Tocá <b>Guardar cambios</b> para que quede.`; };
      /* Modificar una producción de helado (pedido del usuario 8/12/2026): versión nueva, la anterior en p.historial. */
      const pm = $('#pm-ok'); if (pm) pm.onclick = () => {
        const env = Object.fromEntries([...document.querySelectorAll('.pm-e')].map((i) => [i.dataset.e, Math.max(0, Math.round(numIn(i.value)))]));
        if (!Object.values(env).some((n) => n > 0)) { toast('Tiene que quedar al menos un envase. Si no se hizo, anulala.', 'err'); return; }
        const fecha = $('#pm-f').value || p.fecha, nota = $('#pm-n').value.trim();
        /* Corregir o borrar pesadas de envases llenos (pedido del usuario 9/12/2026). */
        const pl = {}; let txtW = '';
        for (const e of ENVASES) { const w = p.pesajesLlenos?.[e.id]; const elW = $('#pm-wl-' + e.id).value; const ul = unoPorUno(elW);
          const uOld = w?.uno?.length && w.uno.length === w.n ? w.uno.join(', ') : '';
          if (ul && elW.trim() !== uOld) pl[e.id] = { n: ul.n, g: ul.g, uno: ul.xs };
          else { const n = Math.round(numIn($('#pm-wn-' + e.id).value)), g = numIn($('#pm-wg-' + e.id).value);
            if (!n && !g && !elW.trim()) { if (w) txtW += ` ${e.corto}: pesada borrada.`; continue; }
            if (!(n > 0) || !(g > 0)) { toast(`${e.nombre}: anotá cuántos y el peso total, o dejá todo vacío para borrar la pesada`, 'err'); return; }
            pl[e.id] = w && n === w.n && g === w.g ? w : { n, g }; }
          if (pl[e.id] !== w || (env[e.id] || 0) !== (p.envases?.[e.id] || 0)) {
            if (pl[e.id].n > (env[e.id] || 0)) { toast(env[e.id] ? `${e.corto}: pesaste ${pl[e.id].n} y la producción tiene ${env[e.id]}. Revisá las cantidades.` : `${e.corto}: hay un peso, pero la producción no tiene ${e.corto.toLowerCase()}. Pasalo al envase que corresponde.`, 'err'); return; }
            if (pl[e.id] !== w) txtW += ` ${e.corto}: ${w ? `${w.n} = ${fNum(w.g)} g` : 'sin pesar'} → ${pl[e.id].n} = ${fNum(pl[e.id].g)} g.`; } }
        const ags = agregadosDe(p), gA = ags.map((c, k) => { const t = $('#pm-x-' + k).value.trim(); return t ? numIn(t) : NaN; });
        if (gA.some((g) => !(g >= 0))) { toast('Anotá cuánto agregado usaste (0 si no usaste)', 'err'); return; }
        const cambiaA = ags.some((c, k) => gA[k] !== c.g);
        const cambiaW = ENVASES.some((e) => pl[e.id] !== p.pesajesLlenos?.[e.id]);
        const cambios = [...(ENVASES.some((e) => (env[e.id] || 0) !== (p.envases?.[e.id] || 0)) ? ['envases'] : []), ...(cambiaA ? ['agregados'] : []), ...(cambiaW ? ['pesadas'] : []), ...(fecha !== p.fecha ? ['fecha'] : []), ...(nota !== (p.nota || '') ? ['nota'] : [])];
        if (!cambios.length) { toast('No cambiaste nada'); return; }
        const txt = ENVASES.filter((e) => (env[e.id] || 0) !== (p.envases?.[e.id] || 0)).map((e) => `${e.corto}: ${p.envases?.[e.id] || 0} → ${env[e.id] || 0}`).concat(ags.map((c, k) => (gA[k] !== c.g ? `${mpNombre(c.mp)}: ${fCant(c.g, c.unidad)} → ${fCant(gA[k], c.unidad)}` : '')).filter(Boolean)).join(', ');
        const hacerMod = () => verificarIdentidad('Modificar producción', () => {
          const ant = JSON.parse(JSON.stringify(p)); delete ant.historial;
          p.historial = [...(p.historial || []), { ...ant, hasta: new Date().toISOString(), cambios }];
          if (cambios.includes('envases')) {
            p.consumos = (p.consumos || []).filter((c) => !c.envase); /* se sacan antes de asignar lotes de envases de nuevo */
            p.envases = env; p.consumos = [...p.consumos, ...consumosEnvases(env)];
            const h = heladoPor(p.helado); p.kgEstimados = ENVASES.reduce((a, e) => a + (env[e.id] || 0) * (h ? pesoEnvase(h, e.id).g : e.gProv), 0);
          }
          if (cambiaA) ponerAgregados(p, gA);
          if (cambiaW) p.pesajesLlenos = pl;
          p.fecha = fecha; p.nota = nota; p.modificada = new Date().toISOString();
          guardar(); toast('Producción modificada' + (txt ? ': ' + txt : ''), 'ok'); render();
        });
        if (cambiaW) confirmar('Corregir pesadas', esc(txtW.trim()) + ' La pesada anterior queda guardada en "Modificaciones".', 'Corregir', hacerMod); else hacerMod();
      };
      const cb = $('#cerrar-b'); if (cb) cb.onclick = () => confirmarCierre(p.tipo === 'base' ? [p.id] : basesDe(p));
      const rb = $('#reabrir-b'); if (rb) rb.onclick = () => reabrirBase(p.tipo === 'base' ? [p.id] : basesDe(p));
      const r = $('#rean'); if (r) r.onclick = () => { p.anulada = false; if (p.tipo === 'exprimido') { const c = S.compras.find((x) => x.id === p.compraJugo); if (c) c.anulada = false; } guardar(); toast('Producción activa de nuevo'); render(); };
    } };
};

/* ===================== ETAPA 2: ventas, cierre, precios, costos, historial ===================== */
const lunesDe = (iso) => { const d = new Date(iso + 'T12:00:00'); const w = (d.getDay() + 6) % 7; d.setDate(d.getDate() - w); return d.toISOString().slice(0, 10); };
function cierrePendiente() {
  if (!S.cierres?.length) return false;
  const ult = S.cierres.filter((c) => !c.anulado).map((c) => c.fecha).sort().pop();
  return !ult || ult < lunesDe(hoy());
}
function precioVigente(env, fecha) {
  return (S.precios || []).filter((p) => p.envase === env && p.desde <= fecha && !p.anulado).sort((a, b) => b.desde.localeCompare(a.desde))[0] || null;
}
const ventasValidas = () => (S.ventas || []).filter((v) => !v.anulada);

/* ----- costos ----- */
function precioUnitCompra(id) { const c = S.compras.find((x) => x.id === id); return c && (c.precio > 0 || esGratis(c)) && c.cantidad > 0 ? c.precio / c.cantidad : null; }
function precioUnitUltimo(mpId) { const p = ultimoPrecio(mpId); return p ? p.porKg / 1000 : null; }
function costoConsumos(consumos) {
  let total = 0; const faltan = new Set();
  for (const c of consumos || []) {
    const m = mpPor(c.mp); if (!m || m.controlStock === false) continue;
    for (const l of c.lotes || []) { const pu = precioUnitCompra(l.compra) ?? precioUnitUltimo(c.mp); if (pu == null) faltan.add(m.nombre); else total += pu * l.g; }
    if (c.sinLote > 0) { const pu = precioUnitUltimo(c.mp); if (pu == null) faltan.add(m.nombre); else total += pu * c.sinLote; }
  }
  return { total, faltan: [...faltan] };
}
function costoTeoricoLineas(lineas, bid, pf = precioUnitUltimo) {
  let total = 0; const faltan = new Set();
  const hv = mpPor(HUEVOS_ID)?.controlStock ? huevosDeLineas(lineas.map((i) => ({ mp: i.mp, g: i.cant, unidad: i.unidad || mpPor(i.mp)?.unidad })), bid) : { total: 0 };
  if (hv.total) { const pu = pf(HUEVOS_ID); if (pu == null) faltan.add('Huevos'); else total += pu * hv.total; }
  for (const i of lineas) {
    const m = mpPor(i.mp); if (!m || m.controlStock === false || m.unidad !== (i.unidad || m.unidad)) continue;
    const pu = pf(i.mp); if (pu == null) faltan.add(m.nombre); else total += pu * i.cant;
  }
  return { total, faltan: [...faltan] };
}
function costoTeoricoHelado(h) {
  const b = baseActiva(h.base); if (!b) return null;
  const cb = costoTeoricoLineas(b.ingredientes, b.id), ce = costoTeoricoLineas(h.extras.map((x) => ({ ...x, unidad: mpPor(x.mp)?.unidad })));
  const gBase = b.rendimiento || b.ingredientes.filter((i) => i.sumaTotal && i.unidad === 'g').reduce((a, i) => a + i.cant, 0);
  const gTot = gBase + h.extras.reduce((a, x) => a + (mpPor(x.mp)?.unidad === 'g' ? x.cant : 0), 0);
  const total = cb.total + ce.total;
  return { total, gTot, porKg: gTot ? (total / gTot) * 1000 : 0, faltan: [...new Set([...cb.faltan, ...ce.faltan])], sinRend: !b.rendimiento };
}
function costoProduccion(p) {
  if (p.tipo === 'base') return costoConsumos(p.consumos);
  const ce = costoConsumos(p.consumos);
  const pbs = basesDe(p).map((id) => S.producciones.find((x) => x.id === id)).filter(Boolean);
  let cb = pbs.length ? pbs.map((pb) => costoConsumos(pb.consumos)).reduce((a, c) => ({ total: a.total + c.total, faltan: [...a.faltan, ...c.faltan] }), { total: 0, faltan: [] }) : null, teorica = false;
  if (!cb) { const h = heladoPor(p.helado); const b = h && baseActiva(h.base); cb = b ? costoTeoricoLineas(b.ingredientes, b.id) : { total: 0, faltan: ['base'] }; teorica = true; }
  return { total: cb.total + ce.total, faltan: [...new Set([...cb.faltan, ...ce.faltan])], baseTeorica: teorica };
}
const fPct = (x) => fNum(x * 100, 0) + ' %';

/* ----- Información nutricional y balance técnico (v40, 4/12/2026) -----
   Cada materia prima guarda su composición por 100 g con la fuente (rótulo, ARGENFOODS, valor estándar).
   Nada se estima: si falta un ingrediente, el resultado se marca incompleto y dice cuál falta. */
const NUT = [
  ['kcal', 'Valor energético', 'kcal'], ['carb', 'Carbohidratos', 'g'], ['azuc', 'Azúcares', 'g'], ['prot', 'Proteínas', 'g'],
  ['grasa', 'Grasas totales', 'g'], ['sat', 'Grasas saturadas', 'g'], ['trans', 'Grasas trans', 'g'], ['fibra', 'Fibra alimentaria', 'g'],
  ['sodio', 'Sodio', 'mg'], ['agua', 'Agua (si el dato existe)', 'g'], ['alc', 'Alcohol (licores, vino)', 'g'],
];
/* Valores diarios de referencia del rotulado Mercosur/Argentina (dieta de 2000 kcal) */
const VD = { kcal: 2000, carb: 300, prot: 75, grasa: 55, sat: 22, fibra: 25, sodio: 2400 };
/* Poder edulcorante (POD) y anticongelante (PAC) por tipo de azúcar, sacarosa = 100 (valores estándar de la industria heladera) */
const AZ = { sacarosa: { n: 'Sacarosa (azúcar común)', pod: 100, pac: 100 }, dextrosa: { n: 'Dextrosa', pod: 70, pac: 190 }, fructosa: { n: 'Fructosa', pod: 170, pac: 190 }, invertido: { n: 'Azúcar invertido', pod: 130, pac: 190 }, lactosa: { n: 'Lactosa (azúcar de la leche)', pod: 16, pac: 100 }, otro: { n: 'Mezcla u otro: cargo POD y PAC a mano' } };
const PAC_SAL = 585, PAC_ALC = 740;
const FUENTES_N = { rotulo: 'Rótulo del envase', argenfoods: 'ARGENFOODS (tabla argentina)', estandar: 'Valor estándar', web: 'Referencia web (a reemplazar por el rótulo)', otro: 'Otra fuente' };
/* Rangos de referencia por tipo de helado: propuesta general de heladería artesanal, ajustable en la app */
const TIPOS_BAL = { crema: 'Crema', chocolate: 'Chocolate', 'fruta-crema': 'Fruta a la crema', agua: 'Al agua (sorbete)' };
const RANGOS_DEF = {
  crema: { grasa: [6, 10], azuc: [16, 22], sng: [8, 11], st: [34, 40], pod: [16, 20], pac: [24, 30], estab: [0.2, 0.5] },
  chocolate: { grasa: [6, 12], azuc: [18, 24], sng: [6, 10], st: [36, 42], pod: [16, 22], pac: [26, 32], estab: [0.2, 0.5] },
  'fruta-crema': { grasa: [3, 8], azuc: [20, 26], sng: [5, 9], st: [32, 38], pod: [18, 24], pac: [26, 32], estab: [0.2, 0.5] },
  agua: { grasa: [0, 2], azuc: [24, 30], sng: [0, 2], st: [26, 34], pod: [22, 28], pac: [28, 34], estab: [0.2, 0.6] },
};
const BAL = [
  ['grasa', 'Grasa', '%'], ['azuc', 'Azúcares totales', '%'], ['lact', 'de los cuales lactosa', '%'], ['sng', 'Sólidos no grasos de leche (SNG)', '%'],
  ['prot', 'Proteínas', '%'], ['otros', 'Otros sólidos (cacao, fruta, yema, fibra…)', '%'], ['st', 'Sólidos totales', '%'], ['agua', 'Agua', '%'],
  ['pod', 'POD (dulzor, sacarosa = 100)', ''], ['pac', 'PAC (anticongelante)', ''], ['estab', 'Estabilizante', '%'],
];
const rangos = (t) => ({ ...RANGOS_DEF[t], ...(S.config.rangos?.[t] || {}) });

function nutriMP(m) {
  const n = m?.nutri; if (!n) return null;
  if (m.id === 'mp-agua') return { kcal: 0, carb: 0, azuc: 0, prot: 0, grasa: 0, sat: 0, trans: 0, fibra: 0, sodio: 0, alc: 0, st: 0, agua: 100, sng: 0, lact: 0, pod: 0, pac: 0, ok: true };
  const v = n.v || {}; const has = (k) => v[k] != null && v[k] !== '';
  if (!['kcal', 'carb', 'prot', 'grasa'].every(has)) return null;
  const g = (k) => (has(k) ? +v[k] : 0);
  const sal = (g('sodio') * 2.54) / 1000;
  const st = has('agua') ? Math.max(0, 100 - g('agua') - g('alc')) : g('carb') + g('prot') + g('grasa') + g('fibra') + sal;
  const agua = has('agua') ? g('agua') : Math.max(0, 100 - st - g('alc'));
  const az = AZ[n.tipoAz || (n.lacteo ? 'lactosa' : 'sacarosa')];
  const azuc = has('azuc') ? g('azuc') : 0;
  const pod = n.tipoAz === 'otro' ? +n.pod || 0 : (azuc * az.pod) / 100;
  const pac = (n.tipoAz === 'otro' ? +n.pac || 0 : (azuc * az.pac) / 100) + (sal * PAC_SAL) / 100 + (g('alc') * PAC_ALC) / 100;
  return { kcal: g('kcal'), carb: g('carb'), azuc, prot: g('prot'), grasa: g('grasa'), sat: g('sat'), trans: g('trans'), fibra: g('fibra'), sodio: g('sodio'), alc: g('alc'), st, agua, sng: n.lacteo ? Math.max(0, st - g('grasa')) : 0, lact: n.lacteo && (n.tipoAz || 'lactosa') === 'lactosa' ? azuc : 0, pod, pac, aguaCalc: !has('agua'), faltaAz: !has('azuc') };
}
/* Composición de una mezcla: lista de {mp, g} en gramos */
function nutriMezcla(items) {
  const tot = { kcal: 0, carb: 0, azuc: 0, prot: 0, grasa: 0, sat: 0, trans: 0, fibra: 0, sodio: 0, alc: 0, st: 0, agua: 0, sng: 0, lact: 0, pod: 0, pac: 0, estab: 0 };
  let gTot = 0, gFalta = 0; const faltan = [], otraU = [];
  for (const it of items) {
    const m = mpPor(it.mp); if (!m) continue;
    if (it.unidad && it.unidad !== 'g' && it.unidad !== 'ml') { otraU.push(m.nombre); continue; }
    gTot += it.g;
    const c = nutriMP(m);
    if (!c) { gFalta += it.g; if (!faltan.some((f) => f.id === m.id)) faltan.push({ id: m.id, nombre: m.nombre, g: it.g }); else faltan.find((f) => f.id === m.id).g += it.g; continue; }
    for (const k of Object.keys(tot)) if (k !== 'estab') tot[k] += (c[k] * it.g) / 100;
    if (m.nutri?.estab) tot.estab += it.g;
  }
  const por100 = Object.fromEntries(Object.entries(tot).map(([k, v]) => [k, gTot ? (v / gTot) * 100 : 0]));
  por100.otros = Math.max(0, por100.st - por100.grasa - por100.sng - (por100.azuc - por100.lact));
  const menor = gTot > 0 && gFalta / gTot < 0.01;
  return { por100, gTot, gFalta, faltan, otraU, menor: !!faltan.length && menor, web: items.filter((it) => mpPor(it.mp)?.nutri?.fuente === 'web').map((it) => mpPor(it.mp).nombre).filter((n, i, a) => a.indexOf(n) === i), completo: (!faltan.length || menor) && !otraU.length };
}
function itemsBase(b) { return b.ingredientes.map((i) => ({ mp: i.mp, g: i.cant, unidad: i.unidad })); }
function itemsHelado(h) { const b = baseActiva(h.base); return [...(b ? itemsBase(b) : []), ...h.extras.map((x) => ({ mp: x.mp, g: x.cant, unidad: mpPor(x.mp)?.unidad }))]; }
function tipoBal(clave, b, nombre) {
  const t = S.config.tipoBal?.[clave]; if (t) return { t, auto: false };
  const ings = b ? b.ingredientes.map((i) => i.mp) : [];
  const lacteo = ings.some((id) => id === 'mp-crema' || id === 'mp-leche-en-polvo' || mpPor(id)?.nutri?.lacteo);
  const txt = norm((nombre || '') + ' ' + (b?.nombre || ''));
  const fruta = /frutilla|banana|durazno|limon|mandarina|naranja|frutos/.test(txt);
  return { t: !lacteo ? 'agua' : /chocolate/.test(txt) ? 'chocolate' : fruta ? 'fruta-crema' : 'crema', auto: true };
}
function avisosBal(p, t) {
  const R = rangos(t), out = [];
  const fuera = (k) => (p[k] < R[k][0] ? -1 : p[k] > R[k][1] ? 1 : 0);
  if (fuera('pac') > 0) out.push('PAC alto: va a salir blando y derretirse rápido en la vitrina. Probá bajar dextrosa o azúcar total.');
  if (fuera('pac') < 0) out.push('PAC bajo: va a quedar duro a la temperatura de vitrina. Probá cambiar parte del azúcar por dextrosa.');
  if (fuera('pod') > 0) out.push('POD alto: muy dulce. Si querés mantener la blandura, cambiá azúcar por dextrosa (endulza menos y anticongela más).');
  if (fuera('pod') < 0) out.push('POD bajo: puede sentirse poco dulce.');
  if (fuera('st') < 0) out.push('Pocos sólidos: tiende a formar cristales de hielo y a tener poco cuerpo.');
  if (fuera('st') > 0) out.push('Muchos sólidos: puede quedar pesado, pastoso o arenoso.');
  if (fuera('sng') > 0) out.push('SNG alto: riesgo de arenosidad (la lactosa cristaliza). Bajá leche en polvo.');
  if (fuera('sng') < 0 && t !== 'agua') out.push('SNG bajo: poco cuerpo lácteo. Podés subir leche en polvo.');
  if (fuera('grasa') > 0) out.push('Grasa alta: empalagoso, sabor que tapa la fruta o el chocolate.');
  if (fuera('grasa') < 0 && t !== 'agua') out.push('Grasa baja: textura menos cremosa.');
  if (p.estab > R.estab[1]) out.push('Estabilizante alto: textura gomosa.');
  if (p.estab < R.estab[0]) out.push('Estabilizante bajo o sin cargar: más riesgo de cristales al guardarlo.');
  return out;
}
const tempServicio = (pac) => -pac / 2;
function cardBalance(r, t, auto, clave) {
  const p = r.por100, R = rangos(t);
  const fila = ([k, n, u]) => { const rg = R[k]; const est = rg ? (p[k] < rg[0] ? 'bajo' : p[k] > rg[1] ? 'alto' : 'ok') : ''; return `<tr${k === 'lact' ? ' class="sub"' : ''}><td>${k === 'lact' ? '&nbsp;&nbsp;' : ''}${n}</td><td class="n"><b class="${est && est !== 'ok' ? 'warn-t' : ''}">${fNum(p[k], 1)}</b>${u ? ' ' + u : ''}${est && est !== 'ok' ? `<br><small class="warn-t">${est}</small>` : est === 'ok' ? '<br><small class="ok-t">✓</small>' : ''}</td><td class="n mut">${rg ? fNum(rg[0], rg[0] % 1 ? 1 : 0) + '–' + fNum(rg[1], rg[1] % 1 ? 1 : 0) : ''}</td></tr>`; };
  const av = avisosBal(p, t);
  return `<div class="card"><div class="row-between"><b>Balance técnico</b><label class="mut" style="font-size:.85em">Comparar como <select id="nb-tipo" data-k="${esc(clave)}">${Object.entries(TIPOS_BAL).map(([k, v]) => `<option value="${k}" ${k === t ? 'selected' : ''}>${v}${k === t && auto ? ' (automático)' : ''}</option>`).join('')}</select></label></div>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Por 100 g de mezcla</th><th class="n">Valor</th><th class="n">Rango</th></tr></thead><tbody>${BAL.map(fila).join('')}</tbody></table></div>
    <p>Temperatura de servicio sugerida: <b>${fNum(tempServicio(p.pac), 0)} °C</b> <small class="mut">(aprox. PAC ÷ 2 bajo cero)</small></p>
    ${!r.completo ? '<p class="hint">Los avisos aparecen cuando estén todos los datos.</p>' : av.length ? `<div class="note warn">${av.map(esc).join('<br>')}</div>` : r.completo ? '<p class="note ok">Todo dentro de los rangos de referencia.</p>' : ''}
    <p class="foot">Los rangos son una referencia general de heladería artesanal (propuesta). Ajustalos a tu experiencia en <button class="linkbtn" data-go="nutri-rangos">Rangos de referencia</button>. Solo avisan, no bloquean nada.</p></div>`;
}
function cardRotulo(r) {
  const p = r.por100, por = +S.config.porcion || 0;
  const v = (k, f) => fNum(p[k] * f, k === 'kcal' || k === 'sodio' ? 0 : 1);
  const vd = (k, f) => (VD[k] ? fNum((p[k] * f * 100) / VD[k], 0) + ' %' : '');
  const filas = [['kcal', 'Valor energético'], ['carb', 'Carbohidratos'], ['azuc', '&nbsp;&nbsp;de los cuales azúcares'], ['prot', 'Proteínas'], ['grasa', 'Grasas totales'], ['sat', 'Grasas saturadas'], ['trans', 'Grasas trans'], ['fibra', 'Fibra alimentaria'], ['sodio', 'Sodio']];
  const u = (k) => (k === 'kcal' ? ' kcal' : k === 'sodio' ? ' mg' : ' g');
  return `<div class="card"><b>Información nutricional</b>
    <div class="tbl-wrap"><table class="tbl" style="font-size:.88em"><thead><tr><th></th><th class="n">100 g</th>${por ? `<th class="n">${fNum(por)} g</th><th class="n">%VD*</th>` : ''}</tr></thead><tbody>
    ${filas.map(([k, n]) => `<tr><td>${n}</td><td class="n">${v(k, 1)}${u(k)}${k === 'kcal' ? `<br><small class="mut">${fNum(p.kcal * 4.184, 0)} kJ</small>` : ''}</td>${por ? `<td class="n">${v(k, por / 100)}${u(k)}</td><td class="n">${vd(k, por / 100)}</td>` : ''}</tr>`).join('')}
    </tbody></table></div>
    ${por ? '<p class="foot">*% Valores Diarios con base en una dieta de 2.000 kcal u 8.400 kJ.</p>' : ''}
    <div class="form"><label for="nb-por">Porción (g)</label><input id="nb-por" inputmode="numeric" value="${por || ''}" placeholder="definí la porción para ver %VD"></div>
    <p class="hint">Por pote de ½ kg: ${fNum(p.kcal * 5, 0)} kcal. Calculado sobre la mezcla sin aire (el aire no cambia el valor por gramo).</p></div>`;
}
function cardFaltan(r) {
  const web = r.web.length ? `<p class="note">Con datos de referencia web (USDA u Open Food Facts), a reemplazar por el rótulo de lo que comprás: ${esc(r.web.join(', '))}.</p>` : '';
  if (r.completo) return web + (r.menor ? `<p class="hint">Sin datos, pero pesan menos del 1 % de la mezcla y casi no cambian el resultado: ${r.faltan.map((f) => `<button class="linkbtn" data-go="mp-edit" data-id="${f.id}" data-nut="1">${esc(f.nombre)}</button>`).join(', ')}.</p>` : '');
  const pct = r.gTot ? (r.gFalta / r.gTot) * 100 : 0;
  return `<div class="note crit"><b>Incompleto:</b> falta la información de ${r.faltan.length} ${r.faltan.length === 1 ? 'ingrediente' : 'ingredientes'} (${fNum(pct, 0)} % del peso). Los números de abajo solo cuentan lo que tiene datos: todavía no sirven para decidir.<br>${r.faltan.map((f) => `<button class="linkbtn" data-go="mp-edit" data-id="${f.id}" data-nut="1">${esc(f.nombre)}</button> <small class="mut">(${fG(f.g)})</small>`).join(' · ')}${r.otraU.length ? `<br>Sin contar (no están en gramos): ${esc(r.otraU.join(', '))}.` : ''}</div>${web}`;
}
/* Carga de información nutricional desde archivo (v70, pedido del usuario 7/12/2026: "reemplazá la información nutricional por esta").
   Archivo fatto-info-nutricional-….json del proyecto "Desarrollo de helados". Cada materia prima que se carga guarda la anterior en nutriHist;
   la carga queda registrada en S.nutriCargas con lo anterior de cada una, y se puede deshacer. No se asigna nada por parecido: lo que no coincide por nombre o alias lo elegís vos. */
let NUTF = null;
const sinParen = (t) => norm(t.replace(/\(.*?\)/g, ''));
function mpPorNombreNutri(it) {
  const ns = [it.nombre, ...(it.alias || [])];
  for (const n of ns) { const m = S.mps.find((x) => [x.nombre, ...(x.alias || [])].some((a) => norm(a) === norm(n))); if (m) return m; }
  for (const n of ns) { const m = S.mps.find((x) => [x.nombre, ...(x.alias || [])].some((a) => sinParen(a) === sinParen(n))); if (m) return m; }
  return null;
}
function avisosNutriItem(it) {
  const av = []; const v = it.v || {};
  const faltan = NUT.filter(([k]) => k !== 'agua' && k !== 'alc' && (v[k] == null || v[k] === '')).map(([, n]) => n.toLowerCase());
  if (faltan.length) av.push('Falta: ' + faltan.join(', '));
  if (/incomplet/i.test(it.estado || '')) av.push('Marcado como incompleto');
  if (it.fuente === 'web') av.push('Referencia web: a reemplazar por el rótulo');
  if (/estimad/i.test(it.estado || '')) av.push('Valor estimado');
  return av;
}
V['nutri-cargar'] = (st) => {
  const its = NUTF ? NUTF.d.materias.map((it, k) => ({ it, k, m: mpPorNombreNutri(it), av: avisosNutriItem(it) })) : [];
  const usados = new Set(its.filter((x) => x.m).map((x) => x.m.id));
  const opciones = (sel) => `<option value="">No cargar</option>${S.mps.filter((m) => m.unidad !== 'unidad').sort((a, b) => a.nombre.localeCompare(b.nombre)).map((m) => `<option value="${m.id}" ${sel === m.id ? 'selected' : ''}>${esc(m.nombre)}${usados.has(m.id) ? ' (ya recibe otro dato)' : ''}</option>`).join('')}`;
  const cargas = (S.nutriCargas || []).slice().reverse();
  return { titulo: 'Cargar información nutricional', html: `
    <p class="hint">Cargá el archivo <b>fatto-info-nutricional-….json</b> del proyecto "Desarrollo de helados". Reemplaza los datos de cada materia prima que coincida por nombre o alias; los anteriores quedan guardados como versión histórica y la carga se puede deshacer.</p>
    <div class="form"><label for="nf-f">Archivo</label><input type="file" id="nf-f" accept=".json,application/json"></div>
    ${NUTF ? `<p class="mut">${esc(NUTF.nombre)}${NUTF.d.fecha ? ' · del ' + esc(fFecha(NUTF.d.fecha)) : ''}${NUTF.d.origen ? ' · ' + esc(NUTF.d.origen) : ''} · ${its.length} materias primas</p>
      ${its.some((x) => !x.m) ? `<p class="note warn"><b>No coinciden con ninguna materia prima de la app (${its.filter((x) => !x.m).length}):</b> elegí a cuál corresponde cada una o dejala en "No cargar".</p>` : ''}
      <div class="list">${its.map((x) => `<div class="li static" style="flex-direction:column;align-items:stretch;gap:4px"><div class="row-between"><b>${esc(x.it.nombre)}</b><small class="mut">${esc(x.it.estado || FUENTES_N[x.it.fuente] || '')}</small></div>
        ${x.m ? `<small>→ ${esc(x.m.nombre)}${(() => { const a = x.m.nutri?.v || {}; if (!Object.keys(a).length) return ' <span class="pill ok">nuevo dato</span>'; const ch = NUT.filter(([k]) => (a[k] ?? null) !== (x.it.v?.[k] ?? null)); return ch.length ? `<br><span class="mut">Cambia: ${ch.slice(0, 5).map(([k, n, u]) => `${n.toLowerCase().replace(/ \(.*$/, '')} ${a[k] != null ? fNum(a[k], 1) : '—'} → <b>${x.it.v?.[k] != null ? fNum(x.it.v[k], 1) : '—'}</b> ${u}`).join(' · ')}${ch.length > 5 ? ` y ${ch.length - 5} más` : ''} · antes: ${esc(FUENTES_N[x.m.nutri.fuente] || 'dato anterior')}</span>` : ' <span class="pill ok">sin cambios</span>'; })()}</small>` : `<select class="nf-m" data-k="${x.k}" aria-label="Materia prima para ${esc(x.it.nombre)}">${opciones('')}</select>`}
        <small class="mut">${x.it.v?.kcal != null ? fNum(x.it.v.kcal, 1) + ' kcal' : 'sin kcal'} · ${esc(x.it.ref || '')}</small>
        ${x.av.length ? `<small class="warn-t">${x.av.map(esc).join(' · ')}</small>` : ''}
        ${x.it.notas ? `<small class="mut">${esc(x.it.notas)}</small>` : ''}</div>`).join('')}</div>
      <button class="btn primary wide" id="nf-ok">Reemplazar la información nutricional</button>` : ''}
    ${cargas.length ? `<h2 class="sec">Cargas anteriores</h2><div class="list">${cargas.map((c) => `<div class="li static"><span>${fFecha(c.fecha.slice(0, 10))} · ${esc(c.archivo || '')}<br><small class="mut">${c.items.length} materias primas${c.sinCargar?.length ? ' · sin cargar: ' + esc(c.sinCargar.join(', ')) : ''}${c.deshecha ? ' · <b>deshecha</b>' : ''}</small></span><span class="qty">${c.deshecha ? '' : `<button class="linkbtn danger-t nf-undo" data-id="${c.id}">deshacer</button>`}</span></div>`).join('')}</div>` : ''}`,
    after() {
      $('#nf-f').onchange = (e) => { const f = e.target.files[0]; if (!f) return; const r = new FileReader(); r.onload = () => { let d; try { d = JSON.parse(r.result); } catch (er) { toast('El archivo no es válido', 'err'); return; } if (d?.tipo !== 'info-nutricional' || !Array.isArray(d.materias)) { toast('No es un archivo de información nutricional', 'err'); return; } NUTF = { d, nombre: f.name }; render(); }; r.readAsText(f); };
      document.querySelectorAll('.nf-undo').forEach((b) => (b.onclick = () => confirmar('Deshacer la carga', 'Cada materia prima vuelve a la información nutricional que tenía antes de esta carga.', 'Deshacer', () => {
        const c = S.nutriCargas.find((x) => x.id === b.dataset.id); if (!c) return;
        for (const i of c.items) { const m = mpPor(i.mp); if (!m) continue; if (i.antes) m.nutri = i.antes; else delete m.nutri; m.nutriHist = (m.nutriHist || []).filter((h) => h.carga !== c.id); }
        c.deshecha = new Date().toISOString(); guardar(); toast('Carga deshecha', 'ok'); render(); }, true)));
      const ok = $('#nf-ok'); if (!ok) return;
      ok.onclick = () => {
        const elegidos = Object.fromEntries([...document.querySelectorAll('.nf-m')].filter((s) => s.value).map((s) => [+s.dataset.k, s.value]));
        const plan = its.map((x) => ({ ...x, mid: x.m?.id || elegidos[x.k] || null }));
        const ids = plan.filter((x) => x.mid).map((x) => x.mid); const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
        if (dup.length) { toast(`${mpNombre(dup[0])} recibe dos datos distintos: elegí uno solo`, 'err'); return; }
        const sin = plan.filter((x) => !x.mid).map((x) => x.it.nombre);
        confirmar('Reemplazar información nutricional', `Se cargan ${ids.length} materias primas. Lo anterior queda como versión histórica.${sin.length ? `<br><b>Sin cargar:</b> ${esc(sin.join(', '))}.` : ''}`, 'Reemplazar', () => {
          const cid = uid('nc'); const ahora = new Date().toISOString(); const items = [];
          for (const x of plan.filter((y) => y.mid)) {
            const m = mpPor(x.mid); const it = x.it; const antes = m.nutri ? JSON.parse(JSON.stringify(m.nutri)) : null;
            if (antes && antes.nombreArchivo === it.nombre && JSON.stringify(antes.v) === JSON.stringify(Object.fromEntries(NUT.filter(([k]) => it.v?.[k] != null && it.v[k] !== '').map(([k]) => [k, +it.v[k]]))) && (antes.estado || '') === (it.estado || '') && (antes.notas || '') === (it.notas || '') && (antes.ref || '') === (it.ref || '')) continue;
            if (antes && Object.keys(antes.v || {}).length) m.nutriHist = [...(m.nutriHist || []), { ...antes, hasta: ahora, carga: cid }];
            const v = {}; for (const [k] of NUT) if (it.v?.[k] != null && it.v[k] !== '') v[k] = +it.v[k];
            m.nutri = { v, fuente: FUENTES_N[it.fuente] ? it.fuente : 'otro', ref: it.ref || '', estado: it.estado || '', notas: it.notas || '', lacteo: !!it.lacteo, estab: !!it.estab, ...(it.tipoAz ? { tipoAz: it.tipoAz } : {}), ...(it.pod != null ? { pod: +it.pod, pac: +it.pac } : {}), fecha: hoy(), origen: NUTF.d.origen || '', archivo: NUTF.nombre, nombreArchivo: it.nombre, carga: cid };
            items.push({ mp: m.id, nombre: it.nombre, antes });
          }
          S.nutriCargas = [...(S.nutriCargas || []), { id: cid, fecha: ahora, archivo: NUTF.nombre, origen: NUTF.d.origen || '', fechaArchivo: NUTF.d.fecha || '', items, sinCargar: sin }];
          NUTF = null; guardar(); toast('Información nutricional reemplazada', 'ok'); render();
        });
      };
    } };
};
V.nutri = (st) => {
  const tab = st.tab || 'helado';
  const seg = `<div class="seg seg3" role="tablist"><button role="tab" aria-selected="${tab === 'helado'}" data-tab-set="helado">Helados</button><button role="tab" aria-selected="${tab === 'base'}" data-tab-set="base">Bases</button><button role="tab" aria-selected="${tab === 'mp'}" data-tab-set="mp">Materias primas</button></div>`;
  let body = '';
  const fila = (go, id, nombre, r, t) => `<button class="li" data-go="${go}" data-id="${id}"><span>${esc(nombre)}<small class="mut"> · ${TIPOS_BAL[t]}</small></span><span class="mut">${r.completo ? `${fNum(r.por100.kcal, 0)} kcal · PAC ${fNum(r.por100.pac, 0)}${avisosBal(r.por100, t).length ? ' <span class="warn-t">· revisar</span>' : ''}` : `<span class="warn-t">faltan ${r.faltan.length}</span>`}</span></button>`;
  if (tab === 'helado') {
    const hs = S.helados.filter((h) => h.activa !== false).sort((a, b) => a.nombre.localeCompare(b.nombre));
    body = `<div class="list">${hs.map((h) => { const b = baseActiva(h.base); return fila('nutri-ver', h.id, h.nombre, nutriMezcla(itemsHelado(h)), tipoBal(h.id, b, h.nombre).t); }).join('')}</div>`;
  } else if (tab === 'base') {
    body = `<div class="list">${basesActivas().map((b) => fila('nutri-ver', 'B:' + b.id, b.id + ' ' + b.nombre.replace(/^Base /, ''), nutriMezcla(itemsBase(b)), tipoBal('B:' + b.id, b, '').t)).join('')}</div>`;
  } else {
    const usadas = new Set([...basesActivas().flatMap((b) => b.ingredientes.map((i) => i.mp)), ...S.helados.filter((h) => h.activa !== false).flatMap((h) => h.extras.map((x) => x.mp))]);
    const ms = S.mps.filter((m) => usadas.has(m.id) && m.unidad !== 'unidad').sort((a, b) => !!nutriMP(a) - !!nutriMP(b) || a.nombre.localeCompare(b.nombre));
    const ok = ms.filter((m) => nutriMP(m)).length, nw = ms.filter((m) => nutriMP(m) && m.nutri.fuente === 'web').length;
    body = `<p class="hint">${ok} de ${ms.length} ingredientes de las recetas tienen datos${nw ? ` (${nw} con referencia web, a reemplazar por el rótulo)` : ''}. Cargalos desde el rótulo del envase (o ARGENFOODS si no tiene rótulo).</p>
      <div class="list">${ms.map((m) => `<button class="li" data-go="mp-edit" data-id="${m.id}" data-nut="1"><span>${esc(m.nombre)}</span><span class="mut">${nutriMP(m) ? (m.nutri.fuente === 'web' ? '<span class="warn-t">referencia web</span>' : esc(FUENTES_N[m.nutri.fuente] || 'cargado')) : '<span class="warn-t">sin datos</span>'}</span></button>`).join('')}</div>`;
  }
  return { titulo: 'Información nutricional', html: `${seg}<button class="btn ghost wide" data-go="nutri-cargar" style="margin-bottom:8px">Cargar información nutricional (archivo)</button><p class="hint">Calculado de las recetas y de la composición de cada materia prima. Si falta un dato, se marca incompleto: no se estima nada.</p>${body}` };
};
V['nutri-ver'] = (st) => {
  const esBase = st.id.startsWith('B:');
  const b = esBase ? baseActiva(st.id.slice(2)) : null, h = esBase ? null : heladoPor(st.id);
  const r = nutriMezcla(esBase ? itemsBase(b) : itemsHelado(h));
  const { t, auto } = tipoBal(st.id, esBase ? b : baseActiva(h.base), esBase ? '' : h.nombre);
  return { titulo: esBase ? b.nombre : h.nombre, html: `
    ${!esBase && !baseActiva(h.base) ? '<p class="note warn">Este helado no tiene base vinculada: solo cuenta sus extras.</p>' : ''}
    <p class="hint">${esBase ? 'Base sola, una tanda' : 'Una tanda de base + extras'}: ${fG(r.gTot)} de mezcla.</p>
    ${r.gTot ? cardFaltan(r) + cardBalance(r, t, auto, st.id) + cardRotulo(r) : '<p class="note">Sin ingredientes en gramos para calcular.</p>'}`,
    after() {
      if (!r.gTot) return;
      $('#nb-tipo').onchange = (e) => { S.config.tipoBal = { ...(S.config.tipoBal || {}), [st.id]: e.target.value }; guardar(); render(); };
      $('#nb-por').onchange = (e) => { const v = Math.round(numIn(e.target.value)); S.config.porcion = v > 0 ? v : null; guardar(); render(); };
    } };
};
V['nutri-rangos'] = () => ({ titulo: 'Rangos de referencia', html: `
  <p class="hint">Mínimo y máximo por 100 g de mezcla. Valores iniciales: referencia general de heladería artesanal. Cambialos según lo que te da buen resultado.</p>
  <form id="f-rg" class="form">${Object.entries(TIPOS_BAL).map(([t, n]) => `<fieldset><legend>${n}</legend>${Object.keys(RANGOS_DEF[t]).map((k) => { const rg = rangos(t)[k]; const nom = (BAL.find((x) => x[0] === k) || [])[1]; return `<div class="ing-row"><span style="flex:2">${esc(nom)}</span><input aria-label="${esc(nom)} mínimo" data-t="${t}" data-k="${k}" data-i="0" inputmode="decimal" value="${String(rg[0]).replace('.', ',')}"><input aria-label="${esc(nom)} máximo" data-t="${t}" data-k="${k}" data-i="1" inputmode="decimal" value="${String(rg[1]).replace('.', ',')}"></div>`; }).join('')}</fieldset>`).join('')}
  <button class="btn primary wide" type="submit">Guardar</button><button class="btn ghost wide" type="button" id="rg-def">Volver a los valores iniciales</button></form>`,
  after() {
    $('#f-rg').onsubmit = (e) => { e.preventDefault(); const o = {}; document.querySelectorAll('#f-rg input[data-t]').forEach((x) => { const { t, k, i } = x.dataset; o[t] = o[t] || {}; o[t][k] = o[t][k] || [...rangos(t)[k]]; o[t][k][+i] = numIn(x.value); }); S.config.rangos = o; guardar(); toast('Rangos guardados', 'ok'); atras(); };
    $('#rg-def').onclick = () => { S.config.rangos = null; guardar(); toast('Valores iniciales', 'ok'); render(); };
  } });
/* Formulario dentro de Materia prima */
function htmlNutriMP(m) {
  const n = m.nutri || {}, v = n.v || {};
  if (m.id === 'mp-agua') return '<h2 class="sec">Información nutricional</h2><p class="hint">Agua: 100 % agua, sin calorías (valor estándar).</p>';
  return `<h2 class="sec" id="nut">Información nutricional (por 100 g)</h2>
  <p class="hint">Copiá la tabla del rótulo. Si no tiene, usá ARGENFOODS. Mínimo: energía, carbohidratos, proteínas y grasas. Lo vacío queda sin dato (no es cero).</p>
  <div class="form" id="f-nut">
    <div class="two">${NUT.map(([k, nom, u]) => `<div><label for="nu-${k}">${nom} (${u})</label><input id="nu-${k}" inputmode="decimal" value="${v[k] != null && v[k] !== '' ? String(v[k]).replace('.', ',') : ''}" autocomplete="off"></div>`).join('')}</div>
    <div class="two"><div><label for="nu-f">Fuente</label><select id="nu-f"><option value="">Elegí…</option>${Object.entries(FUENTES_N).map(([k, t]) => `<option value="${k}" ${n.fuente === k ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
    <div><label for="nu-ref">Marca o detalle de la fuente</label><input id="nu-ref" value="${esc(n.ref || '')}" autocomplete="off" placeholder="ej.: La Paulina 44 %"></div></div>
    <label for="nu-az">Tipo de azúcar que tiene</label><select id="nu-az">${Object.entries(AZ).map(([k, a]) => `<option value="${k}" ${(n.tipoAz || (n.lacteo ? 'lactosa' : 'sacarosa')) === k ? 'selected' : ''}>${a.n}${a.pod != null ? ` · POD ${a.pod}, PAC ${a.pac}` : ''}</option>`).join('')}</select>
    <div class="two" id="nu-pp" ${n.tipoAz === 'otro' ? '' : 'hidden'}><div><label for="nu-pod">POD por 100 g</label><input id="nu-pod" inputmode="decimal" value="${n.pod ?? ''}"></div><div><label for="nu-pac">PAC por 100 g</label><input id="nu-pac" inputmode="decimal" value="${n.pac ?? ''}"></div></div>
    <label class="check"><input type="checkbox" id="nu-lac" ${n.lacteo ? 'checked' : ''}> Es un lácteo (leche, crema, leche en polvo): sus sólidos no grasos cuentan como SNG</label>
    <label class="check"><input type="checkbox" id="nu-est" ${n.estab ? 'checked' : ''}> Es estabilizante o neutro</label>
    ${n.estado || n.notas ? `<p class="hint">${n.estado ? '<b>' + esc(n.estado) + '</b>' : ''}${n.estado && n.notas ? ' · ' : ''}${esc(n.notas || '')}</p>` : ''}
    ${n.fecha ? `<p class="hint">Cargado el ${fFecha(n.fecha)}${n.archivo ? ' desde ' + esc(n.archivo) : ''}${(m.nutriHist || []).length ? ` · ${m.nutriHist.length} ${m.nutriHist.length === 1 ? 'versión anterior guardada' : 'versiones anteriores guardadas'}` : ''}.</p>` : ''}
  </div>`;
}
function leerNutriMP(m) {
  if (m.id === 'mp-agua' || !$('#f-nut')) return;
  const v = {}; for (const [k] of NUT) { const s = $('#nu-' + k).value.trim(); if (s !== '') v[k] = numIn(s); }
  const flags = { lacteo: $('#nu-lac').checked, estab: $('#nu-est').checked, tipoAz: $('#nu-az').value };
  const nuevo = { v, fuente: $('#nu-f').value, ref: $('#nu-ref').value.trim(), ...flags, pod: flags.tipoAz === 'otro' ? numIn($('#nu-pod').value) : null, pac: flags.tipoAz === 'otro' ? numIn($('#nu-pac').value) : null };
  const vacio = !Object.keys(v).length;
  const ant = m.nutri;
  if (ant) { for (const k of ['estado', 'notas', 'origen', 'archivo', 'nombreArchivo', 'carga']) if (ant[k] != null) nuevo[k] = ant[k]; if (ant.estado && JSON.stringify(ant.v || {}) !== JSON.stringify(v)) nuevo.estado = 'Editado a mano'; }
  if (ant && !ant.pod && nuevo.pod == null) { delete nuevo.pod; delete nuevo.pac; }
  const igual = ant && JSON.stringify({ ...ant, fecha: undefined }) === JSON.stringify({ ...nuevo, fecha: undefined });
  if (igual) return;
  if (vacio && !ant && !flags.lacteo && !flags.estab) return;
  if (ant && Object.keys(ant.v || {}).length) m.nutriHist = [...(m.nutriHist || []), { ...ant, hasta: new Date().toISOString() }];
  m.nutri = { ...nuevo, fecha: hoy() };
}
function migrarNutri() {
  if (S.migraciones?.includes('nutri-1')) return;
  const a = mpPor('mp-agua'); if (a && !a.nutri) a.nutri = { v: { agua: 100 }, fuente: 'estandar', ref: 'Agua pura', fecha: hoy() };
  const z = mpPor('mp-azucar'); if (z && !z.nutri) z.nutri = { v: { kcal: 400, carb: 100, azuc: 100, prot: 0, grasa: 0, sat: 0, trans: 0, fibra: 0, sodio: 0, agua: 0 }, fuente: 'estandar', ref: 'Sacarosa pura (composición química)', tipoAz: 'sacarosa', fecha: hoy() };
  for (const id of ['mp-crema', 'mp-leche-en-polvo']) { const m = mpPor(id); if (m && !m.nutri) m.nutri = { v: {}, lacteo: true, tipoAz: 'lactosa' }; }
  { const m = mpPor('mp-dextrosa'); if (m && !m.nutri) m.nutri = { v: {}, tipoAz: 'dextrosa' }; }
  { const m = mpPor('mp-neutro'); if (m && !m.nutri) m.nutri = { v: {}, estab: true }; }
  S.migraciones = S.migraciones || []; S.migraciones.push('nutri-1');
}
/* Referencias web precargadas el 4/12/2026 a pedido del usuario: USDA FoodData Central (vía getfoodfacts.com) y Open Food Facts Argentina, por 100 g.
   Se reemplazan por el rótulo real cuando se cargue; el valor anterior queda en nutriHist. */
const NUT_WEB = {
  'mp-yema': [{ kcal: 322, carb: 3.59, azuc: 0.56, prot: 15.9, grasa: 26.5, sat: 9.55, fibra: 0, sodio: 48, agua: 52.3 }, 'USDA SR Legacy 172184, Egg, yolk, raw, fresh'],
  'mp-huevo-entero': [{ kcal: 148, carb: 0.96, prot: 12.4, grasa: 9.96, sat: 3.2, fibra: 0, sodio: 129, agua: 75.8 }, 'USDA 748967, Eggs, Grade A, Large, egg whole (sin dato de azúcares)'],
  'mp-cacao': [{ kcal: 228, carb: 57.9, azuc: 1.75, prot: 19.6, grasa: 13.7, sat: 8.07, fibra: 37, sodio: 21, agua: 3 }, 'USDA, Cocoa, dry powder, unsweetened'],
  'mp-chocolate': [{ kcal: 480, carb: 63.9, azuc: 54.5, prot: 4.2, grasa: 30, sat: 17.8, fibra: 5.9, sodio: 11, agua: 0.7 }, 'USDA 167976, Candies, semisweet chocolate'],
  'mp-frutilla': [{ kcal: 35, carb: 7.96, prot: 0.64, grasa: 0.22, sodio: 0, agua: 90.8 }, 'USDA Foundation 2346409, Strawberries, raw (sin dato de azúcares totales)'],
  'mp-banana': [{ kcal: 89, carb: 22.8, azuc: 12.2, prot: 1.09, grasa: 0.33, sat: 0.11, trans: 0, fibra: 2.6, sodio: 1, agua: 74.9 }, 'USDA SR Legacy 173944, Bananas, raw'],
  'mp-jugo-de-limon': [{ kcal: 22, carb: 6.9, azuc: 2.52, prot: 0.35, grasa: 0.24, sat: 0.04, trans: 0, fibra: 0.3, sodio: 1, agua: 92.3 }, 'USDA 167747, Lemon juice, raw'],
  'mp-jugo-de-naranja': [{ kcal: 45, carb: 10.4, azuc: 8.4, prot: 0.7, grasa: 0.2, sat: 0.024, trans: 0, fibra: 0.2, sodio: 1, agua: 88.3 }, 'USDA 169098, Orange juice, raw'],
  'mp-pistachos-tostados': [{ kcal: 569, carb: 27.6, azuc: 7.74, prot: 21.1, grasa: 45.8, sat: 5.64, trans: 0, fibra: 10.3, sodio: 428, agua: 1.79 }, 'USDA 169426, Pistachio nuts, dry roasted, with salt added (con sal)'],
  'mp-durazno-en-almibar': [{ kcal: 74, carb: 19.9, azuc: 18.6, prot: 0.45, grasa: 0.1, sat: 0.01, trans: 0, fibra: 1.3, sodio: 6, agua: 79.3 }, 'USDA 169112, Peaches, canned, heavy syrup pack, solids and liquids'],
  'mp-crema': [{ kcal: 373, carb: 0, azuc: 0, prot: 1.33, grasa: 40, sat: 26, trans: 4, fibra: 0, sodio: 0 }, 'Open Food Facts, Crema de leche La Paulina 200 cc (40 % grasa, no la de 44 %; el rótulo redondea la lactosa a 0)'],
  'mp-dulce-de-leche-natural': [{ kcal: 310, carb: 55, azuc: 44, prot: 5.5, grasa: 7, sat: 5, fibra: 0, sodio: 155 }, 'Open Food Facts, Dulce de leche clásico La Serenísima'],
  'mp-dulce-de-leche-repostero': [{ kcal: 310, carb: 55, azuc: 44, prot: 5.5, grasa: 7, sat: 5, fibra: 0, sodio: 155 }, 'Open Food Facts, Dulce de leche clásico La Serenísima (el heladero puede diferir)'],
  'mp-chocolate-blanco': [{ kcal: 543, carb: 60, azuc: 60, prot: 6.8, grasa: 31, sat: 18, trans: 0, fibra: 0, sodio: 137 }, 'Open Food Facts, Chocolate blanco Arcor'],
  'mp-leche-en-polvo': [{ kcal: 500, carb: 40, azuc: 40, prot: 27, grasa: 27, sat: 17, trans: 0, fibra: 0, sodio: 370 }, 'USDA 2674631 (rótulo), Instant Dry Whole Milk Ninho'],
  'mp-dextrosa': [{ kcal: 362, carb: 90, azuc: 90, prot: 0, grasa: 0, sat: 0, trans: 0, fibra: 0, sodio: 0 }, 'ReciPal / Ingredion, Dextrose Monohydrate'],
  'mp-jugo-de-mandarina': [{ kcal: 43, carb: 10.1, azuc: 9.9, prot: 0.5, grasa: 0.2, sat: 0.024, trans: 0, fibra: 0.2, sodio: 1, agua: 88.9 }, 'USDA 169925, Tangerine juice, raw'],
  'mp-pulpa-de-frutos-del-bosque': [{ kcal: 56, carb: 12.6, azuc: 6.54, prot: 1.15, grasa: 0.81, sat: 0.064, trans: 0, fibra: 4.3, sodio: 4, agua: 85 }, 'USDA 168209, Raspberries, frozen, unsweetened (frambuesa sin azúcar; la pulpa puede tener azúcar)'],
  'mp-vino-marsala': [{ kcal: 203, carb: 28, azuc: 28, prot: 0, grasa: 0, sat: 0, fibra: 0, agua: 57.8, alc: 14 }, 'Tabla INRAN (my-personaltrainer.it), Marsala tipico (proteínas: trazas)'],
  'mp-menta-fresca': [{ kcal: 44, carb: 8.41, prot: 3.29, grasa: 0.73, sat: 0.191, trans: 0, fibra: 6.8, sodio: 30, agua: 85.55 }, 'USDA, Spearmint, fresh (sin dato de azúcares)'],
  'mp-pasta-100-pistacho': [{ kcal: 607, carb: 6.6, azuc: 3.7, prot: 23, grasa: 53, sat: 12, sodio: 0 }, 'Ficha técnica Fructital, Pistacchio puro 100 %'],
  'mp-chocolate-para-granizado': [{ kcal: 480, carb: 63.9, azuc: 54.5, prot: 4.2, grasa: 30, sat: 17.8, fibra: 5.9, sodio: 11, agua: 0.7 }, 'USDA 167976, Candies, semisweet chocolate (genérico, igual que Chocolate)'],
  'mp-almendras': [{ kcal: 607, carb: 17.7, azuc: 4.55, prot: 21.2, grasa: 55.2, sat: 4.21, fibra: 10.5, sodio: 1, agua: 2.8 }, 'USDA 170159, Almonds, oil roasted, without salt added'],
};
function migrarNutriWeb() {
  for (const [id, [v, ref]] of Object.entries(NUT_WEB)) { const m = mpPor(id); if (!m || m.nutriWeb || Object.keys(m.nutri?.v || {}).length) continue; m.nutri = { ...(m.nutri || {}), v, fuente: 'web', ref, fecha: '2026-12-04' }; m.nutriWeb = 1; }
}

/* ----- Vender ----- */
V.vender = () => {
  const vs = ventasValidas().sort((a, b) => (b.fecha + b.creado).localeCompare(a.fecha + a.creado)).slice(0, 40);
  const ultCierre = (S.cierres || []).filter((c) => !c.anulado).sort((a, b) => b.fecha.localeCompare(a.fecha))[0];
  return { titulo: 'Vender', html: `
    <div class="grid-main">
      <button class="tile t-prod" data-go="venta-gastro"><span class="tile-k">Gastronomía</span><span class="tile-s">Venta facturada: cliente y factura</span></button>
      <button class="tile" data-go="cierre"><span class="tile-k">Cierre del lunes</span><span class="tile-s">${ultCierre ? 'Último: ' + fFecha(ultCierre.fecha) : 'Contar stock y calcular la venta del local'}</span></button>
    </div>
    <button class="li" data-go="reservas"><span>Reservas</span><span class="mut">${(() => { const n = reservasActivas().length; return n ? n + (n === 1 ? ' activa' : ' activas') : 'apartar helado para alguien'; })()} ›</span></button>
    <button class="li" data-go="cierre-prov"><span>Conteo provisorio</span><span class="mut">cuánto vendiste hasta hoy, sin cerrar la semana ›</span></button>
    <button class="li" data-go="facturas-venta"><span>Facturas de gastronomía</span><span class="mut">todas las cargadas, con sus ítems ›</span></button>
    <button class="li" data-go="baja"><span>Baja de stock</span><span class="mut">consumo propio, regalo, rotura ›</span></button>
    <button class="li" data-go="informe" data-tipo="ventas" data-per="semana"><span>Informe de ventas</span><span class="mut">día, semana, mes, temporada · PDF ›</span></button>
    <h2 class="sec">Últimas ventas</h2>
    ${vs.length ? `<div class="list">${vs.map((v) => { const e = ENVASES.find((x) => x.id === v.envase); return `<button class="li" data-go="venta-ver" data-id="${v.id}"><span><small class="mut">${fFecha(v.fecha)} · ${v.tipo === 'gastro' ? esc(v.cliente || 'Gastronomía') + (v.factura ? ' · F ' + esc(v.factura) : '') : 'Local (cierre)'}</small><br>${esc(heladoPor(v.helado)?.nombre || '')}</span><span class="qty">${v.cantidad} ${esc(e?.col || '')}<small>${v.precioUnit ? fPesos(v.precioUnit * v.cantidad) : 'sin precio'}</small></span></button>`; }).join('')}</div>` : '<div class="empty"><p>Todavía no hay ventas registradas.</p></div>'}` };
};
/* ----- Baja de stock de helado terminado sin venta (pedido del usuario 6/12/2026). Es un ajuste con motivo: descuenta stock, no es venta y el cierre del lunes no la cuenta. ----- */
const MOTIVOS_BAJA = ['Consumo propio', 'Regalo o degustación', 'Rotura o vencido', 'Otro'];
const bajasDe = (desde, hasta) => S.ajustes.filter((a) => a.baja && !a.anulada && a.fecha >= desde && a.fecha <= hasta);
V.baja = (st) => {
  const hs = S.helados.filter((h) => h.activa !== false).sort((a, b) => a.nombre.localeCompare(b.nombre));
  const xs = S.ajustes.filter((a) => a.baja).sort((a, b) => (b.fecha + b.creado).localeCompare(a.fecha + a.creado)).slice(0, 30);
  return { titulo: 'Baja de stock', html: `
    <p class="hint">Helado que sale del freezer sin venderse. Descuenta el stock y no cuenta como venta: el cierre del lunes ya no lo toma como vendido. Para materias primas: <button class="linkbtn" data-go="baja-mp">Baja de materias primas</button>.</p>
    <form id="f-bj" class="form">
      <label for="bj-h">Sabor</label><select id="bj-h" required><option value="">Elegí…</option>${hs.map((h) => `<option value="${h.id}" ${st.helado === h.id ? 'selected' : ''}>${esc(h.nombre)}</option>`).join('')}</select>
      <div class="two"><div><label for="bj-e">Envase</label><select id="bj-e">${ENVASES.map((e) => `<option value="${e.id}">${e.nombre}</option>`).join('')}</select></div>
      <div><label for="bj-c">Cantidad</label><input id="bj-c" inputmode="numeric" value="1" autocomplete="off"></div></div>
      <label for="bj-m">Motivo</label><select id="bj-m">${MOTIVOS_BAJA.map((m) => `<option>${m}</option>`).join('')}</select>
      <label for="bj-f">Fecha</label><input id="bj-f" type="date" value="${hoy()}">
      <label for="bj-n">Nota (opcional)</label><input id="bj-n" autocomplete="off" placeholder="ej.: degustación en la feria">
      <p class="hint" id="bj-s"></p>
      <button class="btn primary wide" type="submit">Dar de baja</button>
    </form>
    ${xs.length ? `<h2 class="sec">Últimas bajas</h2><div class="list">${xs.map((a) => { const e = ENVASES.find((x) => x.id === a.envase); return `<div class="li static ${a.anulada ? 'anul' : ''}"><span><small class="mut">${fFecha(a.fecha)} · ${esc(a.motivo)}${a.nota ? ' · ' + esc(a.nota) : ''}</small><br>${esc(heladoPor(a.ref)?.nombre || '?')}: ${-a.delta} ${(-a.delta === 1 ? e.nombre : e.corto).toLowerCase()}</span><span class="qty">${a.anulada ? 'anulada' : `<button type="button" class="linkbtn danger-t bj-del" data-id="${a.id}">anular</button>`}</span></div>`; }).join('')}</div>` : ''}`,
    after() {
      const ver = () => { const h = $('#bj-h').value; $('#bj-s').textContent = h ? `En stock: ${stockHelado(h, $('#bj-e').value)}` : ''; };
      $('#bj-h').onchange = ver; $('#bj-e').onchange = ver; ver();
      $('#f-bj').onsubmit = (e) => {
        e.preventDefault(); const h = $('#bj-h').value, en = $('#bj-e').value, c = Math.round(numIn($('#bj-c').value));
        if (!h) { toast('Elegí el sabor', 'err'); return; }
        if (!(c > 0)) { toast('La cantidad tiene que ser mayor que cero', 'err'); return; }
        const actual = stockHelado(h, en);
        const hacer = () => { S.ajustes.push({ id: uid('aj'), tipo: 'helado', ref: h, envase: en, fecha: $('#bj-f').value || hoy(), contado: actual - c, calculado: actual, delta: -c, motivo: $('#bj-m').value, baja: true, nota: $('#bj-n').value.trim(), creado: new Date().toISOString() }); guardar(); toast('Baja registrada', 'ok'); reemplazar('baja', {}); };
        if (c > actual) confirmar('Stock insuficiente', `Según la app hay ${actual} y das de baja ${c}: el stock queda en negativo. ¿Registrar igual?`, 'Registrar', hacer); else hacer();
      };
      document.querySelectorAll('.bj-del').forEach((b) => (b.onclick = () => confirmar('Anular baja', 'El helado vuelve al stock. La baja queda en el historial como anulada.', 'Anular', () => { const a = S.ajustes.find((x) => x.id === b.dataset.id); if (a) a.anulada = true; guardar(); render(); }, true)));
    } };
};
/* Baja de materias primas (pedido del usuario 26/12/2026): lo que sale sin ir a producción (consumo personal, regalo, rotura o vencido).
   Se carga cuánto sale. Es un ajuste tipo 'mp' con bajaMp (no "baja", que es de helado terminado), con el costo al último precio de ese momento. */
V['baja-mp'] = (st) => {
  const ms = S.mps.filter((m) => m.controlStock && seCompra(m)).sort((a, b) => a.nombre.localeCompare(b.nombre));
  const xs = S.ajustes.filter((a) => a.bajaMp).sort((a, b) => (b.fecha + b.creado).localeCompare(a.fecha + a.creado));
  const mes = hoy().slice(0, 7), delMes = xs.filter((a) => !a.anulada && a.fecha.slice(0, 7) === mes);
  const us = (m) => (!m ? [] : m.unidad === 'g' ? [['kg', 'kg'], ['g', 'g']] : m.unidad === 'ml' ? [['l', 'litros'], ['ml', 'ml']] : [['unidad', 'unidades']]);
  const m0 = st.mp ? mpPor(st.mp) : null;
  return { titulo: 'Baja de materias primas', html: `
    <p class="hint">Materia prima que sale sin ir a producción: consumo personal, regalo, rotura o vencido. Poné <b>cuánto sacás</b>; el stock baja solo y queda anotado con su costo.</p>
    <form id="f-bm" class="form">
      <label for="bm-m">Materia prima</label><select id="bm-m" required><option value="">Elegí…</option>${ms.map((m) => `<option value="${m.id}" ${st.mp === m.id ? 'selected' : ''}>${esc(m.nombre)}</option>`).join('')}</select>
      <div class="two"><div><label for="bm-c">Cantidad que sale</label><input id="bm-c" inputmode="decimal" autocomplete="off" placeholder="ej.: 1"></div>
      <div><label for="bm-u">Unidad</label><select id="bm-u">${us(m0 || { unidad: 'g' }).map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></div></div>
      <label for="bm-mo">Motivo</label><select id="bm-mo">${MOTIVOS_BAJA.map((x) => `<option>${x}</option>`).join('')}</select>
      <label for="bm-f">Fecha</label><input id="bm-f" type="date" value="${hoy()}" max="${hoy()}">
      <label for="bm-n">Nota (opcional)</label><input id="bm-n" autocomplete="off" placeholder="ej.: para casa">
      <p class="hint" id="bm-s"></p>
      <button class="btn primary wide" type="submit">Dar de baja</button>
    </form>
    ${xs.length ? `<h2 class="sec">Bajas de materias primas</h2><p class="hint">Este mes: ${delMes.length} · ${fPesos(delMes.reduce((a, x) => a + (x.costo || 0), 0))}</p><div class="list">${xs.slice(0, 40).map((a) => { const m = mpPor(a.ref); return `<div class="li static ${a.anulada ? 'anul' : ''}"><span><small class="mut">${fFecha(a.fecha)} · ${esc(a.motivo)}${a.nota ? ' · ' + esc(a.nota) : ''}${a.anulada ? ' · anulada' : ''}</small><br>${esc(m?.nombre || '?')}: ${fCant(-a.delta, m?.unidad || 'g')}</span><span class="qty">${a.costo != null ? fPesos(a.costo) : '<small class="mut">sin precio</small>'}${a.anulada ? '' : `<br><button class="chip bm-del" data-id="${a.id}">Anular</button>`}</span></div>`; }).join('')}</div>` : ''}`,
    after() {
      const sel = $('#bm-m');
      const ver = () => { const m = mpPor(sel.value); if (!m) { $('#bm-s').textContent = ''; return; } const u = $('#bm-u'); if (u.dataset.mp !== m.id) { u.dataset.mp = m.id; u.innerHTML = us(m).map(([v, t]) => `<option value="${v}">${t}</option>`).join(''); }
        const c = numIn($('#bm-c').value), g = u.value === 'kg' || u.value === 'l' ? c * 1000 : c; const pr = ultimoPrecio(m.id);
        $('#bm-s').textContent = `En stock: ${fCant(stockMP(m.id), m.unidad)}${c > 0 ? ` · sale ${fCant(g, m.unidad)}${pr ? ' · costo ' + fPesos((g * pr.porKg) / 1000) : ' · sin precio de compra'}` : ''}`; };
      ['change', 'input'].forEach((ev) => $('#f-bm').addEventListener(ev, ver)); ver();
      $('#f-bm').onsubmit = (e) => {
        e.preventDefault(); const m = mpPor(sel.value); if (!m) { toast('Elegí la materia prima', 'err'); return; }
        const c = numIn($('#bm-c').value), u = $('#bm-u').value; if (!(c > 0)) { toast('La cantidad tiene que ser mayor que cero', 'err'); return; }
        const g = u === 'kg' || u === 'l' ? c * 1000 : c; const actual = stockMP(m.id); const pr = ultimoPrecio(m.id);
        const hacer = () => { S.ajustes.push({ id: uid('aj'), tipo: 'mp', ref: m.id, fecha: $('#bm-f').value || hoy(), contado: actual - g, calculado: actual, delta: -g, motivo: $('#bm-mo').value, bajaMp: true, costo: pr ? M2((g * pr.porKg) / 1000) : null, nota: $('#bm-n').value.trim(), creado: new Date().toISOString() }); guardar(); toast('Baja registrada', 'ok'); reemplazar('baja-mp', {}); };
        if (g > actual) confirmar('Stock insuficiente', `Según la app hay ${fCant(actual, m.unidad)} y das de baja ${fCant(g, m.unidad)}: el stock queda en negativo. ¿Registrar igual?`, 'Registrar', hacer); else hacer();
      };
      document.querySelectorAll('.bm-del').forEach((b) => (b.onclick = () => confirmar('Anular baja', 'La materia prima vuelve al stock. La baja queda en la lista como anulada.', 'Anular', () => { const a = S.ajustes.find((x) => x.id === b.dataset.id); if (a) { a.anulada = true; a.editado = new Date().toISOString(); } guardar(); render(); }, true)));
    } };
};
/* Reservas (pedido del usuario 28/12/2026): potes apartados para un cliente. No cambian el stock calculado: el helado sigue en el freezer
   hasta que lo retiran, y cuando lo retiran el cierre del lunes lo ve como faltante (venta del local). La reserva solo separa lo
   "disponible" (stock − reservado) y deja anotado a quién es. Estados: activa, retirada, cancelada (con motivo). Nada se borra. */
const reservasActivas = () => (S.reservas || []).filter((r) => r.estado === 'activa');
function reservado(hid, env) { return reservasActivas().reduce((a, r) => a + r.items.filter((i) => i.helado === hid && i.envase === env).reduce((b, i) => b + i.cantidad, 0), 0); }
V.reservas = (st) => {
  const hs = S.helados.filter((h) => h.activa !== false).sort((a, b) => a.nombre.localeCompare(b.nombre));
  const d = st.d || { cliente: '', retiro: '', nota: '', items: [{ helado: '', envase: 'pote', cantidad: '' }] };
  const act = reservasActivas().sort((a, b) => (a.retiro || a.fecha).localeCompare(b.retiro || b.fecha));
  const otras = (S.reservas || []).filter((r) => r.estado !== 'activa').sort((a, b) => (b.cerrada?.fecha || b.creado).localeCompare(a.cerrada?.fecha || a.creado)).slice(0, 20);
  const nomE = (id, n) => ({ pote: ['pote', 'potes'], balde: ['balde', 'baldes'], potecito: ['potecito', 'potecitos'] }[id] || [id, id])[n === 1 ? 0 : 1];
  const txtItems = (r) => r.items.map((i) => `${i.cantidad} ${nomE(i.envase, i.cantidad)} ${esc(heladoPor(i.helado)?.nombre || '?')}`).join(', ');
  const tot = {}; for (const r of act) for (const i of r.items) { const k = i.helado + '|' + i.envase; tot[k] = (tot[k] || 0) + i.cantidad; }
  return { titulo: 'Reservas', html: `
    <p class="hint">Helado apartado para alguien. El stock no cambia (sigue en el freezer hasta que lo retiran), pero se ve como <b>reservado</b> y no disponible. Cuando lo retiran podés tocar "Retirada". Si no, en el cierre del lunes las reservas que no cancelaste y cuyo retiro ya pasó quedan como vendidas (venta del local). Las canceladas vuelven a estar disponibles.</p>
    ${act.length ? `<h2 class="sec">Reservas activas (${act.length})</h2><div class="list">${act.map((r) => `<div class="li static" style="flex-direction:column;align-items:stretch;gap:4px"><div class="row-between"><b>${esc(r.cliente)}</b><small class="mut">${r.retiro ? 'retira ' + fFecha(r.retiro) : 'cargada ' + fFecha(r.fecha)}</small></div><span>${txtItems(r)}</span>${r.nota ? `<small class="mut">${esc(r.nota)}</small>` : ''}<div style="display:flex;gap:6px"><button class="btn primary" style="flex:1" data-rr="${r.id}">Retirada</button><button class="btn ghost danger-t" data-rc="${r.id}">Cancelar</button></div></div>`).join('')}</div>
      <p class="lbl">Total reservado</p><div class="list">${Object.entries(tot).map(([k, n]) => { const [h, e] = k.split('|'); const stv = stockHelado(h, e); return `<div class="li static"><span>${esc(heladoPor(h)?.nombre || '?')} · ${nomE(e, 2)}</span><span class="qty">${n} reservados<br><small class="${stv - reservado(h, e) < 0 ? 'crit-t' : 'mut'}">stock ${stv} · disponible ${stv - reservado(h, e)}</small></span></div>`; }).join('')}</div>` : '<p class="hint">No hay reservas activas.</p>'}
    <form id="f-rs" class="form"><h2 class="sec">Nueva reserva</h2>
      <label for="rs-cl">A nombre de</label><input id="rs-cl" value="${esc(d.cliente)}" autocomplete="off" required placeholder="ej.: Ana Pérez">
      ${d.items.map((it, k) => `<fieldset><legend>Ítem ${k + 1}</legend><label for="rs-h-${k}">Sabor</label><select id="rs-h-${k}"><option value="">Elegí…</option>${hs.map((h) => `<option value="${h.id}" ${it.helado === h.id ? 'selected' : ''}>${esc(h.nombre)}</option>`).join('')}</select>
        <div class="two"><div><label for="rs-e-${k}">Envase</label><select id="rs-e-${k}">${ENVASES.map((e) => `<option value="${e.id}" ${it.envase === e.id ? 'selected' : ''}>${e.nombre}</option>`).join('')}</select></div><div><label for="rs-c-${k}">Cantidad</label><input id="rs-c-${k}" inputmode="numeric" autocomplete="off" value="${esc(String(it.cantidad))}"></div></div><small class="mut" id="rs-s-${k}"></small></fieldset>`).join('')}
      <button type="button" class="btn ghost" id="rs-add">Agregar otro sabor</button>
      <label for="rs-r">Retira el (opcional)</label><input id="rs-r" type="date" value="${esc(d.retiro)}">
      <label for="rs-n">Nota (opcional)</label><input id="rs-n" value="${esc(d.nota)}" autocomplete="off" placeholder="ej.: pagó por Mercado Pago">
      <button class="btn primary wide" type="submit">Guardar reserva</button></form>
    ${otras.length ? `<h2 class="sec">Retiradas y canceladas</h2><div class="list">${otras.map((r) => `<div class="li static ${r.estado === 'cancelada' ? 'anul' : ''}"><span><b>${esc(r.cliente)}</b> · ${txtItems(r)}<br><small class="mut">${r.estado === 'retirada' ? 'retirada' : 'cancelada'} el ${fFecha(r.cerrada.fecha)}${r.cerrada.motivo ? ' · ' + esc(r.cerrada.motivo) : ''}</small></span>${r.estado !== 'activa' ? `<button class="chip" data-ra="${r.id}">Volver a activa</button>` : ''}</div>`).join('')}</div>` : ''}`,
    after() {
      const leer = () => ({ cliente: $('#rs-cl').value, retiro: $('#rs-r').value, nota: $('#rs-n').value, items: d.items.map((x, k) => ({ helado: $('#rs-h-' + k).value, envase: $('#rs-e-' + k).value, cantidad: $('#rs-c-' + k).value })) });
      const ver = () => d.items.forEach((x, k) => { const h = $('#rs-h-' + k).value, e = $('#rs-e-' + k).value; $('#rs-s-' + k).textContent = h ? `Stock ${stockHelado(h, e)} · ya reservados ${reservado(h, e)} · disponible ${stockHelado(h, e) - reservado(h, e)}` : ''; });
      ['change', 'input'].forEach((ev) => $('#f-rs').addEventListener(ev, ver)); ver();
      $('#rs-add').onclick = () => { const n = leer(); n.items.push({ helado: '', envase: n.items.at(-1)?.envase || 'pote', cantidad: '' }); reemplazar('reservas', { d: n, foco: '#rs-h-' + (n.items.length - 1) }); };
      $('#f-rs').onsubmit = (e) => {
        e.preventDefault(); const n = leer(); const cl = n.cliente.trim(); if (!cl) { toast('Poné a nombre de quién', 'err'); return; }
        const its = n.items.filter((i) => i.helado || String(i.cantidad).trim());
        if (!its.length) { toast('Agregá al menos un sabor', 'err'); return; }
        const mal = its.find((i) => !i.helado || !(Math.round(numIn(i.cantidad)) > 0)); if (mal) { toast('Cada ítem necesita sabor y cantidad (o borrale la cantidad para dejarlo vacío)', 'err'); return; }
        const items = its.map((i) => ({ helado: i.helado, envase: i.envase, cantidad: Math.round(numIn(i.cantidad)) }));
        const falta = items.filter((i) => stockHelado(i.helado, i.envase) - reservado(i.helado, i.envase) < i.cantidad);
        const hacer = () => { S.reservas = S.reservas || []; S.reservas.push({ id: uid('rs'), cliente: cl, fecha: hoy(), retiro: n.retiro || '', nota: n.nota.trim(), items, estado: 'activa', creado: new Date().toISOString() }); guardar(); toast('Reserva guardada', 'ok'); reemplazar('reservas', {}); };
        if (falta.length) confirmar('No alcanza el stock disponible', `${falta.map((i) => `${esc(heladoPor(i.helado)?.nombre)}: disponible ${stockHelado(i.helado, i.envase) - reservado(i.helado, i.envase)}, reservás ${i.cantidad}`).join('<br>')}<br>¿Guardar igual? (por ejemplo, si lo vas a fabricar)`, 'Guardar', hacer); else hacer();
      };
      const cerrar = (r, estado, motivo) => { r.historial = [...(r.historial || []), { estado: r.estado, cerrada: r.cerrada || null, hasta: new Date().toISOString() }]; r.estado = estado; r.cerrada = estado === 'activa' ? null : { fecha: hoy(), motivo: motivo || '', creado: new Date().toISOString() }; r.editado = new Date().toISOString(); guardar(); render(); };
      document.querySelectorAll('[data-rr]').forEach((b) => (b.onclick = () => { const r = S.reservas.find((x) => x.id === b.dataset.rr); confirmar('Reserva retirada', `${esc(r.cliente)} se llevó su reserva. Queda como venta del local en el próximo cierre del lunes (por el conteo).`, 'Retirada', () => cerrar(r, 'retirada')); }));
      document.querySelectorAll('[data-rc]').forEach((b) => (b.onclick = () => { const r = S.reservas.find((x) => x.id === b.dataset.rc); confirmar('Cancelar reserva', `La reserva de ${esc(r.cliente)} se cancela y el helado vuelve a estar disponible.<label for="rc-m" style="display:block;margin-top:8px">Motivo (opcional)</label><input id="rc-m" style="width:100%" autocomplete="off">`, 'Cancelar reserva', () => cerrar(r, 'cancelada', (document.getElementById('rc-m')?.value || '').trim()), true); }));
      document.querySelectorAll('[data-ra]').forEach((b) => (b.onclick = () => { const r = S.reservas.find((x) => x.id === b.dataset.ra); confirmar('Volver a activa', `La reserva de ${esc(r.cliente)} vuelve a estar activa.`, 'Volver a activa', () => cerrar(r, 'activa')); }));
    } };
};
V['venta-gastro'] = (st) => {
  const hs = S.helados.filter((h) => h.activa !== false);
  if (!hs.length) return { titulo: 'Venta gastronomía', html: '<div class="empty"><p>Primero cargá los sabores en Helados terminados.</p><button class="btn primary" data-go="helado-edit">Cargar helado</button></div>' };
  const d = st.d || { fecha: hoy(), cliente: '', factura: '', lineas: [{ helado: '', envase: 'balde', cantidad: '' }] };
  const clientes = [...new Set(ventasValidas().map((v) => v.cliente).filter(Boolean))].sort();
  const hopt = (sel) => hs.map((h) => `<option value="${h.id}" ${sel === h.id ? 'selected' : ''}>${esc(h.nombre)}</option>`).join('');
  const eopt = (sel) => ENVASES.map((e) => `<option value="${e.id}" ${sel === e.id ? 'selected' : ''}>${e.nombre}</option>`).join('');
  return { titulo: 'Venta gastronomía', html: `
    <form id="f-vg" class="form">
      <label for="vg-c">Cliente</label><input id="vg-c" list="clientes" value="${esc(d.cliente)}" autocomplete="off" required placeholder="ej.: Restaurante Laguna">
      <datalist id="clientes">${clientes.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
      <div class="two"><div><label for="vg-fa">Nº de factura</label><input id="vg-fa" value="${esc(d.factura)}" autocomplete="off" placeholder="ej.: 0001-00001234"></div>
      <div><label for="vg-f">Fecha</label><input id="vg-f" type="date" value="${d.fecha}" required></div></div>
      <fieldset><legend>Qué se llevó</legend>
      ${d.lineas.map((l, k) => { const pv = precioVigente(l.envase, d.fecha); const stock = l.helado ? stockHelado(l.helado, l.envase) : null; return `<div class="venta-row">
        <select aria-label="Sabor ${k + 1}" data-k="${k}" data-f="helado"><option value="">Sabor…</option>${hopt(l.helado)}</select>
        <select aria-label="Envase ${k + 1}" data-k="${k}" data-f="envase">${eopt(l.envase)}</select>
        <input aria-label="Cantidad ${k + 1}" data-k="${k}" data-f="cantidad" inputmode="numeric" placeholder="cant." value="${esc(l.cantidad)}">
        <button type="button" class="x" data-del="${k}" aria-label="Quitar línea">×</button>
        <small class="mut span-all">${pv ? 'Precio vigente ' + fPesos(pv.precio) : '<span class="warn-t">sin precio cargado para este envase</span>'}${stock !== null ? ' · stock: ' + stock : ''}</small></div>`; }).join('')}
      <button type="button" class="btn ghost" id="vg-add">Agregar otro sabor</button></fieldset>
      <p class="big-name" id="vg-tot"></p>
      <button class="btn primary wide" type="submit">Registrar venta</button>
    </form>`,
    after() {
      const leer = () => ({ fecha: $('#vg-f').value, cliente: $('#vg-c').value, factura: $('#vg-fa').value, lineas: d.lineas.map((l, k) => ({ helado: $(`[data-k="${k}"][data-f="helado"]`).value, envase: $(`[data-k="${k}"][data-f="envase"]`).value, cantidad: $(`[data-k="${k}"][data-f="cantidad"]`).value })) });
      const tot = () => { const n = leer(); const t = n.lineas.reduce((a, l) => a + (precioVigente(l.envase, n.fecha)?.precio || 0) * (parseInt(l.cantidad) || 0), 0); $('#vg-tot').textContent = t ? 'Total: ' + fPesos(t) : ''; };
      $('#f-vg').addEventListener('input', tot); tot();
      document.querySelectorAll('#f-vg select, #vg-f').forEach((x) => x.addEventListener('change', () => reemplazar('venta-gastro', { grupo: st.grupo, d: leer() })));
      $('#vg-add').onclick = () => { const n = leer(); n.lineas.push({ helado: '', envase: n.lineas.at(-1)?.envase || 'balde', cantidad: '' }); reemplazar('venta-gastro', { grupo: st.grupo, d: n, foco: `[data-k="${n.lineas.length - 1}"][data-f="helado"]` }); };
      document.querySelectorAll('[data-del]').forEach((x) => (x.onclick = () => { const n = leer(); n.lineas.splice(+x.dataset.del, 1); if (!n.lineas.length) n.lineas.push({ helado: '', envase: 'balde', cantidad: '' }); reemplazar('venta-gastro', { grupo: st.grupo, d: n }); }));
      $('#f-vg').onsubmit = (e) => {
        e.preventDefault();
        const n = leer(); const ls = n.lineas.map((l) => ({ ...l, cantidad: parseInt(l.cantidad) || 0 })).filter((l) => l.helado && l.cantidad > 0);
        if (!n.cliente.trim()) { toast('Anotá el cliente', 'err'); return; }
        /* Ninguna línea se descarta en silencio (error reportado por el usuario 14/12/2026): si una está a medias, se avisa. */
        const mal = n.lineas.map((l, k) => ({ l, k })).filter(({ l }) => (l.helado && !(parseInt(l.cantidad) > 0)) || (!l.helado && String(l.cantidad).trim() !== ''));
        if (mal.length) { toast(`Línea ${mal.map((x) => x.k + 1).join(', ')}: falta ${mal[0].l.helado ? 'la cantidad' : 'el sabor'}`, 'err'); return; }
        if (!ls.length) { toast('Elegí al menos un sabor con cantidad', 'err'); return; }
        const grupo = st.grupo || uid('vg');
        const guardarV = () => {
          /* Registro de la carga tal como se hizo (pedido del usuario 14/12/2026): todas las líneas del formulario, aunque alguna quede vacía. */
          S.cargasVenta = S.cargasVenta || []; S.cargasVenta.push({ id: uid('cv'), grupo, fecha: n.fecha, cliente: n.cliente.trim(), factura: n.factura.trim(), lineas: n.lineas.map((l) => ({ helado: l.helado, envase: l.envase, cantidad: l.cantidad })), guardadas: ls.length, creado: new Date().toISOString() });
          const conc = [];
          for (const l of ls) { const v = { id: uid('ve'), grupo, tipo: 'gastro', fecha: n.fecha, cliente: n.cliente.trim(), factura: n.factura.trim(), helado: l.helado, envase: l.envase, cantidad: l.cantidad, precioUnit: precioVigente(l.envase, n.fecha)?.precio || 0, creado: new Date().toISOString() }; S.ventas.push(v); const r = conciliarConCierre(v); if (r) conc.push(`${r.n} ${ENVASES.find((e) => e.id === l.envase).col} ${heladoPor(l.helado).nombre} (cierre del ${fFecha(r.c.fecha)})`); }
          guardar(); toast(`Venta registrada: ${ls.length} ${ls.length === 1 ? 'ítem' : 'ítems'}. Stock descontado.`, 'ok');
          if (conc.length) setTimeout(() => confirmar('Factura conciliada con el cierre', `El cierre ya había contado como faltantes: ${esc(conc.join(', '))}. Se pasaron a esta factura y el stock no se descontó dos veces.`, 'Entendido', () => reemplazar('vender')), 80); else reemplazar('vender');
        };
        const faltan = ls.filter((l) => stockHelado(l.helado, l.envase) - l.cantidad < 0).map((l) => heladoPor(l.helado).nombre + ' ' + ENVASES.find((e) => e.id === l.envase).col);
        const hacer = () => (faltan.length ? confirmar('Stock insuficiente', `Según la app no alcanza: ${esc(faltan.join(', '))}. Puede faltar registrar una producción. Si registrás igual, ese stock queda negativo.`, 'Registrar igual', guardarV) : guardarV());
        const totF = ls.reduce((a, l) => a + (precioVigente(l.envase, n.fecha)?.precio || 0) * l.cantidad, 0);
        confirmar('Revisá la factura', `${esc(n.cliente.trim())}${n.factura.trim() ? ' · factura ' + esc(n.factura.trim()) : ''} · ${fFecha(n.fecha)}<br>${ls.map((l) => `• ${l.cantidad} ${esc(ENVASES.find((e) => e.id === l.envase).col)} ${esc(heladoPor(l.helado).nombre)}`).join('<br>')}<br><b>${ls.length} ${ls.length === 1 ? 'ítem' : 'ítems'}${totF ? ' · ' + fPesos(totF) : ''}</b>`, 'Registrar', () => setTimeout(hacer, 50));
      };
    } };
};
/* Listado de todas las facturas de gastronomía cargadas (pedido del usuario 14/12/2026), agrupadas por carga, con anuladas marcadas
   y el control de que cada carga guardó todas sus líneas. */
V['facturas-venta'] = (st) => {
  const per = st.per || 'mes', ref = st.ref || hoy(); const r = rangoRep(per, ref);
  const vs = (S.ventas || []).filter((v) => v.tipo === 'gastro' && enRango(v.fecha, r));
  const g = {}; for (const v of vs) { const k = v.grupo || v.factura + '|' + v.cliente + '|' + v.fecha; (g[k] = g[k] || []).push(v); }
  const cargas = Object.fromEntries((S.cargasVenta || []).map((c) => [c.grupo, c]));
  const fs = Object.entries(g).map(([k, xs]) => ({ k, xs, v: xs[0], ok: xs.filter((x) => !x.anulada), carga: cargas[k] })).sort((a, b) => (b.v.fecha + b.v.creado).localeCompare(a.v.fecha + a.v.creado));
  const tot = fs.reduce((a, f) => a + f.ok.reduce((b, x) => b + x.cantidad * (x.precioUnit || 0), 0), 0);
  const nomE = (id, n) => ({ pote: ['pote ½ kg', 'potes ½ kg'], balde: ['balde 3 kg', 'baldes 3 kg'], potecito: ['potecito', 'potecitos'] }[id] || [id, id])[n === 1 ? 0 : 1];
  return { titulo: 'Facturas de gastronomía', html: `
    <div class="chips" role="group">${[...REP_PER, ['todo', 'Todo']].map(([k, t]) => `<button type="button" class="chip" aria-pressed="${k === per}" data-fp="${k}">${t}</button>`).join('')}</div>
    ${per === 'todo' ? '' : `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin:8px 0"><button type="button" class="btn ghost" data-fr="${r.prev}" aria-label="Anterior">‹</button><b>${esc(r.txt)}</b><button type="button" class="btn ghost" data-fr="${r.next}" aria-label="Siguiente">›</button></div>`}
    <div class="card"><div class="row-between"><span>${fs.length} ${fs.length === 1 ? 'factura' : 'facturas'}</span><b>${fPesos(tot)}</b></div></div>
    ${fs.length ? fs.map((f) => { const imp = f.ok.reduce((a, x) => a + x.cantidad * (x.precioUnit || 0), 0); const vac = f.carga ? f.carga.lineas.filter((l) => !(l.helado && parseInt(l.cantidad) > 0) && (l.helado || String(l.cantidad || '').trim())).length : 0;
      return `<div class="card"><div class="row-between"><span><b>${esc(f.v.cliente || 'Sin cliente')}</b><br><small class="mut">${fFecha(f.v.fecha)} · ${f.v.factura ? 'factura ' + esc(f.v.factura) : 'sin número'}</small></span><b style="white-space:nowrap">${fPesos(imp)}</b></div>
      <div class="list" style="margin-top:6px">${f.xs.map((x) => `<button class="li" data-go="venta-ver" data-id="${x.id}"><span>${x.cantidad} ${nomE(x.envase, x.cantidad)} · ${esc(heladoPor(x.helado)?.nombre || '?')}${x.anulada ? ' <small class="crit-t">anulada</small>' : ''}</span><span class="qty">${fPesos(x.cantidad * (x.precioUnit || 0))}</span></button>`).join('')}</div>
      ${vac ? `<p class="note warn">Al cargarla quedaron ${vac} ${vac === 1 ? 'línea a medias que no se guardó' : 'líneas a medias que no se guardaron'}. Revisá y agregá lo que falte.</p>` : ''}</div>`; }).join('') : '<div class="empty"><p>No hay facturas de gastronomía en este período.</p></div>'}`,
    after() {
      document.querySelectorAll('[data-fp]').forEach((b) => (b.onclick = () => reemplazar('facturas-venta', { per: b.dataset.fp, ref })));
      document.querySelectorAll('[data-fr]').forEach((b) => (b.onclick = () => reemplazar('facturas-venta', { per, ref: b.dataset.fr })));
    } };
};
V['venta-ver'] = (st) => {
  const v = S.ventas.find((x) => x.id === st.id); if (!v) return V.vender();
  const e = ENVASES.find((x) => x.id === v.envase);
  return { titulo: 'Venta', html: `<div class="card"><p class="big-name">${esc(heladoPor(v.helado)?.nombre || '')} · ${v.cantidad} × ${e.nombre}</p>
    <dl class="dl"><dt>Tipo</dt><dd>${v.tipo === 'gastro' ? 'Gastronomía' : 'Local (calculada en el cierre)'}</dd><dt>Fecha</dt><dd>${fFecha(v.fecha)}</dd>
    ${v.cliente ? `<dt>Cliente</dt><dd>${esc(v.cliente)}</dd>` : ''}${v.factura ? `<dt>Factura</dt><dd>${esc(v.factura)}</dd>` : ''}
    <dt>Precio</dt><dd>${v.precioUnit ? fPesos(v.precioUnit) + ' c/u · total ' + fPesos(v.precioUnit * v.cantidad) : 'sin precio'}</dd></dl></div>
    ${v.tipo === 'gastro' ? (() => { const xs = ventasValidas().filter((x) => x.tipo === 'gastro' && ((v.grupo && x.grupo === v.grupo) || (v.factura && x.factura === v.factura && x.cliente === v.cliente))); return `<p class="lbl">Toda la factura${v.factura ? ' ' + esc(v.factura) : ''}</p><div class="list">${xs.map((x) => `<button class="li" data-go="venta-ver" data-id="${x.id}"><span>${x.cantidad} ${esc(ENVASES.find((e) => e.id === x.envase)?.col || '')} ${esc(heladoPor(x.helado)?.nombre || '')}${x.id === v.id ? ' <small class="mut">(esta)</small>' : ''}</span><span class="qty">${fPesos(x.cantidad * (x.precioUnit || 0))}</span></button>`).join('')}</div><p class="foot">${xs.length} ${xs.length === 1 ? 'ítem' : 'ítems'} · ${fPesos(xs.reduce((a, x) => a + x.cantidad * (x.precioUnit || 0), 0))}</p><button class="btn ghost wide" id="vv-add">Agregar ítems a esta factura</button>`; })() : ''}
    ${v.anulada ? '<p class="note crit">Anulada</p>' : v.tipo === 'gastro' ? '<button class="btn ghost danger-t wide" id="an">Anular esta venta</button>' : '<p class="hint">Para corregir una venta del local, anulá el cierre desde "Cierre del lunes".</p>'}`,
    after() { const va = $('#vv-add'); if (va) va.onclick = () => ir('venta-gastro', { grupo: v.grupo, d: { fecha: v.fecha, cliente: v.cliente || '', factura: v.factura || '', lineas: [{ helado: '', envase: v.envase, cantidad: '' }] } });
      const a = $('#an'); if (a) a.onclick = () => confirmar('Anular venta', 'Los envases vuelven al stock. Queda registrada como anulada.', 'Anular', () => { v.anulada = true; guardar(); toast('Venta anulada'); atras(); }, true); } };
};

/* ----- Cierre del lunes ----- */
/* Conteo del lunes por lugar (v68, pedido del usuario 7/12/2026): Freezer 1, Freezer 2 y Freezer de despacho.
   Se cuenta lo que hay en cada uno con botones − y +; el total por sabor y envase es la suma. Se guarda a medias en S.conteoBorrador.
   Al cerrar, todo sabor con stock esperado que no aparezca en ningún freezer cuenta como 0 (vendido). */
/* Orden de los sabores en el conteo = como están en el freezer (pedido del usuario 7/12/2026). Editable en "Orden de los sabores". */
const ORDEN_CONTEO_DEF = ['Crema Americana', 'Granizado', 'Crema Tramontana', 'Banana Split', 'Vainilla', 'Sambayón', 'Pistacho', 'Dulce de Leche', 'Super Dulce de Leche', 'Dulce de Leche Granizado', 'Chocolate', 'Chocolate con Almendras', 'Chocolate Suizo', 'Chocolate a la Menta', 'Mascarpone con frutos del bosque', 'Frutilla a la Crema', 'Menta Granizada', 'Durazno con Naranja', 'Frutilla', 'Limón', 'Chocolate Blanco', 'Chocolate Amargo', 'Mandarina'];
function ordenConteoIds() {
  const base = S.config.ordenConteo || ORDEN_CONTEO_DEF.map((n) => heladoPorNombre(n)?.id).filter(Boolean);
  const vistos = new Set(base); const resto = S.helados.filter((h) => h.activa !== false && !vistos.has(h.id)).sort((a, b) => a.nombre.localeCompare(b.nombre)).map((h) => h.id);
  return [...base.filter((id) => heladoPor(id)), ...resto];
}
const posConteo = () => { const o = ordenConteoIds(); const m = {}; o.forEach((id, i) => (m[id] = i)); return (id) => (id in m ? m[id] : 1e6); };
V['orden-conteo'] = () => {
  const ids = ordenConteoIds(); const fuera = S.helados.filter((h) => h.activa !== false && !(S.config.ordenConteo || ORDEN_CONTEO_DEF.map((n) => heladoPorNombre(n)?.id)).includes(h.id));
  return { titulo: 'Orden de los sabores', html: `<p class="hint">Es el orden en que aparecen los sabores en el cierre del lunes (como están en el freezer). Movelos con las flechas; se guarda solo.</p>
    ${fuera.length && !S.config.ordenConteo ? `<p class="note warn">No estaban en tu lista y quedaron al final: ${esc(fuera.map((h) => h.nombre).join(', '))}.</p>` : ''}
    <div class="list">${ids.map((id, i) => `<div class="li static"><span>${i + 1}. ${esc(heladoPor(id).nombre)}</span><span class="qty" style="display:flex;gap:6px"><button type="button" class="stp-b oc" data-i="${i}" data-d="-1" aria-label="Subir" ${i ? '' : 'disabled'}>↑</button><button type="button" class="stp-b oc" data-i="${i}" data-d="1" aria-label="Bajar" ${i < ids.length - 1 ? '' : 'disabled'}>↓</button></span></div>`).join('')}</div>
    ${S.config.ordenConteo ? '<button type="button" class="linkbtn" id="oc-reset">Volver al orden original</button>' : ''}`,
    after() {
      document.querySelectorAll('.oc').forEach((b) => (b.onclick = () => { const o = ordenConteoIds(); const i = +b.dataset.i, j = i + +b.dataset.d; if (j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; S.config.ordenConteo = o; guardar(); const y = window.scrollY; render(); window.scrollTo(0, y); }));
      const r = $('#oc-reset'); if (r) r.onclick = () => { delete S.config.ordenConteo; guardar(); render(); };
    } };
};
const LUGARES = [['f1', 'Freezer 1'], ['f2', 'Freezer 2'], ['desp', 'Despacho']];
/* Envases que se cuentan en cada lugar (pedido del usuario 1/1/2027): Freezer 1 y Despacho solo potes de ½ kg; Freezer 2 los tres.
   Vale para el cierre del lunes y el conteo provisorio. Si un conteo a medio cargar ya tenía baldes o potecitos en otro lugar,
   ese renglón se sigue viendo con un aviso (sigue sumando hasta que él lo ponga en 0): nunca se descarta en silencio. */
const ENV_LUGAR = { f1: ['pote'], f2: ['pote', 'balde', 'potecito'], desp: ['pote'] };
const vaEnLugar = (l, e) => (ENV_LUGAR[l] || []).includes(e);
const lugarNom = (id) => ({ f1: 'Freezer 1', f2: 'Freezer 2', desp: 'Freezer de despacho' })[id] || id;
const lugarCorto = (id) => ({ f1: 'F1', f2: 'F2', desp: 'Desp.' })[id] || id;
const envPal = { pote: ['pote', 'potes'], balde: ['balde', 'baldes'], potecito: ['potecito', 'potecitos'] };
const nEnv = (n, e) => n + ' ' + envPal[e][n === 1 ? 0 : 1];
V.cierre = (st) => {
  const hs = S.helados.filter((h) => h.activa !== false || ENVASES.some((e) => stockHelado(h.id, e.id) !== 0));
  const prev = (S.cierres || []).filter((c) => !c.anulado).sort((a, b) => b.fecha.localeCompare(a.fecha));
  if (!hs.length) return { titulo: 'Cierre del lunes', html: '<div class="empty"><p>Primero cargá los sabores en Helados terminados.</p><button class="btn primary" data-go="helado-edit">Cargar helado</button></div>' };
  /* Conteo provisorio (pedido del usuario 24/12/2026): mismo conteo por freezer, con su propio borrador (S.conteoProv).
     Solo informa cuánto se vendió desde el último cierre: no guarda cierre, ventas ni ajustes, y no toca el conteo del lunes. */
  const PROV = !!st.prov, VN = PROV ? 'cierre-prov' : 'cierre';
  if (PROV && S.conteoProv && S.conteoProv.fecha < hoy()) delete S.conteoProv; /* el provisorio es del día: uno de un día anterior se descarta */
  if (!PROV && S.conteoBorrador && !S.conteoBorrador.lugares) delete S.conteoBorrador;
  const B = PROV ? (S.conteoProv = S.conteoProv || { fecha: hoy(), lugares: true, vals: {}, listo: {} }) : (S.conteoBorrador = S.conteoBorrador || { fecha: lunesDe(hoy()), lugares: true, vals: {}, listo: {} });
  /* Error del 21/12/2026: el borrador se había creado la semana anterior (fecha 14/12) y el conteo de hoy quedó con esa fecha.
     Si la fecha del borrador ya tiene cierre guardado y es de una semana pasada, pasa sola al lunes de esta semana. */
  if (!PROV && B.fecha < lunesDe(hoy()) && S.cierres.some((c) => !c.anulado && c.fecha === B.fecha)) B.fecha = lunesDe(hoy());
  const tab = st.tab || B.tab || 'f1';
  const esp = (h, e) => stockHelado(h, e);
  const cnt = (l, h, e) => B.vals[l + '|' + h + '|' + e] || 0;
  const total = (h, e) => LUGARES.reduce((a, [l]) => a + cnt(l, h, e), 0);
  const ult = prev.find((c) => c.filas.some((f) => f.por));
  const antes = (l, h) => !!ult && ult.filas.some((f) => f.helado === h && f.por?.[l] > 0);
  const pos = posConteo();
  const tieneAca = (l, h) => ENVASES.some((e) => cnt(l, h.id, e.id) > 0);
  const conStock = (h) => ENVASES.some((e) => esp(h.id, e.id) > 0);
  const segs = `<div class="seg" role="tablist" style="margin-bottom:10px">${[...LUGARES, ['res', 'Resumen']].map(([k, t]) => `<button role="tab" aria-selected="${tab === k}" data-tab-set="${k}">${B.listo[k] ? '✓ ' : ''}${t}</button>`).join('')}</div>`;
  const filas = () => { const out = []; for (const h of hs) for (const e of ENVASES) { const calc = esp(h.id, e.id), cont = total(h.id, e.id); if (calc === 0 && cont === 0) continue; const por = {}; LUGARES.forEach(([l]) => { const n = cnt(l, h.id, e.id); if (n) por[l] = n; }); out.push({ helado: h.id, envase: e.id, calculado: calc, contado: cont, dif: calc - cont, por }); } return out; };
  let body = '';
  if (PROV && tab === 'res') body = resumenProvisorio(filas(), B, prev[0]);
  else if (tab === 'res') {
    const fs = filas(); const vend = fs.filter((f) => f.envase === 'pote' && f.dif > 0).reduce((a, f) => a + f.dif, 0); const pv = precioVigente('pote', B.fecha);
    const faltan = LUGARES.filter(([l]) => !B.listo[l]).map(([l]) => lugarNom(l));
    body = `<div class="form"><label for="ci-f">Fecha del conteo</label><input id="ci-f" type="date" value="${B.fecha}"></div>
      ${faltan.length ? `<p class="note warn">Falta terminar: ${esc(faltan.join(', '))}. Lo que no contaste ahí cuenta como 0.</p>` : ''}
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Sabor</th><th class="n">Esp.</th><th class="n">Cont.</th><th class="n">Dif.</th></tr></thead><tbody>
      ${[...fs].sort((a, b) => pos(a.helado) - pos(b.helado) || ENVASES.findIndex((x) => x.id === a.envase) - ENVASES.findIndex((x) => x.id === b.envase)).map((f) => `<tr><td>${esc(heladoPor(f.helado).nombre)}${f.envase !== 'pote' ? ' <small class="mut">(' + envPal[f.envase][1] + ')</small>' : ''}${Object.keys(f.por).length ? `<br><small class="mut">${Object.entries(f.por).map(([l, n]) => lugarCorto(l) + ' ' + n).join(' · ')}</small>` : ''}</td><td class="n">${f.calculado}</td><td class="n">${f.contado}</td><td class="n ${f.dif ? 'strong' : 'mut'}">${f.dif > 0 ? '−' + f.dif : f.dif < 0 ? '+' + -f.dif : '0'}</td></tr>`).join('') || '<tr><td colspan="4" class="mut">Nada para mostrar todavía.</td></tr>'}
      </tbody></table></div>
      <p class="big-name">${vend} potes vendidos en el local${pv && vend ? ' · ' + fPesos(vend * pv.precio) : ''}</p>
      ${reservasActivas().length ? `<p class="note">Hay ${reservasActivas().length} ${reservasActivas().length === 1 ? 'reserva activa' : 'reservas activas'}. Contá también los potes reservados que siguen en el freezer. Las reservas que tenían que retirarse antes de hoy quedan como vendidas con este cierre; las de retiro posterior siguen activas. <button type="button" class="linkbtn" data-go="reservas">Ver reservas</button></p>` : ''}
      <p class="hint">Los potes que faltan contra lo esperado se registran como venta del local. Baldes y potecitos quedan como ajuste (se venden con factura). Las bajas de stock ya cargadas no cuentan como venta.</p>
      <button class="btn primary wide" id="ci-ok">Guardar cierre</button>
      <button type="button" class="linkbtn" id="ci-borrar">Empezar el conteo de nuevo</button>`;
  } else {
    const q = (st.q || '').trim();
    const lista = hs.filter((h) => !q || norm(h.nombre).includes(norm(q))).sort((a, b) => pos(a.id) - pos(b.id) || a.nombre.localeCompare(b.nombre));
    const visible = (h, e) => vaEnLugar(tab, e.id) || cnt(tab, h.id, e.id) > 0;
    const fueraLugar = hs.flatMap((h) => ENVASES.filter((e) => !vaEnLugar(tab, e.id) && cnt(tab, h.id, e.id) > 0).map((e) => `${h.nombre}: ${nEnv(cnt(tab, h.id, e.id), e.id)}`));
    body = `<p class="hint">Contá lo que hay en el <b>${lugarNom(tab)}</b> con − y +. Los sabores van en el orden del freezer (<button type="button" class="linkbtn" data-go="orden-conteo">cambiar el orden</button>). Se guarda solo.</p>
      <p class="hint">${ENV_LUGAR[tab].length > 1 ? 'Acá van potes de ½ kg, baldes de 3 kg y potecitos de 180 g.' : 'Acá van solo potes de ½ kg. Los baldes y potecitos se cuentan en el Freezer 2.'}</p>
      ${fueraLugar.length ? `<p class="note warn">Ya habías contado acá ${esc(fueraLugar.join(', '))}. Sigue sumando en el total. Si están en el Freezer 2, ponelos en 0 acá y contalos allá.</p>` : ''}
      <input id="ci-q" type="search" placeholder="Buscar sabor…" value="${esc(q)}" autocomplete="off" style="margin-bottom:8px">
      <div class="ci-list">${lista.map((h) => `<div class="card ci-card ${tieneAca(tab, h) ? 'ci-ok' : ''}" data-h="${h.id}"><div class="ci-head"><span class="ci-nom">${esc(h.nombre)}</span><small class="mut">esperado: ${ENVASES.filter((e) => visible(h, e) && esp(h.id, e.id)).map((e) => nEnv(esp(h.id, e.id), e.id)).join(' · ') || '0'}</small></div>
        ${ENVASES.filter((e) => visible(h, e)).map((e) => `<div class="ci-row"><span class="ci-env">${e.nombre}<small class="mut ci-tot" data-k="${h.id}|${e.id}"></small></span><div class="stp" data-h="${h.id}" data-e="${e.id}"><button type="button" class="stp-b" data-d="-1" aria-label="menos">−</button><input class="stp-v" inputmode="numeric" value="${cnt(tab, h.id, e.id)}" aria-label="${esc(h.nombre)} ${e.nombre} en ${lugarNom(tab)}"><button type="button" class="stp-b" data-d="1" aria-label="más">+</button></div></div>`).join('')}</div>`).join('')}</div>
      <div class="ci-bar"><div id="ci-res" class="ci-res"></div><button class="btn primary wide" id="ci-listo">${B.listo[tab] ? '✓ Terminado · ir al siguiente' : 'Terminé este freezer'}</button></div>`;
  }
  return { titulo: PROV ? 'Conteo provisorio' : 'Cierre del lunes', html: `${PROV ? `<p class="note">Conteo provisorio: solo para ver cuánto vendiste hasta ahora. <b>No se guarda como cierre</b> ni cambia el stock, y no toca el conteo del lunes.</p>` : ''}${segs}${body}
    ${!PROV && prev.length && tab === 'res' ? `<h2 class="sec">Cierres anteriores</h2><div class="list">${prev.slice(0, 10).map((c) => `<button class="li" data-go="cierre-ver" data-id="${c.id}"><span>${fFecha(c.fecha)}</span><span class="mut">${c.inicial ? 'stock inicial' : c.ventaLocal + ' potes vendidos'}</span></button>`).join('')}</div>` : ''}`,
    after() {
      if (B.tab !== tab) { B.tab = tab; guardar(); }
      let tm = null; const guardarLuego = () => { clearTimeout(tm); tm = setTimeout(guardar, 400); };
      if (tab !== 'res') {
        const pintar = () => {
          document.querySelectorAll('.ci-tot').forEach((el) => { const [h, e] = el.dataset.k.split('|'); const t = total(h, e), o = t - cnt(tab, h, e); el.textContent = o ? `en total ${t} (otros freezers ${o})` : ''; });
          const n = hs.reduce((a, h) => a + cnt(tab, h.id, 'pote'), 0), nb = hs.reduce((a, h) => a + cnt(tab, h.id, 'balde'), 0), np = hs.reduce((a, h) => a + cnt(tab, h.id, 'potecito'), 0);
          $('#ci-res').innerHTML = `${lugarNom(tab)}: <b>${n}</b> potes${nb ? ` · <b>${nb}</b> baldes` : ''}${np ? ` · <b>${np}</b> potecitos` : ''}`;
        };
        const poner = (h, e, v) => { const k = tab + '|' + h + '|' + e; if (v > 0) B.vals[k] = v; else delete B.vals[k]; delete B.listo[tab]; document.querySelector(`.ci-card[data-h="${h}"]`).classList.toggle('ci-ok', ENVASES.some((x) => cnt(tab, h, x.id) > 0)); pintar(); guardarLuego(); };
        document.querySelectorAll('.stp').forEach((s) => {
          const inp = s.querySelector('.stp-v'); const h = s.dataset.h, e = s.dataset.e;
          s.querySelectorAll('.stp-b').forEach((b) => (b.onclick = () => { const v = Math.max(0, Math.round(numIn(inp.value) || 0) + +b.dataset.d); inp.value = v; poner(h, e, v); }));
          inp.addEventListener('input', () => { if (inp.value.trim() === '') return; poner(h, e, Math.max(0, Math.round(numIn(inp.value)))); });
          inp.addEventListener('focus', () => inp.select());
        });
        const qi = $('#ci-q'); let tq = null; qi.oninput = () => { clearTimeout(tq); tq = setTimeout(() => { reemplazar(VN, { tab, q: qi.value }); const n = $('#ci-q'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 300); };
        $('#ci-listo').onclick = () => { B.listo[tab] = true; guardar(); const i = LUGARES.findIndex(([l]) => l === tab); const sig = LUGARES.slice(i + 1).find(([l]) => !B.listo[l]) || LUGARES.find(([l]) => !B.listo[l]); window.scrollTo(0, 0); reemplazar(VN, { tab: sig ? sig[0] : 'res' }); };
        pintar();
        return;
      }
      if (PROV) { const pdf = $('#cp-pdf'); if (pdf) pdf.onclick = () => imprimirHorizontal(`Fatto in Casa - Conteo provisorio ${fFecha(hoy())}`); $('#cp-borrar').onclick = () => confirmar('Empezar de nuevo', 'Se borra lo que llevás contado en el conteo provisorio. El conteo del lunes no se toca.', 'Borrar', () => { delete S.conteoProv; guardar(); reemplazar(VN, {}); }, true); return; }
      $('#ci-f').onchange = () => { B.fecha = $('#ci-f').value || lunesDe(hoy()); guardar(); render(); };
      $('#ci-borrar').onclick = () => confirmar('Empezar de nuevo', 'Se borra lo que llevás contado en los tres freezers (no los cierres anteriores).', 'Borrar', () => { delete S.conteoBorrador; guardar(); reemplazar(VN, {}); }, true);
      $('#ci-ok').onclick = () => {
        const fecha = B.fecha; const fs = filas();
        if (S.cierres.some((c) => !c.anulado && c.fecha === fecha)) { toast(`Ya hay un cierre guardado con fecha ${fFecha(fecha)}: cambiá la fecha del conteo arriba`, 'err'); return; }
        if (!Object.keys(B.vals).length) { toast('Todavía no contaste nada', 'err'); return; }
        const venta = fs.filter((f) => f.envase === 'pote' && f.dif > 0);
        const ajustes = fs.filter((f) => f.dif !== 0 && !(f.envase === 'pote' && f.dif > 0));
        const totVenta = venta.reduce((a, f) => a + f.dif, 0);
        const pv = precioVigente('pote', fecha);
        const faltan = LUGARES.filter(([l]) => !B.listo[l]).map(([l]) => lugarNom(l));
        const resumen = `${totVenta} potes vendidos en el local${pv ? ' (' + fPesos(totVenta * pv.precio) + ')' : ''}.<br>${resumenCierreEnv(fs, fecha).map((x) => `${x.e.nombre}: <b>vendidos ${x.vendido}</b> (local ${x.local}, gastronomía ${x.gas}) · contados ${x.cont}${x.falta ? ` · faltan ${x.falta}` : ''}${x.sobra ? ` · sobran ${x.sobra}` : ''}`).join('<br>')}${ajustes.length ? '<br>Ajustes: ' + ajustes.map((f) => `${esc(heladoPor(f.helado).nombre)} ${ENVASES.find((x) => x.id === f.envase).col}: ${f.dif > 0 ? '−' : '+'}${Math.abs(f.dif)}`).join(', ') : ''}${faltan.length ? `<br><b>Sin terminar:</b> ${esc(faltan.join(', '))}.` : ''}`;
        confirmar('Confirmar cierre del ' + fFecha(fecha), resumen, 'Guardar cierre', () => {
          const id = uid('ci');
          for (const f of venta) S.ventas.push({ id: uid('ve'), tipo: 'local', cierre: id, fecha, helado: f.helado, envase: 'pote', cantidad: f.dif, precioUnit: pv?.precio || 0, creado: new Date().toISOString() });
          for (const f of ajustes) S.ajustes.push({ id: uid('aj'), tipo: 'helado', ref: f.helado, envase: f.envase, fecha, contado: f.contado, calculado: f.calculado, delta: -f.dif, motivo: 'Cierre del lunes', cierre: id, nota: '', creado: new Date().toISOString() });
          S.cierres.push({ id, fecha, filas: fs, ventaLocal: totVenta, lugares: true, creado: new Date().toISOString() });
          /* Reservas (regla del usuario 28/12/2026): la no cancelada es venta del local. Las que ya tenían que retirarse antes del conteo
             quedan "retiradas" con este cierre (si faltan en el freezer, el conteo ya las tomó como venta). Las de retiro posterior siguen activas. */
          for (const r of reservasActivas()) if ((r.retiro || r.fecha) < fecha) { r.historial = [...(r.historial || []), { estado: r.estado, cerrada: null, hasta: new Date().toISOString() }]; r.estado = 'retirada'; r.cerrada = { fecha, motivo: 'con el cierre del lunes', cierre: id, creado: new Date().toISOString() }; r.editado = new Date().toISOString(); }
          delete S.conteoBorrador;
          const rp = reporteSemanal(S.cierres[S.cierres.length - 1]); /* reporte automático (pedido del usuario 15/12/2026) */
          guardar(); toast('Cierre guardado', 'ok'); reemplazar('reporte-ver', { id: rp.id, auto: 1 });
        });
      };
    } };
};
V['cierre-prov'] = (st) => V.cierre({ ...st, prov: true });
/* Resumen del conteo provisorio: desde el último cierre hasta hoy. Vendido = lo que falta en el conteo (potes del local y lo no facturado)
   + facturas y remitos cargados desde el lunes del cierre (las reservas incluidas). Valorizado a precio de venta vigente. */
function resumenProvisorio(fs, B, ult) {
  const desde = ult ? ult.fecha : null; const pos = posConteo();
  const fac = {}; if (desde) for (const v of ventasValidas()) { if (v.tipo === 'local' || v.fecha < desde || v.fecha > hoy()) continue; const k = v.helado + '|' + v.envase; fac[k] = (fac[k] || 0) + v.cantidad; }
  const faltan = LUGARES.filter(([l]) => !B.listo[l]).map(([l]) => lugarNom(l));
  const secs = ENVASES.map((e) => {
    const ids = [...new Set([...fs.filter((f) => f.envase === e.id).map((f) => f.helado), ...Object.keys(fac).filter((k) => k.endsWith('|' + e.id)).map((k) => k.split('|')[0])])].sort((a, b) => pos(a) - pos(b));
    const rows = ids.map((h) => { const f = fs.find((x) => x.helado === h && x.envase === e.id) || { calculado: 0, contado: 0, dif: 0 }; const fa = fac[h + '|' + e.id] || 0; return { h, f, fa, falta: Math.max(0, f.dif), sobra: Math.max(0, -f.dif), vend: Math.max(0, f.dif) + fa }; }).filter((x) => x.vend || x.f.contado || x.sobra);
    if (!rows.length) return '';
    const pv = precioVigente(e.id, hoy()); const tv = rows.reduce((a, x) => a + x.vend, 0);
    return `<p class="lbl">${e.nombre}: <b>${tv}</b> vendidos${pv ? ' · ' + fPesos(tv * pv.precio) : ''}</p><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Sabor</th><th class="n">Vendido</th><th class="n">Faltan en el conteo</th><th class="n">Facturado</th><th class="n">Stock contado</th></tr></thead><tbody>${rows.map((x) => `<tr><td>${esc(heladoPor(x.h)?.nombre || '?')}${x.sobra ? `<br><small class="mut">sobran ${x.sobra}</small>` : ''}</td><td class="n"><b>${x.vend}</b></td><td class="n">${x.falta}</td><td class="n">${x.fa}</td><td class="n">${x.f.contado}</td></tr>`).join('')}</tbody><tfoot><tr><td>Total</td><td class="n"><b>${tv}</b></td><td class="n">${rows.reduce((a, x) => a + x.falta, 0)}</td><td class="n">${rows.reduce((a, x) => a + x.fa, 0)}</td><td class="n">${rows.reduce((a, x) => a + x.f.contado, 0)}</td></tr></tfoot></table></div>`;
  }).join('');
  return `<div class="solo-print" style="flex-direction:column"><p class="lbl" style="margin:0">Fatto in Casa · Conteo provisorio</p></div>
    <p class="big-name">Vendido ${desde ? `del ${fFecha(desde)} al ${fFecha(hoy())}` : '(sin cierre anterior)'}</p>
    ${faltan.length ? `<p class="note warn no-print">Falta terminar: ${esc(faltan.join(', '))}. Lo que no contaste ahí cuenta como 0.</p>` : ''}
    ${secs || '<p class="hint">Todavía no contaste nada.</p>'}
    <p class="hint">Vendido = lo que falta en el conteo (potes del local, y lo que no tenga factura) + facturas y remitos cargados desde el ${desde ? fFecha(desde) : 'último cierre'} (incluye reservas). Es provisorio: no se guarda como cierre ni cambia el stock; el lunes contás de nuevo en el Cierre del lunes.</p>
    <button class="btn primary wide no-print" id="cp-pdf">Guardar PDF</button>
    <button type="button" class="linkbtn no-print" id="cp-borrar">Empezar el conteo provisorio de nuevo</button>`;
}
/* Resumen del cierre por presentación (pedido del usuario 14/12/2026): pote ½ kg, balde 3 kg y potecito 180 g.
   Venta del local = solo potes (diferencia del conteo). Baldes y potecitos se venden por gastronomía (facturas de la semana);
   su diferencia de conteo queda como ajuste. */
/* Factura cargada después de un cierre que ya contó esos envases como faltantes (error del 14/12/2026): se concilia sola.
   Se busca el primer cierre posterior a la fecha de la factura; si en ese conteo faltaban envases de ese sabor, se pasan a la factura:
   la fila del cierre baja su calculado y su diferencia, y se corrige lo que el cierre había registrado (ajuste en baldes y potecitos,
   venta del local en potes). Queda anotado en c.conciliaciones. Así el stock no se descuenta dos veces. */
function conciliarConCierre(v) {
  const c = (S.cierres || []).filter((x) => !x.anulado && x.fecha > v.fecha).sort((a, b) => a.fecha.localeCompare(b.fecha))[0]; if (!c) return 0;
  const f = (c.filas || []).find((x) => x.helado === v.helado && x.envase === v.envase); if (!f || !(f.dif > 0)) return 0;
  const n = Math.min(v.cantidad, f.dif); if (!(n > 0)) return 0;
  f.calculado -= n; f.dif -= n;
  if (v.envase === 'pote') { const vl = (S.ventas || []).find((x) => x.tipo === 'local' && x.cierre === c.id && x.helado === v.helado && x.envase === 'pote' && !x.anulada);
    if (vl) { vl.cantidad -= n; if (vl.cantidad <= 0) vl.anulada = true; } c.ventaLocal = Math.max(0, (c.ventaLocal || 0) - n); }
  else { const aj = (S.ajustes || []).find((x) => x.cierre === c.id && x.tipo === 'helado' && x.ref === v.helado && x.envase === v.envase && !x.anulada);
    if (aj) { aj.delta += n; aj.calculado -= n; if (aj.delta === 0) aj.anulada = true; } }
  c.conciliaciones = [...(c.conciliaciones || []), { venta: v.id, helado: v.helado, envase: v.envase, n, fecha: new Date().toISOString() }];
  return { c, n };
}
/* Diferencias del cierre para corregir con un toque (pedido del usuario 21/12/2026). Son los ajustes que dejó el cierre:
   "sobran" (hay más de lo calculado) y, en baldes y potecitos, "faltan" sin factura. El stock ya quedó igual a lo contado;
   la corrección solo anota la causa (a.causa, lo anterior en a.causaHist). Si un faltante de balde/potecito tiene otra causa
   que "Venta sin factura", deja de contar como vendido. El motivo original ("Cierre del lunes") no se toca. */
const CAUSAS_SOBRA = ['Error de carga de producción', 'Error de conteo', 'Devolución', 'Otro'];
const CAUSAS_FALTA = ['Error de carga de producción', 'Venta sin factura', 'Rotura o vencido', 'Consumo propio o regalo', 'Error de conteo', 'Otro'];
const CAUSA_DEF = 'Error de carga de producción';
function difsCierre(c) { return c ? (S.ajustes || []).filter((a) => a.cierre === c.id && a.tipo === 'helado' && !a.anulada && a.delta) : []; }
/* Faltante que no es venta (tiene causa distinta de "Venta sin factura"). */
function faltaNoVenta(c, hid, env) { if (!c || env === 'pote') return 0; return difsCierre(c).filter((a) => a.ref === hid && a.envase === env && a.delta < 0 && a.causa && a.causa.motivo !== 'Venta sin factura').reduce((x, a) => x - a.delta, 0); }
function ponerCausa(a, motivo, nota) {
  if (a.causa) { a.causaHist = a.causaHist || []; a.causaHist.push(a.causa); }
  a.causa = { motivo, nota: nota || '', creado: new Date().toISOString() };
}
function htmlDifsCierre(c) {
  const ds = difsCierre(c); if (!ds.length) return '';
  const pend = ds.filter((a) => !a.causa).length; const nomE = (id) => ENVASES.find((e) => e.id === id)?.nombre || id;
  return `<div class="card no-print" id="dc"><p class="lbl" style="margin-top:0">Diferencias para corregir ${pend ? `<span class="warn-t">(${pend} sin causa)</span>` : '<span class="mut">(todas con causa)</span>'}</p>
    <p class="hint" style="margin-top:0">El stock ya quedó igual a lo que contaste. Acá solo anotás por qué no cerró. Con un toque queda "${CAUSA_DEF}".</p>
    ${ds.map((a) => { const s = a.delta > 0, n = Math.abs(a.delta);
      return `<div style="border-top:1px solid var(--line,#ddd);padding:8px 0"><b>${esc(heladoPor(a.ref)?.nombre || '?')}</b> · ${esc(nomE(a.envase))}<br><small class="${s ? 'mut' : 'warn-t'}">${s ? `sobran ${n}` : `faltan ${n}${a.causa ? '' : ' sin factura'}`} (calculado ${a.calculado}, contado ${a.contado})</small>
      ${a.causa ? `<p style="margin:6px 0 0">✓ <b>${esc(a.causa.motivo)}</b>${a.causa.nota ? ` · ${esc(a.causa.nota)}` : ''} <button class="chip" data-dco="${a.id}">Cambiar</button></p>`
        : `<div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap"><button class="btn primary" style="flex:1" data-dc="${a.id}">${CAUSA_DEF}</button><button class="btn ghost" data-dco="${a.id}">Otra causa</button></div>`}</div>`; }).join('')}
    ${pend > 1 ? `<button class="btn ghost wide" id="dc-todas">Marcar las ${pend} como ${CAUSA_DEF.toLowerCase()}</button>` : ''}</div>`;
}
function eventosDifsCierre(c) {
  const ds = difsCierre(c);
  document.querySelectorAll('[data-dc]').forEach((b) => (b.onclick = () => { const a = ds.find((x) => x.id === b.dataset.dc); if (!a) return; ponerCausa(a, CAUSA_DEF); guardar(); toast('Corregido: ' + CAUSA_DEF, 'ok'); render(); }));
  document.querySelectorAll('[data-dco]').forEach((b) => (b.onclick = () => { const a = ds.find((x) => x.id === b.dataset.dco); if (!a) return; const ops = a.delta > 0 ? CAUSAS_SOBRA : CAUSAS_FALTA;
    confirmar(`${heladoPor(a.ref)?.nombre || ''}: ${a.delta > 0 ? 'sobran' : 'faltan'} ${Math.abs(a.delta)}`, `<label for="dc-m">Causa</label><select id="dc-m" style="width:100%">${ops.map((m) => `<option ${a.causa?.motivo === m ? 'selected' : ''}>${m}</option>`).join('')}</select><label for="dc-n" style="margin-top:8px;display:block">Nota (opcional)</label><input id="dc-n" style="width:100%" autocomplete="off" value="${esc(a.causa?.nota || '')}">${a.delta < 0 ? '<br><small>Si no es "Venta sin factura", deja de contar como vendido.</small>' : ''}`, 'Guardar', () => {
      ponerCausa(a, document.getElementById('dc-m').value, (document.getElementById('dc-n').value || '').trim()); guardar(); toast('Causa guardada', 'ok'); render(); }); }));
  const t = $('#dc-todas'); if (t) t.onclick = () => { ds.filter((a) => !a.causa).forEach((a) => ponerCausa(a, CAUSA_DEF)); guardar(); toast('Corregidas', 'ok'); render(); };
}
function resumenCierreEnv(fs, fecha, c) {
  const d = isoMas(fecha, -7), h = isoMas(fecha, -1);
  return ENVASES.map((e) => { const xs = fs.filter((f) => f.envase === e.id);
    const conc = new Set((c?.conciliaciones || []).map((x) => x.venta));
    const vg = ventasValidas().filter((v) => v.tipo !== 'local' && v.envase === e.id && ((v.fecha >= d && v.fecha <= h) || conc.has(v.id))); const gas = vg.reduce((a, v) => a + v.cantidad, 0), gasImp = vg.reduce((a, v) => a + v.cantidad * (v.precioUnit || 0), 0);
    const pv = precioVigente(e.id, fecha);
    return { e, calc: xs.reduce((a, f) => a + f.calculado, 0), cont: xs.reduce((a, f) => a + f.contado, 0), local: e.id === 'pote' ? xs.filter((f) => f.dif > 0).reduce((a, f) => a + f.dif, 0) : 0,
      falta: xs.filter((f) => f.dif > 0 && e.id !== 'pote').reduce((a, f) => a + f.dif, 0), sobra: xs.filter((f) => f.dif < 0).reduce((a, f) => a - f.dif, 0), gas, gasImp, pv, sab: xs.filter((f) => f.contado > 0).length, nv: xs.reduce((a, f) => a + faltaNoVenta(c, f.helado, e.id), 0) }; })
    .map((x) => ({ ...x, vendido: x.local + x.falta - x.nv + x.gas, imp: x.local * (x.pv?.precio || 0) + x.gasImp }));
}
/* Una hoja por presentación (pedido del usuario 14/12/2026): por sabor, vendido = lo que falta en el conteo + lo facturado a gastronomía
   esa semana (las facturas ya bajaron el stock calculado). Debajo de cada sabor, con *, cada factura o remito: van incluidos en el total.
   En baldes y potecitos, si falta stock sin factura cargada, se avisa (puede faltar cargar la factura). */
function hojasCierre(fs, fecha, c) {
  const d = isoMas(fecha, -7), h = isoMas(fecha, -1); const conc = new Set((c?.conciliaciones || []).map((x) => x.venta)); const vg = ventasValidas().filter((v) => v.tipo !== 'local' && ((v.fecha >= d && v.fecha <= h) || conc.has(v.id)));
  const bj = (S.ajustes || []).filter((a) => a.baja && !a.anulada && a.fecha >= d && a.fecha <= h); /* bajas (uso interno, regalo…): no son venta, se informan con * */
  const nomE = (e, n) => ({ pote: ['pote', 'potes'], balde: ['balde', 'baldes'], potecito: ['potecito', 'potecitos'] }[e.id] || [e.col, e.col])[n === 1 ? 0 : 1];
  return ENVASES.map((e) => {
    const ids = [...new Set([...fs.filter((f) => f.envase === e.id).map((f) => f.helado), ...vg.filter((v) => v.envase === e.id).map((v) => v.helado), ...bj.filter((a) => a.envase === e.id).map((a) => a.ref)])];
    const filas = ids.map((hid) => { const f = fs.find((x) => x.envase === e.id && x.helado === hid) || { calculado: 0, contado: 0, dif: 0 }; const fac = vg.filter((v) => v.envase === e.id && v.helado === hid).sort((a, b) => a.fecha.localeCompare(b.fecha)); const g = fac.reduce((a, v) => a + v.cantidad, 0);
      const bjs = bj.filter((a) => a.envase === e.id && a.ref === hid).sort((a, b) => a.fecha.localeCompare(b.fecha));
      const nv = faltaNoVenta(c, hid, e.id); const cau = difsCierre(c).find((a) => a.ref === hid && a.envase === e.id)?.causa;
      return { hid, f, fac, g, bjs, nv, cau, vend: Math.max(0, f.dif) - nv + g }; }).sort((a, b) => b.vend - a.vend || b.f.contado - a.f.contado || (heladoPor(a.hid)?.nombre || '').localeCompare(heladoPor(b.hid)?.nombre || ''));
    const vis = filas.filter((x) => x.vend || x.f.contado || x.f.calculado || x.f.dif || x.bjs.length); if (!vis.length) return '';
    const pv = precioVigente(e.id, fecha); /* stock contado valorizado a precio de venta (pedido del usuario 14/12/2026) */
    return `<p class="lbl">${e.nombre}${pv ? ` <small class="mut">· valorizado a ${fPesos(pv.precio)} c/u</small>` : ' <small class="warn-t">· sin precio de venta cargado</small>'}</p><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Sabor</th><th class="n">Vendido</th><th class="n">Stock</th><th class="n">Calc.</th><th class="n">Valor stock</th></tr></thead><tbody>${vis.map((x) => `<tr><td>${esc(heladoPor(x.hid)?.nombre || '?')}${x.f.por && Object.keys(x.f.por).length ? `<br><small class="mut">${Object.entries(x.f.por).map(([l, n]) => lugarNom(l) + ' ' + n).join(' · ')}</small>` : ''}${x.f.dif < 0 ? `<br><small class="mut">sobran ${-x.f.dif} (${x.cau ? esc(x.cau.motivo.toLowerCase()) : 'ajuste'})</small>` : ''}${e.id !== 'pote' && x.f.dif > 0 ? (x.cau ? `<br><small class="mut">faltan ${x.f.dif}: ${esc(x.cau.motivo.toLowerCase())}${x.nv ? ' (no cuenta como venta)' : ''}</small>` : `<br><small class="warn-t">⚠ faltan ${x.f.dif} sin factura cargada</small>`) : ''}</td><td class="n"><b>${x.vend}</b></td><td class="n">${x.f.contado}</td><td class="n">${x.f.calculado}</td><td class="n">${pv ? fPesos(x.f.contado * pv.precio) : '–'}</td></tr>${x.fac.map((v) => `<tr class="sub"><td colspan="5" style="white-space:normal">* ${v.cantidad} ${({ pote: ['pote', 'potes'], balde: ['balde', 'baldes'], potecito: ['potecito', 'potecitos'] }[e.id] || [e.col, e.col])[v.cantidad === 1 ? 0 : 1]} con ${v.factura ? 'factura/remito ' + esc(v.factura) : 'factura sin número'}${v.cliente ? ' a ' + esc(v.cliente) : ''} el ${fFecha(v.fecha).slice(0, 5)} · ${fPesos(v.cantidad * (v.precioUnit || 0))} <small>(incluido en el vendido${conc.has(v.id) ? '; cargada después del cierre: se pasó del faltante a esta factura' : ''})</small></td></tr>`).join('')}${x.bjs.map((a) => `<tr class="sub"><td colspan="5" style="white-space:normal">* se ${-a.delta === 1 ? 'retiró' : 'retiraron'} ${-a.delta} ${nomE(e, -a.delta)} por ${esc((a.motivo || 'baja').toLowerCase())}${a.nota ? ' (' + esc(a.nota) + ')' : ''} el ${fFecha(a.fecha).slice(0, 5)} <small>(no incluido en la venta)</small></td></tr>`).join('')}`).join('')}</tbody><tfoot><tr><td>Total</td><td class="n">${vis.reduce((a, x) => a + x.vend, 0)}</td><td class="n">${vis.reduce((a, x) => a + x.f.contado, 0)}</td><td class="n">${vis.reduce((a, x) => a + x.f.calculado, 0)}</td><td class="n">${pv ? fPesos(vis.reduce((a, x) => a + x.f.contado, 0) * pv.precio) : '–'}</td></tr></tfoot></table></div>${(() => { const nb = vis.reduce((a, x) => a + x.bjs.reduce((b, y) => b - y.delta, 0), 0); return nb ? `<p class="hint">Además se retiraron ${nb} ${nomE(e, nb)} sin venta (bajas de stock), no incluidos en el vendido.</p>` : ''; })()}`;
  }).join('');
}
const valStock = (env, n, fecha) => { const pv = precioVigente(env, fecha); return pv ? fPesos(n * pv.precio) : '<small class="warn-t">sin precio</small>'; };
function tablaResumenCierre(fs, fecha, c) {
  const r = resumenCierreEnv(fs, fecha, c);
  /* Vendido = local + gastronomía facturada (pedido del usuario 14/12/2026: la venta gastronómica se suma como venta). */
  const tv = r.reduce((a, x) => a + x.imp, 0);
  return `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Presentación</th><th class="n">Vendido</th><th class="n">Local</th><th class="n">Gastronomía</th><th class="n">Contado (stock)</th><th class="n">Valor stock</th><th class="n">Calculado</th><th class="n">Faltan</th><th class="n">Sobran</th></tr></thead><tbody>${r.map((x) => `<tr><td>${x.e.nombre}<br><small class="mut">${x.sab} ${x.sab === 1 ? 'sabor' : 'sabores'} con stock</small></td><td class="n"><b>${x.vendido}</b>${x.imp ? `<br><small class="mut">${fPesos(x.imp)}</small>` : ''}</td><td class="n">${x.e.id === 'pote' ? x.local : '–'}</td><td class="n">${x.gas}</td><td class="n">${x.cont}</td><td class="n">${valStock(x.e.id, x.cont, fecha)}</td><td class="n">${x.calc}</td><td class="n">${x.e.id === 'pote' ? '–' : x.falta}</td><td class="n">${x.sobra}</td></tr>`).join('')}</tbody><tfoot><tr><td>Total</td><td class="n"><b>${r.reduce((a, x) => a + x.vendido, 0)}</b>${tv ? `<br><small>${fPesos(tv)}</small>` : ''}</td><td class="n">${r.reduce((a, x) => a + x.local, 0)}</td><td class="n">${r.reduce((a, x) => a + x.gas, 0)}</td><td class="n">${r.reduce((a, x) => a + x.cont, 0)}</td><td class="n"><b>${fPesos(r.reduce((a, x) => a + (precioVigente(x.e.id, fecha)?.precio || 0) * x.cont, 0))}</b></td><td class="n">${r.reduce((a, x) => a + x.calc, 0)}</td><td class="n">${r.reduce((a, x) => a + x.falta, 0)}</td><td class="n">${r.reduce((a, x) => a + x.sobra, 0)}</td></tr></tfoot></table></div><p class="hint">Vendido = lo que falta en el conteo + gastronomía facturada. Local = potes que faltan en el conteo. Gastronomía = facturas cargadas del ${fFecha(isoMas(fecha, -7))} al ${fFecha(isoMas(fecha, -1))}. En baldes y potecitos, lo que falta sin factura cuenta como vendido con aviso (puede faltar cargar la factura).</p>`;
}
/* Corregir la fecha de un cierre ya guardado (pedido del usuario 21/12/2026: el conteo de hoy quedó con fecha 14/12).
   Con huella/PIN. Mueve la fecha del cierre, de su venta del local, de sus ajustes y de su reporte guardado; la fecha anterior queda en c.fechaHist. */
function corregirFechaCierre(c) {
  confirmar('Corregir la fecha del cierre', `Fecha actual: <b>${fFecha(c.fecha)}</b>.<br>Fecha correcta (el lunes del conteo):<input id="cf-f" type="date" value="${lunesDe(hoy())}" max="${hoy()}" style="margin-top:8px;width:100%"><br><small>Se mueven con él la venta del local, los ajustes y el reporte guardado de este cierre. No se borra nada.</small>`, 'Corregir', () => {
    const nf = document.getElementById('cf-f')?.value;
    if (!nf) { toast('Elegí la fecha', 'err'); return; }
    if (nf === c.fecha) { toast('Es la misma fecha', 'err'); return; }
    if (S.cierres.some((x) => x !== c && !x.anulado && x.fecha === nf)) { toast(`Ya hay otro cierre con fecha ${fFecha(nf)}`, 'err'); return; }
    setTimeout(() => verificarIdentidad('Corregir fecha del cierre', () => {
      const ahora = new Date().toISOString(); const antes = c.fecha;
      c.fechaHist = c.fechaHist || []; c.fechaHist.push({ antes, nueva: nf, creado: ahora }); c.fecha = nf;
      S.ventas.forEach((v) => { if (v.cierre === c.id) { v.fechaAnt = v.fechaAnt || v.fecha; v.fecha = nf; v.editado = ahora; } });
      S.ajustes.forEach((a) => { if (a.cierre === c.id) { a.fechaAnt = a.fechaAnt || a.fecha; a.fecha = nf; a.editado = ahora; } });
      (S.reportesGuardados || []).forEach((r) => { if (r.datos?.cierre === c.id) { r.fechaAnt = r.fechaAnt || r.fecha; r.fecha = nf; } });
      guardar(); toast(`Cierre pasado del ${fFecha(antes)} al ${fFecha(nf)}`, 'ok'); render();
    }), 80);
  });
}
/* Valor del stock contado en un cierre, a precio de venta vigente en la fecha del cierre (pedido del usuario 14/12/2026). */
function valorCierre(c) { return M2((c.filas || []).reduce((a, f) => a + (precioVigente(f.envase, c.fecha)?.precio || 0) * (f.contado || 0), 0)); }
/* Todos los reportes salen en hoja horizontal (regla del usuario 14/12/2026). */
function imprimirHorizontal(titulo) { const pg = document.createElement('style'); pg.textContent = '@page{size:A4 landscape;margin:9mm}'; document.head.appendChild(pg); const t0 = document.title; document.title = titulo.replace(/\//g, '-'); const fin = () => { document.title = t0; pg.remove(); window.removeEventListener('afterprint', fin); }; window.addEventListener('afterprint', fin); setTimeout(() => window.print(), 50); }
/* Reporte de stock semanal (pedido del usuario 14/12/2026): el stock contado en cada cierre del lunes, uno al lado del otro,
   por presentación y sabor (orden del freezer), con su valor a precio de venta, para comparar semana a semana. 8 cierres por hoja. */
V['stock-semanal'] = (st) => {
  const todos = S.cierres.filter((c) => !c.anulado).sort((a, b) => a.fecha.localeCompare(b.fecha));
  if (!todos.length) return { titulo: 'Stock semanal', html: '<div class="empty"><p>Todavía no hay cierres del lunes. El reporte sale del conteo de cada cierre.</p></div>' };
  const N = 8; const fin = Math.min(todos.length, Math.max(1, st.fin || todos.length)); const cs = todos.slice(Math.max(0, fin - N), fin);
  const pos = posConteo();
  const cnt = (c, hid, env) => (c.filas.find((f) => f.helado === hid && f.envase === env)?.contado || 0);
  const secc = ENVASES.map((e) => {
    const ids = [...new Set(cs.flatMap((c) => c.filas.filter((f) => f.envase === e.id && f.contado > 0).map((f) => f.helado)))].sort((a, b) => pos(a) - pos(b) || (heladoPor(a)?.nombre || '').localeCompare(heladoPor(b)?.nombre || ''));
    const tot = cs.map((c) => ids.reduce((a, h) => a + cnt(c, h, e.id), 0)); const val = cs.map((c, i) => (precioVigente(e.id, c.fecha)?.precio || 0) * tot[i]);
    const dif = (arr, i, f) => { if (!i) return ''; const d = arr[i] - arr[i - 1]; return d ? `<br><small class="${d > 0 ? 'mut' : 'warn-t'}">${d > 0 ? '+' : '−'}${f(Math.abs(d))}</small>` : ''; };
    return `<p class="lbl">${e.nombre}</p>${ids.length ? `<div class="tbl-wrap"><table class="tbl ss-t"><thead><tr><th>Sabor</th>${cs.map((c) => `<th class="n">${fFecha(c.fecha).slice(0, 5)}</th>`).join('')}</tr></thead><tbody>${ids.map((h) => `<tr><td>${esc(heladoPor(h)?.nombre || '?')}</td>${cs.map((c) => `<td class="n">${cnt(c, h, e.id) || '<span class="mut">0</span>'}</td>`).join('')}</tr>`).join('')}</tbody><tfoot><tr><td>Total</td>${tot.map((t, i) => `<td class="n">${t}${dif(tot, i, (x) => x)}</td>`).join('')}</tr><tr><td>Valor</td>${val.map((v, i) => `<td class="n">${fPesos(v)}${dif(val, i, fPesos)}</td>`).join('')}</tr></tfoot></table></div>` : '<p class="hint">No hubo stock contado en estas semanas.</p>'}`;
  }).join('');
  const vt = cs.map(valorCierre);
  return { titulo: 'Stock semanal', html: `
    <div class="no-print" style="display:grid;grid-template-columns:52px 1fr 52px;gap:8px;align-items:center;margin-bottom:8px"><button class="btn ghost" data-ssf="${fin - N}" aria-label="Anteriores" style="padding:10px 0" ${fin - N < 1 ? 'disabled' : ''}>‹</button><b style="text-align:center">${cs.length} ${cs.length === 1 ? 'cierre' : 'cierres'}: ${fFecha(cs[0].fecha)} al ${fFecha(cs[cs.length - 1].fecha)}</b><button class="btn ghost" data-ssf="${fin + N}" aria-label="Siguientes" style="padding:10px 0" ${fin >= todos.length ? 'disabled' : ''}>›</button></div>
    <button class="btn primary wide no-print" id="ss-pdf">Guardar PDF</button>
    <article class="inf"><header class="inf-top"><img src="icon-192.png" alt="" onerror="this.remove()"><div><p class="inf-marca">Fatto in Casa · Chascomús</p><h2 class="inf-tit">Stock semanal (conteo del lunes)</h2><p class="inf-per">${fFecha(cs[0].fecha)} al ${fFecha(cs[cs.length - 1].fecha)}</p></div></header>
    <div class="tbl-wrap"><table class="tbl ss-t"><thead><tr><th>Total</th>${cs.map((c) => `<th class="n">${fFecha(c.fecha).slice(0, 5)}</th>`).join('')}</tr></thead><tbody>${ENVASES.map((e) => `<tr><td>${e.corto}</td>${cs.map((c) => `<td class="n">${c.filas.filter((f) => f.envase === e.id).reduce((a, f) => a + (f.contado || 0), 0)}</td>`).join('')}</tr>`).join('')}</tbody><tfoot><tr><td>Valor a precio de venta</td>${vt.map((v) => `<td class="n"><b>${fPesos(v)}</b></td>`).join('')}</tr></tfoot></table></div>
    ${secc}
    <p class="inf-nota">Stock contado en cada cierre del lunes, valorizado al precio de venta vigente ese día (pote, balde y potecito). Debajo de los totales, la diferencia con la semana anterior.</p>
    <p class="inf-pie">Generado el ${fFecha(hoy())} · ${esc(APP_VERSION)}</p></article>`,
    after() { document.querySelectorAll('[data-ssf]').forEach((b) => (b.onclick = () => reemplazar('stock-semanal', { fin: +b.dataset.ssf }))); $('#ss-pdf').onclick = () => imprimirHorizontal(`Fatto in Casa - Stock semanal ${fFecha(cs[cs.length - 1].fecha)}`); } };
};
/* ===== Reportes automáticos (pedido del usuario 15/12/2026) =====
   1) Semanal: al confirmar el cierre del lunes sale solo el reporte de producto terminado valorizado a precio de venta,
      por envase (pote, balde, potecito), más el total de materias primas a precio de última compra.
   2) Mensual: conteo físico de materias primas el último sábado del mes (elegido por el usuario; editable).
      Al cerrarlo, las diferencias quedan como ajustes "Conteo mensual" y sale el reporte valorizado a precio de última compra.
   Cada reporte se guarda en S.reportesGuardados con los datos de ese momento (no cambia si después cambian precios o stock)
   y se abre la ventana de imprimir en hoja horizontal para guardarlo o compartirlo como PDF donde él quiera. */
const DIAS_CONTEO = [['viernes', 'Último viernes del mes', 5], ['sabado', 'Último sábado del mes', 6]];
function fechaConteoMp(iso) { /* último viernes/sábado del mes de iso */
  const d = DIAS_CONTEO.find((x) => x[0] === (S.config.conteoMpDia || 'sabado')) || DIAS_CONTEO[1];
  const [y, m] = iso.split('-').map(Number); const f = new Date(y, m, 0, 12); while (f.getDay() !== d[2]) f.setDate(f.getDate() - 1);
  return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}`;
}
/* Meses con el conteo movido a otra fecha (pedido del usuario 26/12/2026): el de diciembre 2026 se hace el lunes 4/1/2027, con el cierre de año.
   Los demás meses siguen en el último sábado. S.config.conteoMpMovido puede agregar otros. */
const CONTEO_MP_MOVIDO = { '2026-12': '2027-01-04' };
const movidosMp = () => ({ ...CONTEO_MP_MOVIDO, ...(S.config?.conteoMpMovido || {}) });
const mesAnt = (mes) => { const [y, m] = mes.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };
function fechaMesMp(mes) { return movidosMp()[mes] || fechaConteoMp(mes + '-15'); }
function conteoHecho(mes) { const f = fechaMesMp(mes); return (S.conteosMp || []).some((c) => !c.anulado && (c.mes ? c.mes === mes : c.fecha.slice(0, 7) === f.slice(0, 7) && c.fecha >= isoMas(f, -7))); }
/* Mes del próximo conteo que toca: el del mes anterior si se movió a este mes y no se hizo; si no, el de este mes. */
function mesConteoActual() { const m = hoy().slice(0, 7), a = mesAnt(m); if (movidosMp()[a] && !conteoHecho(a)) return a; return m; }
function proxConteoMp() { return fechaMesMp(mesConteoActual()); }
function conteoMpPendiente() { const mes = mesConteoActual(), f = fechaMesMp(mes); if (hoy() < f) return null; return conteoHecho(mes) ? null : f; }
const uRefMp = (m) => (m.unidad === 'g' ? 'kg' : m.unidad === 'ml' ? 'l' : 'u.');
const precioRefU = (m, pr) => (pr ? (m.unidad === 'g' || m.unidad === 'ml' ? pr.porKg : pr.porKg / 1000) : null);
/* Foto del stock de materias primas: cantidad, precio de última compra y valor (negativos no suman). */
function fotoMps(contados) {
  return S.mps.filter((m) => m.controlStock).map((m) => { const pr = ultimoPrecio(m.id); const calc = stockMP(m.id); const s = contados && m.id in contados ? contados[m.id] : calc;
    return { mp: m.id, nombre: m.nombre, unidad: m.unidad, calculado: M2(calc), stock: M2(s), precio: precioRefU(m, pr), uR: uRefMp(m), precioDe: pr ? (pr.compra ? 'compra ' + fFecha(pr.fecha) : pr.ref ? 'referencia ' + fFecha(pr.fecha) : 'fruta') : '', val: pr && s > 0 ? M2((s * pr.porKg) / 1000) : 0 }; })
    .sort((a, b) => a.nombre.localeCompare(b.nombre));
}
function fotoTerminado(c) {
  const pos = posConteo();
  return ENVASES.map((e) => { const pv = precioVigente(e.id, c.fecha)?.precio || 0;
    const filas = c.filas.filter((f) => f.envase === e.id && f.contado > 0).sort((a, b) => pos(a.helado) - pos(b.helado)).map((f) => ({ sabor: heladoPor(f.helado)?.nombre || '?', n: f.contado, val: M2(f.contado * pv) }));
    return { env: e.id, nombre: e.nombre, precio: pv, filas, n: filas.reduce((a, x) => a + x.n, 0), val: M2(filas.reduce((a, x) => a + x.val, 0)) }; });
}
function guardarReporte(tipo, fecha, datos) {
  S.reportesGuardados = S.reportesGuardados || [];
  const r = { id: uid('rp'), tipo, fecha, datos, version: APP_VERSION, creado: new Date().toISOString() }; S.reportesGuardados.push(r); return r;
}
function reporteSemanal(c) {
  const mps = fotoMps(); const ter = fotoTerminado(c);
  return guardarReporte('semanal', c.fecha, { cierre: c.id, terminado: ter, valTerminado: M2(ter.reduce((a, x) => a + x.val, 0)), mps, valMps: M2(mps.reduce((a, x) => a + x.val, 0)), sinPrecio: mps.filter((x) => x.stock > 0 && x.precio == null).length });
}
const TIPO_REP = { semanal: 'Stock semanal valorizado (cierre del lunes)', 'mp-mensual': 'Conteo mensual de materias primas' };
function tablaMpsRep(mps, conDif) {
  const xs = mps.filter((x) => x.stock !== 0 || (conDif && x.contado != null && x.calculado !== x.stock));
  return `<table class="inf-t rp-t"><thead><tr><th>Materia prima</th>${conDif ? '<th class="n">Calculado</th><th class="n">Contado</th><th class="n">Diferencia</th><th class="n">Valor dif.</th>' : '<th class="n">Stock</th>'}<th class="n">Último precio</th><th class="n">Valor</th></tr></thead><tbody>${xs.map((x) => { const dif = M2(x.stock - x.calculado); const vd = x.precio != null ? M2((dif * x.precio) / (x.unidad === 'g' || x.unidad === 'ml' ? 1000 : 1)) : null;
    return `<tr><td>${esc(x.nombre)}${conDif && x.contado == null ? ' <small class="mut">(no contado)</small>' : ''}</td>${conDif ? `<td class="n">${fCant(x.calculado, x.unidad)}</td><td class="n">${fCant(x.stock, x.unidad)}</td><td class="n ${dif < 0 ? 'crit-t' : ''}">${dif ? (dif > 0 ? '+' : '') + fCant(dif, x.unidad) : '–'}</td><td class="n">${vd ? fPesos(vd) : '–'}</td>` : `<td class="n">${fCant(x.stock, x.unidad)}</td>`}<td class="n">${x.precio != null ? `${fPesos(x.precio)} <small class="mut">/${x.uR}</small>` : '<small class="warn-t">sin precio</small>'}</td><td class="n">${fPesos(x.val)}</td></tr>`; }).join('')}</tbody><tfoot><tr><td>Total</td>${conDif ? `<td></td><td></td><td></td><td class="n">${fPesos(xs.reduce((a, x) => { const dif = x.stock - x.calculado; return a + (x.precio != null ? (dif * x.precio) / (x.unidad === 'g' || x.unidad === 'ml' ? 1000 : 1) : 0); }, 0))}</td>` : '<td></td>'}<td></td><td class="n"><b>${fPesos(xs.reduce((a, x) => a + x.val, 0))}</b></td></tr></tfoot></table>`;
}
function htmlReporte(r) {
  const d = r.datos; let h = '';
  if (r.tipo === 'semanal') {
    h += `<div class="inf-kpis">${infKpi('Producto terminado', fPesos(d.valTerminado), 'a precio de venta')}${d.terminado.map((t) => infKpi(t.nombre, fPesos(t.val), `${t.n} ${t.n === 1 ? 'unidad' : 'unidades'} · ${fPesos(t.precio)} c/u`)).join('')}${infKpi('Materias primas', fPesos(d.valMps), 'a precio de última compra')}</div>`;
    h += `<div class="rp-env">${d.terminado.map((t) => `<section><h3 class="inf-h">${t.nombre} · ${fPesos(t.precio)} c/u</h3>${t.filas.length ? infTabla(['Sabor', 'Unidades', 'Valor'], t.filas.map((x) => [esc(x.sabor), x.n, fPesos(x.val)]), ['Total', t.n, fPesos(t.val)]) : '<p class="inf-vacio">Sin stock contado.</p>'}</section>`).join('')}</div>`;
    h += `<h3 class="inf-h rp-mp">Materias primas (stock calculado por la app al ${fFecha(r.fecha)})</h3>${tablaMpsRep(d.mps, false)}`;
    h += `<p class="inf-nota">Producto terminado = lo contado en los freezers en el cierre, al precio de venta vigente ese día. Materias primas = stock calculado (compras, producción y ajustes), al último precio de compra o de referencia; lo negativo y lo que no tiene precio no suma${d.sinPrecio ? ` (${d.sinPrecio} con stock sin precio)` : ''}.</p>`;
  } else {
    const nd = d.mps.filter((x) => x.contado != null && x.stock !== x.calculado).length;
    h += `<div class="inf-kpis">${infKpi('Stock contado', fPesos(d.valMps), 'a precio de última compra')}${infKpi('Según la app', fPesos(d.valCalc), 'antes del conteo')}${infKpi('Diferencia', fPesos(M2(d.valMps - d.valCalc)), `${nd} ${nd === 1 ? 'materia prima' : 'materias primas'} con diferencia`)}${infKpi('Contadas', `${d.contadas} de ${d.mps.length}`, d.noContadas ? `${d.noContadas} sin contar: quedan como calculado` : 'todas')}</div>`;
    h += tablaMpsRep(d.mps, true);
    h += `<p class="inf-nota">Valor al último precio de compra (o de referencia) de cada materia prima. Cada diferencia quedó como ajuste de stock con motivo "Conteo mensual". Lo negativo y lo que no tiene precio no suma.</p>`;
  }
  return `<article class="inf"><header class="inf-top"><img src="icon-192.png" alt="" onerror="this.remove()"><div><p class="inf-marca">Fatto in Casa · Chascomús</p><h2 class="inf-tit">${TIPO_REP[r.tipo]}</h2><p class="inf-per">${fFecha(r.fecha)}</p></div></header>${h}<p class="inf-pie">Generado el ${fFecha(r.creado.slice(0, 10))} · ${esc(r.version || APP_VERSION)}</p></article>`;
}
const tituloRep = (r) => `Fatto in Casa - ${r.tipo === 'semanal' ? 'Stock semanal' : 'Conteo materias primas'} ${fFecha(r.fecha)}`;
V['reporte-ver'] = (st) => {
  const r = (S.reportesGuardados || []).find((x) => x.id === st.id); if (!r) return V['reportes-guardados']({});
  return { titulo: 'Reporte', html: `<div class="no-print">${st.auto ? `<p class="note ok">Reporte guardado en la app. Se abre la ventana de imprimir: elegí "Guardar como PDF" o compartilo donde quieras.</p>` : ''}<button class="btn primary wide" id="rv-pdf">Guardar PDF</button>
    ${(() => { const cc = r.datos.cierre && S.cierres.find((x) => x.id === r.datos.cierre && !x.anulado); const n = cc ? difsCierre(cc).filter((a) => !a.causa).length : 0; return n ? `<button class="btn ghost wide" data-go="cierre-ver" data-id="${cc.id}" style="margin-top:8px">⚠ ${n} ${n === 1 ? 'diferencia' : 'diferencias'} para corregir con un toque</button>` : ''; })()}
    <div class="chips" style="margin:8px 0">${r.datos.cierre ? `<button class="chip" data-go="cierre-ver" data-id="${r.datos.cierre}">Ver el cierre</button>` : ''}<button class="chip" data-go="reportes-guardados">Reportes guardados</button></div></div>${htmlReporte(r)}`,
    after() { const pdf = () => imprimirHorizontal(tituloRep(r)); $('#rv-pdf').onclick = pdf; if (st.auto && !st.impreso) { st.impreso = true; setTimeout(pdf, 500); } } };
};
V['reportes-guardados'] = () => {
  const rs = [...(S.reportesGuardados || [])].sort((a, b) => (b.fecha + b.creado).localeCompare(a.fecha + a.creado)); const pend = conteoMpPendiente();
  return { titulo: 'Reportes guardados', html: `<p class="hint">Se guardan solos al confirmar el cierre del lunes (stock semanal valorizado) y al cerrar el conteo mensual de materias primas. Cada uno conserva los datos de ese momento.</p>
    <div class="chips"><button class="chip" data-go="conteo-mp">${pend ? '⚠ ' : ''}Conteo mensual de materias primas</button><button class="chip" data-go="cierre">Cierre del lunes</button></div>
    ${rs.length ? `<div class="list">${rs.map((r) => `<button class="li" data-go="reporte-ver" data-id="${r.id}"><span>${TIPO_REP[r.tipo]}<small class="mut"> · ${fFecha(r.fecha)}</small></span><span class="qty">${fPesos(r.tipo === 'semanal' ? r.datos.valTerminado : r.datos.valMps)}</span></button>`).join('')}</div>` : '<div class="empty"><p>Todavía no hay reportes guardados.</p></div>'}` };
};
/* Conteo físico mensual de materias primas: se anota lo contado (kg, l o unidades); se guarda a medias en S.conteoMpBorrador. */
V['conteo-mp'] = () => {
  const f0 = proxConteoMp(); const B = (S.conteoMpBorrador = S.conteoMpBorrador || { fecha: hoy() >= f0 ? f0 : hoy(), vals: {} });
  if (!Object.keys(B.vals).length && B.fecha < hoy()) B.fecha = hoy() >= f0 ? f0 : hoy(); /* sin nada anotado, la fecha no queda vieja */
  const ms = S.mps.filter((m) => m.controlStock).sort((a, b) => a.nombre.localeCompare(b.nombre));
  const aU = (m, v) => (m.unidad === 'g' || m.unidad === 'ml' ? v / 1000 : v), deU = (m, v) => (m.unidad === 'g' || m.unidad === 'ml' ? v * 1000 : v);
  const n = Object.keys(B.vals).length; const ult = (S.conteosMp || []).filter((c) => !c.anulado).sort((a, b) => b.fecha.localeCompare(a.fecha))[0];
  return { titulo: 'Conteo de materias primas', html: `
    <div class="card"><div class="two"><div><label for="cm-f">Fecha del conteo</label><input id="cm-f" type="date" value="${esc(B.fecha)}" max="${hoy()}"></div>
    <div><label for="cm-d">Se hace el</label><select id="cm-d">${DIAS_CONTEO.map(([k, t]) => `<option value="${k}" ${(S.config.conteoMpDia || 'sabado') === k ? 'selected' : ''}>${t}</option>`).join('')}</select></div></div>
    <p class="hint" style="margin:4px 0 0">Este mes: ${fFecha(f0)}.${ult ? ` Último conteo: ${fFecha(ult.fecha)}.` : ''} Anotá lo que hay en kg, litros o unidades. Se guarda a medida que escribís; podés seguir después.</p></div>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Materia prima</th><th class="n">La app calcula</th><th class="n">Contado</th></tr></thead><tbody>${ms.map((m) => { const c = stockMP(m.id); const v = B.vals[m.id];
      return `<tr><td>${esc(m.nombre)}</td><td class="n" style="white-space:nowrap">${fCant(c, m.unidad)}</td><td class="n"><input class="cm-v" data-id="${m.id}" inputmode="decimal" autocomplete="off" style="width:6.5em;text-align:right" value="${v != null ? String(aU(m, v)).replace('.', ',') : ''}" aria-label="${esc(m.nombre)} contado en ${uRefMp(m)}"> <small class="mut">${uRefMp(m)}</small></td></tr>`; }).join('')}</tbody></table></div>
    <p class="foot" id="cm-n">${n} de ${ms.length} contadas</p>
    <button class="btn primary wide" id="cm-ok">Cerrar el conteo y sacar el reporte</button>
    <button class="btn ghost wide" id="cm-borrar">Empezar de nuevo</button>`,
    after() {
      $('#cm-f').onchange = (e) => { B.fecha = e.target.value || B.fecha; guardar(); };
      $('#cm-d').onchange = (e) => { S.config.conteoMpDia = e.target.value; guardar(); render(); };
      document.querySelectorAll('.cm-v').forEach((i) => (i.oninput = () => { const m = mpPor(i.dataset.id); const t = i.value.trim();
        if (t === '') delete B.vals[m.id]; else { const v = numIn(t); if (!(v >= 0)) { i.classList.add('err'); return; } i.classList.remove('err'); B.vals[m.id] = M2(deU(m, v)); }
        guardar(); $('#cm-n').textContent = `${Object.keys(B.vals).length} de ${ms.length} contadas`; }));
      $('#cm-borrar').onclick = () => confirmar('Empezar de nuevo', 'Se borra lo que llevás anotado en este conteo (no los conteos anteriores).', 'Borrar', () => { delete S.conteoMpBorrador; guardar(); reemplazar('conteo-mp', {}); }, true);
      $('#cm-ok').onclick = () => {
        const malos = [...document.querySelectorAll('.cm-v')].filter((i) => i.value.trim() !== '' && !(numIn(i.value) >= 0));
        if (malos.length) { toast(`Hay ${malos.length} ${malos.length === 1 ? 'cantidad que no se entiende' : 'cantidades que no se entienden'}: revisalas`, 'err'); malos[0].focus(); return; }
        const ids = Object.keys(B.vals); if (!ids.length) { toast('Todavía no contaste nada', 'err'); return; }
        const filas = ids.map((id) => ({ mp: id, calculado: M2(stockMP(id)), contado: B.vals[id] })).map((f) => ({ ...f, delta: M2(f.contado - f.calculado) }));
        const dif = filas.filter((f) => f.delta !== 0); const sin = ms.filter((m) => !(m.id in B.vals));
        confirmar('Cerrar conteo del ' + fFecha(B.fecha), `${filas.length} contadas, ${dif.length} con diferencia.${dif.length ? '<br>' + dif.map((f) => `${esc(mpNombre(f.mp))}: ${f.delta > 0 ? '+' : ''}${fCant(f.delta, mpPor(f.mp).unidad)}`).join('<br>') : ''}${sin.length ? `<br><b>Sin contar (${sin.length}):</b> ${esc(sin.map((m) => m.nombre).join(', '))}. Quedan con lo que calcula la app.` : ''}<br>Las diferencias quedan como ajuste de stock "Conteo mensual".`, 'Cerrar conteo', () => {
          const id = uid('cm'); const ahora = new Date().toISOString(); const calcAntes = fotoMps();
          for (const f of dif) S.ajustes.push({ id: uid('aj'), tipo: 'mp', ref: f.mp, envase: null, fecha: B.fecha, contado: f.contado, calculado: f.calculado, delta: f.delta, motivo: 'Conteo mensual', conteoMp: id, nota: '', creado: ahora });
          S.conteosMp = S.conteosMp || []; S.conteosMp.push({ id, fecha: B.fecha, mes: B.fecha >= isoMas(proxConteoMp(), -7) ? mesConteoActual() : null, filas, creado: ahora });
          const cont = Object.fromEntries(filas.map((f) => [f.mp, f.contado])); const mps = fotoMps(cont).map((x) => ({ ...x, calculado: calcAntes.find((y) => y.mp === x.mp)?.calculado ?? x.calculado, contado: x.mp in cont ? cont[x.mp] : null }));
          const r = guardarReporte('mp-mensual', B.fecha, { conteo: id, mps, valMps: M2(mps.reduce((a, x) => a + x.val, 0)), valCalc: M2(calcAntes.reduce((a, x) => a + x.val, 0)), contadas: filas.length, noContadas: sin.length });
          delete S.conteoMpBorrador; guardar(); toast('Conteo cerrado y reporte guardado', 'ok'); reemplazar('reporte-ver', { id: r.id, auto: 1 });
        });
      };
    } };
};
V['cierre-ver'] = (st) => {
  const c = S.cierres.find((x) => x.id === st.id); if (!c) return V.vender();
  const pv = precioVigente('pote', c.fecha);
  return { titulo: 'Cierre ' + fFecha(c.fecha), html: `${c.anulado ? '' : htmlDifsCierre(c)}<div class="card"><p class="lbl" style="margin-top:0">Fatto in Casa · Cierre del lunes ${fFecha(c.fecha)}</p><p class="big-name">${(() => { const r = resumenCierreEnv(c.filas, c.fecha, c); const n = r.reduce((a, x) => a + x.vendido, 0), imp = r.reduce((a, x) => a + x.imp, 0); return `${n} vendidos en la semana${imp ? ' · ' + fPesos(imp) : ''}`; })()}</p><p class="mut" style="margin-top:-4px">${c.ventaLocal} potes en el local${pv ? ' (' + fPesos(c.ventaLocal * pv.precio) + ')' : ''} + gastronomía</p>${c.anulado ? '<p class="note crit">Anulado</p>' : ''}
    <p class="strong" style="margin:6px 0">Stock contado valorizado a precio de venta: ${fPesos(valorCierre(c))}</p>
    <p class="lbl">Resumen por presentación</p>${tablaResumenCierre(c.filas, c.fecha, c)}
    ${hojasCierre(c.filas, c.fecha, c)}</div>
    <button class="btn primary wide no-print" id="cv-pdf">Guardar PDF</button>
    <p class="hint no-print">Guardado el ${c.creado && c.creado.length > 10 ? fFecha(c.creado.slice(0, 10)) + ' a las ' + new Date(c.creado).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) : '—'}.</p>${c.anulado ? '' : '<button class="btn ghost wide no-print" id="cv-fecha">Corregir la fecha de este cierre</button>'}${(c.fechaHist || []).length ? `<p class="hint">Fecha corregida: antes ${c.fechaHist.map((x) => fFecha(x.antes)).join(', ')}.</p>` : ''}
    ${(() => { const rp = (S.reportesGuardados || []).filter((x) => x.datos?.cierre === c.id).pop(); return rp ? `<button class="btn ghost wide no-print" data-go="reporte-ver" data-id="${rp.id}">Reporte valorizado de este cierre (con materias primas)</button>` : `<button class="btn ghost wide no-print" id="cv-rep">Sacar el reporte valorizado (con materias primas de hoy)</button>`; })()}
    <button class="btn ghost wide no-print" data-go="stock-semanal">Reporte de stock semanal (comparar semanas)</button>
    ${c.anulado ? '' : `<button class="btn primary wide" data-go="plan" data-cuatro="1">Ver el plan de producción (esta semana + 3)</button><button class="btn ghost danger-t wide" id="an">Anular este cierre</button>`}`,
    after() { if (!c.anulado) eventosDifsCierre(c); const cf = $('#cv-fecha'); if (cf) cf.onclick = () => corregirFechaCierre(c); const cr = $('#cv-rep'); if (cr) cr.onclick = () => { const rp = reporteSemanal(c); guardar(); ir('reporte-ver', { id: rp.id, auto: 1 }); }; $('#cv-pdf').onclick = () => imprimirHorizontal(`Fatto in Casa - Cierre ${fFecha(c.fecha)}`); const a = $('#an'); if (a) a.onclick = () => confirmar('Anular cierre', 'Se anulan la venta del local y los ajustes de este cierre. El stock vuelve a lo calculado antes del conteo.', 'Anular', () => { c.anulado = true; S.ventas.forEach((v) => { if (v.cierre === c.id) v.anulada = true; }); S.ajustes.forEach((x) => { if (x.cierre === c.id) x.anulada = true; }); guardar(); render(); }, true); } };
};

/* ===== Costo de hoy: un solo método (aprobado por el usuario 29/12/2026) =====
   Desde v163 la merma medida es la normal: sin las bases fuera de lo común (ver CAUSAS_MERMA).
   Costo del envase = base que lleva × precio de hoy ÷ (1 − merma medida) + agregados realmente cargados × precio de hoy + envase.
   Lo usan la tabla por sabor, el costo único por envase y el precio ideal, para que el mismo envase tenga un solo costo.
   - Precio de hoy = última compra (o precio de referencia más nuevo). Jugos y banana pelada = último precio de la fruta ÷ rendimiento promedio.
   - Peso = promedio de las pesadas de ese sabor y envase. Sin pesadas, queda provisorio: tanda de la fórmula ÷ rinde.
   - Si falta un precio no se muestra un número parcial: dice qué falta.
   - Solo lee: nunca cambia registros. El costo real por lote (costoRealHelado) sigue en la Hoja de resultados y se muestra para comparar. */
const COSTO_DESDE = '2026-12-03'; /* lo del 2/12/2026 (primer día) se cargó sin huevos, agregados, envases ni pesadas */
const MIN_ACEPT = 20; /* escala del usuario 8/12/2026: menos de 20 envases pesados = inaceptable */
function precioHoy(mpId) {
  const f = FRUTAS.find((x) => x.jugo.id === mpId);
  if (f) { const pf = ultimoPrecio(f.fruta.id), rd = rendFruta(f.id); if (pf && rd) return pf.porKg / 1000 / rd.r; }
  return precioUnitUltimo(mpId);
}
/* Pesadas anotadas en un envase que esa producción no tiene (o de más unidades): no sirven para el costo. No se borran: se avisan. */
const pesadaRara = (p, env) => (p.pesajesLlenos?.[env]?.n || 0) > (p.envases?.[env] || 0);
function pesoCosto(hid, env) {
  const t = promTara(env); let g = 0, n = 0;
  for (const p of prodsValidas()) if (p.helado === hid) {
    for (const x of p.pesajes?.[env] || []) { g += x; n++; }
    const l = p.pesajesLlenos?.[env]; if (t && l?.n > 0 && l.g > 0 && !pesadaRara(p, env)) { g += l.g - l.n * t.g; n += l.n; }
  }
  if (t) for (const x of S.pesajesEnv || []) if (x.clase === 'lleno' && x.helado === hid && x.env === env && !x.anulado && x.unidades > 0) { g += x.g - x.unidades * t.g; n += x.unidades; }
  return n && g > 0 ? { g: g / n, n } : null;
}
function ctxCosto() {
  const C = { peso: {}, avisos: [], real: {} };
  C.pesoDe = (hid, env) => { const k = hid + '|' + env; if (!(k in C.peso)) C.peso[k] = pesoCosto(hid, env); return C.peso[k]; };
  C.gEnv = (p, env) => { const l = p.pesajesLlenos?.[env], t = promTara(env); if (t && l?.n > 0 && l.g > 0 && !pesadaRara(p, env)) return (l.g - l.n * t.g) / l.n; const h = heladoPor(p.helado); return C.pesoDe(p.helado, env)?.g || h?.pesos?.[env] || ENVASES.find((e) => e.id === env).gProv; };
  C.kg = (p) => ENVASES.reduce((a, e) => a + (p.envases?.[e.id] || 0) * (p.envases?.[e.id] ? C.gEnv(p, e.id) : 0), 0);
  /* Merma medida: todas las bases cerradas del último año, sobre la base hecha */
  const d0 = [isoMas(hoy(), -365), COSTO_DESDE].sort()[1], vistas = new Set(); let gB = 0, gM = 0, nB = 0, tB = 0, tM = 0, tN = 0; C.raras = [];
  for (const b of prodsValidas()) {
    if (b.tipo !== 'base' || b.fecha < d0 || vistas.has(b.id)) continue;
    const c = conjuntoBases([b.id]); c.ids.forEach((id) => vistas.add(id)); if (c.abierta || !c.miembros.length) continue;
    const sale = c.miembros.reduce((a, m) => a + C.kg(m) + restoG(m), 0), entra = c.gBase + c.miembros.reduce((a, m) => a + extrasGProd(m) + restosUsadosG(m), 0);
    tB += c.gBase; tM += entra - sale; tN += c.bases.length;
    const m = mermaDe(c.miembros[0]), cau = causaMerma(c.bases);
    if (m && mermaRara(m.pct)) { C.raras.push({ c, m, cau, id: c.miembros[0].id, normal: cau?.motivo === CAUSA_NORMAL }); if (cau?.motivo !== CAUSA_NORMAL) continue; }
    gB += c.gBase; gM += entra - sale; nB += c.bases.length;
  }
  if (!(gB > 0)) { gB = tB; gM = tM; nB = tN; } /* si todas son raras no hay merma normal: se usan todas */
  C.mermaTotal = tB > 0 ? tM / tB : null;
  C.merma = gB > 0 ? Math.min(0.9, Math.max(0, gM / gB)) : null; C.nBases = nB;
  for (const p of prodsValidas()) if (p.tipo === 'helado') for (const e of ENVASES) if (pesadaRara(p, e.id)) C.avisos.push({ prod: p.id, txt: `${heladoPor(p.helado)?.nombre || '?'} del ${fFecha(p.fecha)}: hay una pesada de ${p.pesajesLlenos[e.id].n} en ${e.nombre}, pero esa producción tiene ${p.envases?.[e.id] || 0}. No se usa para el costo hasta que la corrijas.` });
  return C;
}
/* Costo de hoy de una unidad con envase. total = null si no se puede calcular; faltan dice por qué. */
function costoHoy(h, env, C) {
  const k = h.id + '|' + env; if (C.real[k]) return C.real[k];
  const R = { total: null, faltan: [], metodo: null, base: 0, extras: 0, envase: null, peso: null, n: 0, aviso: '' }; C.real[k] = R;
  const b = h.base && baseActiva(h.base); if (!b) { R.motivo = 'sin base cargada'; return R; }
  const pe = C.pesoDe(h.id, env), rinde = h.rinde?.[env] > 0 ? h.rinde[env] : 0;
  if (!pe && !rinde) { R.motivo = prodsValidas().some((p) => p.tipo === 'helado' && p.helado === h.id && p.envases?.[env] > 0) ? 'sin pesadas ni rinde' : 'no se hace'; return R; }
  const cb = costoTeoricoLineas(b.ingredientes, b.id, precioHoy); const gB = b.rendimiento || b.ingredientes.filter((i) => i.sumaTotal && i.unidad === 'g').reduce((a, i) => a + i.cant, 0);
  const falta = new Set(cb.faltan); const forEx = costoTeoricoLineas((h.extras || []).map((x) => ({ ...x, unidad: mpPor(x.mp)?.unidad })), null, precioHoy); forEx.faltan.forEach((x) => falta.add(x));
  R.envase = precioUnitUltimo(ENV_MP[env].id); if (R.envase == null) falta.add(ENV_MP[env].nombre || 'Envase');
  if (pe && C.merma != null && gB > 0) {
    R.metodo = 'peso'; R.peso = pe.g; R.n = pe.n; let gEx = 0, cEx = 0, u = 0, sinEx = 0;
    for (const p of prodsValidas()) {
      const n = p.tipo === 'helado' && p.helado === h.id && p.fecha >= COSTO_DESDE ? p.envases?.[env] || 0 : 0; if (!n) continue;
      const xs = (p.consumos || []).filter((c) => !c.envase && c.unidad === 'g'); if ((h.extras || []).length && !xs.length) { sinEx++; continue; }
      const kg = C.kg(p), parte = kg > 0 ? (n * C.gEnv(p, env)) / kg : 1; u += n;
      for (const c of xs) { const pu = precioHoy(c.mp); if (mpPor(c.mp)?.controlStock !== false && pu == null) falta.add(mpNombre(c.mp)); gEx += c.g * parte; cEx += c.g * parte * (pu || 0); }
    }
    if (u) { gEx /= u; cEx /= u; } else if ((h.extras || []).length) { /* sin producción útil: agregados de la fórmula */
      const gF = h.extras.reduce((a, x) => a + (mpPor(x.mp)?.unidad === 'g' ? x.cant : 0), 0), fr = pe.g / (gB + gF); gEx = gF * fr; cEx = forEx.total * fr; R.aviso = 'agregados según la fórmula'; }
    if (sinEx) R.aviso = `${sinEx} ${sinEx === 1 ? 'producción' : 'producciones'} sin agregados cargados: no se ${sinEx === 1 ? 'usa' : 'usan'}`;
    R.base = (Math.max(0, pe.g - gEx) * (cb.total / gB)) / (1 - C.merma); R.extras = cEx; R.gEx = gEx;
  } else if (rinde) { R.metodo = 'formula'; R.base = cb.total / rinde; R.extras = forEx.total / rinde; R.peso = pe?.g || pesoEnvase(h, env).g; }
  else { R.motivo = 'todavía no hay merma medida'; return R; }
  R.faltan = [...falta]; if (!R.faltan.length) R.total = R.base + R.extras + R.envase;
  return R;
}
/* Precios que conviene mirar: el último y el anterior del mismo insumo difieren más del doble (suele ser un envase mal cargado). */
function preciosRaros() {
  const usados = new Set(); for (const h of S.helados.filter((x) => x.activa !== false)) { const b = baseActiva(h.base); for (const i of [...(b?.ingredientes || []), ...(h.extras || [])]) usados.add(i.mp); }
  const out = [];
  for (const id of usados) { if (PREPARADOS.includes(id)) continue; const u = ultimoPrecio(id), m = mpPor(id); if (!u || u.gratis || !m) continue;
    const cs = S.compras.filter((c) => c.mp === id && !c.anulada && c.precio > 0 && c.cantidad > 0 && c.id !== u.compra).sort((a, b) => (b.fecha + b.creado).localeCompare(a.fecha + a.creado)); if (!cs[0]) continue;
    const ant = (cs[0].precio / cs[0].cantidad) * 1000, r = u.porKg / ant; if (r > 2 || r < 0.5) { const k = m.unidad === 'g' || m.unidad === 'ml' ? 1 : 1000, uR = m.unidad === 'g' ? 'el kilo' : m.unidad === 'ml' ? 'el litro' : 'la unidad'; out.push({ mp: id, txt: `${m.nombre}: se usa ${fPesos(u.porKg / k)} ${uR}, pero la compra del ${fFecha(cs[0].fecha)} da ${fPesos(ant / k)}. Fijate si alguna cantidad está mal.` }); } }
  return out;
}

/* Costo único por envase (pedido del usuario 18/12/2026): un solo costo por presentación para todos los sabores,
   promedio ponderado por la mezcla de ventas de cada sabor en esa presentación (por defecto la temporada 25-26 del historial,
   la misma que usa la Hoja de resultados para el precio ideal). Costo de cada sabor = costoHoy, el mismo de la tabla por sabor
   y del precio ideal (desde v161), con envase. Sin gastos fijos. */
function costoUnicoEnvase(C = ctxCosto()) {
  if (!HIST && !ventasValidas().length) return null;
  const r = rangoRep('temporada', hoy()); const fu = S.config?.mezclaCU || 'movil'; const mz = mezclaVentas(r, fu === 'movil' || fu === 'periodo' || temporadasHist().includes(fu) ? fu : 'movil'); const out = [];
  for (const e of ENVASES) {
    const m = mz.porEnv[e.id] || {}; const tot = Object.values(m).reduce((a, x) => a + x, 0); if (!tot) { out.push({ e, tot: 0 }); continue; }
    let u = 0, c = 0; const det = [];
    for (const [hid, n] of Object.entries(m)) { const h = heladoPor(hid); const ck = costoHoy(h, e.id, C); const x = ck.total; if (x != null) { u += n; c += n * x; } det.push({ nom: h.nombre, n, share: n / tot, cu: x, teor: ck.metodo === 'formula' }); }
    const pv = precioVigente(e.id, hoy());
    out.push({ e, tot, u, costo: u ? c / u : null, pv: pv?.precio || null, det: det.sort((a, b) => b.share - a.share) });
  }
  return { mz, out };
}
function htmlCostoUnico(cu) {
  if (!cu) return '<div class="note warn">Para el costo único por envase hace falta el historial de ventas (Inicio → Historial de ventas) o ventas cargadas en la app.</div>';
  const ts = temporadasHist();
  return `<h2 class="sec">Costo único por envase (promedio ponderado)</h2>
    <div class="inf-kpis">${cu.out.map((x) => infKpi(`${x.e.nombre}: costo promedio ponderado`, x.costo != null ? fPesos(x.costo) : '–', x.pv && x.costo != null ? `precio ${fPesos(x.pv)} · margen ${fPct((x.pv - x.costo) / x.pv)}` : x.tot ? '' : 'sin ventas en la mezcla')).join('')}</div>
    <p class="hint">Un solo costo por presentación: el costo con envase de cada sabor, pesado por cuánto se vende de cada uno (${esc(cu.mz.txt)}). No incluye gastos fijos (están en la Hoja de resultados).</p>
    <div class="form no-print" style="margin-bottom:8px"><label for="cu-m">Mezcla de sabores</label><select id="cu-m"><option value="movil" ${cu.mz.fuente === 'movil' ? 'selected' : ''}>Últimas 52 semanas (se actualiza con cada venta)</option>${ts.map((t) => `<option value="${t}" ${cu.mz.fuente === t ? 'selected' : ''}>Temporada ${t}${t === ts.slice(-1)[0] ? ' (en curso)' : ''}</option>`).join('')}<option value="periodo" ${cu.mz.fuente === 'periodo' ? 'selected' : ''}>Ventas cargadas en la app en esta temporada</option></select></div>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Envase</th><th class="n">Costo único con envase</th><th class="n">Precio de venta</th><th class="n">Margen</th><th class="n">Ventas con costo</th></tr></thead><tbody>${cu.out.map((x) => `<tr><td>${x.e.nombre}</td>${!x.tot ? '<td class="n mut" colspan="4">sin ventas en la mezcla</td>' : `<td class="n"><b>${x.costo != null ? fPesos(x.costo) : '–'}</b></td><td class="n">${x.pv ? fPesos(x.pv) : '<small class="warn-t">sin precio</small>'}</td><td class="n ${x.pv && x.costo != null && x.costo >= x.pv ? 'crit-t' : ''}">${x.pv && x.costo != null ? fPct((x.pv - x.costo) / x.pv) + `<br><small class="mut">${fPesos(x.pv - x.costo)} por unidad</small>` : '–'}</td><td class="n">${fPct(x.u / x.tot)}${x.u < x.tot ? '<br><small class="warn-t">hay sabores sin costo</small>' : ''}</td>`}</tr>`).join('')}</tbody></table></div>
    ${cu.out.filter((x) => x.tot).map((x) => `<details class="no-print-open"><summary class="lbl" style="cursor:pointer">${x.e.nombre}: cómo se arma (sabor por sabor)</summary><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Sabor</th><th class="n">% de las ventas</th><th class="n">Costo con envase</th><th class="n">Aporta al costo único</th></tr></thead><tbody>${x.det.map((d) => `<tr><td>${esc(d.nom)}${d.teor ? ' <small class="mut">(provisorio)</small>' : ''}${d.cu == null ? ' <small class="warn-t">(sin costo: no entra)</small>' : ''}</td><td class="n">${fNum(d.share * 100, 1)} %</td><td class="n">${d.cu != null ? fPesos(d.cu) : '–'}</td><td class="n">${d.cu != null && x.u ? fPesos((d.cu * d.n) / x.u) : '–'}</td></tr>`).join('')}</tbody><tfoot><tr><td>Costo único</td><td></td><td></td><td class="n"><b>${x.costo != null ? fPesos(x.costo) : '–'}</b></td></tr></tfoot></table></div></details>`).join('')}
    ${cu.mz.fuera.length ? `<p class="hint">No entran en la mezcla (fuera de producción o sin receta en la app): ${esc(cu.mz.fuera.join(', '))}.</p>` : ''}`;
}
/* ----- Precios de venta ----- */
V.precios = () => ({ titulo: 'Precios de venta', html: `
  <div class="card">${ENVASES.map((e) => { const p = precioVigente(e.id, hoy()); return `<div class="row-between"><span>${e.nombre}</span><span class="strong">${p ? fPesos(p.precio) + ` <small class="mut">desde ${fFecha(p.desde)}</small>` : '<span class="warn-t">sin precio</span>'}</span></div>`; }).join('')}</div>
  <form id="f-pr" class="form"><h2 class="sec">Nuevo precio</h2>
    <div class="two"><div><label for="pr-e">Envase</label><select id="pr-e">${ENVASES.map((e) => `<option value="${e.id}">${e.nombre}</option>`).join('')}</select></div>
    <div><label for="pr-d">Rige desde</label><input id="pr-d" type="date" value="${hoy()}" required></div></div>
    <label for="pr-p">Precio ($)</label><input id="pr-p" inputmode="decimal" required autocomplete="off" placeholder="ej.: 10000">
    <button class="btn primary wide" type="submit">Guardar precio</button></form>
  ${S.precios.length ? `<h2 class="sec">Historial de precios</h2><div class="list">${[...S.precios].filter((p) => !p.anulado).sort((a, b) => b.desde.localeCompare(a.desde)).map((p) => `<div class="li static"><span>${ENVASES.find((e) => e.id === p.envase).nombre}<small class="mut"> · desde ${fFecha(p.desde)}${p.origen ? ' · ' + esc(p.origen) : ''}</small></span><span class="qty">${fPesos(p.precio)}</span></div>`).join('')}</div>` : ''}`,
  after() {
    $('#f-pr').onsubmit = (e) => { e.preventDefault(); const precio = numIn($('#pr-p').value); if (!(precio > 0)) { toast('Anotá el precio', 'err'); return; }
      S.precios.push({ id: uid('pv'), envase: $('#pr-e').value, desde: $('#pr-d').value, precio, creado: new Date().toISOString() }); guardar(); toast('Precio guardado', 'ok'); render(); };
  } });

/* ----- Costos ----- */
V.costos = () => {
  const hs = S.helados.filter((h) => h.activa !== false);
  const C = ctxCosto(); const raros = preciosRaros();
  const sinPrecio = S.mps.filter((m) => m.controlStock && !ultimoPrecio(m.id) && !Object.values(ENV_MP).some((e) => e.id === m.id)).map((m) => m.nombre);
  const filas = hs.map((h) => ({ h, c: Object.fromEntries(ENVASES.map((e) => [e.id, costoHoy(h, e.id, C)])) }));
  const cEnv = Object.fromEntries(ENVASES.map((e) => [e.id, precioUnitUltimo(ENV_MP[e.id].id)]));
  const faltaEnv = ENVASES.filter((e) => cEnv[e.id] == null);
  /* Reporte para ver o imprimir (pedido del usuario 18/12/2026): "Guardar PDF" en hoja horizontal, con encabezado y fecha. */
  const cu = costoUnicoEnvase(C);
  const enUso = filas.flatMap(({ h, c }) => ENVASES.filter((e) => c[e.id].metodo).map((e) => ({ h, e, c: c[e.id] })));
  const sinCalc = enUso.filter((x) => x.c.total == null); const pierde = enUso.filter((x) => x.c.total != null && !margenOk(x.h.id, x.e.id) && precioVigente(x.e.id, hoy())?.precio < x.c.total);
  return { titulo: 'Costos y márgenes', after() { $('#co-pdf').onclick = () => imprimirHorizontal(`Fatto in Casa - Costos y margenes ${fFecha(hoy())}`); const cm = $('#cu-m'); if (cm) cm.onchange = () => { S.config.mezclaCU = cm.value; guardar(); render(); }; }, html: `
    <button class="btn primary wide no-print" id="co-pdf">Guardar PDF (reporte de costos y márgenes)</button>
    <header class="inf-top solo-print"><img src="icon-192.png" alt="" onerror="this.remove()"><div><p class="inf-marca">Fatto in Casa · Chascomús</p><h2 class="inf-tit">Costos y márgenes</h2><p class="inf-per">Al ${fFecha(hoy())} · precios de venta: ${ENVASES.map((e) => { const pv = precioVigente(e.id, hoy()); return e.col + ' ' + (pv ? fPesos(pv.precio) : 'sin precio'); }).join(' · ')}</p></div></header>
    ${pierde.length ? `<p class="note crit"><b>Se vende por debajo del costo:</b> ${pierde.map((x) => `${esc(x.h.nombre)} en ${esc(x.e.nombre)} (cuesta ${fPesos(x.c.total)}, precio ${fPesos(precioVigente(x.e.id, hoy()).precio)})`).join('; ')}.</p>` : ''}
    ${sinCalc.length ? `<p class="note warn"><b>No se puede calcular:</b> ${[...new Set(sinCalc.map((x) => x.h.nombre))].map((n) => `${esc(n)} (falta el precio de ${esc([...new Set(sinCalc.filter((x) => x.h.nombre === n).flatMap((x) => x.c.faltan))].join(', '))})`).join('; ')}. Se completa al cargar la compra con precio.</p>` : ''}
    ${C.avisos.length || raros.length || C.raras.some((x) => !x.cau) ? `<div class="note warn"><b>Datos para revisar</b>${(() => { const n = C.raras.filter((x) => !x.cau).length; return n ? `<p style="margin:6px 0 0">${n} ${n === 1 ? 'merma fuera de lo común sin causa anotada: no entra' : 'mermas fuera de lo común sin causa anotada: no entran'} en el costo normal. <button type="button" class="linkbtn no-print" data-go="mermas">Ver en Mermas</button></p>` : ''; })()}${C.avisos.map((x) => `<p style="margin:6px 0 0">${esc(x.txt)} <button type="button" class="linkbtn no-print" data-go="prod-ver" data-id="${x.prod}">Ver la producción</button></p>`).join('')}${raros.map((x) => `<p style="margin:6px 0 0">${esc(x.txt)} <button type="button" class="linkbtn no-print" data-go="mp-edit" data-id="${x.mp}">Ver el insumo</button></p>`).join('')}</div>` : ''}
    <button class="btn ghost wide no-print" data-go="subas">Subas de precio y ganancia por sabor</button>
    ${htmlCostoUnico(cu)}
    <h2 class="sec">Costo por sabor</h2>
    <p class="hint">Costo de cada presentación <b>con su envase</b>, a precio de hoy: la base que lleva según el peso real, más la merma normal${C.merma != null ? ` (${fNum(C.merma * 100, 1)} %, de ${C.nBases} bases cerradas${C.raras.some((x) => !x.normal) ? `; con las fuera de lo común sería ${fNum(C.mermaTotal * 100, 1)} %` : ''})` : ''}, más los agregados que cargás de verdad, más el envase. Cambia con cada compra y cada pesada. No incluye energía, mano de obra ni gastos fijos.</p>
    <div class="card"><p class="lbl" style="margin-top:0">Precio de compra de los envases vacíos</p>${ENVASES.map((e) => `<div class="row-between"><span>${e.nombre}</span><span class="strong">${cEnv[e.id] != null ? fPesos(cEnv[e.id]) + ' c/u' : '<span class="warn-t">falta cargar la compra con precio</span>'}</span></div>`).join('')}</div>
    ${filas.length ? `<div class="tbl-wrap"><table class="tbl tbl-costos"><thead><tr><th>Sabor</th>${ENVASES.map((e) => `<th class="n">${e.col} con envase</th>`).join('')}</tr></thead><tbody>
    ${filas.map(({ h, c }) => `<tr><td>${esc(h.nombre)}</td>${ENVASES.map((e) => { const x = c[e.id];
      if (!x.metodo) return `<td class="n mut">—${x.motivo && x.motivo !== 'no se hace' ? `<br><small class="warn-t">${esc(x.motivo)}</small>` : ''}</td>`;
      if (x.total == null) return `<td class="n"><small class="warn-t">falta precio: ${esc(x.faltan.join(', '))}</small></td>`;
      const pv = precioVigente(e.id, hoy()); const est = x.metodo === 'formula' ? '<small class="warn-t">provisorio: sin pesadas</small>' : `<small class="${x.n < MIN_ACEPT ? 'warn-t' : 'mut'}">${fNum(x.peso)} g · ${x.n} ${x.n === 1 ? 'pesado' : 'pesados'}</small>`;
      return `<td class="n">${fPesos(x.total)}${pv ? `<br><small class="${pv.precio > x.total ? 'mut' : 'crit-t'}">margen ${fPct((pv.precio - x.total) / pv.precio)}</small>` : '<br>'}${est}</td>`; }).join('')}</tr>`).join('')}
    </tbody></table></div><p class="foot">En amarillo: menos de ${MIN_ACEPT} envases pesados, o ninguno (se usa la fórmula y su rinde). — = ese sabor no se hace en ese envase. Margen = (precio − costo) / precio.</p>
    <details class="no-print-open"><summary class="lbl" style="cursor:pointer">Cómo se arma y cuánto costó de verdad</summary><p class="hint">"Costó al fabricar" usa el precio de cada compra que se gastó y la merma de cada base cerrada. Si se aleja mucho del costo de hoy, cambió un precio, hubo más merma o hay algo mal cargado.</p>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Sabor y envase</th><th class="n">Base con merma</th><th class="n">Agregados</th><th class="n">Envase</th><th class="n">Costo de hoy</th><th class="n">Costó al fabricar</th></tr></thead><tbody>${enUso.filter((x) => x.c.total != null).map(({ h, e, c }) => { const ck = costoKgSabor(h.id, hoy()); const re = ck?.real && c.metodo === 'peso' ? (ck.porKg * c.peso) / 1000 + c.envase : null;
      return `<tr><td>${esc(h.nombre)} · ${esc(e.nombre)}${c.aviso ? `<br><small class="warn-t">${esc(c.aviso)}</small>` : ''}</td><td class="n">${fPesos(c.base)}</td><td class="n">${fPesos(c.extras)}</td><td class="n">${fPesos(c.envase)}</td><td class="n"><b>${fPesos(c.total)}</b></td><td class="n">${re != null ? fPesos(re) : '–'}</td></tr>`; }).join('')}</tbody></table></div></details>` : '<div class="empty"><p>Cargá los sabores en Helados terminados para ver su costo.</p></div>'}
    ${faltaEnv.length ? `<p class="note warn"><b>Sin precio de envase:</b> ${esc(faltaEnv.map((e) => e.nombre).join(', '))}. Hasta que cargues una compra de envases con precio, no se puede calcular esa columna.</p>` : ''}
    ${sinPrecio.length ? `<p class="note warn"><b>Sin precio todavía:</b> ${esc(sinPrecio.join(', '))}. Se completa al registrar la primera compra de cada una.</p>` : ''}` };
};

/* ===== Subas de precio y ganancia (v166, aprobado por el usuario 31/12/2026) =====
   Suba = el precio que usa la app hoy contra el de la compra anterior del mismo insumo. El efecto se mide con el mismo costo de Costos y márgenes,
   cambiando solo ese precio. Ganancia = (precio − costo − gastos fijos por unidad) ÷ precio, contra la ganancia buscada del precio ideal.
   No cambia precios ni compras: solo avisa. "Ya lo vi" queda en S.config.subasVistas y los sabores que se dejan así en S.config.margenOk. */
const SUBA_MIN = 0.02;
const margenOk = (hid, env) => !!S.config?.margenOk?.[hid + '|' + env];
function subasPrecio() {
  const usa = new Set(ENVASES.map((e) => ENV_MP[e.id].id)); for (const h of S.helados.filter((x) => x.activa !== false)) for (const i of [...(baseActiva(h.base)?.ingredientes || []), ...(h.extras || [])]) { const f = FRUTAS.find((x) => x.jugo.id === i.mp); usa.add(f ? f.fruta.id : Object.values(HUEVOS).some((t) => t.mp === i.mp) ? HUEVOS_ID : i.mp); }
  const out = [];
  for (const id of usa) { const m = mpPor(id), u = ultimoPrecio(id); if (!m || !u || !(u.porKg > 0)) continue;
    const cs = S.compras.filter((c) => c.mp === id && !c.anulada && (c.precio > 0 || esGratis(c)) && c.cantidad > 0 && c.id !== u.compra).sort((a, b) => (b.fecha + b.creado).localeCompare(a.fecha + a.creado)); if (!cs[0]) continue;
    const ant = (cs[0].precio / cs[0].cantidad) * 1000, pct = ant > 0 ? u.porKg / ant - 1 : null; if (pct != null && pct < SUBA_MIN) continue;
    const key = u.compra || 'ref-' + u.fecha + '-' + u.porKg; out.push({ m, u, ant, antFecha: cs[0].fecha, pct, key, vista: S.config?.subasVistas?.[id] === key }); }
  return out.sort((a, b) => b.u.fecha.localeCompare(a.u.fecha) || (b.pct ?? 9) - (a.pct ?? 9));
}
/* Ganancia de cada sabor y envase con los precios de hoy, y el precio que daría la ganancia buscada (redondeado a $ 100 para arriba, como el precio ideal). */
function gananciaSabores(C = ctxCosto()) {
  const g = gananciaObj() / 100, fKg = fijoPorKg(), out = [];
  for (const h of S.helados.filter((x) => x.activa !== false)) for (const e of ENVASES) { const x = costoHoy(h, e.id, C), pv = precioVigente(e.id, hoy())?.precio; if (x.total == null || !(pv > 0)) continue;
    const fijo = fKg != null ? (fKg * pesoEnvase(h, e.id).g) / 1000 : 0, gan = (pv - x.total - fijo) / pv; out.push({ h, e, pv, costo: x.total, fijo, gan, baja: gan < g - 1e-9, ok: margenOk(h.id, e.id), sug: Math.ceil((x.total + fijo) / (1 - g) / 100) * 100, prov: x.metodo === 'formula' }); }
  return out.sort((a, b) => a.gan - b.gan);
}
/* Cuánto sube cada sabor por esta suba: el costo de hoy menos el mismo costo con el precio anterior de ese insumo. */
function efectoSuba(s, C, G) {
  let D; try { PRECIO_SIM = { [s.m.id]: s.ant }; const C0 = { ...C, real: {} }; D = G.map((x) => ({ x, d: x.costo - (costoHoy(x.h, x.e.id, C0).total ?? x.costo) })); } finally { PRECIO_SIM = null; }
  return D.filter((y) => y.d > 0.005).map((y) => ({ ...y, cruzo: y.x.baja && !y.x.ok && y.x.gan + y.d / y.x.pv >= gananciaObj() / 100 - 1e-9 })).sort((a, b) => b.d - a.d);
}
function avisoSubas() {
  const d0 = isoMas(hoy(), -60), ns = subasPrecio().filter((s) => !s.vista && s.u.fecha >= d0); if (!ns.length) return '';
  const C = ctxCosto(), G = gananciaSabores(C); const caen = new Set(ns.flatMap((s) => efectoSuba(s, C, G)).filter((y) => y.x.baja && !y.x.ok).map((y) => y.x.h.id)).size;
  return `<button class="aviso" data-go="subas"><b>${ns.length === 1 ? 'Subió ' + esc(ns[0].m.nombre) : `Subieron ${ns.length} insumos`}.</b> ${caen ? `${caen} ${caen === 1 ? 'sabor queda' : 'sabores quedan'} con poca ganancia.` : 'Ningún sabor quedó con poca ganancia.'} Tocá para ver.</button>`;
}
V.subas = () => {
  const C = ctxCosto(), G = gananciaSabores(C), ss = subasPrecio(), nv = ss.filter((s) => !s.vista), vi = ss.filter((s) => s.vista); const F = fijosMes();
  const bajos = G.filter((x) => x.baja && !x.ok), oks = G.filter((x) => x.ok); const uP = (m, pk) => fPesos(m.unidad === 'g' || m.unidad === 'ml' ? pk : pk / 1000);
  const gan = (x) => `<span class="${x.baja && !x.ok ? 'crit-t' : ''}">${fNum(x.gan * 100, 1)} %</span>`;
  const ideal = datosResultados(rangoRep('mes', hoy())).tablas.find((t) => t.nombre === 'Precio ideal')?.filas || [];
  const tarjeta = (s) => { const ef = efectoSuba(s, C, G), cr = ef.filter((y) => y.cruzo); const tb = (xs) => `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Sabor y envase</th><th class="n">Cuesta más</th><th class="n">Ganancia hoy</th></tr></thead><tbody>${xs.map((y) => `<tr><td>${esc(y.x.h.nombre)} · ${esc(y.x.e.nombre)}</td><td class="n">${fPesos(y.d)}</td><td class="n">${gan(y.x)}</td></tr>`).join('')}</tbody></table></div>`;
    return `<div class="card"><div class="row-between"><b>${esc(s.m.nombre)}</b><b class="warn-t" style="white-space:nowrap">${s.pct == null ? 'antes gratis' : '+' + fNum(s.pct * 100, 1) + ' %'}</b></div>
      <p class="mut" style="margin:4px 0 8px">De ${uP(s.m, s.ant)} (${fFecha(s.antFecha)}) a ${uP(s.m, s.u.porKg)} por ${uRef(s.m)} (${fFecha(s.u.fecha)}${s.u.ref ? ', referencia' : ''})</p>
      ${!ef.length ? '<p class="hint" style="margin:0">No cambia el costo de ningún sabor con costo calculado.</p>' : `<p style="margin:0 0 6px">${cr.length ? `<b class="crit-t">Por esta suba quedaron con poca ganancia:</b> ${esc(cr.map((y) => y.x.h.nombre + ' (' + y.x.e.corto.toLowerCase() + ')').join(', '))}.` : 'Ningún sabor pasó a tener poca ganancia por esta suba.'}</p>${tb(ef.slice(0, 3))}${ef.length > 3 ? `<details class="no-print-open"><summary class="lbl" style="cursor:pointer">Ver los otros ${ef.length - 3}</summary>${tb(ef.slice(3))}</details>` : ''}`}
      ${s.vista ? '' : `<button type="button" class="chip no-print sb-ok" data-id="${s.m.id}">Ya lo vi</button>`}</div>`; };
  return { titulo: 'Subas de precio y ganancia', html: `
    <button class="btn primary wide no-print" id="sb-pdf">Guardar PDF (hoja horizontal)</button>
    <header class="inf-top solo-print"><img src="icon-192.png" alt="" onerror="this.remove()"><div><p class="inf-marca">Fatto in Casa · Chascomús</p><h2 class="inf-tit">Subas de precio y ganancia</h2><p class="inf-per">Al ${fFecha(hoy())} · ganancia buscada ${fNum(gananciaObj(), gananciaObj() % 1 ? 1 : 0)} %</p></div></header>
    ${F.faltan.length ? `<div class="note warn"><b>La ganancia real es menor que la que ves:</b> faltan gastos fijos (${esc(F.faltan.join(', ').toLowerCase())}). <button type="button" class="linkbtn no-print" data-go="gastos">Cargarlos</button></div>` : ''}
    <h2 class="sec">Sabores con poca ganancia</h2>
    <div class="form no-print"><label for="sb-g">Avisar cuando la ganancia sea menor que (%)</label><input id="sb-g" inputmode="decimal" autocomplete="off" value="${String(gananciaObj()).replace('.', ',')}"></div>
    <p class="hint">Es la misma ganancia buscada del precio ideal. Ganancia = precio − costo${F.total > 0 ? ' − gastos fijos' : ''}, sobre el precio.</p>
    ${bajos.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Sabor y envase</th><th class="n">Ganancia</th><th class="n">Le corres-<br>pondería</th></tr></thead><tbody>${bajos.map((x) => `<tr><td>${esc(x.h.nombre)} · ${esc(x.e.nombre)}${x.prov ? ' <small class="warn-t">(provisorio)</small>' : ''}<br><button type="button" class="linkbtn no-print sb-dejar" data-k="${x.h.id}|${x.e.id}">Dejarlo así</button></td><td class="n">${gan(x)}<br><small class="mut">${fPesos(x.pv - x.costo - x.fijo)}</small></td><td class="n"><b>${fPesos(x.sug)}</b><br><small class="mut">hoy ${fPesos(x.pv)}</small></td></tr>`).join('')}</tbody></table></div>` : `<p style="margin:0 0 8px">✓ Ningún sabor está por debajo del ${fNum(gananciaObj(), gananciaObj() % 1 ? 1 : 0)} %.</p>`}
    ${oks.length ? `<p class="hint">Los dejás así a propósito: ${oks.map((x) => `${esc(x.h.nombre)} · ${esc(x.e.nombre)} (${fNum(x.gan * 100, 1)} %) <button type="button" class="linkbtn no-print sb-volver" data-k="${x.h.id}|${x.e.id}">Volver a avisar</button>`).join(', ')}.</p>` : ''}
    <h2 class="sec">Subas nuevas</h2>
    ${nv.length ? nv.map(tarjeta).join('') + (nv.length > 1 ? '<button type="button" class="btn ghost wide no-print" id="sb-todas">Ya las vi todas</button>' : '') : '<p class="hint">No hay subas sin ver.</p>'}
    ${ideal.length ? `<h2 class="sec">Un solo precio por envase</h2><p class="hint">Como vendés todos los sabores al mismo precio, este es el que daría la ganancia buscada con tu mezcla de ventas. Es el precio ideal de la Hoja de resultados. Si vendés más caro, no hace falta bajar: es el mínimo para llegar a esa ganancia.</p><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Envase</th><th class="n">Precio ideal</th><th class="n">Hoy</th></tr></thead><tbody>${ideal.map((x) => `<tr><td>${esc(x[0])}</td><td class="n"><b>${x[3] !== '' ? fPesos(x[3]) : '–'}</b></td><td class="n">${x[4] !== '' ? fPesos(x[4]) : '–'}${x[5] !== '' ? `<br><small class="mut">ganancia ${fNum(x[5], 1)} %</small>` : ''}</td></tr>`).join('')}</tbody></table></div>` : ''}
    ${G.length ? `<details class="no-print-open"><summary class="lbl" style="cursor:pointer">Ganancia de todos los sabores</summary><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Sabor y envase</th><th class="n">Ganancia</th><th class="n">Costo${F.total > 0 ? ' con fijos' : ''}</th></tr></thead><tbody>${G.map((x) => `<tr><td>${esc(x.h.nombre)} · ${esc(x.e.nombre)}</td><td class="n">${gan(x)}</td><td class="n">${fPesos(x.costo + x.fijo)}</td></tr>`).join('')}</tbody></table></div></details>` : ''}
    ${vi.length ? `<details class="no-print"><summary class="lbl" style="cursor:pointer">Subas ya vistas (${vi.length})</summary>${vi.map(tarjeta).join('')}</details>` : ''}`,
    after() {
      $('#sb-pdf').onclick = () => imprimirHorizontal(`Fatto in Casa - Subas y ganancia ${fFecha(hoy())}`);
      const ver = (xs) => { S.config.subasVistas = { ...(S.config.subasVistas || {}), ...Object.fromEntries(xs.map((s) => [s.m.id, s.key])) }; guardar(); render(); };
      document.querySelectorAll('.sb-ok').forEach((b) => (b.onclick = () => ver(nv.filter((s) => s.m.id === b.dataset.id)))); const t = $('#sb-todas'); if (t) t.onclick = () => ver(nv);
      const marca = (k, v) => { S.config.margenOk = { ...(S.config.margenOk || {}), [k]: v }; guardar(); render(); };
      document.querySelectorAll('.sb-dejar').forEach((b) => (b.onclick = () => marca(b.dataset.k, true))); document.querySelectorAll('.sb-volver').forEach((b) => (b.onclick = () => marca(b.dataset.k, false)));
      $('#sb-g').onchange = (e) => { const v = numIn(e.target.value); if (e.target.value.trim() === '' || !(v >= 0 && v < 90)) { toast('Poné un porcentaje entre 0 y 89', 'err'); render(); return; } S.config.gananciaObj = v; guardar(); toast('Ganancia buscada guardada', 'ok'); render(); };
    } };
};
/* ----- Historial de ventas importado ----- */
const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const KG_ENV = { pote: 0.5, balde: 3, potecito: 0.18 };
V['hist-ventas'] = (st) => {
  if (!HIST) return { titulo: 'Historial de ventas', html: `
    <div class="card"><p>Importá el archivo <b>historial-ventas.json</b> (sale del consolidado de tus planillas 2021-2026). Queda guardado solo en este dispositivo y en tus copias.</p>
    <div class="form"><label for="hv-f">Archivo</label><input type="file" id="hv-f" accept=".json,application/json"></div></div>`,
    after() { $('#hv-f').onchange = (e) => importarHist(e.target.files[0]); } };
  const env = st.env || 'pote', sabor = st.sabor || '';
  const sabores = [...new Set(HIST.filas.map((f) => f[2]))].sort((a, b) => a.localeCompare(b));
  const fs = HIST.filas.filter((f) => (env === 'todos' || f[1] === env) && (!sabor || f[2] === sabor));
  const anios = [...new Set(HIST.filas.map((f) => f[3].slice(0, 4)))].sort();
  const tabla = {}; // mes -> anio -> kg
  for (const f of fs) { const m = +f[3].slice(5, 7) - 1, a = f[3].slice(0, 4); tabla[m] = tabla[m] || {}; tabla[m][a] = (tabla[m][a] || 0) + f[6] * KG_ENV[f[1]]; }
  const totA = Object.fromEntries(anios.map((a) => [a, Object.values(tabla).reduce((s, r) => s + (r[a] || 0), 0)]));
  // promedio semanal (unidades) por sabor en las últimas 52 semanas con datos, sin semanas excluidas
  const ultSem = HIST.filas.reduce((m, f) => (f[3] > m ? f[3] : m), '');
  const desde = new Date(ultSem + 'T12:00:00'); desde.setDate(desde.getDate() - 364); const dIso = desde.toISOString().slice(0, 10);
  const prom = {};
  for (const f of HIST.filas) { if (f[3] < dIso || (env !== 'todos' && f[1] !== env) || f[7] === 'cerrado' || f[7] === 'poco') continue; const p = (prom[f[2]] = prom[f[2]] || { u: 0, sem: new Set() }); p.u += f[6]; p.sem.add(f[3]); }
  const ranking = Object.entries(prom).map(([s, p]) => ({ s, avg: p.u / Math.max(1, p.sem.size), sem: p.sem.size })).sort((a, b) => b.avg - a.avg);
  return { titulo: 'Historial de ventas', html: `
    <div class="two"><div class="form"><label for="hv-e">Envase</label><select id="hv-e"><option value="todos" ${env === 'todos' ? 'selected' : ''}>Todos (kg)</option>${ENVASES.map((e) => `<option value="${e.id}" ${env === e.id ? 'selected' : ''}>${e.nombre}</option>`).join('')}</select></div>
    <div class="form"><label for="hv-s">Sabor</label><select id="hv-s"><option value="">Todos</option>${sabores.map((s) => `<option ${s === sabor ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></div></div>
    <p class="hint">Kilos vendidos por mes (nominal: pote ½ kg, balde 3 kg, potecito 180 g). Se compara por mes, no por temporada. Venta = stock del lunes + producción − stock del lunes siguiente.</p>
    <div class="tbl-wrap"><table class="tbl hist"><thead><tr><th>Mes</th>${anios.map((a) => `<th class="n">${a}</th>`).join('')}</tr></thead><tbody>
    ${MESES.map((mn, m) => `<tr><td>${mn}</td>${anios.map((a) => { const v = tabla[m]?.[a]; return `<td class="n">${v ? fNum(v, v % 1 ? 1 : 0) : '<span class="mut">·</span>'}</td>`; }).join('')}</tr>`).join('')}
    </tbody><tfoot><tr><td>Total</td>${anios.map((a) => `<td class="n">${fNum(totA[a])}</td>`).join('')}</tr></tfoot></table></div>
    <p class="foot">${esc(HIST.fuente || '')}. 2021 empieza en marzo; 2026 llega hasta la semana del ${fFecha(ultSem)}.</p>
    ${HIST.stockInicial && !S.stockInicialAplicado ? `<div class="note warn"><b>Stock inicial del ${fFecha(HIST.stockInicial.fecha)}</b>: ${HIST.stockInicial.filas.reduce((a, f) => a + f[2], 0)} envases en ${new Set(HIST.stockInicial.filas.map((f) => f[0])).size} sabores, según ${esc(HIST.stockInicial.origen)}.<br><button class="btn primary" id="hv-si" style="margin-top:8px">Revisar y usar como stock inicial</button></div>` : ''}
    <h2 class="sec">Promedio semanal, últimas 52 semanas</h2>
    <p class="hint">Unidades por semana${env === 'todos' ? ' (todos los envases)' : ' de ' + ENVASES.find((e) => e.id === env).nombre.toLowerCase()}. Sin contar semanas de local cerrado ni las del 13 y 20/11/2023.</p>
    <div class="list">${ranking.map((r) => `<div class="li static"><span>${esc(r.s)}</span><span class="qty">${fNum(r.avg, 1)}<small>${r.sem} semanas</small></span></div>`).join('') || '<div class="li static">Sin datos</div>'}</div>
    <details><summary>Reemplazar el historial</summary><div class="form"><label for="hv-f">Archivo</label><input type="file" id="hv-f" accept=".json,application/json"></div></details>`,
    after() {
      $('#hv-e').onchange = (e) => reemplazar('hist-ventas', { env: e.target.value, sabor });
      $('#hv-s').onchange = (e) => reemplazar('hist-ventas', { env, sabor: e.target.value });
      $('#hv-f').onchange = (e) => importarHist(e.target.files[0]);
      const si = $('#hv-si'); if (si) si.onclick = () => ir('stock-inicial');
    } };
};
function importarHist(f) {
  if (!f) return;
  const r = new FileReader();
  r.onload = async () => {
    let d; try { d = JSON.parse(r.result); } catch (e) { toast('El archivo no es válido', 'err'); return; }
    if (!d || !Array.isArray(d.filas)) { toast('No es un archivo de historial de esta app', 'err'); return; }
    HIST = { fuente: d.fuente, version: d.version, filas: d.filas, stockInicial: d.stockInicial || null, importado: new Date().toISOString() };
    await guardarHist();
    let nuevos = 0;
    for (const p of d.precios || []) if (!S.precios.some((x) => x.envase === p.envase && x.desde === p.desde)) { S.precios.push({ id: uid('pv'), ...p, origen: 'planillas', creado: new Date().toISOString() }); nuevos++; }
    guardar(); toast(`Historial importado: ${fNum(d.filas.length)} registros${nuevos ? ', ' + nuevos + ' precios' : ''}`, 'ok'); render();
  };
  r.readAsText(f);
}


/* ----- Stock inicial al 1/12 (carga masiva; se puede completar en varias veces) ----- */
const FECHA_INI = '2026-12-01';
const esEnvMP = (id) => Object.values(ENV_MP).some((e) => e.id === id);
const lotesIni = () => S.compras.filter((c) => c.inicial && !c.anulada);
const uIn = (m) => (m.unidad === 'g' ? 'kg' : m.unidad === 'ml' ? 'litros' : 'unid.');
const aBase = (m, v) => (m.unidad === 'g' || m.unidad === 'ml' ? v * 1000 : v);
const deBase = (m, v) => (m.unidad === 'g' || m.unidad === 'ml' ? v / 1000 : v);
V['stock-1dic'] = (st) => {
  const tab = st.tab || 'mp', solo = st.solo || '';
  const lotes = lotesIni(); const loteDe = (id) => lotes.find((c) => c.mp === id);
  const fecha = lotes[0]?.fecha || FECHA_INI;
  const nCant = lotes.length, nSinP = lotes.filter((c) => c.cantidad > 0 && !(c.precio > 0) && !esGratis(c)).length;
  const seg = `<div class="seg" role="tablist"><button role="tab" aria-selected="${tab === 'mp'}" data-tab-set="mp">Materias primas</button><button role="tab" aria-selected="${tab === 'env'}" data-tab-set="env">Envases</button><button role="tab" aria-selected="${tab === 'ref'}" data-tab-set="ref">Precios sin stock</button></div>`;
  let body;
  if (tab === 'ref') {
    const ms = S.mps.filter((m) => m.controlStock !== false && !PREPARADOS.includes(m.id) && !(loteDe(m.id)?.cantidad > 0)).sort((a, b) => a.nombre.localeCompare(b.nombre));
    body = `<p class="hint">Para lo que hoy no tenés en stock (por ejemplo, fruta fresca): el último precio que pagaste, <b>por kilo, litro o unidad</b>. Se usa para costear las bases hasta que cargues una compra nueva.</p>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Insumo</th><th class="n">$ por</th></tr></thead><tbody>
      ${ms.map((m) => { const r = m.precioRef?.porKg; const rC = m.precioRef && m.precioRef.porKg != null; const p = ultimoPrecio(m.id); return `<tr><td>${esc(m.nombre)}<br><small class="mut">${p && !p.ref ? 'última compra ' + fFecha(p.fecha) + ': ' + fPesos(m.unidad === 'unidad' ? p.porKg / 1000 : p.porKg) : r ? 'referencia del ' + fFecha(m.precioRef.fecha) : 'sin precio'}</small></td><td class="n"><input class="cnt si-r" data-mp="${m.id}" inputmode="decimal" value="${rC ? (m.unidad === 'unidad' ? r / 1000 : r) : ''}" aria-label="${esc(m.nombre)} precio por ${uRef(m)}"><br><small class="mut">${uRef(m)}</small></td></tr>`; }).join('')}
      </tbody></table></div>`;
  } else {
    let ms = S.mps.filter((m) => m.controlStock !== false && (tab === 'env' ? esEnvMP(m.id) : !esEnvMP(m.id) && !PREPARADOS.includes(m.id))).sort((a, b) => a.nombre.localeCompare(b.nombre));
    if (solo === 'sinp') ms = ms.filter((m) => { const l = loteDe(m.id); return l && l.cantidad > 0 && !(l.precio > 0) && !esGratis(l); });
    body = `<div class="chips" role="group" aria-label="Mostrar"><button type="button" class="chip" aria-pressed="${!solo}" data-solo="">Todas</button><button type="button" class="chip" aria-pressed="${solo === 'sinp'}" data-solo="sinp">Cargadas sin precio (${nSinP})</button></div>
      <p class="hint">Cantidad que tenías al empezar el día, antes de las compras y producciones de ese día. El precio es lo que pagaste por esa cantidad (total); si no lo sabés, dejalo vacío y completalo después.</p>
      ${ms.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Insumo</th><th class="n">Cantidad</th><th class="n">Precio total $</th></tr></thead><tbody>
      ${ms.map((m) => { const l = loteDe(m.id); return `<tr><td>${esc(m.nombre)}<br><small class="mut">${uIn(m)}${l && l.cantidad > 0 && !(l.precio > 0) && !esGratis(l) ? ' · <span class="warn-t">sin precio</span>' : esGratis(l) ? ' · muestra gratis' : ''}</small></td><td class="n"><input class="cnt si-c" data-mp="${m.id}" inputmode="decimal" value="${l ? fNum(deBase(m, l.cantidad), deBase(m, l.cantidad) % 1 ? 3 : 0).replace(/(,\d*?)0+$/, '$1').replace(/,$/, '') : ''}" aria-label="${esc(m.nombre)} cantidad en ${uIn(m)}"></td><td class="n"><input class="cnt si-p" data-mp="${m.id}" inputmode="decimal" value="${l?.precio > 0 || (l && l.precioCargado) ? l.precio || 0 : ''}" aria-label="${esc(m.nombre)} precio total"></td></tr>`; }).join('')}
      </tbody></table></div>` : '<p class="hint">No hay nada para mostrar con este filtro.</p>'}`;
  }
  return { titulo: 'Stock inicial', html: `${seg}
    <form id="f-s1" class="form">
      <label for="s1-f">Fecha del stock inicial</label><input id="s1-f" type="date" value="${fecha}" required>
      ${body}
      <button class="btn primary wide" type="submit">Guardar</button>
      <p class="hint">El helado terminado no se carga acá: ya está en Stock → Terminado.</p>
      <p class="foot">${nCant} insumos cargados${nSinP ? `, <b>${nSinP} sin precio</b>` : ''}. Podés guardar de a partes y volver cuando quieras: lo que cargues de nuevo reemplaza lo anterior, no se suma.</p>
    </form>`,
    after() {
      document.querySelectorAll('[data-solo]').forEach((b) => (b.onclick = () => reemplazar('stock-1dic', { tab, solo: b.dataset.solo })));
      $('#f-s1').onsubmit = (e) => {
        e.preventDefault();
        const f = $('#s1-f').value || FECHA_INI; let n = 0; const avisos = [];
        const usado = consumosPorCompra();
        lotesIni().forEach((c) => { if (c.fecha !== f) { c.fecha = f; n++; } });
        for (const i of document.querySelectorAll('.si-c')) {
          const m = mpPor(i.dataset.mp); const pi = document.querySelector(`.si-p[data-mp="${m.id}"]`);
          const tc = i.value.trim(), tp = pi.value.trim(); const l = loteDe(m.id);
          if (!tc && !l) { if (tp) avisos.push(`${m.nombre}: falta la cantidad`); continue; }
          const cant = tc === '' ? l.cantidad : aBase(m, numIn(tc)); let precio = tp === '' ? 0 : numIn(tp);
          if (cant === 0 && precio > 0) { avisos.push(`${m.nombre}: con cantidad 0 el precio no se puede repartir; cargalo por kilo en la pestaña "Precios sin stock"`); precio = 0; }
          if (l) {
            if (cant < 0) continue;
            if (cant < (usado[l.id] || 0)) avisos.push(`${m.nombre}: ya se usó más de lo que cargaste; revisá`);
            const pc = tp !== ''; if (l.cantidad !== cant || (l.precio || 0) !== precio || !!l.precioCargado !== pc) { l.cantidad = cant; l.precio = precio; l.precioCargado = pc; l.editado = new Date().toISOString(); n++; }
          } else if (cant >= 0 && tc !== '') {
            S.compras.push({ id: uid('co'), mp: m.id, marca: '', cantidad: cant, precio, precioCargado: tp !== '', fecha: f, nota: 'Stock inicial', inicial: true, creado: new Date(f + 'T00:00:00').toISOString() }); n++;
            S.ajustes.forEach((a) => { if (a.tipo === 'mp' && a.ref === m.id && a.motivo === 'Stock inicial' && !a.anulada && !a.cierre) { a.anulada = true; a.nota = (a.nota ? a.nota + ' · ' : '') + 'reemplazado por la carga de stock inicial'; } });
          }
        }
        for (const i of document.querySelectorAll('.si-r')) {
          const m = mpPor(i.dataset.mp); const vacio = i.value.trim() === ''; const v = vacio ? 0 : numIn(i.value); const pk = m.unidad === 'unidad' ? v * 1000 : v;
          if (vacio) { if (m.precioRef) { m.precioRef = null; n++; } continue; }
          if (!m.precioRef || Math.abs(m.precioRef.porKg - pk) > 1e-6) { m.precioRef = { porKg: pk, fecha: hoy() }; n++; }
        }
        // Lo que ya se produjo sin lote (porque faltaba este stock) pasa a usar el lote inicial, así su costo sale de acá
        const us2 = consumosPorCompra();
        for (const pr of prodsValidas().slice().sort((x, y) => x.fecha.localeCompare(y.fecha))) for (const c of pr.consumos || []) {
          if (!(c.sinLote > 0)) continue; const l = lotesIni().find((x) => x.mp === c.mp); if (!l || pr.fecha < l.fecha) continue;
          const t = Math.min(c.sinLote, l.cantidad - (us2[l.id] || 0)); if (t <= 0) continue;
          c.lotes = [...(c.lotes || []), { compra: l.id, g: t }]; c.sinLote -= t; us2[l.id] = (us2[l.id] || 0) + t;
        }
        guardar();
        if (avisos.length) confirmar('Revisá', esc(avisos.join('. ')) + '. Lo demás se guardó.', 'Entendido', () => render());
        else { toast(n ? 'Stock inicial guardado' : 'No había cambios', 'ok'); render(); }
      };
    } };
};

/* ===================== Etapa 3: plan de producción y lista de compras ===================== */
const enTemporada = (h, lunes) => { const t = h.temporada; if (!t) return true; const m = +lunes.slice(5, 7); return t.desde <= t.hasta ? m >= t.desde && m <= t.hasta : m >= t.desde || m <= t.hasta; };
/* ---- Plan semanal (pedido del usuario 4/12/2026) ----
   Venta real de una semana (lunes a domingo), por sabor y envase: del historial hasta donde llega; después, de las ventas de la app
   (la venta del local se registra en el cierre del lunes y cuenta para la semana anterior). Semanas cerradas o poco confiables no cuentan. */
const HIST_MALAS = ['cerrado', 'poco', 'dossem'];
function ventaSemanaReal(L, fijada) { /* fijada: semana elegida a mano como referencia; cuenta aunque esté marcada (ej. "dossem") */
  const res = {}; const ultHist = HIST ? HIST.filas.reduce((a, f) => (f[3] > a ? f[3] : a), '') : '';
  if (HIST && L <= ultHist) {
    const fs = HIST.filas.filter((f) => f[3] === L); if (!fs.length) return null;
    const malos = new Set(fijada ? [] : fs.filter((f) => HIST_MALAS.includes(f[7])).map((f) => f[1]));
    const env = new Set(fs.map((f) => f[1]).filter((e) => !malos.has(e))); if (!env.size) return { cerrada: true };
    for (const f of fs) { if (!env.has(f[1]) || !(f[6] > 0)) continue; const h = heladoPorNombre(f[2]); if (!h) continue; const o = (res[h.id] = res[h.id] || {}); o[f[1]] = (o[f[1]] || 0) + f[6]; }
    return { res, env: [...env], fuente: 'historial' };
  }
  const fin = isoMas(L, 6);
  const hayCierre = (S.cierres || []).some((c) => !c.inicial && isoMas(c.fecha, -1) >= L && isoMas(c.fecha, -1) <= fin);
  if (!hayCierre) return null;
  for (const v of S.ventas || []) { const f = fechaVenta(v); if (f < L || f > fin || v.anulada) continue; const o = (res[v.helado] = res[v.helado] || {}); o[v.envase] = (o[v.envase] || 0) + v.cantidad; }
  return { res, env: ENVASES.map((e) => e.id), fuente: 'app' };
}
/* Promedio de las n semanas con datos más recientes antes de L (busca hasta 10 semanas atrás). */
function promSemanas(L, n) {
  const sem = []; for (let k = 1; k <= 10 && sem.length < n; k++) { const l = isoMas(L, -7 * k); const v = ventaSemanaReal(l); if (v && !v.cerrada) sem.push({ l, v }); }
  const res = {}, cnt = {};
  for (const { v } of sem) for (const e of v.env) cnt[e] = (cnt[e] || 0) + 1;
  for (const { v } of sem) for (const [hid, o] of Object.entries(v.res)) for (const [e, u] of Object.entries(o)) { const r = (res[hid] = res[hid] || {}); r[e] = (r[e] || 0) + u; }
  for (const o of Object.values(res)) for (const e in o) o[e] = o[e] / (cnt[e] || 1);
  return { res, semanas: sem.map((x) => x.l), cnt };
}
const PESOS_DEF = { p4: 40, ant: 30, anio: 30 };
const PESOS_FIESTAS = { p4: 12, ant: 8, anio: 0, sem: 80 }; /* 80 % año pasado: elegido por el usuario 20/12/2026 */
const pesosPlan = () => ({ ...PESOS_DEF, ...(S.config.pesosPlan || {}) });
/* Semana de referencia de la temporada anterior: normalmente la misma semana (L − 364 días). Se puede fijar otra a mano
   (S.config.refAnt[L] = lunes de referencia). Pedido del usuario 20/12/2026: para la semana del 21/12/2026 usar la del 15/12/2025,
   porque en 2025 Navidad y Año Nuevo se juntaron y no hubo un conteo normal. */
const REF_ANT_FIJA = { '2026-12-21': '2025-12-15', '2026-12-28': '2025-12-22' }; /* 20/12/2026: Año Nuevo = semana del 22/12/2025 entera (juntó Navidad y Año Nuevo) */
const refFijada = (L) => !!(S.config?.refAnt?.[L] || REF_ANT_FIJA[L]);
function refAnt(L) { return S.config?.refAnt?.[L] || REF_ANT_FIJA[L] || isoMas(L, -364); }
function ventaEstimada(L) {
  const p4 = promSemanas(L, 4), ant = promSemanas(L, 1);
  const La = refAnt(L); const anio = promSemanas(La, 4); const proxA = ventaSemanaReal(La, refFijada(L));
  /* Fiestas (pedido del usuario 20/12/2026: "tendría en cuenta la semana del año pasado, principalmente Navidad y Año Nuevo"):
     semanas que empiezan del 14/12 al 31/12 (y un lunes 1/1) suman la venta real de la semana equivalente del año pasado (refAnt) con peso propio. */
  const md = L.slice(5); const fiestas = md >= '12-14' || md === '01-01'; /* 28/12/2026, el usuario: desde el primer lunes del año vuelve la planificación habitual (antes iba hasta el 10/1) */
  const W = fiestas ? { ...PESOS_FIESTAS, ...(S.config.pesosFiestas || {}) } : { ...pesosPlan(), sem: 0 };
  const tot = (r, e) => Object.values(r).reduce((a, o) => a + (o[e] || 0), 0);
  const tend = proxA && !proxA.cerrada && anio.semanas.length && tot(anio.res, 'pote') > 0 ? tot(proxA.res, 'pote') / tot(anio.res, 'pote') : null;
  const usarT = !!S.config.planTendencia && tend;
  const sem = proxA && !proxA.cerrada ? { res: proxA.res, cnt: Object.fromEntries((proxA.env || []).map((e) => [e, 1])), semanas: [La] } : null;
  const comp = { p4: p4.semanas.length ? p4 : null, ant: ant.semanas.length ? ant : null, anio: anio.semanas.length ? anio : null, sem };
  const res = {}, det = {};
  const ids = new Set([...Object.keys(p4.res), ...Object.keys(ant.res), ...Object.keys(anio.res), ...Object.keys(sem?.res || {})]);
  for (const hid of ids) for (const e of ENVASES.map((x) => x.id)) {
    let sw = 0, sv = 0; const d = {};
    for (const k of ['p4', 'ant', 'anio', 'sem']) { const c = comp[k]; if (!c || !c.cnt[e] || !(W[k] > 0)) continue; const v = c.res[hid]?.[e] || 0; d[k] = v; sw += W[k]; sv += W[k] * v; }
    if (!sw) continue; let est = sv / sw; if (usarT) est *= tend;
    if (!(est > 0) && !Object.values(d).some((x) => x > 0)) continue;
    (res[hid] = res[hid] || {})[e] = est; (det[hid] = det[hid] || {})[e] = d;
  }
  return { res, det, comp, tend, usarT, fiestas, W, semanas: { p4: p4.semanas, ant: ant.semanas, anio: anio.semanas, proxA: proxA && !proxA.cerrada ? La : null }, anios: comp.anio ? 1 : 0 };
}
/* Propuesta de la semana: lo que se estima vender menos el stock (solo la semana actual descuenta stock). */
/* Stock al empezar una semana (v69, pedido del usuario 7/12/2026): la semana en curso usa el stock de hoy (el del cierre del lunes);
   las siguientes, el stock que se calcula que va a sobrar: stock − venta estimada de cada semana anterior (lo que se fabrica cubre justo lo que falta). */
/* Vueltas enteras (pedido del usuario 7/12/2026): lo mínimo que se fabrica es una vuelta = 3 potes, ½ balde o 10 potecitos.
   Por envase: vueltas = lo que falta ÷ unidades por vuelta, redondeado para arriba (potes de a 3, potecitos de a 10, baldes enteros = 2 vueltas).
   Unidades por vuelta: el rinde por tanda del sabor ÷ 3 si está cargado; si no, el estándar. */
/* Celda de la tabla de 4 semanas (pedido del usuario 7/12/2026): unidades a fabricar y, entre paréntesis, las vueltas. */
function celda4(h, x) {
  if (!x || !(x.vueltas > 0)) return '<span class="mut">0</span>';
  const u = (e) => Math.floor((x.venv?.[e] || 0) * porVuelta(h, e) + 1e-9);
  const par = [['pote', ''], ['balde', ' b.'], ['potecito', ' pc.']].filter(([e]) => x.venv?.[e] > 0).map(([e, suf]) => `${u(e)}${suf} <small class="mut">(${x.venv[e]})</small>`);
  return par.length ? par.join('<br>') : `${x.vueltas} v.`;
}
const POR_VUELTA = { pote: 3, balde: 0.5, potecito: 10 };
const porVuelta = (h, e) => (h?.rinde?.[e] > 0 ? h.rinde[e] / 3 : POR_VUELTA[e]);
function aVueltas(h, e, falta) {
  if (!(falta > 0)) return { v: 0, n: 0 };
  const pv = porVuelta(h, e);
  if (pv < 1) { const n = Math.ceil(falta - 1e-9); return { v: Math.ceil(n / pv - 1e-9), n }; } /* baldes enteros */
  const v = Math.ceil(falta / pv - 1e-9); return { v, n: Math.floor(v * pv + 1e-9) };
}
function stockProyectado(lunes) {
  const l0 = lunesDe(hoy()); if (lunes < l0) return null;
  const st = {}; for (const h of S.helados) for (const e of ENVASES) { const s = Math.max(0, stockHelado(h.id, e.id)); if (s) (st[h.id] = st[h.id] || {})[e.id] = s; }
  /* semana a semana: stock + lo que se fabrica (vueltas enteras, puede sobrar) − venta estimada */
  for (let l = l0, k = 0; l < lunes && k < 12; l = MAS(l, 7), k++) {
    const { res } = ventaEstimada(l);
    for (const h of S.helados.filter((x) => x.activa !== false && enTemporada(x, l))) for (const e of ENVASES) {
      const s0 = st[h.id]?.[e.id] || 0, su = Math.round(res[h.id]?.[e.id] || 0); const fab = aVueltas(h, e.id, Math.max(0, su - s0)).n;
      const s1 = Math.max(0, s0 + fab - su); if (s1) (st[h.id] = st[h.id] || {})[e.id] = s1; else if (st[h.id]) delete st[h.id][e.id];
    }
  }
  return st;
}
function propuestaSemana(lunes, conStock) {
  const ve = ventaEstimada(lunes); const STK = conStock ? stockProyectado(lunes) : null; const { res } = ve; const items = {};
  for (const h of S.helados.filter((x) => x.activa !== false && enTemporada(x, lunes))) {
    const est = res[h.id] || {}; const env = {}, sug = {}, stk = {}, vxe = {}; let vueltas = 0; const sinRinde = [];
    for (const e of ENVASES) {
      const su = Math.round(est[e.id] || 0); const sk = STK?.[h.id]?.[e.id] || 0;
      if (su) sug[e.id] = su; if (sk) stk[e.id] = sk;
      const falta = Math.max(0, su - sk); if (!falta) continue;
      const a = aVueltas(h, e.id, falta); env[e.id] = a.n; vxe[e.id] = a.v; vueltas += a.v; if (!(h.rinde?.[e.id] > 0)) sinRinde.push(e.nombre);
    }
    if (vueltas || Object.keys(sug).length) items[h.id] = { vueltas, env, vxe, est, sug, stk, det: ve.det[h.id] || {}, sinRinde };
  }
  return { items, anios: ve.anios, ve };
}
function planDe(lunes) { S.planes = S.planes || {}; return S.planes[lunes] || null; }
/* Vueltas que valen para una semana: lo confirmado o, si no, la propuesta. */
function vueltasSemana(lunes, conStock) {
  const pl = planDe(lunes); const pr = propuestaSemana(lunes, conStock);
  const out = {}; const ids = new Set([...Object.keys(pr.items), ...Object.keys(pl?.items || {})]);
  for (const id of ids) { const pi = pr.items[id]; const venv = Object.fromEntries(ENVASES.map((e) => [e.id, pl?.itemsEnv?.[id]?.[e.id] ?? (pl?.itemsEnv ? 0 : pi?.vxe?.[e.id] || 0)]));
    const v = pl?.itemsEnv ? Object.values(venv).reduce((a, x) => a + x, 0) : pl?.items?.[id] ?? pi?.vueltas ?? 0;
    out[id] = { vueltas: v, venv, prop: pi?.vueltas ?? 0, env: pi?.env || {}, vxe: pi?.vxe || {}, est: pi?.est || {}, sug: pi?.sug || {}, stk: pi?.stk || {}, det: pi?.det || {}, sinRinde: pi?.sinRinde || [] }; }
  return { out, confirmado: !!pl?.confirmado, anios: pr.anios, ve: pr.ve };
}
/* Necesidades de materias primas para un conjunto de {hid: vueltas} */
function necesidades(plan) {
  const need = {}; const add = (mp, cant, unidad) => { const m = mpPor(mp); if (!m || m.controlStock === false) return; const o = (need[mp] = need[mp] || { cant: 0, unidad: m.unidad }); o.cant += cant; };
  const lineasHuevo = {}; /* por base: cada una tiene su promedio de huevos usados */
  for (const [hid, x] of Object.entries(plan)) {
    const h = heladoPor(hid); const t = x.vueltas / 3; if (!h || !(t > 0)) continue;
    const b = baseActiva(h.base); if (b) for (const l of lineasBase(b, t)) { if (l.mp === HUEVOS.entero.mp || l.mp === HUEVOS.yema.mp) (lineasHuevo[b.id] = lineasHuevo[b.id] || []).push(l); else add(l.mp, l.g, l.unidad); }
    for (const e of h.extras || []) add(e.mp, r5(e.cant * t), mpPor(e.mp)?.unidad);
    const prop = x.prop > 0 ? x.vueltas / x.prop : null;
    if (x.venv && Object.values(x.venv).reduce((a, v) => a + v, 0) === x.vueltas) { for (const en of ENVASES) { const n = Math.floor((x.venv[en.id] || 0) * porVuelta(h, en.id) + 1e-9); if (n) add(ENV_MP[en.id].id, n, 'unidad'); } continue; }
    for (const en of ENVASES) { const n = prop ? Math.ceil((x.env[en.id] || 0) * prop) : h.rinde?.[en.id] > 0 && en.id === 'pote' ? Math.ceil(h.rinde.pote * t) : 0; if (n) add(ENV_MP[en.id].id, n, 'unidad'); }
  }
  if (mpPor(HUEVOS_ID)?.controlStock) for (const [bid, ls] of Object.entries(lineasHuevo)) { const hv = huevosDeLineas(ls, bid); if (hv.total) add(HUEVOS_ID, hv.total, 'unidad'); }
  return need;
}
/* Lista de compras: necesidades − stock. Jugos y banana se pasan a fruta entera con el rendimiento promedio. */
function listaCompras(need) {
  const filas = []; const fruta = {};
  for (const [mp, o] of Object.entries(need)) {
    const f = FRUTAS.find((x) => x.jugo.id === mp);
    const falta = Math.max(0, o.cant - Math.max(0, stockMP(mp)));
    if (f) { if (falta > 0) { const rd = rendFruta(f.id); if (rd) fruta[f.fruta.id] = (fruta[f.fruta.id] || 0) + falta / rd.r; else filas.push({ mp, need: o.cant, tiene: stockMP(mp), comprar: falta, nota: `todavía no hay ${f.pelado ? 'pelados' : 'exprimidos'} registrados: comprá la fruta según tu experiencia` }); } continue; }
    filas.push({ mp, need: o.cant, tiene: stockMP(mp), comprar: falta });
  }
  for (const [mp, g] of Object.entries(fruta)) { const ex = filas.find((x) => x.mp === mp); const fr = FRUTAS.find((x) => x.fruta.id === mp); const nota = `para ${fr.pelado ? 'pelar' : 'exprimir'} (rinde ${fPct(rendFruta(fr.id).r)})`; if (ex) { ex.need += g; ex.comprar = Math.max(0, ex.need - Math.max(0, ex.tiene)); ex.nota = nota; } else { const t = stockMP(mp); filas.push({ mp, need: g, tiene: t, comprar: Math.max(0, g - Math.max(0, t)), nota }); } }
  return filas.sort((a, b) => mpNombre(a.mp).localeCompare(mpNombre(b.mp)));
}
const MAS = (iso, d) => isoMas(iso, d);
V.plan = (st) => {
  const lunes = st.lunes || lunesDe(hoy()); const esEsta = lunes === lunesDe(hoy());
  const conSt = lunes >= lunesDe(hoy()); const { out, confirmado, ve } = vueltasSemana(lunes, conSt);
  const W = pesosPlan(); const sm = ve.semanas; const sw = W.p4 + W.ant + W.anio || 1; const pc = (k) => fNum((W[k] / sw) * 100, 0);
  const fS = (a) => (a.length ? a.map((l) => fFecha(l).replace(/\/\d{4}$/, '')).join(', ') : 'sin datos');
  const n1 = (x) => fNum(x || 0, x % 1 ? 1 : 0);
  /* Pestañas (pedido del usuario 7/12/2026): Semielaborados, Pote ½ kg, Potecito y Balde; sabores en el orden del freezer. */
  const tab = st.tab || 'semi'; const pos = posConteo();
  const hs = Object.keys(out).map(heladoPor).filter(Boolean).sort((a, b) => pos(a.id) - pos(b.id) || a.nombre.localeCompare(b.nombre));
  const tv = Object.values(out).reduce((a, x) => a + x.vueltas, 0);
  const env = ENVASES.find((e) => e.id === tab);
  const tvE = env ? Object.values(out).reduce((a, x) => a + (x.venv?.[env.id] || 0), 0) : 0;
  const tabs = `<div class="seg" role="tablist" style="margin-bottom:10px">${[['semi', 'Semielab.'], ['pote', 'Pote'], ['potecito', 'Potecito'], ['balde', 'Balde']].map(([k, t]) => `<button type="button" role="tab" aria-selected="${tab === k}" data-pt="${k}">${t}</button>`).join('')}</div>`;
  const fT = (v) => { const t = Math.floor(v / 3), r = v % 3; return (t ? t + (r ? ' ' : '') : '') + (r ? (r === 1 ? '⅓' : '⅔') : t ? '' : '0'); };
  const otros = S.helados.filter((h) => h.activa !== false && !(env && hs.some((x) => x.id === h.id && ((out[h.id].venv?.[env.id] || 0) || out[h.id].sug[env.id] || out[h.id].stk[env.id])))).sort((a, b) => pos(a.id) - pos(b.id) || a.nombre.localeCompare(b.nombre));
  return { titulo: 'Plan de producción', html: `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 8px"><button type="button" class="btn ghost" data-pl="${MAS(lunes, -7)}" aria-label="Semana anterior">‹</button><b>Semana del ${fFecha(lunes)}</b><button type="button" class="btn ghost" data-pl="${MAS(lunes, 7)}" aria-label="Semana siguiente">›</button></div>
    ${conSt ? `<button type="button" class="btn ghost wide" data-go="informe-plan" data-lunes="${lunesDe(hoy())}" style="margin:0 0 8px">PDF de producción (4 semanas)</button>` : ''}
    ${tabs}
    <p class="note ${confirmado ? 'ok' : 'warn'}">${confirmado ? '<b>Plan fijo</b> de esta semana (confirmado por vos).' : '<b>Plan provisorio</b>: es la estimación de la app. Corregilo y confirmalo.'}</p>
    ${tab === 'semi' ? (() => {
      const porBase = {}; for (const h of hs) { const x = out[h.id]; if (!(x.vueltas > 0)) continue; const k = h.base || '—'; const o = (porBase[k] = porBase[k] || { v: 0, sab: [] }); o.v += x.vueltas; o.sab.push(h.nombre + ' ' + x.vueltas); }
      const plan = Object.fromEntries(Object.entries(out).map(([id, x]) => [id, x]));
      const need = necesidades(plan); const jugos = FRUTAS.map((f) => ({ f, m: mpPor(f.jugo.id), n: need[f.jugo.id]?.cant || 0 })).filter((x) => x.m && x.n > 0);
      const abiertas = prodsValidas().filter(baseAbierta);
      return `<p class="hint">Lo que hay que preparar para los helados de la semana. Las vueltas se cargan en las pestañas de cada envase; acá se suman por base (1 tanda = 3 vueltas).</p>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Base</th><th class="n">Vueltas</th><th class="n">Tandas</th><th class="n">Kg</th></tr></thead><tbody>
      ${Object.entries(porBase).sort((a, b) => a[0].localeCompare(b[0])).map(([id, o]) => { const b = baseActiva(id); const ab = abiertas.filter((p) => p.base === id); const kg = b ? (b.rendimiento || b.suma || 0) * o.v / 3 : 0; return `<tr><td>${b ? esc(b.id + ' ' + b.nombre.replace(/^Base /, '')) : '<span class="warn-t">sin base asignada</span>'}<br><small class="mut">${esc(o.sab.join(' · '))}</small>${ab.length ? `<br><small class="ok-t">hay ${ab.length} ${ab.length === 1 ? 'tanda abierta' : 'tandas abiertas'} en stock</small>` : ''}</td><td class="n">${o.v}</td><td class="n">${fT(o.v)}</td><td class="n">${kg ? fNum(kg / 1000, 1) : '—'}</td></tr>`; }).join('') || '<tr><td colspan="4" class="mut">Sin producción en el plan.</td></tr>'}
      </tbody><tfoot><tr><td>Total</td><td class="n">${tv}</td><td class="n">${fT(tv)}</td><td></td></tr></tfoot></table></div>
      <h2 class="sec">Fruta preparada</h2>${jugos.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Para</th><th class="n">Necesitás</th><th class="n">Tenés</th><th class="n">Preparar</th></tr></thead><tbody>${jugos.map((x) => { const t = Math.max(0, stockMP(x.m.id)); const fa = Math.max(0, x.n - t); return `<tr><td>${esc(x.m.nombre)}</td><td class="n">${fG(x.n)}</td><td class="n">${fG(t)}</td><td class="n ${fa ? 'strong' : 'mut'}">${fa ? fG(Math.ceil(fa / 5) * 5) : '0'}</td></tr>`; }).join('')}</tbody></table></div>` : '<p class="hint">Los helados del plan no llevan jugos ni banana.</p>'}
      <form id="f-pl" class="form"><button class="btn primary wide" type="submit">${confirmado ? 'Guardar cambios' : 'Confirmar plan de la semana'}</button>${confirmado ? '<button type="button" class="linkbtn" id="pl-reset">Volver a la propuesta de la app</button>' : ''}</form>`; })()
    : `<form id="f-pl" class="form"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Sabor</th><th class="n">Sugerido</th><th class="n">Vueltas</th></tr></thead><tbody>
    ${hs.filter((h) => { const x = out[h.id]; return (x.venv?.[env.id] || 0) || x.sug[env.id] || x.stk[env.id] || x.env[env.id] || Object.values(x.det[env.id] || {}).some((v) => v > 0); }).map((h) => { const x = out[h.id]; const e = env;
      const d = x.det[e.id] || {}; const su = x.sug[e.id] || 0, sk = x.stk[e.id] || 0, fa = x.env[e.id] || 0; const pv = porVuelta(h, e.id); const vv = x.venv?.[e.id] || 0;
      const lin = `<small class="mut">4 sem ${d.p4 != null ? n1(d.p4) : '—'} · ant. ${d.ant != null ? n1(d.ant) : '—'} · año pas. ${d.anio != null ? n1(d.anio) : '—'}${d.sem != null ? ` · misma sem. año pas. ${n1(d.sem)}` : ''} → <b>${su}</b>${conSt ? ` · ${esEsta ? 'stock' : 'sobrante est.'} ${sk} → ${fa ? `<b class="warn-t">fabricar ${fa}</b>` : 'alcanza'}` : ''}</small>`;
      const sa = stockHelado(h.id, e.id);
      return `<tr><td>${esc(h.nombre)} <span class="pill ${sa > 0 ? 'ok' : ''}" title="Stock actual">stock ${sa}</span><br>${lin}${x.sinRinde.includes(e.nombre) ? `<br><small class="mut">rinde estándar: ${fNum(pv, pv % 1 ? 1 : 0)} por vuelta</small>` : ''}</td><td class="n">${x.vxe?.[e.id] || 0}</td><td class="n"><input class="cnt pl-v" data-h="${h.id}" data-e="${e.id}" inputmode="numeric" value="${vv}" aria-label="Vueltas de ${esc(h.nombre)} en ${e.nombre}"><br><small class="mut pl-u" data-h="${h.id}">${fNum(Math.floor(vv * pv + 1e-9))} u.</small></td></tr>`; }).join('') || `<tr><td colspan="3" class="mut">Nada para fabricar en ${env.nombre.toLowerCase()} esta semana.</td></tr>`}
    </tbody><tfoot><tr><td>Total ${env.corto.toLowerCase()}<br><small class="mut">stock actual ${hs.reduce((a, h) => a + Math.max(0, stockHelado(h.id, env.id)), 0)}</small></td><td></td><td class="n">${tvE} <small class="mut">${tvE === 1 ? 'vuelta' : 'vueltas'}</small><br><small class="mut">${fNum(hs.reduce((a, h) => a + Math.floor((out[h.id].venv?.[env.id] || 0) * porVuelta(h, env.id) + 1e-9), 0))} u.</small></td></tr></tfoot></table></div>
    <p class="hint">Vueltas enteras: 1 vuelta = ${env.id === 'pote' ? '3 potes' : env.id === 'balde' ? '½ balde (un balde son 2 vueltas)' : '10 potecitos'}${env.id === 'pote' ? ' (o el rinde del sabor ÷ 3)' : ''}. Total de la semana, todos los envases: ${tv} vueltas (${fT(tv)} t).</p>
    ${otros.length ? `<label for="pl-add">Agregar otro sabor en ${env.nombre.toLowerCase()}</label><select id="pl-add"><option value="">Elegí…</option>${otros.map((h) => `<option value="${h.id}">${esc(h.nombre)}${enTemporada(h, lunes) ? '' : ' (fuera de temporada)'}</option>`).join('')}</select>` : ''}
    <button class="btn primary wide" type="submit">${confirmado ? 'Guardar cambios' : 'Confirmar plan de la semana'}</button>
    ${confirmado ? '<button type="button" class="linkbtn" id="pl-reset">Volver a la propuesta de la app</button>' : ''}</form>`}
    ${conSt ? (() => { const ls = [0, 1, 2, 3].map((k) => MAS(lunesDe(hoy()), 7 * k)); const vs = ls.map((l) => vueltasSemana(l, true)); const ids = [...new Set([...vs.flatMap((v) => Object.keys(v.out)), ...S.helados.filter((h) => h.activa !== false).map((h) => h.id)])].map(heladoPor).filter(Boolean).filter((h) => vs.some((v) => v.out[h.id]?.vueltas > 0) || ENVASES.some((e) => stockHelado(h.id, e.id) > 0)).sort((a, b) => pos(a.id) - pos(b.id) || a.nombre.localeCompare(b.nombre));
      return `<details class="card" ${st.cuatro ? 'open' : ''}><summary><b>Las próximas 4 semanas</b> <small class="mut">a fabricar (vueltas)</small></summary><div class="tbl-wrap"><table class="tbl pl4"><thead><tr><th>Sabor</th><th class="n">Stock<br><small class="mut">hoy</small></th>${ls.map((l, k) => `<th class="n"><button type="button" class="linkbtn" data-pl="${l}">${fFecha(l).slice(0, 5)}</button><br><small class="${vs[k].confirmado ? 'ok-t' : 'mut'}">${vs[k].confirmado ? 'fijo' : 'prov.'}</small></th>`).join('')}</tr></thead><tbody>
        ${ids.map((h) => `<tr><td>${esc(h.nombre)}</td><td class="n">${(() => { const p = stockHelado(h.id, 'pote'), b = stockHelado(h.id, 'balde'), c = stockHelado(h.id, 'potecito'); return `${p}${b ? `<br><small class="mut">${b} b.</small>` : ''}${c ? `<br><small class="mut">${c} pc.</small>` : ''}`; })()}</td>${vs.map((v) => `<td class="n">${celda4(h, v.out[h.id])}</td>`).join('')}</tr>`).join('') || '<tr><td colspan="6" class="mut">Sin producción estimada.</td></tr>'}
        </tbody><tfoot><tr><td>Total</td><td></td>${vs.map((v) => { const pt = Object.entries(v.out).reduce((a, [id, x]) => a + Math.floor((x.venv?.pote || 0) * porVuelta(heladoPor(id), 'pote') + 1e-9), 0); const vt = Object.values(v.out).reduce((a, x) => a + x.vueltas, 0); return `<td class="n">${pt} <small class="mut">(${vt})</small></td>`; }).join('')}</tr></tfoot></table></div>
        <p class="hint">La semana en curso descuenta el stock contado; las 3 siguientes son provisorias y descuentan el sobrante estimado. Cada casilla: potes a fabricar y, entre paréntesis, las vueltas; baldes (b.) y potecitos (pc.) abajo si hay. Stock de hoy en potes. Tocá una fecha para ver o confirmar esa semana.</p><button class="btn primary wide" data-go="informe-plan" data-lunes="${lunesDe(hoy())}">PDF de producción (4 semanas)</button><button class="btn ghost wide" data-go="informe-compras" data-lunes="${lunesDe(hoy())}">PDF de compras (4 semanas)</button></details>`; })() : ''}
    <details class="card"><summary><b>De dónde sale el número</b></summary>
      ${ve.fiestas ? `<p class="note warn" style="margin:6px 0">Semana de fiestas: Sugerido = ${fNum(ve.W.sem, 0)} % la venta real de la semana del ${sm.proxA ? fFecha(sm.proxA) : '(sin dato)'} del año pasado + ${fNum(ve.W.p4, 0)} % promedio de las 4 semanas anteriores + ${fNum(ve.W.ant, 0)} % la semana anterior. Fuera de fiestas vuelve a la regla de abajo.</p>` : ''}<p class="hint" style="margin:6px 0 0">${ve.fiestas ? 'Regla normal (fuera de fiestas): ' : ''}Sugerido = ${pc('p4')} % promedio de las 4 semanas anteriores (${fS(sm.p4)}) + ${pc('ant')} % la semana anterior (${fS(sm.ant)}) + ${pc('anio')} % promedio de esas 4 semanas del año pasado (${fS(sm.anio)})${ve.usarT ? `, × tendencia del año pasado (${ve.tend >= 1 ? '+' : ''}${fNum((ve.tend - 1) * 100, 0)} %)` : ''}. ${esEsta ? 'A fabricar = sugerido − stock de hoy (el del cierre del lunes).' : conSt ? 'A fabricar = sugerido − el stock que se calcula que va a sobrar de las semanas anteriores (stock de hoy − venta estimada).' : 'Semana pasada: sin descontar stock.'} Las semanas cerradas no cuentan.</p>
      ${ve.tend ? `<p class="hint" style="margin:6px 0 0">Año pasado, la semana del ${fFecha(sm.proxA)} se vendió ${ve.tend >= 1 ? 'un ' + fNum((ve.tend - 1) * 100, 0) + ' % más' : 'un ' + fNum((1 - ve.tend) * 100, 0) + ' % menos'} que el promedio de las 4 anteriores (potes).${ve.usarT ? ' Está aplicado al sugerido.' : ''}</p>` : ''}
      ${!sm.ant.length ? '<p class="note warn">No hay ventas registradas de las semanas anteriores (falta el cierre del lunes o el historial).</p>' : sm.ant[0] !== MAS(lunes, -7) ? `<p class="note warn">La semana del ${fFecha(MAS(lunes, -7))} todavía no tiene cierre: como "semana anterior" se usa la del ${fFecha(sm.ant[0])}.</p>` : ''}
      <details><summary>Ajustar el cálculo</summary><div class="form">
        <div class="three"><div><label for="pw-p4">4 semanas (%)</label><input id="pw-p4" inputmode="numeric" value="${W.p4}"></div><div><label for="pw-ant">Semana ant. (%)</label><input id="pw-ant" inputmode="numeric" value="${W.ant}"></div><div><label for="pw-anio">Año pasado (%)</label><input id="pw-anio" inputmode="numeric" value="${W.anio}"></div></div>
        <label class="check"><input type="checkbox" id="pw-t" ${S.config.planTendencia ? 'checked' : ''}> Sumar la tendencia del año pasado para la semana que viene</label>
        <button type="button" class="btn ghost" id="pw-ok">Aplicar</button></div></details></details>
    <button class="btn ghost wide" data-go="compras-lista" data-lunes="${lunes}">Ver lista de compras</button>`,
    after() {
      document.querySelectorAll('[data-pl]').forEach((b) => (b.onclick = () => reemplazar('plan', { lunes: b.dataset.pl, tab, cuatro: b.closest('details') ? 1 : st.cuatro })));
      document.querySelectorAll('[data-pt]').forEach((b) => (b.onclick = () => reemplazar('plan', { lunes, tab: b.dataset.pt, cuatro: st.cuatro })));
      /* vueltas por sabor y envase: lo de esta pestaña sale de los casilleros; lo demás, del plan guardado o la propuesta */
      const leerEnv = () => { const it = {}; for (const [id, x] of Object.entries(out)) it[id] = { ...x.venv }; document.querySelectorAll('.pl-v').forEach((i) => { (it[i.dataset.h] = it[i.dataset.h] || {})[i.dataset.e] = Math.max(0, Math.round(numIn(i.value))); }); for (const id in it) { for (const e in it[id]) if (!it[id][e]) delete it[id][e]; if (!Object.keys(it[id]).length) delete it[id]; } return it; };
      const tot = (ie) => Object.fromEntries(Object.entries(ie).map(([id, o]) => [id, Object.values(o).reduce((a, v) => a + v, 0)]));
      document.querySelectorAll('.pl-v').forEach((i) => i.addEventListener('input', () => { const h = heladoPor(i.dataset.h); const u = document.querySelector(`.pl-u[data-h="${i.dataset.h}"]`); if (u) u.textContent = fNum(Math.floor(Math.max(0, Math.round(numIn(i.value))) * porVuelta(h, i.dataset.e) + 1e-9)) + ' u.'; }));
      const ad = $('#pl-add'); if (ad) ad.onchange = () => { if (!ad.value) return; S.planes = S.planes || {}; const ie = leerEnv(); (ie[ad.value] = ie[ad.value] || {})[tab] = tab === 'balde' ? 2 : 1; S.planes[lunes] = { items: tot(ie), itemsEnv: ie, confirmado: !!planDe(lunes)?.confirmado, editado: new Date().toISOString() }; guardar(); render(); };
      $('#pw-ok').onclick = () => { const v = (id) => Math.max(0, Math.round(numIn($(id).value))); const w = { p4: v('#pw-p4'), ant: v('#pw-ant'), anio: v('#pw-anio') }; if (!(w.p4 + w.ant + w.anio)) { toast('Poné al menos un porcentaje', 'err'); return; } S.config.pesosPlan = w; S.config.planTendencia = $('#pw-t').checked; guardar(); toast('Cálculo actualizado', 'ok'); render(); };
      $('#f-pl').onsubmit = (e) => { e.preventDefault(); S.planes = S.planes || {}; const ie = leerEnv(); S.planes[lunes] = { items: tot(ie), itemsEnv: ie, confirmado: true, editado: new Date().toISOString(), sugerido: Object.fromEntries(Object.entries(out).map(([id, x]) => [id, { vueltas: x.prop, unidades: x.sug, stock: x.stk, fabricar: x.env, vueltasEnv: x.vxe }])), calculo: { pesos: W, tendencia: ve.usarT ? ve.tend : null, semanas: sm } }; guardar(); toast('Plan de la semana confirmado', 'ok'); render(); };
      const rs = $('#pl-reset'); if (rs) rs.onclick = () => { delete S.planes[lunes]; guardar(); render(); };
    } };
};
V['compras-lista'] = (st) => {
  const lunes = st.lunes || lunesDe(hoy()); const modo = st.modo || 'semana';
  const semanas = modo === 'semana' ? [lunes] : [0, 1, 2, 3].map((k) => MAS(lunes, 7 * k));
  const plan = {}; let conf = 0;
  semanas.forEach((l, k) => { const v = vueltasSemana(l, l >= lunesDe(hoy())); if (v.confirmado) conf++; for (const [id, x] of Object.entries(v.out)) { const o = (plan[id] = plan[id] || { vueltas: 0, prop: 0, env: {}, venv: {} }); o.vueltas += x.vueltas; o.prop += x.prop; for (const e in x.venv || {}) o.venv[e] = (o.venv[e] || 0) + x.venv[e]; for (const e in x.env) o.env[e] = (o.env[e] || 0) + x.env[e]; } });
  const filas = listaCompras(necesidades(plan)); const comprar = filas.filter((f) => f.comprar > 0);
  const cant = (f) => { const m = mpPor(f.mp); return fCant(m.unidad === 'g' || m.unidad === 'ml' ? Math.ceil(f.comprar / 5) * 5 : Math.ceil(f.comprar), m.unidad); };
  const txt = () => `Lista de compras Fatto in Casa · ${modo === 'semana' ? 'semana del ' + fFecha(lunes) : '4 semanas desde el ' + fFecha(lunes) + ' (provisoria)'}\n` + (() => { const g = {}; comprar.forEach((f) => { const k = proveedorDe(f.mp) || 'Sin proveedor todavía'; (g[k] = g[k] || []).push(f); }); const ks = Object.keys(g).sort((a, b) => (a === 'Sin proveedor todavía') - (b === 'Sin proveedor todavía') || a.localeCompare(b));
    return ks.map((k) => (ks.length > 1 || k !== 'Sin proveedor todavía' ? `\n${k}:\n` : '') + g[k].map((f) => { const m = mpPor(f.mp); const p = enPres(m, f.comprar); return `• ${m.nombre}: ${cant(f)}${p ? ' (' + p + ')' : ''}`; }).join('\n')).join('\n'); })();
  return { titulo: 'Lista de compras', html: `
    <div class="seg" role="tablist"><button role="tab" aria-selected="${modo === 'semana'}" data-lm="semana">Esta semana</button><button role="tab" aria-selected="${modo === 'mes'}" data-lm="mes">Próximas 4 semanas</button></div>
    <p class="note ${modo === 'semana' && conf ? 'ok' : 'warn'}">${modo === 'semana' ? (conf ? 'Sale del <b>plan fijo</b> de la semana del ' + fFecha(lunes) + '.' : 'Sale del plan <b>provisorio</b> (todavía no lo confirmaste).') : `<b>Provisoria</b>: suma 4 semanas desde el ${fFecha(lunes)} (${conf} con plan confirmado).`} Necesidad = recetas × vueltas + agregados + envases; se resta el stock de hoy.</p>
    ${filas.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Insumo</th><th class="n">Necesitás</th><th class="n">Tenés</th><th class="n">Comprar</th></tr></thead><tbody>
    ${filas.map((f) => { const m = mpPor(f.mp); const p = enPres(m, f.comprar); return `<tr><td>${esc(m.nombre)}${f.nota ? `<br><small class="mut">${esc(f.nota)}</small>` : ''}</td><td class="n">${fCant(f.need, m.unidad)}</td><td class="n">${fCant(f.tiene, m.unidad)}</td><td class="n ${f.comprar > 0 ? 'strong' : 'mut'}">${f.comprar > 0 ? cant(f) + (p ? `<br><small>${esc(p)}</small>` : '') : '0'}</td></tr>`; }).join('')}
    </tbody></table></div>` : '<p class="hint">No hay producción planeada para este período.</p>'}
    <p class="foot">Se redondea para arriba a 5 g. La fruta para jugos y la banana salen del rendimiento promedio de tus exprimidos y pelados.</p>
    <button class="btn primary wide" data-go="informe-compras" data-lunes="${lunes}">Informe PDF de 4 semanas</button>
    <button class="btn ghost wide" id="lc-share">Compartir lista</button>
    <button class="btn ghost wide" data-go="plan" data-lunes="${lunes}">Ver o corregir el plan</button>`,
    after() {
      document.querySelectorAll('[data-lm]').forEach((b) => (b.onclick = () => reemplazar('compras-lista', { lunes, modo: b.dataset.lm })));
      $('#lc-share').onclick = async () => { const t = txt(); try { if (navigator.share) { await navigator.share({ title: 'Lista de compras', text: t }); return; } } catch (e) { if (e.name === 'AbortError') return; } try { await navigator.clipboard.writeText(t); toast('Lista copiada. Pegala en WhatsApp.', 'ok'); } catch (e) { toast('No se pudo compartir desde este navegador', 'err'); } };
    } };
};

/* ----- Stock inicial desde la planilla ----- */
const norm = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
function heladoPorNombre(n) { return S.helados.find((h) => h.activa !== false && [h.nombre, ...(h.alias || [])].some((x) => norm(x) === norm(n))); }
V['stock-inicial'] = () => {
  const si = HIST?.stockInicial; if (!si) return V['hist-ventas']({});
  const nuevos = [...new Set(si.filas.map((f) => f[0]))].filter((n) => !heladoPorNombre(n));
  return { titulo: 'Stock inicial', html: `
    <p class="hint">${esc(si.origen)}. Revisá que coincida con lo que contaste el lunes ${fFecha(si.fecha)}. Si algo no coincide, corregilo acá antes de confirmar.</p>
    <form id="f-si" class="form"><div class="tbl-wrap"><table class="tbl cierre"><thead><tr><th>Sabor</th>${ENVASES.map((e) => `<th class="n">${e.col}</th>`).join('')}</tr></thead><tbody>
    ${[...new Set(si.filas.map((f) => f[0]))].map((n) => `<tr><td>${esc(n)}${nuevos.includes(n) ? '<br><small class="mut">sabor nuevo en la app</small>' : ''}</td>${ENVASES.map((e) => { const f = si.filas.find((x) => x[0] === n && x[1] === e.id); return `<td class="n"><input class="cnt" data-s="${esc(n)}" data-e="${e.id}" inputmode="numeric" value="${f ? f[2] : 0}" aria-label="${esc(n)} ${e.nombre}"></td>`; }).join('')}</tr>`).join('')}
    </tbody></table></div>
    ${nuevos.length ? `<p class="note">Se crean ${nuevos.length} sabores que todavía no estaban en la app. Quedan sin base asignada: completala en Helados terminados antes de producirlos.</p>` : ''}
    <button class="btn primary wide" type="submit">Confirmar stock inicial</button></form>`,
    after() {
      $('#f-si').onsubmit = (e) => {
        e.preventDefault();
        confirmar('Stock inicial', 'El stock de helado de la app pasa a ser este conteo. Queda registrado como ajuste "Stock inicial" del ' + fFecha(si.fecha) + '.', 'Confirmar', () => {
          for (const i of document.querySelectorAll('#f-si .cnt')) {
            const n = i.dataset.s; let h = heladoPorNombre(n);
            const cant = Math.max(0, Math.round(numIn(i.value)));
            if (!h) { if (!cant && !si.filas.some((f) => f[0] === n)) continue; h = { id: uid('he'), nombre: n, base: '', extras: [], pesos: { pote: 500, balde: 3000, potecito: 180 }, nota: 'Creado desde el stock inicial de la planilla 26-27', version: 1, activa: true, creado: new Date().toISOString() }; S.helados.push(h); }
            const calc = stockHelado(h.id, i.dataset.e); const delta = cant - calc;
            if (delta !== 0) S.ajustes.push({ id: uid('aj'), tipo: 'helado', ref: h.id, envase: i.dataset.e, fecha: si.fecha, contado: cant, calculado: calc, delta, motivo: 'Stock inicial', nota: si.origen, creado: new Date().toISOString() });
          }
          S.stockInicialAplicado = si.fecha;
          S.cierres.push({ id: uid('ci'), fecha: si.fecha, filas: [], ventaLocal: 0, inicial: true, creado: new Date().toISOString() });
          guardar(); toast('Stock inicial cargado', 'ok'); pila = [{ v: 'inicio' }]; ir('stock', { tab: 'helado' });
        });
      };
    } };
};


/* ----- Mermas ----- */
/* ----- Recálculo para atrás con la regla 2 (pedido del usuario 4/12/2026). Trazable: guarda lo anterior en reglaAnterior y se puede deshacer. -----
   Arma grupos por tandas: los helados con base vinculada quedan con sus tandas; los que no tienen base se suman a las tandas de su misma base
   hechas ese día o hasta 2 días antes (las más recientes). Todas las tandas conectadas forman un grupo. Las de días anteriores quedan cerradas
   en la fecha de su último sabor; las de hoy quedan abiertas para que las cierres vos. */
function planRecalculo() {
  const hel = prodsValidas().filter((p) => p.tipo === 'helado' && !p.reglaAnterior).sort((a, b) => a.fecha.localeCompare(b.fecha) || (a.creado || '').localeCompare(b.creado || ''));
  const bases = prodsValidas().filter((p) => p.tipo === 'base');
  const dmenos = (f, n) => { const d = new Date(f + 'T12:00:00'); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
  const par = {}; const raiz = (x) => (par[x] === x ? x : (par[x] = raiz(par[x]))); const unir = (a, b) => { par[a] ??= a; par[b] ??= b; par[raiz(a)] = raiz(b); };
  const asig = new Map();
  for (const h of hel) {
    let ids = basesDe(h).filter((id) => bases.some((b) => b.id === id));
    if (!ids.length) { const hb = heladoPor(h.helado)?.base; const cand = bases.filter((b) => hb && b.base === hb && b.fecha <= h.fecha && b.fecha >= dmenos(h.fecha, 2)); if (cand.length) { const f = cand.map((b) => b.fecha).sort().pop(); ids = cand.filter((b) => b.fecha === f).map((b) => b.id); } }
    if (!ids.length) continue;
    ids.forEach((id) => (par[id] ??= id)); ids.slice(1).forEach((id) => unir(ids[0], id)); asig.set(h.id, ids);
  }
  const grupos = {};
  for (const [hid, ids] of asig) { const r = raiz(ids[0]); (grupos[r] = grupos[r] || { helados: [], bases: new Set() }).helados.push(hid); }
  for (const id of Object.keys(par)) grupos[raiz(id)]?.bases.add(id);
  return Object.values(grupos).map((g) => { const hs = g.helados.map((id) => S.producciones.find((x) => x.id === id)); const bs = [...g.bases].map((id) => S.producciones.find((x) => x.id === id)); const ult = hs.map((x) => x.fecha).sort().pop();
    const cambia = hs.some((x) => x.reglaBase !== 2 || JSON.stringify([...basesDe(x)].sort()) !== JSON.stringify([...g.bases].sort())) || bs.some((b) => b.usadaEn || (!b.cerrada && ult < hoy()));
    return { hs, bs, ult, cambia }; }).filter((g) => g.cambia).sort((a, b) => a.ult.localeCompare(b.ult));
}
function aplicarRecalculo(plan) {
  const reg = { id: uid('rc'), fecha: new Date().toISOString(), regla: 'base en kilos (regla 2)', prods: [] };
  for (const g of plan) {
    const ids = g.bs.map((b) => b.id); const gr = g.hs.find((x) => x.grupo)?.grupo || uid('gr');
    for (const h of g.hs) { h.reglaAnterior = { grupo: h.grupo || null, prodBases: basesDe(h), prodBase: h.prodBase || null, reglaBase: h.reglaBase || null, recalc: reg.id }; delete h.prodBase; h.prodBases = [...ids]; h.grupo = gr; h.reglaBase = 2; reg.prods.push(h.id); }
    for (const b of g.bs) { b.reglaAnterior = { usadaEn: b.usadaEn || null, cerrada: b.cerrada || null, recalc: reg.id }; delete b.usadaEn; if (g.ult < hoy()) b.cerrada = b.cerrada || { fecha: g.ult, creado: reg.fecha, retro: true }; reg.prods.push(b.id); }
  }
  S.recalculos = [...(S.recalculos || []), reg]; return reg;
}
function deshacerRecalculo(reg) {
  for (const id of reg.prods) { const p = S.producciones.find((x) => x.id === id); const a = p?.reglaAnterior; if (!a || a.recalc !== reg.id) continue;
    if (p.tipo === 'base') { if (a.usadaEn) p.usadaEn = a.usadaEn; else delete p.usadaEn; if (a.cerrada) p.cerrada = a.cerrada; else delete p.cerrada; }
    else { p.prodBases = a.prodBases; if (a.prodBase) p.prodBase = a.prodBase; if (a.grupo) p.grupo = a.grupo; else delete p.grupo; if (a.reglaBase) p.reglaBase = a.reglaBase; else delete p.reglaBase; }
    p.historialRegla = [...(p.historialRegla || []), { ...a, deshecho: new Date().toISOString() }]; delete p.reglaAnterior; }
  reg.deshecho = new Date().toISOString();
}
V['recalc-base'] = () => {
  const plan = planRecalculo(); const regs = (S.recalculos || []).filter((r) => !r.deshecho);
  const nomH = (x) => `${esc(heladoPor(x.helado)?.nombre || '?')}: ${ENVASES.filter((e) => x.envases[e.id]).map((e) => x.envases[e.id] + ' ' + (x.envases[e.id] === 1 ? e.nombre : e.corto).toLowerCase()).join(', ')}`;
  const antes = plan.map((g) => { const vistos = new Set(); let m = 0; for (const h of g.hs) { const k = h.grupo || h.id; if (vistos.has(k)) continue; vistos.add(k); const x = mermaDe(h); if (x) m += x.merma; } return m; });
  const snap = JSON.stringify(S.producciones); const rec = S.recalculos; let despues = [];
  try { aplicarRecalculo(plan); despues = plan.map((g) => { const c = conjuntoBases([g.bs[0].id]); return c.gBase - c.usada; }); } finally { S.producciones = JSON.parse(snap); S.recalculos = rec; }
  return { titulo: 'Recalcular base y merma', html: `
    <p class="hint">Aplica la regla nueva a las producciones ya cargadas: las tandas de base se toman como kilos, cada sabor descuenta lo que usó y lo que sobró es merma repartida entre todos los sabores de esas tandas. Los helados sin base vinculada se suman a las tandas de su misma base de ese día (o hasta 2 días antes). Lo anterior queda guardado y se puede deshacer.</p>
    ${plan.length ? `<div class="list">${plan.map((g, k) => `<div class="li static"><span><small class="mut">${fFecha(g.ult)} · ${g.bs.length} ${g.bs.length === 1 ? 'tanda' : 'tandas'} de ${esc(baseActiva(g.bs[0].base)?.nombre || g.bs[0].base)} (${fG(g.bs.reduce((a, b) => a + kgBaseProd(b), 0))})</small><br>${g.hs.map(nomH).join('<br>')}<br><small class="mut">merma antes ${fG(antes[k])} → ${g.ult < hoy() ? 'merma ' : 'queda abierta con '}${fG(despues[k])}</small></span></div>`).join('')}</div>
    <button class="btn primary wide" id="rb-ok">Aplicar a ${plan.length} ${plan.length === 1 ? 'grupo' : 'grupos'}</button>` : '<div class="empty"><p>No hay producciones para recalcular: todo está con la regla nueva.</p></div>'}
    ${regs.length ? `<h2 class="sec">Recálculos hechos</h2><div class="list">${regs.map((r) => `<div class="li static"><span>${fFecha(r.fecha.slice(0, 10))} · ${r.prods.length} producciones</span><button class="linkbtn danger-t rb-un" data-id="${r.id}">deshacer</button></div>`).join('')}</div>` : ''}`,
    after() {
      const ok = $('#rb-ok'); if (ok) ok.onclick = () => confirmar('Recalcular', `Se reagrupan ${plan.reduce((a, g) => a + g.hs.length, 0)} producciones de helado con sus tandas. Stock de materias primas y de helado no cambia; cambian la merma y el costo por sabor. Se puede deshacer.`, 'Aplicar', () => { aplicarRecalculo(planRecalculo()); guardar(); toast('Recalculado. Lo anterior quedó guardado.', 'ok'); render(); });
      document.querySelectorAll('.rb-un').forEach((b) => (b.onclick = () => confirmar('Deshacer recálculo', 'Las producciones vuelven a como estaban antes del recálculo.', 'Deshacer', () => { const r = S.recalculos.find((x) => x.id === b.dataset.id); if (r) deshacerRecalculo(r); guardar(); toast('Recálculo deshecho'); render(); })));
    } };
};
V.mermas = (st) => {
  const vistos = new Set();
  const ps = prodsValidas().filter((p) => p.tipo === 'helado').filter((p) => { if (!p.grupo) return true; if (vistos.has(p.grupo)) return false; vistos.add(p.grupo); return true; }).map((p) => ({ p, m: mermaDe(p), nom: [...new Set(grupoDe(p).map((x) => heladoPor(x.helado)?.nombre || ''))].join(' + ') })).filter((x) => x.m && !x.m.abierta).sort((a, b) => b.p.fecha.localeCompare(a.p.fecha));
  const agrupar = (key) => { const g = {}; for (const x of ps) { const k = key(x); const r = (g[k] = g[k] || { entra: 0, merma: 0, n: 0 }); r.entra += x.m.gBase; r.merma += x.m.merma; r.n++; } return Object.entries(g); };
  const porSabor = agrupar((x) => x.nom).sort((a, b) => b[1].merma / b[1].entra - a[1].merma / a[1].entra);
  const porMes = agrupar((x) => x.p.fecha.slice(0, 7)).sort((a, b) => b[0].localeCompare(a[0]));
  const fila = (k, r) => `<div class="li static"><span>${esc(k)}<small class="mut"> · ${r.n} ${r.n === 1 ? 'tanda' : 'tandas'}</small></span><span class="qty">${fPct(r.entra ? r.merma / r.entra : 0)}<small>${fG(r.merma)} de ${fG(r.entra)}</small></span></div>`;
  const nRc = planRecalculo().length;
  const aviso = nRc ? `<button class="li" data-go="recalc-base"><span><b>Recalcular con la regla nueva</b><br><small class="mut">${nRc} ${nRc === 1 ? 'grupo' : 'grupos'} de producciones con la regla anterior</small></span><span class="mut">›</span></button>` : `<button class="li" data-go="recalc-base"><span>Recálculos de base y merma</span><span class="mut">›</span></button>`;
  const C = ctxCosto(); const rs = C.raras.slice().sort((a, b) => (!!a.cau - !!b.cau) || b.m.pct - a.m.pct);
  /* Lo perdido de más = lo que pasa de la merma normal, al costo de los ingredientes que llevó esa base. */
  const deMas = (x) => { const g = x.m.merma - (C.merma || 0) * x.m.gBase; if (x.normal || g <= 0) return null; const cs = x.c.bases.map((b) => costoConsumos(b.consumos)); return { g, p: cs.some((k) => k.faltan.length) || !(x.c.gBase > 0) ? null : (cs.reduce((a, k) => a + k.total, 0) / x.c.gBase) * g }; };
  const dm = rs.map(deMas).filter(Boolean), sinCau = rs.filter((x) => !x.cau).length;
  const control = C.merma == null ? '' : `<div class="card"><div class="row-between"><span>Merma normal (la que usa el costo)</span><b style="white-space:nowrap">${fNum(C.merma * 100, 1)} %</b></div><div class="row-between"><span>Con todas las bases</span><span style="white-space:nowrap">${fNum(C.mermaTotal * 100, 1)} %</span></div>${dm.length ? `<div class="row-between"><span>Perdido de más, aparte del costo</span><b style="white-space:nowrap">${fG(dm.reduce((a, x) => a + x.g, 0))} · ${fPesos(dm.reduce((a, x) => a + (x.p || 0), 0))}</b></div>` : ''}
      <p class="hint" style="margin-bottom:0">Bases cerradas desde el ${fFecha([isoMas(hoy(), -365), COSTO_DESDE].sort()[1])}. Los pesos son materia prima de la base; si fue un error de carga, no es plata perdida.</p></div>
    <h2 class="sec">Fuera de lo común ${sinCau ? `<span class="warn-t">(${sinCau} sin causa)</span>` : ''}</h2>
    ${rs.length ? `<div class="card" id="mr">${rs.map((x, k) => { const q = deMas(x); return `<div style="${k ? 'border-top:1px solid var(--line,#ddd);' : ''}padding:8px 0"><div class="row-between"><b>${esc([...new Set(x.c.miembros.map((m) => heladoPor(m.helado)?.nombre || ''))].join(' + '))}</b><b class="crit-t" style="white-space:nowrap">${fNum(x.m.pct * 100, 1)} %</b></div><small class="mut">${fFecha(x.c.bases.map((b) => b.fecha).sort()[0])} · ${x.m.merma < 0 ? `salieron ${fG(-x.m.merma)} más de los que entraron: hay un dato mal` : `${fG(x.m.merma)} de ${fG(x.m.gBase)}${q ? ` · de más ${fG(q.g)}${q.p != null ? ', ' + fPesos(q.p) : ''}` : ''}`}</small>
      ${x.cau ? `<p style="margin:6px 0 0">✓ <b>${esc(x.cau.motivo)}</b>${x.cau.nota ? ` · ${esc(x.cau.nota)}` : ''}</p>` : ''}<div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap"><button class="chip" data-mr="${k}">${x.cau ? 'Cambiar causa' : 'Anotar causa'}</button><button class="chip" data-go="prod-ver" data-id="${x.id}">Ver la producción</button></div></div>`; }).join('')}</div>` : '<p class="hint">Ninguna.</p>'}
    <div class="form"><label for="mr-l">Avisar cuando la merma pase de (%)</label><input id="mr-l" inputmode="decimal" autocomplete="off" value="${fNum(mermaLimite() * 100, (mermaLimite() * 100) % 1 ? 1 : 0)}"></div>`;
  const after = () => {
    document.querySelectorAll('[data-mr]').forEach((b) => (b.onclick = () => { const x = rs[+b.dataset.mr];
      confirmar('Causa de la merma', `<label for="mr-m">Causa</label><select id="mr-m" style="width:100%">${CAUSAS_MERMA.map((m) => `<option ${x.cau?.motivo === m ? 'selected' : ''}>${m}</option>`).join('')}</select><label for="mr-n" style="margin-top:8px;display:block">Nota (opcional)</label><input id="mr-n" style="width:100%" autocomplete="off" value="${esc(x.cau?.nota || '')}"><br><small>Solo anota la causa. Si falta cargar algo, corregilo en la producción. Con "Es normal" vuelve a contar en el costo.</small>`, 'Guardar', () => { ponerCausaMerma(x.c.bases, $('#mr-m').value, $('#mr-n').value.trim()); guardar(); toast('Causa guardada', 'ok'); render(); }); }));
    const l = $('#mr-l'); if (l) l.onchange = () => { const v = numIn(l.value); if (!(v >= 1 && v <= 90)) { toast('Poné un porcentaje entre 1 y 90', 'err'); render(); return; } S.config.mermaLimite = v; guardar(); toast('Límite guardado', 'ok'); render(); };
  };
  return { titulo: 'Mermas', after, html: aviso + control + (ps.length ? `
    <p class="hint">Merma = base hecha − base usada (base usada = helado envasado − agregados), de las bases cerradas. El % es sobre la base hecha. Mientras el peso de los envases sea provisorio, el número es aproximado.</p>
    <h2 class="sec">Por sabor</h2><div class="list">${porSabor.map(([k, r]) => fila(k, r)).join('')}</div>
    <h2 class="sec">Por mes</h2><div class="list">${porMes.map(([k, r]) => fila(MESES[+k.slice(5) - 1] + ' ' + k.slice(0, 4), r)).join('')}</div>
    <h2 class="sec">Por tanda</h2><div class="list">${ps.slice(0, 30).map((x) => `<button class="li" data-go="prod-ver" data-id="${x.p.id}"><span><small class="mut">${fFecha(x.p.fecha)}</small><br>${esc(x.nom)}</span><span class="qty ${x.m.merma < 0 ? 'crit' : ''}">${fPct(x.m.pct)}<small>${fG(x.m.merma)}</small></span></button>`).join('')}</div>`
    : '<div class="empty"><p>Todavía no hay bases cerradas con helados. La merma se calcula al cerrar la base.</p></div>') };
};


/* ----- Actualizar recetas desde archivo (versiones nuevas; nunca borra) ----- */
function unificarMP(de, a) {
  const m = mpPor(de), dest = mpPor(a); if (!m || !dest || de === a) return false;
  const rep = (o) => { if (o && o.mp === de) o.mp = a; };
  S.bases.forEach((b) => { b.ingredientes.forEach(rep); (b.extrasSugeridos || []).forEach(rep); });
  S.helados.forEach((h) => { (h.extras || []).forEach(rep); (h.historial || []).forEach((v) => (v.extras || []).forEach(rep)); });
  S.compras.forEach(rep);
  S.producciones.forEach((p) => (p.consumos || []).forEach(rep));
  S.ajustes.forEach((x) => { if (x.tipo === 'mp' && x.ref === de) x.ref = a; });
  dest.alias = [...new Set([...(dest.alias || []), m.nombre, ...(m.alias || [])])].filter((x) => x !== dest.nombre); dest.unificado = true;
  S.mps = S.mps.filter((x) => x.id !== de);
  return true;
}
function aplicarRecetas(d) {
  const res = { mps: 0, bases: [], helados: [] };
  S.helados.forEach((x) => { if (!x.id) x.id = uid('he'); });
  for (const m of d.mps || []) {
    const exm = mpPor(m.id);
    if (exm && (m.renombrar || m.actualizar)) {
      const antes = JSON.stringify(exm);
      const nombre = m.renombrar ? m.nombre : exm.nombre;
      exm.alias = [...new Set([...(exm.alias || []), exm.nombre, ...(m.alias || [])])].filter((x) => x !== nombre);
      exm.nombre = nombre;
      if (typeof m.controlStock === 'boolean') exm.controlStock = m.controlStock;
      if (m.nota) exm.nota = m.nota;
      if (JSON.stringify(exm) !== antes) res.mps++;
      continue;
    }
    if (exm || S.mps.some((x) => norm(x.nombre) === norm(m.nombre))) continue;
    { const nm = { alias: [], controlStock: true, minimo: 0, unificado: false, nota: '', ...m }; delete nm.renombrar; delete nm.actualizar; S.mps.push(nm); } res.mps++;
  }
  for (const b of d.bases || []) {
    if (baseVersion(b.id, b.version)) continue;
    const act = baseActiva(b.id);
    if (act && act.version > b.version) { S.bases.push({ ...b, activa: false }); continue; }
    S.bases.forEach((x) => { if (x.id === b.id) x.activa = false; });
    S.bases.push({ ...JSON.parse(JSON.stringify(b)), activa: true, creadaEn: b.creadaEn || new Date().toISOString() });
    res.bases.push(`${b.id} v${b.version}`);
  }
  for (const h of d.helados || []) {
    const porNombre = (n) => S.helados.find((x) => [x.nombre, ...(x.alias || [])].some((y) => norm(y) === norm(n)));
    const ex = (h.id && S.helados.find((x) => x.id === h.id)) || [h.nombre, ...(h.alias || [])].map(heladoPorNombre).find(Boolean) || [h.nombre, ...(h.alias || [])].map(porNombre).find(Boolean);
    if (ex && h.activa === false && ex.activa !== false) { ex.activa = false; ex.fueraDesde = h.fueraDesde || hoy(); if (h.nota) ex.nota = h.nota; res.helados.push(ex.nombre + ' (fuera de circulación)'); continue; }
    if (ex && h.activa === false) continue;
    if (ex && h.alias) ex.alias = [...new Set([...(ex.alias || []), ...h.alias, h.nombre])].filter((x) => x !== ex.nombre);
    if (!ex) { S.helados.push({ id: uid('he'), activa: true, version: 1, creado: new Date().toISOString(), ...JSON.parse(JSON.stringify(h)) }); res.helados.push(h.nombre + ' (nuevo)'); continue; }
    const igual = ex.base === h.base && JSON.stringify(ex.extras) === JSON.stringify(h.extras || []) && JSON.stringify(ex.rinde || {}) === JSON.stringify(h.rinde || {});
    if (h.temporada && JSON.stringify(ex.temporada || null) !== JSON.stringify(h.temporada)) { ex.temporada = { ...h.temporada }; if (igual) { res.helados.push(ex.nombre + ' (temporada)'); if (h.nota) ex.nota = h.nota; continue; } }
    if (igual) { if (h.nota && ex.nota !== h.nota) { ex.nota = h.nota; res.helados.push(h.nombre + ' (nota)'); } continue; }
    ex.historial = [...(ex.historial || []), { ...JSON.parse(JSON.stringify(ex)), historial: undefined, hasta: new Date().toISOString() }];
    Object.assign(ex, { base: h.base, extras: h.extras || [], nota: h.nota ?? ex.nota, origen: h.origen, version: (ex.version || 1) + 1 });
    if (h.pesos) ex.pesos = { ...ex.pesos, ...h.pesos };
    if (h.rinde) ex.rinde = { ...h.rinde };
    if (h.vueltasPorTanda) ex.vueltasPorTanda = h.vueltasPorTanda;
    res.helados.push(h.nombre);
  }
  for (const u of d.unificar || []) if (unificarMP(u.de, u.a)) res.mps++;
  return res;
}
function importarRecetas(f) {
  if (!f) return;
  const r = new FileReader();
  r.onload = () => {
    let d; try { d = JSON.parse(r.result); } catch (e) { toast('El archivo no es válido', 'err'); return; }
    if (!d || (!Array.isArray(d.bases) && !Array.isArray(d.helados))) { toast('No es un archivo de recetas de esta app', 'err'); return; }
    const res = aplicarRecetas(d); guardar();
    const partes = [res.bases.length ? 'bases: ' + res.bases.join(', ') : '', res.helados.length ? 'helados: ' + res.helados.join(', ') : '', res.mps ? res.mps + ' materias primas nuevas o actualizadas' : ''].filter(Boolean);
    toast(partes.length ? 'Actualizado. ' + partes.join(' · ') : 'No había nada nuevo en el archivo', partes.length ? 'ok' : '');
    render();
  };
  r.readAsText(f);
}

/* ----- Respaldo ----- */
/* ===== Excel .xlsx real (pedido del usuario 18/12/2026: los .xls XML no abrían en su Excel 2019 de la PC).
   Arma un .xlsx (Office Open XML) sin librerías: un ZIP sin compresión con las hojas en XML. hojas = [[nombre, cabecera[], filas[][]], ...].
   Números quedan como números (sumables en Excel); importes con 2 decimales de formato. ===== */
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function zipStore(files) { /* files: [[nombre, Uint8Array]] → ZIP sin compresión */
  const enc = new TextEncoder(); const partes = []; const central = []; let off = 0;
  const u16 = (v) => [v & 255, (v >>> 8) & 255], u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  for (const [nombre, data] of files) {
    const n = enc.encode(nombre); const crc = crc32(data);
    const loc = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(n.length), ...u16(0)]);
    partes.push(loc, n, data);
    central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(n.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), n);
    off += loc.length + n.length + data.length;
  }
  const cLen = central.reduce((a, x) => a + x.length, 0);
  const fin = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cLen), ...u32(off), ...u16(0)]);
  return new Blob([...partes, ...central, fin], { type: 'application/zip' });
}
function xlsxLibro(hojas) {
  const enc = new TextEncoder(); const x = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  const col = (i) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  const usados = new Set(); const nombreHoja = (n) => { let b = String(n || 'Hoja').replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Hoja'; let k = 2; let r = b; while (usados.has(r.toLowerCase())) r = b.slice(0, 28) + ' ' + k++; usados.add(r.toLowerCase()); return r; };
  const esPesos = (h) => /\$|importe|precio|valor|total \$|costo/i.test(String(h || ''));
  const hs = hojas.map(([nombre, cab, filas]) => {
    const fila = (f, r, cabecera) => `<row r="${r}">${f.map((c, i) => { const ref = col(i) + r;
      if (typeof c === 'number' && isFinite(c) && !cabecera) return `<c r="${ref}"${esPesos(cab?.[i]) ? ' s="2"' : ''}><v>${c}</v></c>`;
      return `<c r="${ref}" t="inlineStr"${cabecera ? ' s="1"' : ''}><is><t xml:space="preserve">${x(c)}</t></is></c>`; }).join('')}</row>`;
    const anchos = (cab || []).map((h, i) => Math.min(60, Math.max(10, String(h || '').length + 2, ...filas.slice(0, 300).map((f) => String(f[i] ?? '').length + 2))));
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${cab?.length ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : ''}${anchos.length ? `<cols>${anchos.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : ''}<sheetData>${cab?.length ? fila(cab, 1, true) : ''}${filas.map((f, j) => fila(f, j + (cab?.length ? 2 : 1))).join('')}</sheetData><pageSetup orientation="landscape"/></worksheet>`;
    return { nombre: nombreHoja(nombre), xml };
  });
  const files = [
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${hs.map((h, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${hs.map((h, i) => `<sheet name="${x(h.nombre)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${hs.map((h, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${hs.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`],
    ...hs.map((h, i) => [`xl/worksheets/sheet${i + 1}.xml`, h.xml]),
  ].map(([n, s]) => [n, enc.encode(s)]);
  return zipStore(files);
}
const XLSX_TIPO = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
function bajarXlsx(nombre, hojas) { descargar(nombre.replace(/\.xls$/, '') + (nombre.endsWith('.xlsx') ? '' : '.xlsx'), xlsxLibro(hojas), XLSX_TIPO); }
function descargar(nombre, contenido, tipo) {
  const blob = new Blob([contenido], { type: tipo });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nombre; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}
function xmlLibro(hojas) {
  const x = (v) => esc(v).replace(/\n/g, '&#10;');
  const hoja = (nombre, cab, filas) => `<Worksheet ss:Name="${x(nombre)}"><Table><Row>${cab.map((c) => `<Cell ss:StyleID="h"><Data ss:Type="String">${x(c)}</Data></Cell>`).join('')}</Row>${filas.map((f) => `<Row>${f.map((c) => typeof c === 'number' ? `<Cell><Data ss:Type="Number">${c}</Data></Cell>` : `<Cell><Data ss:Type="String">${x(c ?? '')}</Data></Cell>`).join('')}</Row>`).join('')}</Table></Worksheet>`;
  const sheets = hojas.map((h) => hoja(...h));
  return `<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Styles><Style ss:ID="h"><Font ss:Bold="1"/></Style></Styles>${sheets.join('')}</Workbook>`;
}
function xmlExcel() {
  const x = (v) => esc(v).replace(/\n/g, '&#10;');
  const hoja = (nombre, cab, filas) => [nombre, cab, filas];
  const sheets = [
    hoja('Stock materias primas', ['Materia prima', 'Unidad', 'Stock', 'Mínimo', 'Último precio por kg/l', 'Fecha precio'], S.mps.filter((m) => m.controlStock).map((m) => { const p = ultimoPrecio(m.id); return [m.nombre, m.unidad, stockMP(m.id), m.minimo || 0, p ? Math.round(p.porKg) : '', p ? fFecha(p.fecha) : '']; })),
    hoja('Stock helado', ['Sabor', ...ENVASES.map((e) => e.nombre)], S.helados.filter((h) => h.activa !== false).map((h) => [h.nombre, ...ENVASES.map((e) => stockHelado(h.id, e.id))])),
    hoja('Compras', ['Fecha', 'Materia prima', 'Marca', 'Cantidad', 'Unidad', 'Precio total', 'Nota', 'Anulada'], S.compras.map((c) => [fFecha(c.fecha), mpNombre(c.mp), c.marca, c.cantidad, mpPor(c.mp)?.unidad || '', c.precio || 0, c.nota, c.anulada ? 'sí' : ''])),
    hoja('Producciones', ['Fecha', 'Tipo', 'Producto', 'Tandas', ...ENVASES.map((e) => e.corto), 'Nota', 'Anulada'], S.producciones.map((p) => [fFecha(p.fecha), p.tipo === 'base' ? 'Base' : p.tipo === 'exprimido' ? 'Fruta preparada' : 'Helado', prodTitulo(p), p.mult || '', ...ENVASES.map((e) => p.envases?.[e.id] || 0), p.nota, p.anulada ? 'sí' : ''])),
    hoja('Consumos por lote', ['Fecha', 'Producción', 'Materia prima', 'Gramos', 'Marca del lote', 'Fecha compra'], S.producciones.filter((p) => !p.anulada).flatMap((p) => (p.consumos || []).flatMap((c) => (c.lotes?.length ? c.lotes : [{ compra: null, g: c.g }]).map((l) => { const co = S.compras.find((y) => y.id === l.compra); return [fFecha(p.fecha), prodTitulo(p), mpNombre(c.mp), l.g, co ? co.marca : 'sin lote', co ? fFecha(co.fecha) : '']; })))),
    hoja('Ajustes', ['Fecha', 'Qué', 'Envase', 'Calculado', 'Contado', 'Diferencia', 'Motivo', 'Nota'], S.ajustes.map((a) => [fFecha(a.fecha), a.tipo === 'mp' ? mpNombre(a.ref) : heladoPor(a.ref)?.nombre, a.envase || '', a.calculado, a.contado, a.delta, a.causa ? `${a.motivo}: ${a.causa.motivo}` : a.motivo, [a.causa?.nota, a.nota].filter(Boolean).join(' · ')])),
    hoja('Bases', ['ID', 'Versión', 'Activa', 'Nombre', 'Estado', 'Ingrediente', 'Nombre en receta', 'Cantidad', 'Unidad', 'Rendimiento declarado'], S.bases.flatMap((b) => b.ingredientes.map((i) => [b.id, b.version, b.activa ? 'sí' : 'histórica', b.nombre, ESTADO_BASE[b.estado]?.txt, mpNombre(i.mp), i.nombreOriginal || '', i.cant, i.unidad, b.rendimiento ?? 'sin dato']))),
    hoja('Helados', ['Sabor', 'Base', 'Extra', 'Gramos', ...ENVASES.map((e) => 'Peso ' + e.nombre)], S.helados.flatMap((h) => (h.extras.length ? h.extras : [{}]).map((x) => [h.nombre, h.base, x.mp ? mpNombre(x.mp) : '', x.cant || '', ...ENVASES.map((e) => Math.round(pesoEnvase(h, e.id).g))]))),
  ];
  return sheets;
}
/* ===================== Respaldo automático en Google Drive =====================
   Permiso drive.file: la app solo ve los archivos que ella misma crea. Un solo archivo, que se reemplaza en cada copia. */
const DRIVE_CLIENT = '94824513109-ir9d35c3csc7vb2uhgtpilbo6k7aamok.apps.googleusercontent.com';
const DRIVE_FILE = 'fatto-in-casa-respaldo.json';
const DRV = { token: null, exp: 0, fileId: null, timer: null, subiendo: false, error: '' };
try { const t = JSON.parse(sessionStorage.getItem('fatto-drv') || 'null'); if (t && t.exp > Date.now()) { DRV.token = t.token; DRV.exp = t.exp; } } catch (e) {}
const driveOk = () => !!DRV.token && DRV.exp > Date.now();
const ultMov = (x) => ['compras', 'producciones', 'ventas', 'ajustes', 'cierres', 'gastos', 'equipos'].flatMap((k) => (x?.[k] || []).map((o) => o.editado || o.creado || '')).sort().pop() || '';
function cargarGIS() {
  return new Promise((ok, mal) => { if (window.google?.accounts?.oauth2) return ok(); const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.onload = () => ok(); s.onerror = () => mal(new Error('No se pudo cargar Google (¿sin conexión?)')); document.head.appendChild(s); });
}
async function conectarDrive() {
  await cargarGIS();
  await new Promise((ok, mal) => {
    const tc = google.accounts.oauth2.initTokenClient({ client_id: DRIVE_CLIENT, scope: 'https://www.googleapis.com/auth/drive.file',
      callback: (r) => { if (r.error) { mal(new Error(r.error)); return; } if (google.accounts.oauth2.hasGrantedAllScopes && !google.accounts.oauth2.hasGrantedAllScopes(r, 'https://www.googleapis.com/auth/drive.file')) { mal(new Error('No marcaste el permiso de Drive. Tocá "Conectar Drive" de nuevo y marcá la casilla de Drive antes de Continuar.')); return; } DRV.token = r.access_token; DRV.exp = Date.now() + ((+r.expires_in || 3600) - 60) * 1000; try { sessionStorage.setItem('fatto-drv', JSON.stringify({ token: DRV.token, exp: DRV.exp })); } catch (e) {} ok(); },
      error_callback: (e) => mal(new Error(e?.type === 'popup_closed' ? 'Cerraste la ventana de Google' : 'Google no dio el permiso')) });
    tc.requestAccessToken({ prompt: S.config.drive?.conectado && !DRV.error ? '' : 'consent' });
  });
  S.config.drive = { ...(S.config.drive || {}), conectado: true }; DRV.subiendo = true; guardar(); DRV.subiendo = false;
}
async function dFetch(url, opt = {}) {
  const r = await fetch(url, { ...opt, headers: { ...(opt.headers || {}), Authorization: 'Bearer ' + DRV.token } });
  if (r.status === 401) { DRV.token = null; try { sessionStorage.removeItem('fatto-drv'); } catch (e) {} throw new Error('El permiso de Drive venció: tocá "Conectar Drive" de nuevo'); }
  if (!r.ok) {
    let j = null; try { j = await r.json(); } catch (e) {}
    const motivo = j?.error?.errors?.[0]?.reason || j?.error?.status || ''; const msg = j?.error?.message || '';
    if (/accessNotConfigured|SERVICE_DISABLED/i.test(motivo + msg)) throw new Error('La API de Google Drive no está habilitada en el proyecto "Fatto in Casa" de Google Cloud (buscá "Google Drive API" y tocá Habilitar). Después de habilitarla puede tardar unos minutos.');
    if (/insufficient|PERMISSION_DENIED|scope/i.test(motivo + msg)) { DRV.token = null; try { sessionStorage.removeItem('fatto-drv'); } catch (e) {} throw new Error('Google no dio permiso para guardar en Drive. Tocá "Conectar Drive" de nuevo y, en la pantalla de Google, marcá la casilla de Drive antes de Continuar.'); }
    throw new Error('Drive respondió ' + r.status + (msg ? ': ' + msg : ''));
  }
  return r;
}
async function archivoDrive() {
  if (DRV.fileId) return { id: DRV.fileId };
  const q = encodeURIComponent(`name='${DRIVE_FILE}' and trashed=false`);
  const r = await (await dFetch(`https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime%20desc&fields=files(id,modifiedTime)`)).json();
  const f = r.files?.[0] || null; if (f) DRV.fileId = f.id; return f;
}
/* Control de varios equipos (21/12/2026: un equipo con datos viejos pisó la copia buena). config.drive.visto = fecha de la copia de Drive
   que este equipo subió o trajo por última vez. Si la de Drive es otra, la guardó otro equipo: no se pisa sin preguntar. */
async function metaDrive() { const f = await archivoDrive(); if (!f) return null; return (await (await dFetch(`https://www.googleapis.com/drive/v3/files/${f.id}?fields=id,modifiedTime,appProperties`)).json()); }
async function fechaDrive() { const m = await metaDrive(); DRV.equipoDrive = m?.appProperties?.equipo || null; return m?.modifiedTime || null; }
/* Falsa alarma del 24/12/2026: el mismo celular subió dos veces seguidas y después se creyó "otro equipo".
   Cada equipo tiene su id (solo en este dispositivo, no viaja en el respaldo) y lo anota en el archivo de Drive al subir.
   Si la copia de Drive la subió este mismo equipo, no es de otro. Y si la de Drive no tiene nada que falte acá, tampoco hay riesgo. */
const EQUIPO = (() => { try { let id = localStorage.getItem('fatto-equipo'); if (!id) { id = 'eq-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); localStorage.setItem('fatto-equipo', id); } return id; } catch (e) { return 'eq-sin-id'; } })();
function driveIncluidoAca(d) {
  if (!d || !Array.isArray(d.bases)) return true;
  if (faltantes(d, S) !== 'ningún movimiento') return false;
  const clave = (xs, f) => new Set((xs || []).map(f));
  const bA = clave(S.bases, (b) => b.id + '|' + b.version), hA = clave(S.helados, (h) => h.id + '|' + (h.version || 1)), mA = clave(S.mps, (m) => m.id);
  return (d.bases || []).every((b) => bA.has(b.id + '|' + b.version)) && (d.helados || []).every((h) => hA.has(h.id + '|' + (h.version || 1))) && (d.mps || []).every((m) => mA.has(m.id));
}
function guardoOtroEquipo(fecha) {
  if (!fecha) return false;
  const c = S.config.drive || {}; if (c.visto) return c.visto !== fecha;
  return !c.ultimaSubida || new Date(fecha) - new Date(c.ultimaSubida) > 120000; /* equipos que todavía no anotaron "visto" */
}
const MSG_OTRO = 'Otro equipo guardó cambios en Drive. Tocá "Sincronizar ahora" antes de seguir cargando.';
/* Una sola subida a la vez (24/12/2026: al salir de la app se lanzaban dos juntas). */
function subirDrive(forzar) { const prev = DRV.cola || Promise.resolve(); const t = prev.catch(() => {}).then(() => subirDriveYa(forzar)); DRV.cola = t; return t; }
async function subirDriveYa(forzar) {
  if (!forzar) { const fd = await fechaDrive();
    if (guardoOtroEquipo(fd) && DRV.equipoDrive !== EQUIPO) { const d = await bajarDrive(); if (!driveIncluidoAca(d)) { DRV.otro = true; throw new Error(MSG_OTRO); } } }
  try { await subirComprobantes(); } catch (e) { DRV.error = 'Comprobantes: ' + e.message; }
  const f = await archivoDrive(); const b = 'fatto' + Date.now();
  const meta = { ...(f ? {} : { name: DRIVE_FILE, mimeType: 'application/json', description: 'Respaldo automático de la app Fatto in Casa' }), appProperties: { equipo: EQUIPO } };
  const cuerpo = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify({ ...sinBloqueo(S), historial: HIST || undefined })}\r\n--${b}--`;
  const r = await (await dFetch(`https://www.googleapis.com/upload/drive/v3/files${f ? '/' + f.id : ''}?uploadType=multipart&fields=id,modifiedTime`, { method: f ? 'PATCH' : 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body: cuerpo })).json();
  DRV.fileId = r.id; const ahora = new Date().toISOString();
  S.config.ultimoRespaldo = ahora; S.config.drive = { ...(S.config.drive || {}), conectado: true, ultimaSubida: ahora, ultMovSubido: ultMov(S), visto: r.modifiedTime, pendiente: false };
  DRV.subiendo = true; guardar(); DRV.subiendo = false; DRV.error = ''; DRV.otro = false;
  try { if (vista().v === 'inicio' && $('#modal').hidden) render(); } catch (e) {}
}
async function bajarDrive() { const f = await archivoDrive(); if (!f) return null; DRV.fechaBajada = await fechaDrive(); return (await dFetch(`https://www.googleapis.com/drive/v3/files/${f.id}?alt=media`)).json(); }
async function carpetaComprobantes() {
  const dv = S.config.drive || {}; if (dv.carpetaComp) return dv.carpetaComp;
  const q = encodeURIComponent("name='Fatto in Casa - comprobantes' and mimeType='application/vnd.google-apps.folder' and trashed=false");
  const r = await (await dFetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)`)).json();
  let id = r.files?.[0]?.id;
  if (!id) id = (await (await dFetch('https://www.googleapis.com/drive/v3/files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Fatto in Casa - comprobantes', mimeType: 'application/vnd.google-apps.folder' }) })).json()).id;
  S.config.drive = { ...(S.config.drive || {}), carpetaComp: id }; return id;
}
/* Sube a Drive las fotos de comprobantes que todavía no están allá. Devuelve cuántas subió. */
async function subirComprobantes() {
  const pend = S.compras.filter((c) => fotosDe(c.comprobante).some((f) => !f.driveId)); if (!pend.length) return 0;
  const carpeta = await carpetaComprobantes(); let n = 0;
  const limpio = (t) => String(t || '').replace(/[^\wáéíóúñÁÉÍÓÚÑ ]+/g, '');
  for (const c of pend) {
    const fs = fotosDe(c.comprobante);
    for (const [k, f] of fs.entries()) {
      if (f.driveId) continue;
      const blob = await fotoGet(f.id); if (!blob) continue;
      const ext = (f.tipo || '').includes('pdf') ? 'pdf' : 'jpg';
      const nombre = `${c.fecha}_${limpio(c.proveedor || mpNombre(c.mp))}_${limpio(c.proveedor ? '' : c.marca || 'sin marca')}${fs.length > 1 ? '_' + (k + 1) + 'de' + fs.length : ''}_${f.id}.${ext}`.replace(/__+/g, '_');
      const b = 'fattoimg' + Date.now(); const meta = { name: nombre, parents: [carpeta], description: `Comprobante de compra ${c.recibo || c.id}` };
      const cuerpo = new Blob([`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: ${f.tipo || 'image/jpeg'}\r\n\r\n`, blob, `\r\n--${b}--`]);
      const r = await (await dFetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body: cuerpo })).json();
      if (r.id) { for (const x of S.compras) for (const y of fotosDe(x.comprobante)) if (y.id === f.id) y.driveId = r.id; n++; }
    }
  }
  return n;
}
async function mostrarComprobante(c) {
  const box = $('#cp-box'); if (!box) return;
  const fs = fotosDe(c.comprobante); const partes = [];
  for (const [k, f] of fs.entries()) {
    let blob = await fotoGet(f.id);
    if (!blob && f.driveId && driveOk()) { try { blob = await (await dFetch(`https://www.googleapis.com/drive/v3/files/${f.driveId}?alt=media`)).blob(); await fotoPut(f.id, blob); } catch (e) { blob = null; } }
    const tit = fs.length > 1 ? `Foto ${k + 1} de ${fs.length}` : 'Foto del recibo';
    if (!blob) { partes.push(`<p class="hint">${tit}: ${f.driveId ? 'está en tu Drive. Conectá Drive (Respaldo) para verla en este equipo.' : 'quedó en el equipo donde se cargó la compra.'}</p>`); continue; }
    const url = URL.createObjectURL(blob);
    partes.push((blob.type || '').includes('pdf') ? `<a class="btn ghost wide" href="${url}" target="_blank" rel="noopener">Abrir PDF${fs.length > 1 ? ' (' + (k + 1) + ')' : ''}</a>` : `${fs.length > 1 ? `<p class="mut" style="margin:8px 0 4px">${tit}</p>` : ''}<a href="${url}" target="_blank" rel="noopener"><img src="${url}" alt="${tit}" style="width:100%;border-radius:12px;display:block"></a>`);
  }
  if (!$('#cp-box')) return;
  const enDrive = fs.every((f) => f.driveId);
  box.innerHTML = partes.join('') + `<p class="hint">Tocá una foto para verla grande. ${enDrive ? 'Guardado también en tu Drive (carpeta "Fatto in Casa - comprobantes").' : 'Solo en este dispositivo: se sube a Drive la próxima vez que se guarde la copia automática.'}</p>`;
}
/* Después de cada cambio, si hay permiso vigente, sube la copia (espera 15 s para juntar varios cambios). */
function programarDrive() {
  if (DRV.subiendo || !driveOk()) return;
  clearTimeout(DRV.timer);
  DRV.timer = setTimeout(async () => { try { await subirDrive(); } catch (e) { DRV.error = e.message; if (DRV.otro) toast(e.message, 'err'); } }, 15000);
}
function aplicarRespaldo(d) {
  if (d.historial) { HIST = d.historial; guardarHist(); delete d.historial; }
  const blq = S.config?.bloqueo, drv = S.config?.drive;
  S = d; S.config = S.config || {}; delete S.config.bloqueo; if (blq) S.config.bloqueo = blq; S.config.drive = { ...(drv || {}), ...(S.config.drive || {}), conectado: true, pendiente: false };
  S.migraciones = S.migraciones || []; migrar3();
  S.config.drive.visto = DRV.fechaBajada; S.config.drive.ultMovSubido = ultMov(S); DRV.error = ''; DRV.otro = false;
  DRV.subiendo = true; guardar(); DRV.subiendo = false;
}
/* Conectar y sincronizar: si en Drive hay movimientos más nuevos (de otro equipo), ofrece traerlos; si no, sube la copia de este equipo. */
async function sincronizarDrive(luego) {
  try {
    clearTimeout(DRV.timer);
    await conectarDrive(); toast('Conectado con Drive. Revisando…');
    const d = await bajarDrive(); const hay = d && Array.isArray(d.bases);
    const mD = ultMov(d), mA = ultMov(S), otro = hay && guardoOtroEquipo(DRV.fechaBajada);
    const fh = (iso) => (iso ? fFecha(iso) + ' ' + new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) : 'ninguno');
    const traer = () => { aplicarRespaldo(d); toast('Datos traídos de Drive', 'ok'); pila = [{ v: 'inicio' }]; render(); };
    const propios = mA > (S.config.drive?.ultMovSubido || '') || !!S.config.drive?.pendiente; /* este equipo tiene cambios sin subir */
    const mio = DRV.equipoDrive === EQUIPO, incluido = hay && driveIncluidoAca(d);
    if (hay && (otro && !mio) && !incluido && propios) { conflictoDrive(d, traer); return; }
    if (hay && !incluido && !propios && ((otro && !mio) || mD > mA)) {
      confirmar('Hay datos más nuevos en Drive', `Otro equipo guardó en Drive. Su último movimiento es del <b>${fh(mD)}</b>; en este equipo el último es del ${fh(mA)}.<br>¿Traigo la copia de Drive? Reemplaza lo de este equipo.`, 'Traer de Drive', traer);
      return;
    }
    await subirDrive(); toast('Copia guardada en Drive', 'ok'); render(); if (luego) luego();
  } catch (e) { DRV.error = e.message; toast(e.message, 'err'); render(); }
}
/* Los dos lados tienen cambios: se muestra qué se perdería de cada uno y elige el usuario. Nada se pisa sin una segunda confirmación. */
function faltantes(de, en) {
  const n = { compras: ['compra', 'compras'], producciones: ['producción', 'producciones'], ventas: ['venta', 'ventas'], ajustes: ['ajuste de stock', 'ajustes de stock'], cierres: ['cierre', 'cierres'], gastos: ['gasto', 'gastos'], equipos: ['equipo', 'equipos'] };
  return Object.keys(n).map((k) => { const ids = new Map((en[k] || []).map((o) => [o.id, o])); const c = (de[k] || []).filter((o) => { const x = ids.get(o.id); return !x || (o.editado || '') > (x.editado || ''); }).length; return c ? `${c} ${n[k][c === 1 ? 0 : 1]}` : ''; }).filter(Boolean).join(', ') || 'ningún movimiento';
}
function conflictoDrive(d, traer) {
  const enDrive = faltantes(d, S), aca = faltantes(S, d); const m = $('#modal');
  m.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="m-t"><h3 id="m-t">Los dos equipos tienen cambios</h3>
    <p>Otro equipo guardó en Drive y en este también cargaste cosas sin subir. Hay que elegir una de las dos copias.</p>
    <p><b>Solo en Drive:</b> ${enDrive}.<br><b>Solo en este equipo:</b> ${aca}.</p>
    <p>Si traés la de Drive, anotá antes lo de este equipo para volver a cargarlo.</p>
    <button class="btn primary wide" id="cd-traer">Traer de Drive</button>
    <button class="btn ghost danger-t wide" id="cd-subir">Subir la de este equipo</button>
    <button class="btn ghost wide" id="cd-no">Cancelar</button></div>`;
  m.hidden = false; const cerrar = () => (m.hidden = true);
  $('#cd-no').onclick = cerrar;
  $('#cd-traer').onclick = () => { cerrar(); confirmar('Traer de Drive', `Se pierde lo que está solo en este equipo: <b>${aca}</b>.`, 'Traer de Drive', traer, true); };
  $('#cd-subir').onclick = () => { cerrar(); confirmar('Pisar la copia de Drive', `Se pierde lo que está solo en Drive: <b>${enDrive}</b>.`, 'Subir la de este equipo', async () => { try { await subirDrive(true); toast('Copia guardada en Drive', 'ok'); } catch (e) { DRV.error = e.message; toast(e.message, 'err'); } render(); }, true); };
}

V.respaldo = () => {
  const ult = S.config.ultimoRespaldo;
  return { titulo: 'Respaldo', html: `
    <div class="card"><p class="big-name">${ult ? 'Último respaldo: ' + fFecha(ult) + ' ' + new Date(ult).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) : 'Todavía no hiciste un respaldo'}</p>
    <p class="mut">Los datos viven en este dispositivo. Con <b>Drive automático</b> conectado se copian solos a tu Drive; si no, guardá una copia manual al menos una vez por semana.</p></div>
    <h2 class="sec">Drive automático</h2>
    <div class="card">${driveOk() && !DRV.error ? `<p><b>Conectado.</b> Cada cambio se guarda solo en tu Drive (archivo <i>${DRIVE_FILE}</i>).${S.config.drive?.ultimaSubida ? ' Última copia: ' + fFecha(S.config.drive.ultimaSubida) + ' ' + new Date(S.config.drive.ultimaSubida).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) : ''}</p>` : DRV.error ? '' : `<p>${S.config.drive?.conectado ? 'Para esta sesión falta el permiso: tocá <b>Conectar Drive</b> (es un toque).' : 'Conectá tu cuenta de Google una vez y la app guarda sola una copia en tu Drive después de cada cambio.'}</p>`}
    ${DRV.error ? `<p class="warn-t">${esc(DRV.error)}</p>` : ''}
    <button class="btn ${driveOk() && !DRV.error ? 'ghost' : 'primary'} wide" id="r-dcon">${driveOk() && !DRV.error ? 'Sincronizar ahora' : 'Conectar Drive'}</button></div>
    <h2 class="sec">Copia manual</h2>
    <button class="btn ghost wide" id="r-drive">Guardar copia en Drive (menú compartir)</button>
    <p class="hint">Abre el menú de compartir: elegí <b>Drive</b> y guardala en una carpeta (por ejemplo "Fatto respaldos"). En la PC la recuperás desde Drive con "Recuperar o pasar a otro equipo".</p>
    <button class="btn ghost wide" id="r-json">Bajar copia completa (.json)</button>
    <button class="btn ghost wide" id="r-xls">Bajar planilla Excel</button>
    <button class="btn ghost wide" id="r-copy">Copiar copia completa al portapapeles</button>
    <h2 class="sec">Bloqueo con huella o PIN</h2>
    <button class="btn ghost wide" data-go="bloqueo">${bloqueo() ? 'Bloqueo activado: cambiar o desactivar' : 'Activar bloqueo de la app'}</button>
    <h2 class="sec">Lectura de recibos con IA</h2>
    <button class="btn ghost wide" data-go="ia-config">${iaClave() ? 'Clave cargada en este equipo: cambiar o borrar' : 'Configurar la clave (solo en este equipo)'}</button>
    <h2 class="sec">Actualizar recetas</h2>
    <p class="hint">Para un archivo <b>recetas-….json</b> con versiones nuevas de bases o fórmulas de helado. Suma lo nuevo y deja lo anterior como histórico. No toca stock, compras ni ventas.</p>
    <div class="form"><label for="r-rec">Archivo de recetas</label><input type="file" id="r-rec" accept=".json,application/json"></div>
    <button class="btn ghost wide" data-go="nutri-cargar">Cargar información nutricional (Desarrollo de helados)</button>
    <h2 class="sec">Recuperar o pasar a otro equipo</h2>
    <p class="hint">Elegí un archivo .json bajado de esta app. Reemplaza todos los datos de este dispositivo.</p>
    <div class="form"><label for="r-file">Archivo de respaldo</label><input type="file" id="r-file" accept=".json,application/json"></div>
    <h2 class="sec">Empezar de cero</h2>
    <button class="btn ghost danger-t wide" id="r-reset">Borrar movimientos (deja recetas y materias primas)</button>`,
    after() {
      const marcar = () => { S.config.ultimoRespaldo = new Date().toISOString(); guardar(); };
      const nombre = (ext) => `fatto-in-casa_${hoy()}.${ext}`;
      $('#r-json').onclick = () => { descargar(nombre('json'), JSON.stringify({ ...sinBloqueo(S), historial: HIST || undefined }), 'application/json'); marcar(); toast('Copia bajada. Guardala en Drive o en la PC.', 'ok'); setTimeout(render, 400); };
      $('#r-dcon').onclick = () => sincronizarDrive();
      $('#r-drive').onclick = async () => {
        const f = new File([JSON.stringify({ ...sinBloqueo(S), historial: HIST || undefined })], nombre('json'), { type: 'application/json' });
        try { if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f], title: 'Respaldo Fatto in Casa' }); marcar(); toast('Copia enviada. Revisá que haya quedado en Drive.', 'ok'); setTimeout(render, 400); return; } } catch (e) { if (e.name === 'AbortError') return; }
        descargar(f.name, JSON.stringify({ ...sinBloqueo(S), historial: HIST || undefined }), 'application/json'); marcar(); toast('Este equipo no deja compartir archivos: se bajó la copia. Subila a Drive desde Descargas.', 'ok'); setTimeout(render, 400);
      };
      $('#r-xls').onclick = () => { bajarXlsx(nombre('xlsx'), xmlExcel()); toast('Planilla bajada', 'ok'); };
      $('#r-copy').onclick = async () => { try { await navigator.clipboard.writeText(JSON.stringify({ ...sinBloqueo(S), historial: HIST || undefined })); marcar(); toast('Copiado. Pegalo en un archivo o en un mail a vos mismo.', 'ok'); render(); } catch (e) { toast('Este navegador no deja copiar. Usá "Bajar copia completa".', 'err'); } };
      $('#r-rec').onchange = (e) => importarRecetas(e.target.files[0]);
      $('#r-file').onchange = (e) => {
        const f = e.target.files[0]; if (!f) return;
        const r = new FileReader();
        r.onload = () => {
          let d; try { d = JSON.parse(r.result); } catch (er) { toast('El archivo no es un respaldo válido', 'err'); return; }
          if (!d || !Array.isArray(d.bases) || !Array.isArray(d.mps)) { toast('El archivo no es un respaldo de esta app', 'err'); return; }
          const fh = (iso) => iso ? fFecha(iso) + ' ' + new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) : '';
          const ultMov = (x) => ['compras', 'producciones', 'ventas', 'ajustes', 'cierres', 'gastos', 'equipos'].flatMap((k) => (x[k] || []).map((o) => o.editado || o.creado || '')).sort().pop() || '';
          const mA = ultMov(S), mF = ultMov(d); const viejo = mA && mA > mF ? `<b>Ojo: en este equipo hay movimientos más nuevos que en el archivo</b> (último acá: ${fh(mA)}; en el archivo: ${mF ? fh(mF) : 'ninguno'}). Si lo recuperás, esos se pierden.<br>` : '';
          confirmar('Recuperar respaldo', `${viejo}El archivo es del ${fh(d.actualizado || d.creado)} y tiene ${d.compras?.length || 0} compras y ${d.producciones?.length || 0} producciones. Reemplaza todo lo que hay en este dispositivo.`, 'Reemplazar', () => { if (d.historial) { HIST = d.historial; guardarHist(); delete d.historial; } const blq = S.config?.bloqueo, drv = S.config?.drive; S = d; S.config = S.config || {}; delete S.config.bloqueo; if (blq) S.config.bloqueo = blq; S.config.drive = { ...(S.config.drive || {}), visto: drv?.visto, ultimaSubida: drv?.ultimaSubida, ultMovSubido: drv?.ultMovSubido }; S.migraciones = S.migraciones || []; migrar3(); guardar(); toast('Respaldo recuperado', 'ok'); pila = [{ v: 'inicio' }]; render(); }, true);
        };
        r.readAsText(f);
      };
      $('#r-reset').onclick = () => confirmar('Borrar todo', 'Se borran compras, producciones, helados y ajustes de este dispositivo. Las bases y materias primas quedan. Bajá una copia antes si la necesitás. No se puede deshacer.', 'Borrar todo', () => { S = estadoInicial({ fuente: S.fuente, mps: S.mps, bases: S.bases.filter((b) => b.activa) }); guardar(); pila = [{ v: 'inicio' }]; render(); toast('Datos reiniciados'); }, true);
    } };
};

/* ---------- render ---------- */


/* ===================== Reportes (solo lectura) ===================== */
const isoMas = (iso, d) => { const x = new Date(iso + 'T12:00:00'); x.setDate(x.getDate() + d); return x.toISOString().slice(0, 10); };
function rangoRep(per, ref) {
  if (per === 'todo') return { desde: '0000-01-01', hasta: '9999-12-31', txt: 'Todo', prev: ref, next: ref };
  const d = new Date(ref + 'T12:00:00');
  if (per === 'dia') return { desde: ref, hasta: ref, txt: fFecha(ref), prev: isoMas(ref, -1), next: isoMas(ref, 1) };
  if (per === 'semana') { const l = lunesDe(ref); return { desde: l, hasta: isoMas(l, 6), txt: `Semana del ${fFecha(l)} al ${fFecha(isoMas(l, 6))}`, prev: isoMas(l, -7), next: isoMas(l, 7) }; }
  if (per === 'mes') { const y = d.getFullYear(), m = d.getMonth(); const f = (yy, mm) => new Date(yy, mm, 15, 12).toISOString().slice(0, 10); const ult = new Date(y, m + 1, 0, 12).toISOString().slice(0, 10); return { desde: `${y}-${String(m + 1).padStart(2, '0')}-01`, hasta: ult, txt: `${MESES[m]} ${y}`, prev: f(y, m - 1), next: f(y, m + 1) }; }
  if (per === 'temporada') { const t = periodoDe('temporada', ref); return { desde: t.desde, hasta: t.hasta, txt: t.nom, sub: t.sub, prev: isoMas(t.desde, -1), next: isoMas(t.hasta, 1), t }; }
  const y = d.getFullYear(); return { desde: `${y}-01-01`, hasta: `${y}-12-31`, txt: String(y), prev: `${y - 1}-06-15`, next: `${y + 1}-06-15` };
}
const enRango = (f, r) => f >= r.desde && f <= r.hasta;
/* La venta del local se registra en el cierre del lunes y corresponde a la semana anterior: se fecha el domingo previo. */
const fechaVenta = (v) => (v.tipo === 'local' ? isoMas(v.fecha, -1) : v.fecha);
function datosReporte(tipo, r, F = {}) {
  if (tipo === 'resultados') return datosResultados(r, F);
  const okSabor = (hid) => !F.sabor || hid === F.sabor;
  const esEnvaseMP = (mp) => Object.values(ENV_MP).some((e) => e.id === mp);
  const T = { titulo: '', resumen: [], tablas: [] }; // tablas: { nombre, cab, filas, totales? }
  if (tipo === 'prod') {
    const ps = prodsValidas().filter((p) => enRango(p.fecha, r)).filter((p) => p.tipo !== 'helado' || (okSabor(p.helado) && (!F.envase || p.envases?.[F.envase] > 0))).filter((p) => !F.sabor || p.tipo === 'helado' || (p.tipo === 'base' && heladoPor(F.sabor)?.base === p.base));
    const bases = {}; ps.filter((p) => p.tipo === 'base').forEach((p) => { const n = prodTitulo({ ...p, mult: 1 }); const o = (bases[n] = bases[n] || { t: 0, n: 0, g: 0 }); o.t += p.mult || 1; o.n++; o.g += kgBaseProd(p); });
    const hs = {}; ps.filter((p) => p.tipo === 'helado').forEach((p) => { const n = heladoPor(p.helado)?.nombre || '?'; const o = (hs[n] = hs[n] || { env: {}, kg: 0, n: 0 }); ENVASES.forEach((e) => (o.env[e.id] = (o.env[e.id] || 0) + (p.envases?.[e.id] || 0))); o.kg += kgHelado(p); o.n++; });
    const ex = {}; ps.filter((p) => p.tipo === 'exprimido').forEach((p) => { const n = frutaDe(p).nombre; const o = (ex[n] = ex[n] || { f: 0, j: 0 }); o.f += p.limonG; o.j += p.jugoG; });
    const totEnv = Object.fromEntries(ENVASES.map((e) => [e.id, Object.values(hs).reduce((a, o) => a + o.env[e.id], 0)]));
    T.resumen = [['Tandas de base', fNum(Object.values(bases).reduce((a, o) => a + o.t, 0), 1)], ...ENVASES.map((e) => [e.corto, fNum(totEnv[e.id])]), ['Helado envasado (estimado)', fG(Object.values(hs).reduce((a, o) => a + o.kg, 0))]];
    T.tablas.push({ nombre: 'Helado por sabor', cab: ['Sabor', ...ENVASES.map((e) => e.col), 'Kg'], filas: Object.entries(hs).sort((a, b) => b[1].kg - a[1].kg).map(([n, o]) => [n, ...ENVASES.map((e) => o.env[e.id]), Math.round(o.kg) / 1000]) });
    T.tablas.push({ nombre: 'Bases', cab: ['Base', 'Tandas', 'Kg'], filas: Object.entries(bases).sort((a, b) => b[1].t - a[1].t).map(([n, o]) => [n, Math.round(o.t * 100) / 100, Math.round(o.g) / 1000]) });
    if (Object.keys(ex).length) T.tablas.push({ nombre: 'Exprimidos', cab: ['Fruta', 'Kg fruta', 'Kg jugo', '% jugo'], filas: Object.entries(ex).map(([n, o]) => [n, o.f / 1000, o.j / 1000, Math.round((o.j / o.f) * 100)]) });
  } else if (tipo === 'ventas') {
    /* Reporte de ventas (ampliado 7/12/2026 a pedido del usuario): día, semana, mes o temporada.
       Local = cierre del lunes, fechado el domingo anterior (cuenta en la semana que terminó). Gastronomía con cliente y factura.
       Semanas anteriores a la app: unidades del historial de ventas importado (sin importe), salvo que la app tenga un cierre de esa semana.
       Las bajas de stock van aparte: no son venta. */
    const okCanal = (c) => !F.canal || F.canal === c;
    const vs = ventasValidas().filter((v) => enRango(fechaVenta(v), r) && okSabor(v.helado) && (!F.envase || v.envase === F.envase) && okCanal(v.tipo === 'local' ? 'local' : 'gastro') && (!F.cliente || v.cliente === F.cliente));
    const imp = (v) => v.cantidad * (v.precioUnit || 0);
    const loc = vs.filter((v) => v.tipo === 'local'), gas = vs.filter((v) => v.tipo !== 'local');
    const semCierre = new Set((S.cierres || []).filter((c) => !c.anulado && !c.inicial).map((c) => lunesDe(isoMas(c.fecha, -1))));
    const hist = !HIST || F.cliente || F.canal === 'gastro' ? [] : HIST.filas.filter((f) => !HIST_MALAS.includes(f[7]) && f[6] > 0 && enRango(isoMas(f[3], 6), r) && !semCierre.has(f[3]) && (!F.envase || f[1] === F.envase)).map((f) => ({ h: heladoPorNombre(f[2]), nom: f[2], e: f[1], u: f[6], l: f[3] })).filter((x) => !F.sabor || x.h?.id === F.sabor);
    const uEnv = (e) => vs.filter((v) => v.envase === e).reduce((a, v) => a + v.cantidad, 0) + hist.filter((x) => x.e === e).reduce((a, x) => a + x.u, 0);
    const bj = bajasDe(r.desde, r.hasta).filter((a) => okSabor(a.ref) && (!F.envase || a.envase === F.envase));
    const envTxt = (o) => ENVASES.filter((e) => o[e.id]).map((e) => `${fNum(o[e.id])} ${e.corto.toLowerCase()}`).join(' · ') || '0';
    const bjEnv = {}; bj.forEach((a) => (bjEnv[a.envase] = (bjEnv[a.envase] || 0) - a.delta));
    T.resumen = [['Total $', fPesos(vs.reduce((a, v) => a + imp(v), 0))], ['Local (cierres del lunes)', fPesos(loc.reduce((a, v) => a + imp(v), 0))], ['Gastronomía', fPesos(gas.reduce((a, v) => a + imp(v), 0))], ...ENVASES.map((e) => [e.corto, fNum(uEnv(e.id))]),
      ...(hist.length ? [['Del historial (sin importe)', `${new Set(hist.map((x) => x.l)).size} semanas`]] : []), ['Bajas de stock (no son venta)', envTxt(bjEnv)]];
    const porSabor = {}; const sum = (n, e, u, i) => { const o = (porSabor[n] = porSabor[n] || { env: {}, imp: 0 }); o.env[e] = (o.env[e] || 0) + u; o.imp += i; };
    vs.forEach((v) => sum(heladoPor(v.helado)?.nombre || '?', v.envase, v.cantidad, imp(v))); hist.forEach((x) => sum(x.h?.nombre || x.nom, x.e, x.u, 0));
    T.tablas.push({ nombre: 'Ventas por sabor', cab: ['Sabor', ...ENVASES.map((e) => e.col), 'Importe $'], filas: Object.entries(porSabor).sort((a, b) => b[1].env.pote - a[1].env.pote || b[1].imp - a[1].imp || a[0].localeCompare(b[0])).map(([n, o]) => [n, ...ENVASES.map((e) => o.env[e.id] || 0), M2(o.imp)]) });
    if (r.desde !== r.hasta) {
      const sem = {}; const ss = (l) => (sem[l] = sem[l] || { env: {}, imp: 0, f: new Set() });
      vs.forEach((v) => { const o = ss(lunesDe(fechaVenta(v))); o.env[v.envase] = (o.env[v.envase] || 0) + v.cantidad; o.imp += imp(v); o.f.add(v.tipo === 'local' ? 'cierre' : 'gastronomía'); });
      hist.forEach((x) => { const o = ss(x.l); o.env[x.e] = (o.env[x.e] || 0) + x.u; o.f.add('historial'); });
      T.tablas.push({ nombre: 'Por semana', cab: ['Semana (lunes)', ...ENVASES.map((e) => e.col), 'Importe $', 'Origen'], filas: Object.keys(sem).sort().map((l) => [fFecha(l), ...ENVASES.map((e) => sem[l].env[e.id] || 0), M2(sem[l].imp), [...sem[l].f].join(' + ')]) });
    }
    const cli = {}; gas.forEach((v) => { const o = (cli[v.cliente || 'sin cliente'] = cli[v.cliente || 'sin cliente'] || { fac: new Set(), u: 0, imp: 0 }); if (v.factura) o.fac.add(v.factura); o.u += v.cantidad; o.imp += imp(v); });
    if (gas.length) T.tablas.push({ nombre: 'Gastronomía por cliente', cab: ['Cliente', 'Facturas', 'Envases', 'Importe $'], filas: Object.entries(cli).sort((a, b) => b[1].imp - a[1].imp).map(([n, o]) => [n, [...o.fac].join(', '), o.u, M2(o.imp)]) });
    if (bj.length) { const g = {}; bj.forEach((a) => { const k = a.motivo + '|' + (heladoPor(a.ref)?.nombre || '?'); const o = (g[k] = g[k] || {}); o[a.envase] = (o[a.envase] || 0) - a.delta; });
      T.tablas.push({ nombre: 'Bajas de stock (sin venta)', cab: ['Motivo', 'Sabor', ...ENVASES.map((e) => e.col)], filas: Object.entries(g).sort().map(([k, o]) => [...k.split('|'), ...ENVASES.map((e) => o[e.id] || 0)]) }); }
    T.tablas.push({ nombre: 'Detalle de ventas', soloExcel: true, cab: ['Fecha', 'Canal', 'Cierre / factura', 'Cliente', 'Sabor', 'Envase', 'Cantidad', 'Precio unitario $', 'Importe $'], filas: [...vs].sort((a, b) => (fechaVenta(a) + (a.creado || '')).localeCompare(fechaVenta(b) + (b.creado || ''))).map((v) => [fFecha(fechaVenta(v)), v.tipo === 'local' ? 'Local' : 'Gastronomía', v.tipo === 'local' ? 'Cierre del ' + fFecha(v.fecha) : v.factura || '', v.cliente || '', heladoPor(v.helado)?.nombre || '', ENVASES.find((e) => e.id === v.envase)?.nombre || '', v.cantidad, v.precioUnit || 0, M2(imp(v))]) });
    if (bj.length) T.tablas.push({ nombre: 'Detalle de bajas', soloExcel: true, cab: ['Fecha', 'Sabor', 'Envase', 'Cantidad', 'Motivo', 'Nota'], filas: bj.map((a) => [fFecha(a.fecha), heladoPor(a.ref)?.nombre || '', ENVASES.find((e) => e.id === a.envase)?.nombre || '', -a.delta, a.motivo, a.nota || '']) });
    if (hist.length) T.tablas.push({ nombre: 'Historial (planilla)', soloExcel: true, cab: ['Semana (lunes)', 'Sabor', 'Envase', 'Unidades'], filas: hist.sort((a, b) => a.l.localeCompare(b.l) || a.nom.localeCompare(b.nom)).map((x) => [fFecha(x.l), x.h?.nombre || x.nom, ENVASES.find((e) => e.id === x.e)?.nombre || x.e, x.u]) });
    T.nota = `La venta del local sale del cierre del lunes y se cuenta en la semana que terminó: en la vista Día aparece en el domingo anterior al cierre. ${hist.length ? 'Las semanas anteriores a la app salen del historial de ventas importado (unidades, sin importe). ' : ''}Las bajas de stock no suman como venta. El detalle de cada venta está en el Excel.`;
  } else if (tipo === 'compras') {
    const cs = S.compras.filter((c) => !c.anulada && !c.exprimido && !c.inicial && enRango(c.fecha, r) && (!F.mp || c.mp === F.mp) && (!F.clase || (F.clase === 'envases' ? esEnvaseMP(c.mp) : !esEnvaseMP(c.mp))));
    const pm = {}; cs.forEach((c) => { const m = mpPor(c.mp); const o = (pm[c.mp] = pm[c.mp] || { n: m?.nombre || c.mp, u: m?.unidad || '', cant: 0, imp: 0, k: 0, sinP: 0 }); o.cant += c.cantidad; o.imp += c.precio || 0; o.k++; if (!(c.precio > 0)) o.sinP++; });
    T.resumen = [['Gasto total', fPesos(cs.reduce((a, c) => a + (c.precio || 0), 0))], ['Compras registradas', fNum(cs.length)], ['Insumos distintos', fNum(Object.keys(pm).length)]];
    T.tablas.push({ nombre: 'Compras por insumo', cab: ['Insumo', 'Cantidad', 'Unidad', 'Importe $', 'Precio promedio'], filas: Object.values(pm).sort((a, b) => b.imp - a.imp).map((o) => { const kg = o.u === 'g' || o.u === 'ml'; return [o.n + (o.sinP ? ' (' + o.sinP + ' sin precio)' : ''), kg ? o.cant / 1000 : o.cant, o.u === 'g' ? 'kg' : o.u === 'ml' ? 'l' : o.u, M2(o.imp), o.cant ? M2(kg ? (o.imp / o.cant) * 1000 : o.imp / o.cant) : '']; }) });
    T.tablas.push({ nombre: 'Detalle de compras', cab: ['Fecha', 'Insumo', 'Marca', 'Cantidad', 'Importe $'], filas: cs.sort((a, b) => a.fecha.localeCompare(b.fecha)).map((c) => [fFecha(c.fecha), mpNombre(c.mp), c.marca || '', fCant(c.cantidad, mpPor(c.mp)?.unidad || ''), c.precio || 0]) });
  } else {
    const vistos = new Set();
    const ps = prodsValidas().filter((p) => p.tipo === 'helado' && enRango(p.fecha, r)).filter((p) => { if (!p.grupo) return true; if (vistos.has(p.grupo)) return false; vistos.add(p.grupo); return true; }).map((p) => ({ p, m: mermaDe(p), nom: [...new Set(grupoDe(p).map((x) => heladoPor(x.helado)?.nombre || ''))].join(' + ') })).filter((x) => x.m && (!F.sabor || grupoDe(x.p).some((y) => y.helado === F.sabor)));
    const g = {}; ps.forEach((x) => { const o = (g[x.nom] = g[x.nom] || { b: 0, m: 0, n: 0 }); o.b += x.m.gBase; o.m += x.m.merma; o.n++; });
    const tb = ps.reduce((a, x) => a + x.m.gBase, 0), tm = ps.reduce((a, x) => a + x.m.merma, 0);
    T.resumen = [['Merma total', fG(tm)], ['Base hecha', fG(tb)], ['Merma %', tb ? fPct(tm / tb) : '—']];
    T.tablas.push({ nombre: 'Mermas por sabor', cab: ['Sabor', 'Producciones', 'Kg base', 'Kg merma', '% merma'], filas: Object.entries(g).sort((a, b) => b[1].m / b[1].b - a[1].m / a[1].b).map(([n, o]) => [n, o.n, M2(o.b) / 1000, M2(o.m) / 1000, o.b ? M2((o.m / o.b) * 100) : '']) });
    T.nota = 'Merma = base hecha − base usada (helado envasado − agregados). Aproximada mientras el peso de los envases sea provisorio.';
  }
  return T;
}
/* ===================== Hoja de resultados (solo lectura) ===================== */
const GASTO_CAT = ['Luz', 'Gas', 'Agua', 'Alquiler', 'Internet y teléfono', 'Sueldos', 'Impuestos y tasas', 'Mantenimiento', 'Limpieza', 'Transporte', 'Otros'];
const gastosValidos = () => (S.gastos || []).filter((g) => !g.anulado);
/* Parte que absorbe el negocio (los gastos de la casa se cargan enteros con el % que corresponde a la heladería) */
const gananciaObj = () => S.config?.gananciaObj ?? 20;
const gastoNeg = (g) => (g.monto * (g.pct ?? 100)) / 100;
/* Costo real de una producción de helado. La base del grupo se reparte entre los sabores según la base que usó cada uno (helado − agregados).
   El costo de la base incluye lo que se tiró (merma). Los envases van aparte. */
function costoRealHelado(p) {
  const miembros = grupoDe(p); if (!miembros.includes(p)) miembros.push(p);
  const bs = [...new Set(miembros.flatMap(basesDe))].map((id) => S.producciones.find((x) => x.id === id)).filter((x) => x && !x.anulada);
  const faltan = new Set();
  if (!bs.length && !(p.restosUsados || []).length) return { sinBase: true, faltan: ['base sin vincular'] };
  const cb = bs.map((b) => costoConsumos(b.consumos)).reduce((a, c) => { c.faltan.forEach((f) => faltan.add(f)); return a + c.total; }, 0);
  const usada = baseUsadaProd;
  const tot = miembros.reduce((a, m) => a + usada(m), 0), totKg = miembros.reduce((a, m) => a + kgHelado(m), 0);
  const parte = tot > 0 ? usada(p) / tot : totKg > 0 ? kgHelado(p) / totKg : 1 / miembros.length;
  const ce = costoConsumos((p.consumos || []).filter((c) => !c.envase)); ce.faltan.forEach((f) => faltan.add(f));
  const cEnv = costoConsumos((p.consumos || []).filter((c) => c.envase));
  /* restos de helado usados: entran al costo de esta producción; el resto guardado se lleva su parte */
  let cRes = 0, resAbierta = false;
  for (const r of p.restosUsados || []) { const src = S.producciones.find((x) => x.id === r.prod); const c = src && !src.anulada ? costoRealHelado(src) : null; if (!c || c.sinBase || c.porKgSal == null) { faltan.add('costo del resto de helado'); continue; } c.faltan.forEach((f) => faltan.add(f)); if (c.abierta) resAbierta = true; cRes += (c.porKgSal * r.g) / 1000; }
  const total = cb * parte + ce.total + cRes, kg = kgHelado(p), kgSal = kg + restoG(p);
  const porKgSal = kgSal ? (total / kgSal) * 1000 : null, helado = kgSal ? (total * kg) / kgSal : total;
  return { helado, base: cb * parte, extras: ce.total, restos: cRes, guardado: total - helado, envases: cEnv.total, kg, porKg: kg ? (helado / kg) * 1000 : null, porKgSal, faltan: [...faltan], abierta: bs.some(baseAbierta) || resAbierta };
}
/* Costo por kg de un sabor: promedio ponderado de sus producciones con costo completo hasta la fecha. Si no hay ninguna, el teórico de la fórmula. */
/* Costo de una unidad con envase. Real: costo/kg de las producciones (ya incluye merma) × peso. Teórico: tanda ÷ rinde (incluye merma); sin rinde, por kilo. */
function costoUnidad(h, env, ck) {
  const ce = precioUnitUltimo(ENV_MP[env].id) || 0;
  if (!ck.real && h.rinde?.[env] > 0) { const t = costoTeoricoHelado(h); if (t) return t.total / h.rinde[env] + ce; }
  return (ck.porKg * pesoEnvase(h, env).g) / 1000 + ce;
}
function costoKgSabor(hid, hasta) {
  const xs = prodsValidas().filter((p) => p.tipo === 'helado' && p.helado === hid && p.fecha <= hasta && p.kgEstimados > 0).map(costoRealHelado).filter((c) => !c.sinBase && !c.abierta && !c.faltan.length && c.kg > 0);
  if (xs.length) { const kg = xs.reduce((a, c) => a + c.kg, 0); return { porKg: (xs.reduce((a, c) => a + c.helado, 0) / kg) * 1000, real: true, n: xs.length }; }
  const h = heladoPor(hid); const t = h && costoTeoricoHelado(h);
  if (t && !t.faltan.length && t.porKg > 0) return { porKg: t.porKg, real: false, n: 0 };
  return null;
}
const temporadasHist = () => (HIST ? [...new Set(HIST.filas.map((f) => f[0]))].sort() : []);
function fuenteMezcla() { const ts = temporadasHist(); const f = S.config?.mezcla; if (f === 'periodo' || ts.includes(f)) return f; return ts.length > 1 ? ts[ts.length - 2] : ts[0] || 'periodo'; }
/* Unidades vendidas por sabor y presentación según la fuente elegida (temporada del historial o ventas de la app en el período). */
function mezclaVentas(r, fuenteForzada) {
  const fuente = fuenteForzada || fuenteMezcla(); const porEnv = {}; const fuera = new Set();
  const sumar = (nombreOId, env, n, esId) => { if (!(n > 0)) return; const h = esId ? heladoPor(nombreOId) : heladoPorNombre(nombreOId); if (!h || h.activa === false) { fuera.add(esId ? h?.nombre || '?' : nombreOId); return; } const o = (porEnv[env] = porEnv[env] || {}); o[h.id] = (o[h.id] || 0) + n; };
  /* 'movil' (pedido del usuario 18/12/2026, "andá actualizando con las ventas que vamos recolectando"): últimas 52 semanas,
     historial de planillas hasta el 30/11/2026 + ventas cargadas en la app desde el 1/12/2026. Se actualiza sola con cada venta y cierre. */
  if (fuente === 'movil') { const d = isoMas(hoy(), -364); (HIST?.filas || []).filter((f) => f[3] >= d && f[3] < '2026-12-01').forEach((f) => sumar(f[2], f[1], f[6], false)); ventasValidas().filter((v) => fechaVenta(v) >= d && fechaVenta(v) >= '2026-12-01').forEach((v) => sumar(v.helado, v.envase, v.cantidad, true)); return { fuente, txt: `últimas 52 semanas: del ${fFecha(d)} al ${fFecha(hoy())}, historial + ventas de la app`, porEnv, fuera: [...fuera] }; }
  if (fuente === 'periodo') ventasValidas().filter((v) => enRango(fechaVenta(v), r)).forEach((v) => sumar(v.helado, v.envase, v.cantidad, true));
  else { /* temporada: historial hasta el 30/11/2026 + ventas de la app desde el 1/12/2026 (antes la temporada en curso no sumaba diciembre) */
    HIST.filas.filter((f) => f[0] === fuente && f[3] < '2026-12-01').forEach((f) => sumar(f[2], f[1], f[6], false));
    ventasValidas().filter((v) => fechaVenta(v) >= '2026-12-01' && periodoDe('temporada', fechaVenta(v)).t?.id === fuente).forEach((v) => sumar(v.helado, v.envase, v.cantidad, true)); }
  return { fuente, txt: fuente === 'periodo' ? 'ventas cargadas en la app en este período' : `temporada ${fuente}: historial y ventas de la app`, porEnv, fuera: [...fuera] };
}
function datosResultados(r, F = {}) {
  const T = { titulo: '', resumen: [], tablas: [], avisos: [] };
  const vs = ventasValidas().filter((v) => enRango(fechaVenta(v), r) && (!F.sabor || v.helado === F.sabor) && (!F.envase || v.envase === F.envase) && (!F.canal || (F.canal === 'local' ? v.tipo === 'local' : v.tipo !== 'local')));
  const ck = {}; const cKg = (hid) => (hid in ck ? ck[hid] : (ck[hid] = costoKgSabor(hid, r.hasta)));
  const cEnv = {}; ENVASES.forEach((e) => (cEnv[e.id] = precioUnitUltimo(ENV_MP[e.id].id)));
  let cHel = 0, kgC = 0, kgV = 0, maxKg = null, ing = 0, ingC = 0, costo = 0, ingSin = 0, teor = new Set(), sinCosto = new Set(), sinEnv = new Set(), pesoProv = false;
  const porSabor = {}, porEnv = {};
  for (const v of vs) {
    const h = heladoPor(v.helado), nom = h?.nombre || '?', imp = v.cantidad * (v.precioUnit || 0); ing += imp;
    const c = h ? cKg(h.id) : null; const pe = h ? pesoEnvase(h, v.envase) : null; if (pe?.prov) pesoProv = true;
    const ce = cEnv[v.envase]; if (ce == null) sinEnv.add(ENVASES.find((e) => e.id === v.envase)?.nombre);
    const s = (porSabor[nom] = porSabor[nom] || { u: 0, kg: 0, ing: 0, ingC: 0, costo: 0, sin: 0, teor: false, porKg: c?.porKg });
    const ke = `${v.envase}|${v.tipo === 'local' ? 'Local' : 'Gastronomía'}`; const e = (porEnv[ke] = porEnv[ke] || { u: 0, ing: 0, uC: 0, ingC: 0, costo: 0 });
    s.u += v.cantidad; s.ing += imp; e.u += v.cantidad; e.ing += imp;
    if (pe) { s.kg += (v.cantidad * pe.g) / 1000; kgV += (v.cantidad * pe.g) / 1000; }
    if (!c) { sinCosto.add(nom); s.sin += imp; ingSin += imp; continue; }
    if (!c.real) { teor.add(nom); s.teor = true; }
    const cu = costoUnidad(h, v.envase, c), cv = cu * v.cantidad;
    cHel += (c.porKg * pe.g * v.cantidad) / 1000; kgC += (pe.g * v.cantidad) / 1000; if (!maxKg || c.porKg > maxKg.porKg) maxKg = { porKg: c.porKg, nom };
    costo += cv; ingC += imp; s.ingC += imp; s.costo += cv; e.uC += v.cantidad; e.ingC += imp; e.costo += cv;
  }
  const margen = ingC - costo;
  // Merma valorada y en qué se fue la plata (consumos de las producciones del período)
  const vistos = new Set(); let mermaG = 0, mermaPesos = 0;
  for (const p of prodsValidas().filter((x) => x.tipo === 'helado' && enRango(x.fecha, r))) {
    const k = p.grupo || p.id; if (vistos.has(k)) continue; vistos.add(k);
    if (F.sabor && !grupoDe(p).some((y) => y.helado === F.sabor)) continue;
    const m = mermaDe(p); if (!m || m.abierta || m.merma <= 0) continue;
    const bs = [...new Set(grupoDe(p).flatMap(basesDe))].map((id) => S.producciones.find((x) => x.id === id)).filter(Boolean);
    const cb = bs.map((b) => costoConsumos(b.consumos)); if (cb.some((c) => c.faltan.length)) continue;
    mermaG += Math.min(m.merma, m.gBase); mermaPesos += (cb.reduce((a, c) => a + c.total, 0) / m.gBase) * Math.min(m.merma, m.gBase);
  }
  const ins = {};
  for (const p of prodsValidas().filter((x) => (x.tipo === 'base' || x.tipo === 'helado') && enRango(x.fecha, r))) {
    if (F.sabor && !(p.tipo === 'helado' ? p.helado === F.sabor : heladoPor(F.sabor)?.base === p.base)) continue;
    for (const c of p.consumos || []) { const cc = costoConsumos([c]); const n = mpNombre(c.mp); const o = (ins[n] = ins[n] || { pesos: 0, cant: 0, u: c.unidad, sin: false }); o.pesos += cc.total; o.cant += c.g; if (cc.faltan.length) o.sin = true; }
  }
  const totIns = Object.values(ins).reduce((a, o) => a + o.pesos, 0);
  const gs = F.sabor || F.envase || F.canal ? [] : gastosValidos().filter((g) => enRango(g.fecha, r));
  const totG = gs.reduce((a, g) => a + gastoNeg(g), 0);
  const compras = S.compras.filter((c) => !c.anulada && !c.exprimido && !c.inicial && enRango(c.fecha, r)).reduce((a, c) => a + (c.precio || 0), 0);
  T.resumen = [['Ventas', fPesos(ing)], ['Costo de lo vendido', fPesos(costo)], ['Margen bruto', `${fPesos(margen)}${ingC ? ' (' + fPct(margen / ingC) + ')' : ''}`]];
  if (ingSin) T.resumen.push(['Ventas todavía sin costo', fPesos(ingSin)]);
  if (!F.sabor && !F.envase && !F.canal) { T.resumen.push(['Gastos fijos', fPesos(totG)]); T.resumen.push(['Resultado', fPesos(margen - totG)]);
    const hF = r.hasta < hoy() ? r.hasta : hoy(), dF = r.desde > '2026-12-01' ? r.desde : '2026-12-01', dias = Math.round((new Date(hF + 'T12:00:00') - new Date(dF + 'T12:00:00')) / 864e5) + 1, dg = dias > 0 ? (equiposValidos().reduce((a, e) => a + desgasteMes(e), 0) * dias * 12) / 365 : 0;
    if (dg) T.resumen.push(['Desgaste de equipos', fPesos(dg)], ['Resultado después del desgaste', fPesos(margen - totG - dg)]); }
  T.resumen.push(['Merma (base tirada)', mermaG ? `${fG(mermaG)} · ${fPesos(mermaPesos)}` : '—'], ['Compras del período (informativo)', fPesos(compras)]);
  T.tablas.push({ nombre: 'Dónde ganás por sabor', cab: ['Sabor', 'Envases', 'Ventas $', 'Costo $', 'Margen $', 'Margen %', 'Costo $/kg'], filas: Object.entries(porSabor).sort((a, b) => (b[1].ingC - b[1].costo) - (a[1].ingC - a[1].costo)).map(([n, o]) => [n + (o.sin && !o.ingC ? ' (sin costo)' : o.teor ? ' (teórico)' : ''), o.u, M2(o.ing), o.ingC ? M2(o.costo) : '', o.ingC ? M2(o.ingC - o.costo) : '', o.ingC ? M2(((o.ingC - o.costo) / o.ingC) * 100) : '', o.porKg ? M2(o.porKg) : '']) });
  T.tablas.push({ nombre: 'Por envase y canal', cab: ['Envase', 'Canal', 'Unidades', 'Precio prom. $', 'Costo prom. $', 'Margen por unidad $', 'Margen %'], filas: Object.entries(porEnv).sort((a, b) => b[1].ing - a[1].ing).map(([k, o]) => { const [env, can] = k.split('|'); return [ENVASES.find((e) => e.id === env)?.nombre || env, can, o.u, M2(o.ing / o.u), o.uC ? M2(o.costo / o.uC) : '', o.uC ? M2((o.ingC - o.costo) / o.uC) : '', o.ingC ? M2(((o.ingC - o.costo) / o.ingC) * 100) : '']; }) });
  T.tablas.push({ nombre: 'En qué se va la plata', cab: ['Insumo usado en producción', 'Cantidad', '$', '% del total'], filas: Object.entries(ins).filter(([, o]) => o.pesos > 0 || o.sin).sort((a, b) => b[1].pesos - a[1].pesos).map(([n, o]) => [n + (o.sin ? ' (sin precio en parte)' : ''), fCant(o.cant, o.u), M2(o.pesos), totIns ? M2((o.pesos / totIns) * 100) : '']) });
  if (gs.length) { const pc = {}; gs.forEach((g) => (pc[g.categoria] = (pc[g.categoria] || 0) + gastoNeg(g))); T.tablas.push({ nombre: 'Gastos fijos', cab: ['Categoría', '$ (parte del negocio)', '% de las ventas'], filas: Object.entries(pc).sort((a, b) => b[1] - a[1]).map(([c, m]) => [c, M2(m), ing ? M2((m / ing) * 100) : '']) }); }
  if (sinCosto.size) T.avisos.push(`Sin costo todavía (faltan precios de compra o producciones con base vinculada): ${[...sinCosto].join(', ')}. Esas ventas no entran en el margen.`);
  if (teor.size) T.avisos.push(`Costo teórico (fórmula con el último precio, todavía sin producción real con precios completos): ${[...teor].join(', ')}.`);
  if (sinEnv.size) T.avisos.push(`Sin precio de envase: ${[...sinEnv].join(', ')}. El costo no incluye ese envase.`);
  if (pesoProv) T.avisos.push('El costo por envase usa el peso provisorio (pote 500 g, balde 3 kg, potecito 180 g) hasta que haya pesadas.');
  if (r.desde < '2026-12-01') T.avisos.push('Antes del 1/12/2026 no hay precios de compra: lo anterior queda sin costo.');
  if (vs.some((v) => v.tipo === 'local') && r.hasta === r.desde) T.avisos.push('La venta del local se carga por semana: por día solo se ve gastronomía.');
  if ((F.sabor || F.envase || F.canal)) T.avisos.push('Con filtros se muestra el margen bruto; los gastos fijos se ven sin filtros.');
  else if (r.hasta !== r.desde && lunesDe(r.desde) === r.desde && isoMas(r.desde, 6) === r.hasta) T.avisos.push('Los gastos fijos cuentan en la fecha en que los cargás: para el resultado conviene mirar el mes o el año.');
  // Precio ideal: un solo precio por presentación para todos los sabores.
  // Costo = promedio ponderado por la mezcla de ventas de sabores (de cada presentación), con envase. + gastos fijos por kg. ÷ (1 − ganancia).
  if (!F.sabor && !F.envase && !F.canal) {
    const g = gananciaObj() / 100, gKg = fijoPorKg(); /* desde v162: gastos fijos por mes ÷ kilos por mes (12 meses), el mismo número del punto de equilibrio */
    const r100 = (x) => Math.ceil(x / 100) * 100;
    const mz = mezclaVentas(r); const filas = [], detalle = []; const CH = ctxCosto(); /* costo de hoy: el precio ideal es para vender ahora */
    for (const e of ENVASES) {
      const m = mz.porEnv[e.id] || {}; const tot = Object.values(m).reduce((a, x) => a + x, 0); if (!tot) continue;
      let u = 0, c = 0, kg = 0; const det = [];
      for (const [hid, n] of Object.entries(m)) {
        const h = heladoPor(hid); const ck = costoHoy(h, e.id, CH); const pe = pesoEnvase(h, e.id);
        const cu = ck.total;
        if (cu != null) { u += n; c += n * cu; kg += (n * pe.g) / 1000; }
        det.push({ nom: h.nombre + (ck.metodo === 'formula' ? ' (provisorio)' : ''), n, share: n / tot, cu, gfu: gKg != null ? (gKg * pe.g) / 1000 : 0 });
      }
      const cMP = u ? c / u : null, gf = gKg != null && u ? (gKg * kg * 1000) / u / 1000 : 0; const pv = precioVigente(e.id, r.hasta);
      const ideal = cMP != null ? r100((cMP + gf) / (1 - g)) : null;
      filas.push([e.nombre + (cEnv[e.id] == null ? ' (falta precio del envase)' : ''), cMP != null ? M2(cMP) : '', M2(gf), ideal ?? '', pv ? pv.precio : '', pv && cMP != null ? M2(((pv.precio - cMP - gf) / pv.precio) * 100) : '', M2((u / tot) * 100)]);
      const mg = (precio, d) => (precio && d.cu != null ? M2(((precio - d.cu - d.gfu) / precio) * 100) : '');
      detalle.push({ nombre: `${e.nombre}: sabor por sabor`, cab: ['Sabor', '% de las ventas', 'Costo con envase $', 'Ganancia con precio actual %', `Ganancia con precio ideal %`], filas: det.sort((a, b) => b.share - a.share).map((d) => { const mi = mg(ideal, d); return [d.nom + (d.cu == null ? ' (sin costo)' : mi !== '' && mi < gananciaObj() ? ' ▼ debajo' : ''), M2(d.share * 1000) / 10, d.cu != null ? M2(d.cu) : '', mg(pv?.precio, d), mi]; }) });
    }
    T.ideal = { g: gananciaObj(), propuesta: !S.config?.gananciaObj, gKg, kgV, mezcla: mz };
    T.tablas.push({ nombre: 'Precio ideal', cab: ['Envase', 'Costo promedio con envase $', 'Gastos fijos por unidad $', `Precio ideal (${gananciaObj()} % de ganancia) $`, 'Precio actual $', 'Ganancia actual %', '% de ventas con costo'], filas });
    detalle.forEach((t) => T.tablas.push(t));
    if (mz.fuera.length) T.avisos.push(`No entran en la mezcla (fuera de circulación o sin receta en la app): ${mz.fuera.join(', ')}.`);
  }
  T.nota = 'Costo de lo vendido = materias primas + envase, con el precio de cada compra que se usó. Incluye la merma de base. El precio ideal usa el costo de hoy, el mismo de Costos y márgenes, solo con la merma normal. No incluye mano de obra ni energía salvo que las cargues como gasto fijo.';
  return T;
}

/* ===== Gastos fijos por mes, desgaste y punto de equilibrio (v162, pedido del usuario 29/12/2026) =====
   - Gasto que se repite: vale el último cargado de cada concepto ÷ los meses que cubre. Los de una sola vez: lo de los últimos 12 meses ÷ 12.
   - Desgaste = (precio de hoy del equipo nuevo − reventa) ÷ años de uso. No es plata que sale este mes: es lo que habría que guardar para reponerlo.
   - Nada se estima: lo que no está cargado se muestra como faltante y el resultado queda marcado como incompleto. */
const GASTO_CADA = [[1, 'Todos los meses'], [2, 'Cada 2 meses'], [3, 'Cada 3 meses'], [6, 'Cada 6 meses'], [12, 'Una vez al año'], [0, 'Una sola vez']];
const claveGasto = (g) => g.categoria + '|' + (g.concepto || '').trim().toLowerCase();
const ordGasto = (a, b) => b.fecha.localeCompare(a.fecha) || b.creado.localeCompare(a.creado);
/* Último de cada gasto que se repite (sin los marcados "ya no lo pago"). */
function gastosQueSeRepiten() { const m = new Map(); for (const g of gastosValidos().filter((x) => x.cada > 0).sort(ordGasto)) if (!m.has(claveGasto(g))) m.set(claveGasto(g), g); return [...m.values()].filter((g) => !g.fin); }
const equiposValidos = () => (S.equipos || []).filter((e) => !e.anulado);
const desgasteMes = (e) => (e.cantidad * (e.precio - (e.reventa || 0)) * (e.pct ?? 100)) / 100 / (e.anios * 12);
function fijosMes() {
  const items = gastosQueSeRepiten().map((g) => ({ g, cat: g.categoria, txt: g.concepto || g.categoria, mes: gastoNeg(g) / g.cada }));
  const d0 = isoMas(hoy(), -364); const unicos = gastosValidos().filter((g) => !(g.cada > 0) && g.fecha >= d0 && g.fecha <= hoy()).reduce((a, g) => a + gastoNeg(g), 0) / 12;
  const desg = equiposValidos().reduce((a, e) => a + desgasteMes(e), 0); const pagos = items.reduce((a, x) => a + x.mes, 0);
  const no = S.config?.fijosNo || {}; const faltan = GASTO_CAT.filter((c) => !['Sueldos', 'Otros', 'Mantenimiento', 'Transporte'].includes(c) && !no[c] && !items.some((x) => x.cat === c));
  if (!equiposValidos().length) faltan.push('Equipos');
  return { items, unicos, desg, pagos, total: pagos + unicos + desg, faltan };
}
/* Ventas de los últimos 12 meses completos: historial de planillas hasta el 30/11/2026 y ventas de la app desde el 1/12/2026. Cada semana cuenta en el mes en que termina. */
function ventas12() {
  const y = +hoy().slice(0, 4), m = +hoy().slice(5, 7) - 1; const ks = Array.from({ length: 12 }, (_, i) => { const t = y * 12 + m - 12 + i; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; });
  const M = Object.fromEntries(ks.map((k) => [k, { k, u: {}, kg: 0, hay: false }])); const kgEnv = {}, uEnv = {};
  const sumar = (iso, env, n, h) => { const x = M[iso.slice(0, 7)]; if (!x) return; x.hay = true; if (!(n > 0)) return; const g = (h ? pesoEnvase(h, env).g : ENVASES.find((e) => e.id === env)?.gProv || 0) / 1000; x.u[env] = (x.u[env] || 0) + n; x.kg += n * g; uEnv[env] = (uEnv[env] || 0) + n; kgEnv[env] = (kgEnv[env] || 0) + n * g; };
  for (const f of HIST?.filas || []) if (f[3] < '2026-12-01') sumar(isoMas(f[3], 6), f[1], f[6], heladoPorNombre(f[2]));
  for (const v of ventasValidas()) if (fechaVenta(v) >= '2026-12-01') sumar(fechaVenta(v), v.envase, v.cantidad, heladoPor(v.helado));
  const meses = ks.map((k) => M[k]).filter((x) => x.hay); const n = meses.length;
  return { meses, n, kgMes: n ? meses.reduce((a, x) => a + x.kg, 0) / n : 0, uMes: Object.fromEntries(Object.entries(uEnv).map(([e, u]) => [e, u / n])), gUnidad: Object.fromEntries(Object.entries(uEnv).map(([e, u]) => [e, (kgEnv[e] / u) * 1000])) };
}
/* Parte de gastos fijos que le toca a cada kilo: la usan el punto de equilibrio y el precio ideal, para que haya un solo número. */
function fijoPorKg(F = fijosMes(), W = ventas12()) { return W.kgMes > 0 ? F.total / W.kgMes : null; }
function datosEquilibrio() {
  const F = fijosMes(), W = ventas12(), cu = costoUnicoEnvase(); const fKg = fijoPorKg(F, W); const sin = [];
  const env = ENVASES.map((e) => { const x = cu?.out.find((o) => o.e.id === e.id); const pv = precioVigente(e.id, hoy())?.precio || null, c = x?.costo ?? null, u = W.uMes[e.id] || 0; const ok = pv != null && c != null; if (u && !ok) sin.push(e.nombre);
    const fu = fKg != null && W.gUnidad[e.id] ? (fKg * W.gUnidad[e.id]) / 1000 : null; return { e, pv, c, u, ok, deja: ok ? pv - c : null, fijo: fu, completo: ok && fu != null ? c + fu : null }; });
  const val = (us) => env.reduce((a, x) => { const n = us[x.e.id] || 0; if (!x.ok) return a; a.v += n * x.pv; a.d += n * x.deja; return a; }, { v: 0, d: 0 });
  const prom = val(W.uMes), ratio = prom.v > 0 ? prom.d / prom.v : null; const peq = F.total > 0 && ratio > 0 ? F.total / ratio : null;
  const pote = env.find((x) => x.e.id === 'pote');
  return { F, W, env, prom, ratio, peq, sin, potes: F.total > 0 && pote.deja > 0 ? Math.ceil(F.total / pote.deja) : null, pote, seg: peq != null && prom.v > 0 ? (prom.v - peq) / prom.v : null, meses: W.meses.map((m) => { const x = val(m.u); return { k: m.k, ...x, queda: x.d - F.total }; }) };
}
V.equilibrio = () => {
  const D = datosEquilibrio(), { F, W } = D; const nm = (k) => `${MESES[+k.slice(5) - 1]} ${k.slice(0, 4)}`; const hayF = F.total > 0; const no = Object.keys(S.config?.fijosNo || {}).filter((c) => S.config.fijosNo[c]);
  return { titulo: 'Punto de equilibrio', html: `
    <button class="btn primary wide no-print" id="eq-pdf">Guardar PDF (hoja horizontal)</button>
    <header class="inf-top solo-print"><img src="icon-192.png" alt="" onerror="this.remove()"><div><p class="inf-marca">Fatto in Casa · Chascomús</p><h2 class="inf-tit">Punto de equilibrio</h2><p class="inf-per">Al ${fFecha(hoy())} · precios y costos de hoy</p></div></header>
    ${F.faltan.length ? `<div class="note warn"><b>${hayF ? 'Resultado incompleto: falta cargar' : 'Para calcularlo falta cargar'}</b>${F.faltan.map((c) => `<p style="margin:6px 0 0">${esc(c)} <button type="button" class="linkbtn no-print" data-go="${c === 'Equipos' ? 'equipos' : 'gastos'}" ${c === 'Equipos' ? '' : `data-cat="${esc(c)}"`}>Cargar</button>${c === 'Equipos' ? '' : ` <button type="button" class="linkbtn no-print eq-no" data-c="${esc(c)}">No tengo este gasto</button>`}</p>`).join('')}</div>` : ''}
    ${D.sin.length ? `<p class="note warn"><b>Sin precio o sin costo:</b> ${esc(D.sin.join(', '))}. Esas ventas no entran en la cuenta.</p>` : ''}
    ${!W.n ? '<p class="note warn">No hay ventas de los últimos 12 meses: importá el historial o cargá ventas.</p>' : ''}
    ${hayF ? `<div class="inf-kpis">${infKpi('Gastos fijos por mes', fPesos(F.total), F.desg ? `incluye ${fPesos(F.desg)} de desgaste` : 'sin desgaste cargado')}
      ${infKpi('Ventas para no perder, por mes', D.peq != null ? fPesos(D.peq) : '–', D.potes != null ? `o ${fNum(D.potes)} potes, si vendieras solo potes` : '')}
      ${infKpi('Margen de seguridad', D.seg != null ? fPct(D.seg) : '–', D.seg == null ? '' : D.seg >= 0 ? 'lo que puede bajar la venta promedio antes de perder' : 'la venta promedio no alcanza')}</div>` : ''}
    <h2 class="sec" style="break-after:avoid">Lo que deja cada envase</h2>
    <p class="hint">Precio menos costo único (materia prima y envase, el mismo de Costos y márgenes). Con eso se pagan los gastos fijos; lo que sobra es tu ganancia. Tu trabajo no está contado como gasto.</p>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Envase</th><th class="n">Deja</th><th class="n">Precio</th><th class="n">Costo único</th><th class="n">Gastos fijos por unidad</th><th class="n">Costo completo</th></tr></thead><tbody>${D.env.map((x) => `<tr><td>${esc(x.e.nombre)}</td><td class="n ${x.deja < 0 ? 'crit-t' : ''}"><b>${x.ok ? fPesos(x.deja) : '–'}</b></td><td class="n">${x.pv != null ? fPesos(x.pv) : '–'}</td><td class="n">${x.c != null ? fPesos(x.c) : '–'}</td><td class="n">${hayF && x.fijo != null ? fPesos(x.fijo) : '–'}</td><td class="n ${hayF && x.completo > x.pv ? 'crit-t' : ''}">${hayF && x.completo != null ? fPesos(x.completo) : '–'}</td></tr>`).join('')}</tbody></table></div>
    <p class="foot">Los gastos fijos se reparten por kilo: gastos del mes ÷ ${fNum(W.kgMes, 1)} kg vendidos por mes en promedio.</p>
    ${hayF ? `<h2 class="sec" style="break-after:avoid">Gastos fijos por mes</h2><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Gasto</th><th>Último dato</th><th class="n">Por mes</th></tr></thead><tbody>${F.items.map((x) => `<tr><td>${esc(x.cat)}${x.txt !== x.cat ? ` <small class="mut">· ${esc(x.txt)}</small>` : ''}</td><td>${fFecha(x.g.fecha)} <button type="button" class="linkbtn no-print eq-fin" data-id="${x.g.id}">Ya no lo pago</button></td><td class="n">${fPesos(x.mes)}</td></tr>`).join('')}${F.unicos ? `<tr><td>Gastos de una sola vez</td><td>últimos 12 meses ÷ 12</td><td class="n">${fPesos(F.unicos)}</td></tr>` : ''}${F.desg ? `<tr><td>Desgaste de equipos</td><td><button type="button" class="linkbtn no-print" data-go="equipos">Ver equipos</button></td><td class="n">${fPesos(F.desg)}</td></tr>` : ''}</tbody><tfoot><tr><td>Total</td><td></td><td class="n"><b>${fPesos(F.total)}</b></td></tr></tfoot></table></div>` : ''}
    ${W.n ? `<h2 class="sec" style="break-after:avoid">Mes por mes</h2><p class="hint">Lo que vendiste en cada mes, valuado a los precios y costos de hoy${hayF ? ', contra los gastos fijos de hoy' : ''}. No es lo que ganaste entonces: sirve para ver qué meses alcanzan y cuáles no.</p>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Mes</th>${hayF ? '<th class="n">Queda después de los fijos</th>' : ''}<th class="n">Deja para gastos fijos</th><th class="n">Ventas a precio de hoy</th></tr></thead><tbody>${D.meses.map((m) => `<tr><td>${nm(m.k)}</td>${hayF ? `<td class="n ${m.queda < 0 ? 'crit-t' : ''}">${fPesos(m.queda)}</td>` : ''}<td class="n">${fPesos(m.d)}</td><td class="n">${fPesos(m.v)}</td></tr>`).join('')}</tbody><tfoot><tr><td>Promedio</td>${hayF ? `<td class="n"><b>${fPesos(D.prom.d - F.total)}</b></td>` : ''}<td class="n"><b>${fPesos(D.prom.d)}</b></td><td class="n">${fPesos(D.prom.v)}</td></tr></tfoot></table></div>` : ''}
    ${no.length ? `<p class="hint no-print">Marcaste que no tenés: ${no.map((c) => `${esc(c)} <button type="button" class="linkbtn eq-si" data-c="${esc(c)}">Sí tengo</button>`).join(', ')}.</p>` : ''}
    <button class="btn ghost wide no-print" data-go="gastos">Cargar gastos fijos</button><button class="btn ghost wide no-print" data-go="equipos">Equipos y su desgaste</button>`,
    after() {
      $('#eq-pdf').onclick = () => imprimirHorizontal(`Fatto in Casa - Punto de equilibrio ${fFecha(hoy())}`);
      const marca = (c, v) => { S.config.fijosNo = { ...(S.config.fijosNo || {}), [c]: v }; guardar(); render(); };
      document.querySelectorAll('.eq-no').forEach((b) => (b.onclick = () => marca(b.dataset.c, true))); document.querySelectorAll('.eq-si').forEach((b) => (b.onclick = () => marca(b.dataset.c, false)));
      document.querySelectorAll('.eq-fin').forEach((b) => (b.onclick = () => { const g = S.gastos.find((x) => x.id === b.dataset.id); confirmar('Ya no lo pago', `${esc(g.concepto || g.categoria)} deja de contar en los gastos fijos por mes. Lo ya cargado queda en el registro.`, 'Ya no lo pago', () => { g.fin = hoy(); g.editado = new Date().toISOString(); guardar(); render(); }); }));
    } };
};
/* ----- Equipos y su desgaste ----- */
V.equipos = (st) => {
  const es = equiposValidos(), ed = st.id && es.find((e) => e.id === st.id); const v = (k, d = '') => (ed ? String(ed[k] ?? d).replace('.', ',') : d);
  const tot = es.reduce((a, e) => a + desgasteMes(e), 0);
  return { titulo: 'Equipos y su desgaste', html: `
    <p class="hint">Lo que se gasta cada equipo por mes: (precio de hoy de uno nuevo − lo que te darían por él al final) ÷ los años que dura. No es plata que sale este mes, es lo que habría que ir guardando para reponerlo.</p>
    <form id="f-eq" class="form"><h2 class="sec">${ed ? 'Modificar ' + esc(ed.nombre) : 'Nuevo equipo'}</h2>
      <div class="two"><div><label for="eq-n">Equipo</label><input id="eq-n" required autocomplete="off" placeholder="ej.: Freezer" value="${ed ? esc(ed.nombre) : ''}"></div><div><label for="eq-c">Cuántos iguales</label><input id="eq-c" inputmode="numeric" autocomplete="off" value="${v('cantidad', '1')}"></div></div>
      <div class="two"><div><label for="eq-p">Precio de hoy, nuevo ($ cada uno)</label><input id="eq-p" inputmode="decimal" required autocomplete="off" value="${v('precio')}"></div><div><label for="eq-f">Fecha de ese precio</label><input id="eq-f" type="date" required value="${ed ? ed.fechaPrecio : hoy()}"></div></div>
      <div class="two"><div><label for="eq-a">Años que dura en total</label><input id="eq-a" inputmode="decimal" required autocomplete="off" value="${v('anios')}"></div><div><label for="eq-r">Reventa al final ($ cada uno)</label><input id="eq-r" inputmode="decimal" autocomplete="off" placeholder="0 si no vale nada" value="${v('reventa')}"></div></div>
      <label for="eq-q">Parte del negocio (%)</label><input id="eq-q" inputmode="decimal" autocomplete="off" value="${v('pct', '100')}">
      <p class="hint" id="eq-h"></p><button class="btn primary wide" type="submit">${ed ? 'Guardar cambios' : 'Guardar equipo'}</button>${ed ? '<button type="button" class="btn ghost wide" id="eq-x">Cancelar</button>' : ''}</form>
    ${es.length ? `<h2 class="sec">Tus equipos · ${fPesos(tot)} por mes</h2><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Equipo</th><th class="n">Precio nuevo</th><th class="n">Dura</th><th class="n">Desgaste por mes</th></tr></thead><tbody>${es.map((e) => `<tr><td>${esc(e.nombre)}${e.cantidad > 1 ? ' × ' + e.cantidad : ''}<br><button type="button" class="linkbtn" data-go="equipos" data-id="${e.id}">Modificar</button> <button type="button" class="linkbtn eq-del" data-id="${e.id}">Anular</button></td><td class="n">${fPesos(e.precio)}<br><small class="${e.fechaPrecio < isoMas(hoy(), -182) ? 'warn-t' : 'mut'}">${fFecha(e.fechaPrecio)}${e.fechaPrecio < isoMas(hoy(), -182) ? ' · actualizalo' : ''}</small></td><td class="n">${fNum(e.anios, e.anios % 1 ? 1 : 0)} ${e.anios === 1 ? 'año' : 'años'}</td><td class="n"><b>${fPesos(desgasteMes(e))}</b></td></tr>`).join('')}</tbody></table></div>` : '<p class="hint">Todavía no cargaste equipos.</p>'}
    <button class="btn ghost wide" data-go="equilibrio">Ver punto de equilibrio</button>`,
    after() {
      const leer = () => { const n = (id, d) => ($(id).value.trim() === '' ? d : numIn($(id).value)); return { nombre: $('#eq-n').value.trim(), cantidad: n('#eq-c', 1), precio: n('#eq-p', NaN), fechaPrecio: $('#eq-f').value, anios: n('#eq-a', NaN), reventa: n('#eq-r', 0), pct: n('#eq-q', 100) }; };
      const mal = (d) => (!d.nombre ? 'Poné el nombre del equipo' : !(d.cantidad > 0) || d.cantidad % 1 ? 'La cantidad tiene que ser un número entero' : !(d.precio > 0) ? 'Anotá el precio de uno nuevo' : !d.fechaPrecio ? 'Poné la fecha del precio' : !(d.anios > 0) ? 'Anotá cuántos años dura' : !(d.reventa >= 0) || d.reventa >= d.precio ? 'La reventa tiene que ser menor que el precio' : !(d.pct > 0 && d.pct <= 100) ? 'El porcentaje va de 1 a 100' : '');
      const calc = () => { const d = leer(); $('#eq-h').textContent = mal(d) ? '' : `Desgaste: ${fPesos(desgasteMes(d))} por mes.`; }; document.querySelectorAll('#f-eq input').forEach((i) => i.addEventListener('input', calc)); calc();
      $('#f-eq').onsubmit = (ev) => { ev.preventDefault(); const d = leer(), m = mal(d); if (m) { toast(m, 'err'); return; } S.equipos = S.equipos || []; const ahora = new Date().toISOString();
        if (ed) { const { historial, ...antes } = ed; Object.assign(ed, d, { editado: ahora, historial: [...(historial || []), antes] }); } else S.equipos.push({ id: uid('eq'), ...d, creado: ahora });
        guardar(); toast(ed ? 'Cambios guardados' : 'Equipo guardado', 'ok'); reemplazar('equipos', {}); };
      const x = $('#eq-x'); if (x) x.onclick = () => reemplazar('equipos', {});
      document.querySelectorAll('.eq-del').forEach((b) => (b.onclick = () => confirmar('Anular equipo', 'Deja de contar en el desgaste. Queda en el registro como anulado.', 'Anular', () => { const e = S.equipos.find((y) => y.id === b.dataset.id); if (e) { e.anulado = true; e.editado = new Date().toISOString(); } guardar(); reemplazar('equipos', {}); }, true)));
    } };
};
/* ----- Gastos fijos ----- */
const pctDe = (cat) => S.config?.gastoPct?.[cat] ?? 100;
V.gastos = (st) => {
  const gs = gastosValidos().sort(ordGasto); const ed = st.id && gs.find((g) => g.id === st.id);
  const F = fijosMes(), fKg = fijoPorKg(F), no = S.config?.fijosNo || {}; const OPC = ['Sueldos', 'Otros', 'Mantenimiento', 'Transporte'];
  const filaT = (c) => { const xs = F.items.filter((x) => x.cat === c); if (!xs.length && OPC.includes(c)) return '';
    return `<tr><td>${xs.length ? '✓ ' : ''}${esc(c)}${xs.map((x) => `<br><small class="mut">${x.txt !== c ? esc(x.txt) + ' · ' : ''}${fFecha(x.g.fecha)}</small> <button type="button" class="linkbtn" data-go="gastos" data-cat="${esc(c)}" data-rep="${esc(x.g.id)}">Actualizar</button> <button type="button" class="linkbtn ga-fin" data-id="${x.g.id}">Ya no lo pago</button>`).join('')}</td>
      <td class="n">${xs.length ? `<b>${fPesos(xs.reduce((a, x) => a + x.mes, 0))}</b>` : no[c] ? `<span class="mut">no tengo</span><br><button type="button" class="linkbtn ga-no" data-c="${esc(c)}" data-v="">Sí tengo</button>` : `<span class="warn-t">falta</span><br><button type="button" class="linkbtn" data-go="gastos" data-cat="${esc(c)}">Cargar</button> <button type="button" class="linkbtn ga-no" data-c="${esc(c)}" data-v="1">No tengo</button>`}</td></tr>`; };
  const eqs = equiposValidos(); const rep = !ed && st.rep && gs.find((g) => g.id === st.rep);
  const resumen = `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Gasto</th><th class="n">Por mes, del negocio</th></tr></thead><tbody>${GASTO_CAT.map(filaT).join('')}${F.unicos ? `<tr><td>Gastos de una sola vez<br><small class="mut">últimos 12 meses ÷ 12</small></td><td class="n"><b>${fPesos(F.unicos)}</b></td></tr>` : ''}
      <tr><td>${eqs.length ? '✓ ' : ''}Desgaste de equipos<br><small class="mut">${eqs.length ? esc(eqs.map((e) => e.nombre + (e.cantidad > 1 ? ' × ' + e.cantidad : '')).join(', ')) : 'freezers, exhibidora, máquinas'}</small></td><td class="n">${eqs.length ? `<b>${fPesos(F.desg)}</b>` : '<span class="warn-t">falta</span>'}<br><button type="button" class="linkbtn" data-go="equipos">${eqs.length ? 'Ver' : 'Cargar'}</button></td></tr></tbody>
      <tfoot><tr><td>Total por mes</td><td class="n"><b>${fPesos(F.total)}</b></td></tr></tfoot></table></div>
    <p class="${F.faltan.length ? 'note warn' : 'hint'}">${F.faltan.length ? `<b>Faltan ${F.faltan.length}:</b> ${esc(F.faltan.join(', ').toLowerCase())}. ` : '✓ Está todo cargado. '}${F.total > 0 && fKg != null ? `Son ${fPesos(fKg)} por kilo vendido.` : ''}</p>`;
  const meses = {}; gs.forEach((g) => { const k = g.fecha.slice(0, 7); (meses[k] = meses[k] || []).push(g); });
  return { titulo: 'Gastos fijos', html: `
    ${ed || rep ? '' : resumen}
    <button class="btn ghost wide" data-go="equilibrio">Ver punto de equilibrio</button>
    <p class="hint">Luz, gas, impuestos, limpieza y todo lo que no es materia prima ni envase. Si el gasto es de la casa, cargá la factura entera y el porcentaje que le toca a la heladería: en la Hoja de resultados se resta solo esa parte.</p>
    <form id="f-ga" class="form"><h2 class="sec">${ed ? 'Modificar gasto' : rep ? 'Actualizar ' + esc(rep.concepto || rep.categoria) : 'Cargar un gasto'}</h2>
      <div class="two"><div><label for="ga-f">Fecha</label><input id="ga-f" type="date" value="${ed ? ed.fecha : hoy()}" required></div>
      <div><label for="ga-c">Tipo</label><select id="ga-c">${GASTO_CAT.map((c) => `<option ${c === st.cat ? 'selected' : ''}>${c}</option>`).join('')}</select></div></div>
      <div class="two"><div><label for="ga-s">¿Cuál?</label><select id="ga-s"></select><input id="ga-d" autocomplete="off" placeholder="nombre, ej.: EDEA" aria-label="Nombre del gasto nuevo"></div>
      <div><label for="ga-r">¿Cada cuánto se paga?</label><select id="ga-r">${GASTO_CADA.map(([n, t]) => `<option value="${n}">${t}</option>`).join('')}</select></div></div>
      <p class="hint">Si ya lo cargaste antes, elegilo de la lista: para el gasto por mes la app usa el último.</p>
      <div class="two"><div><label for="ga-m">Monto total ($)</label><input id="ga-m" inputmode="decimal" required autocomplete="off" value="${ed ? String(ed.monto).replace('.', ',') : ''}"></div>
      <div><label for="ga-p">Parte del negocio (%)</label><input id="ga-p" inputmode="decimal" autocomplete="off" value="${String(ed ? ed.pct ?? 100 : rep ? rep.pct ?? 100 : pctDe(st.cat || GASTO_CAT[0])).replace('.', ',')}"></div></div>
      <p class="hint" id="ga-hint"></p>
      <button class="btn primary wide" type="submit">${ed ? 'Guardar cambios' : 'Guardar gasto'}</button>${ed || rep ? '<button type="button" class="btn ghost wide" id="ga-x">Cancelar</button>' : ''}
    </form>
    ${Object.entries(meses).map(([k, xs]) => `<h2 class="sec">${MESES[+k.slice(5) - 1]} ${k.slice(0, 4)} · ${fPesos(xs.reduce((a, g) => a + gastoNeg(g), 0))} del negocio</h2><div class="list">${xs.map((g) => `<div class="li static"><span>${esc(g.categoria)}<small class="mut"> · ${fFecha(g.fecha)}${g.concepto ? ' · ' + esc(g.concepto) : ''}${g.cada > 1 ? ` · cubre ${g.cada} meses` : g.cada === 0 ? ' · una sola vez' : ''}</small></span><span class="qty">${fPesos(gastoNeg(g))}${(g.pct ?? 100) !== 100 ? `<br><small class="mut">${fNum(g.pct, g.pct % 1 ? 1 : 0)} % de ${fPesos(g.monto)}</small>` : ''} ${g.historial?.length ? '<small class="mut">modificado</small> ' : ''}<button type="button" class="linkbtn" data-go="gastos" data-cat="${esc(g.categoria)}" data-id="${g.id}">Modificar</button> <button type="button" class="linkbtn ga-del" data-id="${g.id}" aria-label="Anular gasto">Anular</button></span></div>`).join('')}</div>`).join('') || '<p class="hint">Todavía no cargaste gastos.</p>'}`,
    after() {
      $('#f-ga').onsubmit = (e) => { e.preventDefault(); const monto = numIn($('#ga-m').value); if (!(monto > 0)) { toast('Anotá el monto', 'err'); return; }
        S.gastos = S.gastos || []; const cat = $('#ga-c').value;
        const pct = $('#ga-p').value.trim() === '' ? 100 : numIn($('#ga-p').value); if (!(pct > 0 && pct <= 100)) { toast('El porcentaje va de 1 a 100', 'err'); return; }
        S.config.gastoPct = { ...(S.config.gastoPct || {}), [cat]: pct };
        const d = { fecha: $('#ga-f').value || hoy(), categoria: cat, concepto: ($('#ga-s').value || $('#ga-d').value).trim(), cada: +$('#ga-r').value, monto, pct }, ahora = new Date().toISOString();
        if (ed) { const { historial, ...antes } = ed; Object.assign(ed, d, { editado: ahora, historial: [...(historial || []), { ...antes, hasta: ahora }] }); } else S.gastos.push({ id: uid('ga'), ...d, creado: ahora }); guardar(); toast(ed ? 'Cambios guardados' : 'Gasto guardado', 'ok'); reemplazar('gastos', {}); };
      const cuales = () => { const cat = $('#ga-c').value, xs = gastosQueSeRepiten().filter((g) => g.categoria === cat && g.concepto); $('#ga-s').innerHTML = xs.map((g) => `<option value="${esc(g.concepto)}" data-n="${g.cada}">${esc(g.concepto)}</option>`).join('') + '<option value="">Otro (nuevo)</option>'; $('#ga-s').hidden = !xs.length; cual(); };
      const cual = () => { const o = $('#ga-s').selectedOptions[0]; $('#ga-d').hidden = !!$('#ga-s').value; $('#ga-r').value = o?.dataset.n || ($('#ga-c').value === 'Mantenimiento' ? '0' : '1'); };
      $('#ga-s').onchange = cual; cuales();
      if (ed || rep) { const g = ed || rep, op = [...$('#ga-s').options].find((o) => o.value && o.value.toLowerCase() === (g.concepto || '').toLowerCase()); $('#ga-s').value = op ? op.value : ''; cual(); $('#ga-d').value = op ? '' : g.concepto || ''; $('#ga-r').value = String(g.cada ?? 1); setTimeout(() => $('#ga-m')?.focus(), 50); }
      const gx = $('#ga-x'); if (gx) gx.onclick = () => reemplazar('gastos', {});
      document.querySelectorAll('.ga-no').forEach((b) => (b.onclick = () => { S.config.fijosNo = { ...(S.config.fijosNo || {}), [b.dataset.c]: !!b.dataset.v }; guardar(); render(); }));
      document.querySelectorAll('.ga-fin').forEach((b) => (b.onclick = () => { const g = S.gastos.find((x) => x.id === b.dataset.id); confirmar('Ya no lo pago', `${esc(g.concepto || g.categoria)} deja de contar en los gastos fijos por mes. Lo ya cargado queda en el registro.`, 'Ya no lo pago', () => { g.fin = hoy(); g.editado = new Date().toISOString(); guardar(); render(); }); }));
      const calc = () => { const m = numIn($('#ga-m').value), q = numIn($('#ga-p').value); $('#ga-hint').textContent = m > 0 && q > 0 && q < 100 ? `Se cuentan ${fPesos((m * q) / 100)} para la heladería.` : ''; };
      $('#ga-m').oninput = calc; $('#ga-p').oninput = calc; $('#ga-c').onchange = () => { $('#ga-p').value = pctDe($('#ga-c').value); cuales(); calc(); };
      document.querySelectorAll('.ga-del').forEach((b) => (b.onclick = () => confirmar('Anular gasto', 'Deja de contar en los resultados. Queda en el registro como anulado.', 'Anular', () => { const g = S.gastos.find((x) => x.id === b.dataset.id); if (g) { g.anulado = true; g.editado = new Date().toISOString(); } guardar(); render(); }, true)));
    } };
};
const REP_TIPOS = [['resultados', 'Resultados'], ['prod', 'Producción'], ['ventas', 'Ventas'], ['compras', 'Compras'], ['mermas', 'Mermas']];
/* Temporada en lugar de año calendario (pedido del usuario 7/12/2026: "no es anual, es de temporada"). */
const REP_PER = [['dia', 'Día'], ['semana', 'Semana'], ['mes', 'Mes'], ['temporada', 'Temporada']];
V.reportes = (st) => {
  const tipo = st.tipo || 'resultados', per = st.per === 'anio' ? 'temporada' : st.per || 'mes', ref = st.ref || hoy();
  const F = st.f || {};
  const r = rangoRep(per, ref); const T = datosReporte(tipo, r, F);
  const conFiltro = Object.values(F).some(Boolean);
  const sel = (id, lbl, val, opts) => `<label for="${id}">${lbl}</label><select id="${id}" class="rf" data-k="${id.slice(3)}"><option value="">Todos</option>${opts.map(([v, t]) => `<option value="${esc(v)}" ${v === val ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
  const sabores = S.helados.slice().sort((a, b) => a.nombre.localeCompare(b.nombre)).map((h) => [h.id, h.nombre + (h.activa === false ? ' (fuera de circulación)' : '')]);
  const filtrosHtml = tipo === 'compras'
    ? sel('rf-clase', 'Tipo de insumo', F.clase, [['ingredientes', 'Materias primas (sin envases)'], ['envases', 'Envases']]) + sel('rf-mp', 'Insumo', F.mp, S.mps.slice().sort((a, b) => a.nombre.localeCompare(b.nombre)).map((m) => [m.id, m.nombre]))
    : sel('rf-sabor', 'Sabor', F.sabor, sabores) + (tipo !== 'mermas' ? sel('rf-envase', 'Envase', F.envase, ENVASES.map((e) => [e.id, e.nombre])) : '')
      + (tipo === 'resultados' ? sel('rf-canal', 'Canal', F.canal, [['local', 'Local'], ['gastro', 'Gastronomía']]) : '') + (tipo === 'ventas' ? sel('rf-canal', 'Canal', F.canal, [['local', 'Local'], ['gastro', 'Gastronomía']]) + sel('rf-cliente', 'Cliente', F.cliente, [...new Set(ventasValidas().filter((v) => v.cliente).map((v) => v.cliente))].sort().map((c) => [c, c])) : '');
  const cardIdeal = T.ideal ? `<div class="card"><p class="lbl" style="margin-top:0">Precio ideal: tu ganancia buscada</p><div class="two"><div><label for="pi-g">Ganancia buscada (%)</label><input id="pi-g" inputmode="decimal" value="${T.ideal.g}" autocomplete="off"></div><div class="hint" style="align-self:end">${T.ideal.propuesta ? 'Propuesta inicial: 20 %. Cambiala por la que quieras.' : 'La elegiste vos.'}</div></div>
      <label for="pi-m">Mezcla de sabores para el promedio</label><select id="pi-m">${temporadasHist().map((t) => `<option value="${t}" ${T.ideal.mezcla.fuente === t ? 'selected' : ''}>Temporada ${t}${t === temporadasHist().slice(-1)[0] ? ' (en curso)' : ''}</option>`).join('')}<option value="periodo" ${T.ideal.mezcla.fuente === 'periodo' ? 'selected' : ''}>Ventas cargadas en la app en este período</option></select>
      <p class="hint">Como cobrás lo mismo por todos los sabores, el costo es el promedio de los sabores pesado por cuánto vendés de cada uno (${esc(T.ideal.mezcla.txt)}), por separado para cada presentación. Algunos sabores ganan menos y otros más; en total tenés que llegar a la ganancia buscada.</p>
      <p class="hint">Precio = (costo promedio con envase + parte de los gastos fijos) ÷ (1 − ganancia). Los gastos fijos por mes, con el desgaste de los equipos, se reparten por los kilos que vendés por mes en promedio${T.ideal.gKg != null ? ` (${fPesos(T.ideal.gKg)} por kg)` : ': todavía no hay ventas, así que no se suman'}. Es el mismo número del Punto de equilibrio.</p></div>` : '';
  const celda = (c, h) => (typeof c === 'number' ? (esColPesos(h) ? fNum(c, 2) : /%/.test(h || '') ? fNum(c, 0) : fNum(c, c % 1 ? (Math.abs(c) < 10 ? 2 : 1) : 0)) : esc(c));
  return { titulo: 'Reportes', html: `
    <header class="inf-top solo-print"><img src="icon-192.png" alt="" onerror="this.remove()"><div><p class="inf-marca">Fatto in Casa · Chascomús</p><h2 class="inf-tit">Reporte de ${esc(REP_TIPOS.find(([k]) => k === tipo)[1].toLowerCase())}</h2><p class="inf-per">${esc(r.txt)}${r.sub ? ' (' + esc(r.sub) + ')' : ''} · generado el ${fFecha(hoy())}</p></div></header>
    <div class="chips no-print" role="group" aria-label="Reporte">${REP_TIPOS.map(([k, t]) => `<button type="button" class="chip" aria-pressed="${k === tipo}" data-rt="${k}">${t}</button>`).join('')}</div>
    <div class="chips no-print" role="group" aria-label="Período">${REP_PER.map(([k, t]) => `<button type="button" class="chip" aria-pressed="${k === per}" data-rp="${k}">${t}</button>`).join('')}</div>
    <div class="no-print" style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin:8px 0"><button type="button" class="btn ghost" data-rr="${r.prev}" aria-label="Período anterior">‹</button><div style="text-align:center"><b>${esc(r.txt)}</b>${r.sub ? `<br><small class="mut">${esc(r.sub)}</small>` : ''}</div><button type="button" class="btn ghost" data-rr="${r.next}" aria-label="Período siguiente" ${r.hasta >= hoy() ? 'disabled' : ''}>›</button></div>
    <div class="no-print" style="display:grid;grid-template-columns:1fr auto;gap:8px;align-items:end;margin-bottom:8px"><div><label for="rp-f">Ir a la fecha</label><input id="rp-f" type="date" value="${esc(ref)}" max="${hoy()}"></div><button type="button" class="btn ghost" id="rep-xls2">Excel</button></div>
    <button type="button" class="btn primary wide no-print" id="rep-pdf2" style="margin-bottom:8px">Guardar PDF (hoja horizontal)</button>
    ${conFiltro ? `<p class="solo-print"><b>Filtro:</b> ${esc(Object.entries(F).filter(([, v]) => v).map(([k, v]) => k === 'sabor' ? heladoPor(v)?.nombre : k === 'mp' ? mpNombre(v) : k === 'envase' ? ENVASES.find((e) => e.id === v)?.nombre : v).join(', '))}</p>` : ''}
    <details class="card no-print" ${conFiltro ? 'open' : ''}><summary>Filtros${conFiltro ? ' (activos)' : ''}</summary><div class="form">${filtrosHtml}${conFiltro ? '<button type="button" class="linkbtn" id="rf-clear">Quitar filtros</button>' : ''}</div></details>
    <div class="card"><dl class="dl">${T.resumen.map(([k, v]) => `<dt>${esc(k)}</dt><dd><b>${esc(v)}</b></dd>`).join('')}</dl></div>
    ${T.tablas.filter((t) => !t.soloExcel).map((t) => `${t.nombre === 'Precio ideal' ? cardIdeal : ''}<p class="lbl">${esc(t.nombre)}</p>${t.filas.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr>${t.cab.map((c, i) => `<th${i ? ' class="n"' : ''}>${esc(c)}</th>`).join('')}</tr></thead><tbody>${t.filas.map((f) => `<tr>${f.map((c, i) => `<td${i ? ' class="n"' : ''}>${celda(c, t.cab[i])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<p class="hint">Sin datos en este período.</p>'}`).join('')}
    ${(T.avisos || []).map((x) => `<p class="note warn">${esc(x)}</p>`).join('')}
    ${T.nota ? `<p class="hint">${esc(T.nota)}</p>` : ''}
    ${tipo === 'resultados' ? '<button class="btn ghost wide" data-go="gastos">Cargar gastos fijos</button>' : ''}
    ${tipo === 'prod' || tipo === 'ventas' ? `<button class="btn primary wide" data-go="informe" data-tipo="${tipo}" data-per="${per}" data-ref="${ref}">Ver informe visual (PDF)</button>` : ''}
    <button class="btn primary wide no-print" id="rep-pdf">Guardar PDF (este reporte, hoja horizontal)</button>
    <button class="btn ghost wide" id="rep-xls">Bajar este reporte (Excel)</button>
    <button class="btn ghost wide" id="rep-share">Compartir resumen</button>`,
    after() {
      document.querySelectorAll('[data-rt]').forEach((b) => (b.onclick = () => reemplazar('reportes', { tipo: b.dataset.rt, per, ref, f: {} })));
      document.querySelectorAll('[data-rp]').forEach((b) => (b.onclick = () => reemplazar('reportes', { tipo, per: b.dataset.rp, ref, f: F })));
      document.querySelectorAll('[data-rr]').forEach((b) => (b.onclick = () => reemplazar('reportes', { tipo, per, ref: b.dataset.rr, f: F })));
      $('#rp-f').onchange = (e) => { if (e.target.value) reemplazar('reportes', { tipo, per, ref: e.target.value, f: F }); };
      $('#rep-xls2').onclick = () => $('#rep-xls').click();
      $('#rep-pdf2').onclick = () => $('#rep-pdf').click();
      $('#rep-pdf').onclick = () => imprimirHorizontal(`Fatto in Casa - Reporte ${REP_TIPOS.find(([k]) => k === tipo)[1]} ${r.txt}`);
      document.querySelectorAll('.rf').forEach((x) => (x.onchange = () => reemplazar('reportes', { tipo, per, ref, f: { ...F, [x.dataset.k]: x.value || undefined } })));
      const pim = $('#pi-m'); if (pim) pim.onchange = () => { S.config.mezcla = pim.value; guardar(); render(); };
      const pig = $('#pi-g'); if (pig) pig.onchange = () => { const v = numIn(pig.value); if (!(v >= 0 && v < 90)) { toast('Poné un porcentaje entre 0 y 89', 'err'); return; } S.config.gananciaObj = v; guardar(); render(); };
      const rc = $('#rf-clear'); if (rc) rc.onclick = () => reemplazar('reportes', { tipo, per, ref, f: {} });
      const filtTxt = () => Object.entries(F).filter(([, v]) => v).map(([k, v]) => k === 'sabor' ? heladoPor(v)?.nombre : k === 'mp' ? mpNombre(v) : k === 'envase' ? ENVASES.find((e) => e.id === v)?.nombre : k === 'canal' ? (v === 'local' ? 'Local' : 'Gastronomía') : k === 'clase' ? (v === 'envases' ? 'Envases' : 'Materias primas') : v).join(', ');
      const nombreT = REP_TIPOS.find(([k]) => k === tipo)[1];
      $('#rep-xls').onclick = () => {
        const res = ['Resumen', [`${nombreT} · ${r.txt}${r.sub ? ' (' + r.sub + ')' : ''}${conFiltro ? ' · filtro: ' + filtTxt() : ''}`, ''], [...T.resumen, ...(T.avisos || []).map((a) => [a, '']), ...(T.nota ? [[T.nota, '']] : [])]];
        bajarXlsx(`fatto-reporte-${tipo}-${per}-${r.desde < "2000" ? hoy() : r.desde}.xlsx`, [res, ...T.tablas.map((t) => [t.nombre, t.cab, t.filas])]);
        toast('Reporte bajado', 'ok');
      };
      $('#rep-share').onclick = async () => {
        const txt = `Fatto in Casa · ${nombreT} · ${r.txt}${conFiltro ? ' · ' + filtTxt() : ''}\n` + T.resumen.map(([k, v]) => `${k}: ${v}`).join('\n') + '\n' + T.tablas.filter((t) => t.filas.length && !t.soloExcel).map((t) => `\n${t.nombre}:\n` + t.filas.slice(0, 15).map((f) => f.map((c) => (typeof c === 'number' ? fNum(c, c % 1 ? 2 : 0) : c)).join(' · ')).join('\n')).join('\n');
        try { if (navigator.share) { await navigator.share({ title: `Reporte ${nombreT}`, text: txt }); return; } } catch (e) { if (e.name === 'AbortError') return; }
        try { await navigator.clipboard.writeText(txt); toast('Resumen copiado. Pegalo en WhatsApp o en un mail.', 'ok'); } catch (e) { toast('No se pudo compartir desde este navegador', 'err'); }
      };
    } };
};

/* ----- Informe visual para guardar en PDF (pedido del usuario 7/12/2026: "quiero algo bien visual", el Excel no se entiende).
   Producción o ventas de un día, semana, mes o temporada. Se ve en pantalla y "Guardar PDF" usa la impresión del sistema
   (Android y Windows tienen "Guardar como PDF"); funciona sin conexión. El resultado económico queda aparte (pedido del usuario). ----- */
const INF_PER = [['dia', 'Día'], ['semana', 'Semana'], ['mes', 'Mes'], ['temporada', 'Temporada']];
function infBarras(items, fmt, cls = '') {
  const max = Math.max(...items.map((x) => x.v), 0) || 1;
  return `<div class="inf-bars">${items.map((x) => `<div class="inf-br"><span class="inf-bn">${esc(x.n)}</span><span class="inf-bt"><span class="inf-bf ${cls}" style="width:${Math.max(2, (x.v / max) * 100)}%"></span></span><span class="inf-bv">${fmt(x)}</span></div>`).join('')}</div>`;
}
function infColumnas(items, fmt) {
  if (items.length < 2) return '';
  const max = Math.max(...items.map((x) => x.v), 0) || 1; const paso = Math.ceil(items.length / 12); const conV = items.length <= 16;
  return `<div class="inf-cols" style="grid-template-columns:repeat(${items.length},1fr)">${items.map((x, i) => `<div class="inf-col"><span class="inf-cv">${x.v && (conV || x.v === max) ? fmt(x.v) : ''}</span><span class="inf-cb" style="height:${(x.v / max) * 100}%"></span><span class="inf-cl">${i % paso ? '&nbsp;' : esc(x.n)}</span></div>`).join('')}</div>`;
}
const infKpi = (k, v, s = '') => `<div class="inf-kpi"><span class="inf-kk">${esc(k)}</span><span class="inf-kv">${v}</span>${s ? `<span class="inf-ks">${s}</span>` : ''}</div>`;
const infTabla = (cab, filas, tot) => `<table class="inf-t"><thead><tr>${cab.map((c, i) => `<th${i ? ' class="n"' : ''}>${esc(c)}</th>`).join('')}</tr></thead><tbody>${filas.map((f) => `<tr>${f.map((c, i) => `<td${i ? ' class="n"' : ''}>${typeof c === 'number' ? fNum(c, c % 1 ? 1 : 0) : c}</td>`).join('')}</tr>`).join('')}</tbody>${tot ? `<tfoot><tr>${tot.map((c, i) => `<td${i ? ' class="n"' : ''}>${typeof c === 'number' ? fNum(c, c % 1 ? 1 : 0) : c}</td>`).join('')}</tr></tfoot>` : ''}</table>`;
function informeProd(r) {
  const R = resumenProd(r.desde, r.hasta);
  const tEnv = Object.fromEntries(ENVASES.map((e) => [e.id, Object.values(R.hel).reduce((a, o) => a + (o.env[e.id] || 0), 0)]));
  const kgH = Object.values(R.hel).reduce((a, o) => a + o.kg, 0), tB = Object.values(R.bases).reduce((a, o) => a + o.t, 0), kgB = Object.values(R.bases).reduce((a, o) => a + o.kg, 0);
  const hs = Object.entries(R.hel).sort((a, b) => b[1].kg - a[1].kg);
  const bj = bajasDe(r.desde, r.hasta); const bjE = {}; bj.forEach((a) => (bjE[a.envase] = (bjE[a.envase] || 0) - a.delta));
  let h = `<div class="inf-kpis">${infKpi('Helado', fG(kgH), `${R.dias} ${R.dias === 1 ? 'día' : 'días'} con producción`)}${ENVASES.map((e) => infKpi(e.corto, fNum(tEnv[e.id]))).join('')}${infKpi('Bases', `${fNum(tB, tB % 1 ? 1 : 0)} ${tB === 1 ? 'tanda' : 'tandas'}`, fG(kgB))}${infKpi('Merma de bases', fG(R.mermaG), R.baseCerr ? fPct(R.mermaG / R.baseCerr) + ' de lo cerrado' : R.abiertas ? 'bases abiertas' : '')}</div>`;
  if (!R.ps.length) return h + '<p class="inf-vacio">Sin producción en este período.</p>';
  if (hs.length) {
    h += `<h3 class="inf-h">Helado por sabor (kg)</h3>${infBarras(hs.map(([n, o]) => ({ n, v: o.kg })), (x) => fG(x.v))}`;
    h += `<h3 class="inf-h">Envases por sabor</h3>${infTabla(['Sabor', ...ENVASES.map((e) => e.col), 'Kg'], hs.map(([n, o]) => [esc(n), ...ENVASES.map((e) => o.env[e.id] || 0), fG(o.kg)]), ['Total', ...ENVASES.map((e) => tEnv[e.id]), fG(kgH)])}`;
  }
  if (r.desde !== r.hasta) {
    const dias = {}; const sem = r.hasta > isoMas(r.desde, 40);
    for (const p of R.ps.filter((x) => x.tipo === 'helado')) { const k = sem ? lunesDe(p.fecha) : p.fecha; dias[k] = (dias[k] || 0) + kgHelado(p); }
    const ks = []; for (let d = sem ? lunesDe(r.desde) : r.desde; d <= r.hasta && d <= hoy(); d = isoMas(d, sem ? 7 : 1)) ks.push(d);
    const col = infColumnas(ks.map((d) => ({ n: sem ? fFecha(d).slice(0, 5) : r.hasta === isoMas(r.desde, 6) ? ['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do'][Math.round((new Date(d + 'T12:00:00') - new Date(r.desde + 'T12:00:00')) / 864e5)] : d.slice(8), v: (dias[d] || 0) / 1000 })), (v) => fNum(v, v < 10 ? 1 : 0));
    if (col) h += `<h3 class="inf-h">Kilos de helado por ${sem ? 'semana' : 'día'}</h3>${col}`;
  }
  const bs = Object.entries(R.bases).sort((a, b) => b[1].kg - a[1].kg);
  if (bs.length) h += `<h3 class="inf-h">Bases</h3>${infBarras(bs.map(([n, o]) => ({ n, v: o.kg, t: o.t })), (x) => `${fG(x.v)} · ${fNum(x.t, x.t % 1 ? 1 : 0)} ${x.t === 1 ? 'tanda' : 'tandas'}`, 'b')}`;
  const fr = Object.entries(R.fruta);
  if (fr.length) h += `<h3 class="inf-h">Fruta preparada</h3>${infTabla(['Fruta', 'Entró', 'Salió', 'Rinde'], fr.map(([n, o]) => [esc(n), fG(o.in), fG(o.out), fPct(o.in ? o.out / o.in : 0)]))}`;
  if (R.huevos.u) h += `<h3 class="inf-h">Huevos</h3><p>${fNum(R.huevos.u)} huevos (${fNum(R.huevos.e)} enteros y ${fNum(R.huevos.y)} para yemas).</p>`;
  if (bj.length) h += `<h3 class="inf-h">Bajas de stock (sin venta)</h3><p>${ENVASES.filter((e) => bjE[e.id]).map((e) => `${fNum(bjE[e.id])} ${e.corto.toLowerCase()}`).join(' · ')}</p>`;
  if (r.desde === r.hasta) h += `<h3 class="inf-h">Producciones del día</h3>${infTabla(['Qué', 'Lote'], R.ps.map((p) => [esc(prodTitulo(p)), loteDe(p)]))}`;
  return h + `<p class="inf-nota">Kilos de helado según el peso por envase (provisorio hasta tener pesadas). Merma solo de bases cerradas.</p>`;
}
function informeVentas(r) {
  const T = datosReporte('ventas', r, {}); const tb = (n) => T.tablas.find((t) => t.nombre === n);
  const ps = tb('Ventas por sabor')?.filas || [], sem = tb('Por semana')?.filas || [], cli = tb('Gastronomía por cliente')?.filas || [], bj = tb('Bajas de stock (sin venta)')?.filas || [];
  const det = tb('Detalle de ventas')?.filas || [];
  const tot = (rows, i) => rows.reduce((a, f) => a + (f[i] || 0), 0);
  const impL = det.filter((f) => f[1] === 'Local').reduce((a, f) => a + f[8], 0), impG = det.filter((f) => f[1] !== 'Local').reduce((a, f) => a + f[8], 0);
  const hayHist = !!tb('Historial (planilla)');
  /* Aviso (consulta del usuario 18/12/2026, "no salen los potes vendidos"): los potes del local se cuentan recién en el cierre del lunes. */
  const ultC = S.cierres.filter((c) => !c.anulado).sort((a, b) => b.fecha.localeCompare(a.fecha))[0]; const cubre = ultC ? isoMas(ultC.fecha, -1) : null;
  const avisoLocal = r.hasta > (cubre || '') && r.hasta >= '2026-12-01' ? `<p class="note warn no-print">Los potes ½ kg del local se cuentan en el cierre del lunes. ${cubre ? `El último cierre (${fFecha(ultC.fecha)}) cubre hasta el domingo ${fFecha(cubre)}` : 'Todavía no hay cierres del lunes'}; lo vendido en el local después de esa fecha aparece cuando hagas el cierre del lunes ${fFecha(isoMas(lunesDe(r.hasta > hoy() ? hoy() : r.hasta), 7))}.${r.desde > (cubre || '') && cubre ? ` Para ver la semana cerrada, tocá ‹.` : ''}</p>` : '';
  let h = avisoLocal + `<div class="inf-kpis">${infKpi('Vendido', fPesos(impL + impG), hayHist ? 'semanas del historial sin importe' : '')}${infKpi('Local (cierres)', fPesos(impL))}${infKpi('Gastronomía', fPesos(impG), cli.length ? `${cli.length} ${cli.length === 1 ? 'cliente' : 'clientes'}` : '')}${ENVASES.map((e, i) => infKpi(e.corto, fNum(tot(ps, i + 1)))).join('')}</div>`;
  /* Pedido del usuario 14/12/2026: cada presentación en su propia sección (potes, abajo baldes, abajo potecitos), nunca juntas;
     si una no tiene ventas en el período dice "No se registró venta". */
  const vacio = r.desde === r.hasta && !ps.length ? ' La venta del local aparece en el domingo anterior a cada cierre del lunes.' : '';
  const titEnv = { pote: 'Potes ½ kg por sabor', balde: 'Baldes 3 kg por sabor', potecito: 'Potecitos 180 g por sabor' };
  ENVASES.forEach((e, i) => { const xs = ps.filter((f) => f[i + 1] > 0).sort((a, b) => b[i + 1] - a[i + 1]);
    h += `<section class="inf-env"><h3 class="inf-h">${titEnv[e.id] || e.corto + ' por sabor'}</h3>${xs.length ? infBarras(xs.map((f) => ({ n: f[0], v: f[i + 1] })), (x) => fNum(x.v), i ? 'b' : '') + `<p class="inf-nota">Total: ${fNum(tot(xs, i + 1))} ${tot(xs, i + 1) === 1 ? e.nombre.toLowerCase() : e.corto.toLowerCase()}</p>` : `<p class="inf-vacio">No se registró venta.${vacio}</p>`}</section>`;
    if (e.id === 'pote' && sem.length > 1) h += `<h3 class="inf-h">Potes ½ kg por semana</h3>${infColumnas(sem.map((f) => ({ n: f[0].slice(0, 5), v: f[1] })), (v) => fNum(v))}`; });
  if (ps.length) h += `<h3 class="inf-h">Ventas por sabor</h3>${infTabla(['Sabor', ...ENVASES.map((e) => e.corto), 'Importe'], ps.map((f) => [esc(f[0]), f[1], f[2], f[3], f[4] ? fPesos(f[4]) : '—']), ['Total', tot(ps, 1), tot(ps, 2), tot(ps, 3), fPesos(tot(ps, 4))])}`;
  if (cli.length) h += `<h3 class="inf-h">Gastronomía por cliente</h3>${infTabla(['Cliente', 'Facturas', 'Envases', 'Importe'], cli.map((f) => [esc(f[0]), esc(f[1]), f[2], fPesos(f[3])]))}`;
  if (bj.length) h += `<h3 class="inf-h">Bajas de stock (no son venta)</h3>${infTabla(['Motivo', 'Sabor', ...ENVASES.map((e) => e.col)], bj.map((f) => [esc(f[0]), esc(f[1]), f[2], f[3], f[4]]))}`;
  return h + `<p class="inf-nota">${esc(T.nota.replace(' El detalle de cada venta está en el Excel.', ''))}</p>`;
}
V.informe = (st) => {
  const tipo = st.tipo === 'ventas' ? 'ventas' : 'prod', per = INF_PER.some(([k]) => k === st.per) ? st.per : 'semana', ref = st.ref || hoy();
  const r = rangoRep(per, ref); if (per !== 'temporada') r.txt = periodoDe(per, ref).nom.replace(/^./, (c) => c.toUpperCase()); const nom = tipo === 'ventas' ? 'Ventas' : 'Producción';
  const cuerpo = tipo === 'ventas' ? informeVentas(r) : informeProd(r);
  return { titulo: `Informe de ${nom.toLowerCase()}`, html: `
    <div class="no-print">
      <div class="seg" role="tablist" style="margin-bottom:8px">${[['prod', 'Producción'], ['ventas', 'Ventas']].map(([k, t]) => `<button role="tab" aria-selected="${tipo === k}" data-it="${k}">${t}</button>`).join('')}</div>
      <div class="seg" role="tablist" style="margin-bottom:8px">${INF_PER.map(([k, t]) => `<button role="tab" aria-selected="${per === k}" data-ip="${k}">${t}</button>`).join('')}</div>
      <div style="display:grid;grid-template-columns:52px 1fr 52px;gap:8px;align-items:center;margin-bottom:8px"><button class="btn ghost" data-ir="${r.prev}" aria-label="Anterior" style="padding:10px 0">‹</button><div><label for="if-f" class="sr">Ir a la fecha</label><input id="if-f" type="date" value="${esc(ref)}" max="${hoy()}" aria-label="Ir a la fecha"></div><button class="btn ghost" data-ir="${r.next}" aria-label="Siguiente" style="padding:10px 0" ${r.hasta >= hoy() ? 'disabled' : ''}>›</button></div>
      <button class="btn primary wide" id="if-pdf">Guardar PDF</button>
      <p class="hint">Se abre la ventana de imprimir: elegí "Guardar como PDF" para bajarlo o compartirlo.</p>
    </div>
    <article class="inf">
      <header class="inf-top"><img src="icon-192.png" alt="" onerror="this.remove()"><div><p class="inf-marca">Fatto in Casa · Chascomús</p><h2 class="inf-tit">${nom}</h2><p class="inf-per">${esc(r.txt)}${r.sub ? ` <small>(${esc(r.sub)})</small>` : ''}</p></div></header>
      ${cuerpo}
      <p class="inf-pie">Generado el ${fFecha(hoy())} · ${esc(APP_VERSION)}</p>
    </article>
    <button class="btn ghost wide no-print" id="if-xls">Bajar en Excel (detalle)</button>`,
    after() {
      document.querySelectorAll('[data-it]').forEach((b) => (b.onclick = () => reemplazar('informe', { tipo: b.dataset.it, per, ref })));
      document.querySelectorAll('[data-ip]').forEach((b) => (b.onclick = () => reemplazar('informe', { tipo, per: b.dataset.ip, ref })));
      document.querySelectorAll('[data-ir]').forEach((b) => (b.onclick = () => reemplazar('informe', { tipo, per, ref: b.dataset.ir > hoy() ? hoy() : b.dataset.ir })));
      $('#if-f').onchange = (e) => { if (e.target.value) reemplazar('informe', { tipo, per, ref: e.target.value }); };
      $('#if-xls').onclick = () => { if (tipo === 'prod') excelResumen(per, ref); else reemplazar('reportes', { tipo: 'ventas', per, ref, f: {} }); };
      $('#if-pdf').onclick = () => {
        const pg = document.createElement('style'); pg.textContent = '@page{size:A4 landscape;margin:9mm}'; document.head.appendChild(pg); /* hoja horizontal (pedido del usuario 14/12/2026) */
        const t0 = document.title; document.title = `Fatto in Casa - ${nom} - ${r.txt}`.replace(/\//g, '-');
        const fin = () => { document.title = t0; pg.remove(); window.removeEventListener('afterprint', fin); };
        window.addEventListener('afterprint', fin); setTimeout(() => window.print(), 50);
      };
    } };
};
/* ----- Informe PDF de necesidades de compra (pedido del usuario 7/12/2026): sale del plan de 4 semanas (la en curso + 3 provisorias).
   Para cada insumo: lo que necesitan las 4 semanas, el stock de hoy y qué comprar cada semana (cuando el stock deja de alcanzar),
   en bultos del proveedor ("Cómo viene" de la ficha), redondeando para arriba. El stock y las recetas siguen en g / ml / unidades. ----- */
function planSemanas(vs) {
  const plan = {}; let conf = 0;
  vs.forEach((v) => { if (v.confirmado) conf++; for (const [id, x] of Object.entries(v.out)) { const o = (plan[id] = plan[id] || { vueltas: 0, prop: 0, env: {}, venv: {} }); o.vueltas += x.vueltas; o.prop += x.prop; for (const e in x.venv || {}) o.venv[e] = (o.venv[e] || 0) + x.venv[e]; for (const e in x.env) o.env[e] = (o.env[e] || 0) + x.env[e]; } });
  return { plan, conf };
}
/* Proveedor de un insumo = el de su última compra con proveedor cargado (pedido del usuario 7/12/2026: agrupar las necesidades por proveedor). */
function proveedorDe(mp) { const c = S.compras.filter((x) => x.mp === mp && !x.anulada && !x.inicial && !x.exprimido && x.proveedor).sort((a, b) => (b.fecha + (b.creado || '')).localeCompare(a.fecha + (a.creado || '')))[0]; return c?.proveedor?.trim() || ''; }
function bultos(m, cant) { const x = presDe(m)[0]; if (!x || !(cant > 0)) return null; const n = Math.ceil(cant / x.cant - 1e-9); return { n, txt: `${n} ${n === 1 ? x.nombre : plural(x.nombre)}`, de: contEnv(x, m.unidad), total: n * x.cant }; }
const cantRed = (m, c) => fCant(m.unidad === 'g' || m.unidad === 'ml' ? Math.ceil(c / 5) * 5 : Math.ceil(c), m.unidad);
V['informe-compras'] = (st) => {
  const lunes = st.lunes || lunesDe(hoy()); const sems = [0, 1, 2, 3].map((k) => MAS(lunes, 7 * k));
  const vs = sems.map((l) => vueltasSemana(l, l >= lunesDe(hoy()))); const acum = sems.map((_, k) => planSemanas(vs.slice(0, k + 1)));
  const listas = acum.map((a) => listaCompras(necesidades(a.plan)));
  const conf = acum[3].conf;
  const fin = listas[3];
  /* Semana a semana: si el stock que queda no alcanza, se compran bultos enteros; lo que sobra del bulto pasa a la semana siguiente. */
  const filas = fin.map((f) => { const m = mpPor(f.mp); if (!m) return null; const x = presDe(m)[0]; let rem = Math.max(0, f.tiene); let compra = 0;
    const porSem = sems.map((_, k) => { const n1 = listas[k].find((y) => y.mp === f.mp)?.need || 0; const n0 = k ? listas[k - 1].find((y) => y.mp === f.mp)?.need || 0 : 0; const nec = Math.max(0, n1 - n0);
      let c = 0; if (rem + 1e-9 < nec) { const falta = nec - rem; c = x ? Math.ceil(falta / x.cant - 1e-9) * x.cant : m.unidad === 'unidad' ? Math.ceil(falta - 1e-9) : Math.ceil(falta / 5 - 1e-9) * 5; }
      rem += c - nec; compra += c; return c; });
    return { f, m, porSem, compra, b: bultos(m, compra), cubre: f.need ? Math.min(1, Math.max(0, f.tiene) / f.need) : 1 }; }).filter(Boolean);
  filas.forEach((x) => (x.prov = proveedorDe(x.f.mp)));
  const provs = [...new Set(filas.map((x) => x.prov).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const grupos = [...provs.map((pv) => [pv, filas.filter((x) => x.prov === pv)]), [provs.length ? 'Sin proveedor todavía' : 'Todos los insumos', filas.filter((x) => !x.prov)]].filter((g) => g[1].length);
  const aComprar = filas.filter((x) => x.compra > 0), sinPres = aComprar.filter((x) => !x.b);
  const cel = (x, c) => { if (!(c > 0)) return '<span class="ic-nada">·</span>'; const b = bultos(x.m, c); return b ? `<span class="ic-pill">${b.txt}</span><small>${cantRed(x.m, c)}</small>` : `<span class="ic-pill ic-kg">${cantRed(x.m, c)}</span>`; };
  const fS = (l) => fFecha(l).slice(0, 5);
  const tabla = (xs) => `<table class="ic-t"><colgroup><col class="ic-c1"><col><col><col>${sems.map(() => '<col class="ic-cw">').join('')}<col class="ic-ct"></colgroup><thead><tr><th>Insumo</th><th class="n">Necesitás</th><th class="n">Tenés</th><th>Stock cubre</th>${sems.map((l, k) => `<th class="c">${k ? 'Semana' : 'Esta semana'}<br><b>${fS(l)}</b><br><span class="ic-st ${vs[k].confirmado ? 'ok' : ''}">${vs[k].confirmado ? 'fijo' : 'provisorio'}</span></th>`).join('')}<th class="c ic-tot">Comprar en total</th></tr></thead><tbody>
    ${xs.map((x) => `<tr><td><b>${esc(x.m.nombre)}</b>${x.f.nota ? `<small class="ic-nota">${esc(x.f.nota)}</small>` : ''}</td><td class="n">${cantRed(x.m, x.f.need)}</td><td class="n">${fCant(Math.max(0, x.f.tiene), x.m.unidad)}</td><td><span class="ic-cob"><span style="width:${Math.round(x.cubre * 100)}%"></span></span><small>${fPct(x.cubre)}</small></td>${x.porSem.map((c) => `<td class="c">${cel(x, c)}</td>`).join('')}<td class="c ic-tot">${x.b ? `<b>${x.b.txt}</b><small>de ${x.b.de}</small>` : `<b>${cantRed(x.m, x.compra)}</b>`}</td></tr>`).join('')}</tbody></table>`;
  const bloque = ([n, xs]) => { const cmp = xs.filter((x) => x.compra > 0), ok = xs.filter((x) => !(x.compra > 0));
    return `<section class="ic-g"><header class="ic-gh"><span>${esc(n)}</span><small>${cmp.length ? `${cmp.length} ${cmp.length === 1 ? 'insumo para comprar' : 'insumos para comprar'}` : 'nada para comprar'}</small></header>${cmp.length ? `<div class="ic-wrap">${tabla(cmp)}</div>` : ''}${ok.length ? `<p class="ic-ok"><b>Alcanza con el stock:</b> ${ok.map((x) => esc(x.m.nombre)).join(' · ')}</p>` : ''}</section>`; };
  const sinPlan = !filas.length;
  return { titulo: 'Informe de compras', html: `
    <div class="no-print">
      <div style="display:grid;grid-template-columns:52px 1fr 52px;gap:8px;align-items:center;margin-bottom:8px"><button class="btn ghost" data-icl="${MAS(lunes, -7)}" aria-label="Anterior" style="padding:10px 0">‹</button><b style="text-align:center">Desde el ${fFecha(lunes)}</b><button class="btn ghost" data-icl="${MAS(lunes, 7)}" aria-label="Siguiente" style="padding:10px 0">›</button></div>
      <button class="btn primary wide" id="ic-pdf">Guardar PDF</button>
      <p class="hint">Se abre la ventana de imprimir: elegí "Guardar como PDF". Sale en hoja horizontal.</p>
      ${sinPres.length ? `<p class="note warn">${sinPres.length} ${sinPres.length === 1 ? 'insumo no tiene' : 'insumos no tienen'} cargado cómo lo comprás: salen en kg, litros o unidades. <button class="linkbtn" data-go="mps">Cargar sus envases</button></p>` : ''}
    </div>
    <article class="inf inf-h2">
      <header class="inf-top"><img src="icon-192.png" alt="" onerror="this.remove()"><div><p class="inf-marca">Fatto in Casa · Chascomús</p><h2 class="inf-tit">Necesidades de compra</h2><p class="inf-per">4 semanas: del ${fFecha(lunes)} al ${fFecha(MAS(lunes, 27))}</p></div></header>
      <div class="inf-kpis">${infKpi('Insumos a comprar', fNum(aComprar.length), `de ${filas.length} que usa el plan`)}${infKpi('Para esta semana', fNum(filas.filter((x) => x.porSem[0] > 0).length), 'insumos para comprar ya')}${infKpi('Proveedores', fNum(new Set(aComprar.map((x) => x.prov).filter(Boolean)).size), aComprar.some((x) => !x.prov) ? 'más los insumos sin proveedor' : '')}${infKpi('Plan', `${conf} de 4`, 'semanas confirmadas')}</div>
      ${sinPlan ? '<p class="inf-vacio">No hay producción planeada para estas semanas.</p>' : grupos.map(bloque).join('')}
      <p class="inf-nota">Sale del plan de producción: la semana en curso descuenta el stock contado y las otras 3 son provisorias. Cada semana muestra lo que hay que comprar cuando el stock ya no alcanza; si se compra un bulto entero, lo que sobra se usa en las semanas siguientes. Bultos según los envases de cada materia prima, redondeando para arriba; abajo, la cantidad justa. "Stock cubre" es qué parte de lo que necesitás ya tenés hoy. La fruta para jugos y la banana sale del rendimiento de tus exprimidos y pelados. Cada insumo va con el proveedor de su última compra.</p>
      <p class="inf-pie">Generado el ${fFecha(hoy())} · ${esc(APP_VERSION)}</p>
    </article>
    <button class="btn ghost wide no-print" data-go="mps">Materias primas y sus envases</button>
    <button class="btn ghost wide no-print" data-go="plan" data-lunes="${lunes}" data-cuatro="1">Ver o corregir el plan</button>`,
    after() {
      document.querySelectorAll('[data-icl]').forEach((b) => (b.onclick = () => reemplazar('informe-compras', { lunes: b.dataset.icl })));
      $('#ic-pdf').onclick = () => { const pg = document.createElement('style'); pg.textContent = '@page{size:A4 landscape;margin:9mm}'; document.head.appendChild(pg); const t0 = document.title; document.title = `Fatto in Casa - Compras 4 semanas desde ${fFecha(lunes)}`.replace(/\//g, '-'); const fin = () => { document.title = t0; pg.remove(); window.removeEventListener('afterprint', fin); }; window.addEventListener('afterprint', fin); setTimeout(() => window.print(), 50); };
    } };
};
/* ----- Informe PDF del plan de producción de 4 semanas (pedido del usuario 8/12/2026): qué fabricar, por envase y sabor,
   en el orden del freezer. La semana en curso va destacada; las otras 3 (provisorias) se ven para adelantar un sabor. ----- */
/* Comparativa de temporadas (pedido del usuario 20/12/2026): unidades vendidas por sabor y envase en la temporada en curso
   desde su inicio hasta hoy, contra la temporada anterior en el mismo tramo (mismos días desde su inicio). Inicio = primera semana
   de cada temporada en el historial. Temporada en curso = historial (hasta noviembre) + ventas de la app (desde el 1/12/2026). */
function difTemporadas() {
  if (!HIST) return null; const ts = temporadasHist(); if (ts.length < 2) return null;
  const tA = ts[ts.length - 1], tP = ts[ts.length - 2];
  const ini = (t) => HIST.filas.filter((f) => f[0] === t).reduce((a, f) => (f[3] < a ? f[3] : a), '9999');
  const iA = ini(tA), iP = ini(tP);
  const finHist = HIST.filas.filter((f) => f[0] === tA).reduce((a, f) => (f[3] > a ? f[3] : a), '');
  /* Hasta el último día con datos: fin del historial o el domingo cubierto por el último cierre del lunes. */
  const ultC = (S.cierres || []).filter((c) => !c.anulado).reduce((a, c) => (c.fecha > a ? c.fecha : a), '');
  const finA = [isoMas(finHist, 6), ultC ? isoMas(ultC, -1) : ''].reduce((a, x) => (x > a ? x : a), '');
  /* Semanas de la temporada en curso sin ningún dato (ej. 30/11-6/12/2026, sin planilla ni cierre): por cada una se le resta
     una semana al final del tramo del año pasado (pedido del usuario 20/12/2026: "restale la última semana"). */
  const conDato = new Set(HIST.filas.filter((f) => f[0] === tA).map((f) => f[3])); (S.cierres || []).filter((c) => !c.anulado).forEach((c) => conDato.add(lunesDe(isoMas(c.fecha, -1))));
  const faltan = []; for (let w = iA; w <= finA; w = isoMas(w, 7)) if (!conDato.has(w)) faltan.push(w);
  const dias = Math.round((new Date(finA + 'T12:00:00') - new Date(iA + 'T12:00:00')) / 864e5); const finP = isoMas(iP, dias - 7 * faltan.length);
  const act = {}, ant = {}; const add = (o, hid, e, n) => { if (!(n > 0) || !hid) return; const r = (o[hid] = o[hid] || {}); r[e] = (r[e] || 0) + n; };
  for (const f of HIST.filas) { const h = heladoPorNombre(f[2]); if (!h) continue; if (f[0] === tA) add(act, h.id, f[1], f[6]); else if (f[0] === tP && f[3] <= finP) add(ant, h.id, f[1], f[6]); }
  ventasValidas().filter((v) => fechaVenta(v) > isoMas(finHist, 6) && fechaVenta(v) >= iA && fechaVenta(v) <= finA).forEach((v) => add(act, v.helado, v.envase, v.cantidad));
  return { tA, tP, iA, iP, finA, finP, faltan, act, ant, dif: (hid, e) => (act[hid]?.[e] || 0) - (ant[hid]?.[e] || 0) };
}
/* En porcentaje (pedido del usuario 20/12/2026): (este año − año pasado) ÷ año pasado. Sin ventas el año pasado: "nuevo". */
function fDifPct(a, p) {
  if (!(p > 0)) return a > 0 ? '<b class="ok-t">nuevo</b>' : '<span class="ic-nada">—</span>';
  const v = Math.round(((a - p) / p) * 100); return v > 0 ? `<b class="ok-t">+${v} %</b>` : v < 0 ? `<b class="crit-t">−${-v} %</b>` : '<span class="ic-nada">0 %</span>';
}
/* Temporada alta para el semáforo del plan (pedido del usuario 21/12/2026): del 1/11 al domingo de Pascua, más las vacaciones de invierno
   (fechas que carga él: S.config.vacInvierno [{desde, hasta}]). La semana cuenta si alguno de sus días cae en esos tramos. */
function semanaAlta(L) {
  const fin = MAS(L, 6);
  const dentro = (d) => { const y = +d.slice(0, 4); return d.slice(5) >= '11-01' || d <= pascua(y); };
  if (dentro(L) || dentro(fin)) return true;
  return (S.config?.vacInvierno || []).some((v) => v.desde && v.hasta && v.desde <= fin && v.hasta >= L);
}
V['informe-plan'] = (st) => {
  const lunes = st.lunes || lunesDe(hoy()); const sems = [0, 1, 2, 3].map((k) => MAS(lunes, 7 * k));
  const vs = sems.map((l) => vueltasSemana(l, l >= lunesDe(hoy())));
  const pos = posConteo(); const fS = (l) => fFecha(l).slice(0, 5);
  const fT = (v) => { const t = Math.floor(v / 3), r = Math.round((v % 3) * 100) / 100; return (t ? t + (r ? ' ' : '') : '') + (r === 1 ? '⅓' : r === 2 ? '⅔' : r ? fNum(r / 3, 2) : t ? '' : '0'); };
  const ids = [...new Set(vs.flatMap((v) => Object.keys(v.out)))].map(heladoPor).filter(Boolean).sort((a, b) => pos(a.id) - pos(b.id) || a.nombre.localeCompare(b.nombre));
  const u = (h, x, e) => Math.floor((x?.venv?.[e] || 0) * porVuelta(h, e) + 1e-9);
  const th = (l, k) => `<th class="c ${k ? '' : 'ip-w1'}">${k ? 'Semana' : 'Esta semana'}<br><b>${fS(l)}</b><br><span class="ic-st ${vs[k].confirmado ? 'ok' : ''}">${vs[k].confirmado ? 'fijo' : 'provisorio'}</span></th>`;
  const th2 = (l, k) => `<th class="c ${k ? '' : 'ip-w1'}">${k ? 'Sem.' : 'Esta sem.'} <b>${fS(l)}</b><br><span class="ic-st ${vs[k].confirmado ? 'ok' : ''}">${vs[k].confirmado ? 'fijo' : 'provisorio'}</span></th>`;
  const celU = (h, x, e, k) => { const v = x?.venv?.[e] || 0; return `<td class="c ${k ? '' : 'ip-w1'}">${v > 0 ? `<span class="ic-pill ${k ? 'ip-p2' : ''}">${u(h, x, e)}</span><small class="ip-v">${v} v.</small>` : '<span class="ic-nada">·</span>'}</td>`; };
  const ENVN = { pote: ['Pote ½ kg', 'potes'], balde: ['Balde 3 kg', 'baldes'], potecito: ['Potecito 180 g', 'potecitos'] };
  /* Pedido del usuario 8/12/2026: una hoja por envase con TODOS los sabores de la línea (aunque no haya que fabricar),
     y como referencia la venta de la misma semana de la temporada anterior y el promedio de las últimas 4 semanas.
     20/12/2026 (pedido suyo): stock hoy y total a fabricar en 4 semanas en las primeras columnas, al lado del sabor; las referencias al final. */
  const La = refAnt(lunes); const vAnt = ventaSemanaReal(La, refFijada(lunes)); const DT = difTemporadas();
  const fDif = (n) => (n > 0 ? `<b class="ok-t">+${fNum(n)}</b>` : n < 0 ? `<b class="crit-t">−${fNum(-n)}</b>` : '<span class="ic-nada">0</span>'); const p4 = promSemanas(lunes, 4);
  const todos = S.helados.filter((h) => h.activa !== false).sort((a, b) => pos(a.id) - pos(b.id) || a.nombre.localeCompare(b.nombre));
  const ref = (n) => (n == null ? '<span class="ic-nada">—</span>' : fNum(n, n % 1 && n < 10 ? 1 : 0));
  /* Semáforo por sabor (pedido del usuario 21/12/2026): ¿el stock de hoy cubre la venta de esta semana?
     En fiestas, la referencia es la venta real de la misma semana del año pasado; si no, la venta estimada de la semana (la del plan).
     Verde: cubre toda la referencia (o no hay venta esperada). Amarilla: cubre del 50 % al 99 %. Roja: menos del 50 %. */
  const ve0 = ventaEstimada(lunes);
  /* Fuera de fiestas (pedido del usuario 21/12/2026): dos números, la semana anterior y el promedio de las últimas 4.
     Temporada alta (1/11 a Pascua, más vacaciones de invierno): manda el mayor. Resto del año: el promedio de los dos. */
  const p1 = promSemanas(lunes, 1); const alta = semanaAlta(lunes);
  const refSem = (hid, e) => { if (ve0.fiestas && vAnt && !vAnt.cerrada && vAnt.env?.includes(e)) return vAnt.res[hid]?.[e] || 0;
    const xs = [p1.cnt[e] ? p1.res[hid]?.[e] || 0 : null, p4.cnt[e] ? p4.res[hid]?.[e] || 0 : null].filter((x) => x != null); if (!xs.length) return 0;
    return alta ? Math.max(...xs) : xs.reduce((a, b) => a + b, 0) / xs.length; };
  const semaf = (hid, e) => { const r = refSem(hid, e), s0 = stockHelado(hid, e); return !(r > 0) || s0 >= r - 1e-9 ? 'ip-sv' : s0 >= r / 2 ? 'ip-sa' : 'ip-sr'; };
  const txtRef = ve0.fiestas && vAnt && !vAnt.cerrada ? `la venta de la misma semana del año pasado (${fS(La)})` : alta ? 'la venta de la semana anterior y al promedio de las últimas 4 semanas: temporada alta, manda el mayor' : 'el promedio entre la semana anterior y el promedio de las últimas 4 semanas: temporada baja';
  const leyenda = `<p class="ip-ley"><span class="ip-sw ip-sv"></span>Cubre la semana (stock igual o mayor que ${txtRef}) <span class="ip-sw ip-sa"></span>Cubre del 50 % al 99 % <span class="ip-sw ip-sr"></span>Cubre menos del 50 %</p>`;
  /* Vendido desde el último cierre (pedido del usuario 23/12/2026): ventas cargadas en la app desde el lunes del cierre hasta hoy.
     Los potes del local no se cargan día a día (salen por diferencia en el próximo cierre): acá entran solo facturas y remitos. */
  const ultCi = S.cierres.filter((c) => !c.anulado && c.fecha <= hoy()).sort((a, b) => b.fecha.localeCompare(a.fecha))[0];
  const vdc = {}; if (ultCi) for (const v of ventasValidas()) { if (v.tipo === 'local' || v.fecha < ultCi.fecha || v.fecha > hoy()) continue; const o = (vdc[v.helado] = vdc[v.helado] || {}); o[v.envase] = (o[v.envase] || 0) + v.cantidad; }
  const celVdc = (n) => `<td class="c ip-ref">${ultCi ? (n ? `<b>${fNum(n)}</b>` : '<span class="ic-nada">0</span>') : '<span class="ic-nada">—</span>'}</td>`;
  const bloques = ENVASES.map((e, ie) => {
    const lista = todos;
    const tot = vs.map((v) => lista.reduce((a, h) => a + u(h, v.out[h.id], e.id), 0)), totV = vs.map((v) => lista.reduce((a, h) => a + (v.out[h.id]?.venv?.[e.id] || 0), 0));
    const antOk = vAnt && !vAnt.cerrada && vAnt.env?.includes(e.id), p4Ok = p4.cnt[e.id] > 0, p1Ok = p1.cnt[e.id] > 0;
    const sumA = antOk ? lista.reduce((a, h) => a + (vAnt.res[h.id]?.[e.id] || 0), 0) : null, sumP = p4Ok ? lista.reduce((a, h) => a + (p4.res[h.id]?.[e.id] || 0), 0) : null, sumS = lista.reduce((a, h) => a + stockHelado(h.id, e.id), 0);
    return `<section class="ic-g ip-hoja${ie ? ' ip-nueva' : ''}"><header class="ic-gh"><span>${ENVN[e.id][0]}</span><small>esta semana: ${fNum(tot[0])} ${ENVN[e.id][1]} (${totV[0]} ${totV[0] === 1 ? 'vuelta' : 'vueltas'})</small></header><div class="ic-wrap"><table class="ic-t ip-t"><colgroup><col class="ip-c1">${DT ? '<col class="ip-cr">' : ''}<col class="ip-cr"><col class="ip-cr"><col class="ip-cs"><col class="ip-ct">${sems.map(() => '<col class="ip-cw">').join('')}<col class="ip-cr"><col class="ip-cr"></colgroup>
      <thead><tr><th>Sabor</th>${DT ? `<th class="c ip-ref">Temp. ${DT.tA} vs ${DT.tP}<br><small>desde ${fFecha(DT.iA).slice(0, 5)} / ${fFecha(DT.iP).slice(0, 5)}</small></th>` : ''}<th class="c ip-ref">Venta año pasado<br><small>${antOk ? 'sem. ' + fS(La) : 'sin dato'}</small></th><th class="c ip-ref">Vendido desde el cierre<br><small>${ultCi ? fS(ultCi.fecha) + ' al ' + fS(hoy()) + (e.id === 'pote' ? ' · sin el local' : '') : 'sin cierre'}</small></th><th class="c ip-stk">Stock hoy</th><th class="c ic-tot">Fabricar en 4 sem.</th>${sems.map(th2).join('')}<th class="c ip-ref">Semana anterior<br><small>${p1Ok ? fS(p1.semanas[0]) : 'sin dato'}</small></th><th class="c ip-ref">Prom. últimas 4 sem.<br><small>${p4Ok ? 'por semana' : 'sin dato'}</small></th></tr></thead><tbody>
      ${lista.map((h) => { const x0 = vs.reduce((a, v) => a + u(h, v.out[h.id], e.id), 0), tv = vs.reduce((a, v) => a + (v.out[h.id]?.venv?.[e.id] || 0), 0); const st = stockHelado(h.id, e.id);
        return `<tr class="${semaf(h.id, e.id)}"><td><b>${esc(h.nombre)}</b></td>${DT ? `<td class="c ip-ref">${fDifPct(DT.act[h.id]?.[e.id] || 0, DT.ant[h.id]?.[e.id] || 0)}</td>` : ''}<td class="c ip-ref">${ref(antOk ? vAnt.res[h.id]?.[e.id] || 0 : null)}</td>${celVdc(vdc[h.id]?.[e.id] || 0)}<td class="c ip-stk"><b class="${st < 0 ? 'crit-t' : ''}">${fNum(st)}</b></td><td class="c ic-tot">${x0 ? `<b>${fNum(x0)}</b> <small class="ip-v">${tv} v.</small>` : '<span class="ic-nada">·</span>'}</td>${vs.map((v, k) => celU(h, v.out[h.id], e.id, k)).join('')}<td class="c ip-ref">${ref(p1Ok ? p1.res[h.id]?.[e.id] || 0 : null)}</td><td class="c ip-ref">${ref(p4Ok ? p4.res[h.id]?.[e.id] || 0 : null)}</td></tr>`; }).join('')}
      <tr class="ip-tot"><td>Total</td>${DT ? `<td class="c ip-ref">${fDifPct(lista.reduce((a, h) => a + (DT.act[h.id]?.[e.id] || 0), 0), lista.reduce((a, h) => a + (DT.ant[h.id]?.[e.id] || 0), 0))}</td>` : ''}<td class="c ip-ref">${ref(sumA)}</td>${celVdc(lista.reduce((a, h) => a + (vdc[h.id]?.[e.id] || 0), 0))}<td class="c ip-stk"><b>${fNum(sumS)}</b></td><td class="c ic-tot"><b>${fNum(tot.reduce((a, b) => a + b, 0))}</b> <small class="ip-v">${totV.reduce((a, b) => a + b, 0)} v.</small></td>${vs.map((_, k) => `<td class="c ${k ? '' : 'ip-w1'}"><b>${fNum(tot[k])}</b> <small class="ip-v">${totV[k]} v.</small></td>`).join('')}<td class="c ip-ref">${ref(p1Ok ? lista.reduce((a, h) => a + (p1.res[h.id]?.[e.id] || 0), 0) : null)}</td><td class="c ip-ref">${ref(sumP)}</td></tr></tbody></table></div>${leyenda}</section>`;
  }).join('');
  /* Semielaborados: vueltas por base (3 vueltas = 1 tanda), semana a semana */
  const bases = {}; vs.forEach((v, k) => { for (const h of ids) { const x = v.out[h.id]; if (!(x?.vueltas > 0)) continue; const id = h.base || '—'; (bases[id] = bases[id] || [0, 0, 0, 0])[k] += x.vueltas; } });
  const bIds = Object.keys(bases).sort();
  const semi = bIds.length ? `<section class="ic-g ip-hoja ip-nueva"><header class="ic-gh"><span>Bases (semielaborados)</span><small>esta semana: ${fT(bIds.reduce((a, id) => a + bases[id][0], 0))} tandas</small></header><div class="ic-wrap"><table class="ic-t ip-t"><colgroup><col class="ic-c1"><col class="ic-ct"><col>${sems.map(() => '<col class="ic-cw">').join('')}</colgroup>
    <thead><tr><th>Base</th><th class="c ic-tot">Fabricar en 4 sem.</th><th class="n">Kg por tanda</th>${sems.map(th2).join('')}</tr></thead><tbody>
    ${bIds.map((id) => { const b = baseActiva(id); const r = bases[id]; const t = r.reduce((a, x) => a + x, 0); return `<tr><td><b>${b ? esc(b.nombre) : 'Sin base asignada'}</b>${b ? `<small class="ip-v">${esc(b.id)}</small>` : ''}</td><td class="c ic-tot"><b>${fT(t)}</b> <small class="ip-v">${t} v.</small></td><td class="n">${b ? fNum((b.rendimiento || b.suma || 0) / 1000, 2) : '—'}</td>${r.map((v, k) => `<td class="c ${k ? '' : 'ip-w1'}">${v > 0 ? `<span class="ic-pill ${k ? 'ip-p2' : ''}">${fT(v)} ${v > 3 ? 'tandas' : 'tanda'}</span><small class="ip-v">${v} v.</small>` : '<span class="ic-nada">·</span>'}</td>`).join('')}</tr>`; }).join('')}</tbody></table></div></section>` : '';
  const v0 = Object.values(vs[0].out).reduce((a, x) => a + (x.vueltas || 0), 0), v4 = vs.reduce((a, v) => a + Object.values(v.out).reduce((b, x) => b + (x.vueltas || 0), 0), 0);
  const uE = (e) => ids.reduce((a, h) => a + u(h, vs[0].out[h.id], e), 0);
  return { titulo: 'Informe del plan', html: `
    <div class="no-print">
      <div style="display:grid;grid-template-columns:52px 1fr 52px;gap:8px;align-items:center;margin-bottom:8px"><button class="btn ghost" data-ipl="${MAS(lunes, -7)}" aria-label="Anterior" style="padding:10px 0">‹</button><b style="text-align:center">Desde el ${fFecha(lunes)}</b><button class="btn ghost" data-ipl="${MAS(lunes, 7)}" aria-label="Siguiente" style="padding:10px 0">›</button></div>
      <button class="btn primary wide" id="ip-pdf">Guardar PDF</button>
      <p class="hint">Se abre la ventana de imprimir: elegí "Guardar como PDF". Sale en hoja horizontal.</p>
      <details style="margin:6px 0"><summary class="lbl" style="cursor:pointer">Vacaciones de invierno (cuentan como temporada alta)</summary>
        ${(S.config.vacInvierno || []).map((v, i) => `<div class="row-between"><span>${fFecha(v.desde)} al ${fFecha(v.hasta)}</span><button class="chip" data-vib="${i}">Quitar</button></div>`).join('') || '<p class="hint">Todavía no cargaste fechas.</p>'}
        <div class="two"><div><label for="vi-d">Desde</label><input id="vi-d" type="date"></div><div><label for="vi-h">Hasta</label><input id="vi-h" type="date"></div></div>
        <button class="btn ghost wide" id="vi-ok">Agregar vacaciones de invierno</button></details>
      <p class="hint">Esta semana: ${semanaAlta(lunes) ? 'temporada alta' : 'temporada baja'}.</p>
    </div>
    <article class="inf inf-h2 ip-art">
      <header class="inf-top"><img src="icon-192.png" alt="" onerror="this.remove()"><div><p class="inf-marca">Fatto in Casa · Chascomús</p><h2 class="inf-tit">Plan de producción</h2><p class="inf-per">4 semanas: del ${fFecha(lunes)} al ${fFecha(MAS(lunes, 27))} · <span class="ip-dest">esta semana destacada</span></p></div></header>
      <div class="inf-kpis">${infKpi('Esta semana', `${v0} vueltas`, `${fT(v0)} tandas`)}${infKpi('Potes ½ kg', fNum(uE('pote')), 'esta semana')}${infKpi('Baldes y potecitos', `${fNum(uE('balde'))} b. · ${fNum(uE('potecito'))} pc.`, 'esta semana')}${infKpi('4 semanas', `${v4} vueltas`, `${vs.filter((v) => v.confirmado).length} de 4 semanas confirmadas`)}</div>
      ${bloques}${semi}
      <p class="inf-nota ip-nota">${DT ? `Primera columna: unidades vendidas en la temporada ${DT.tA} desde su inicio (${fFecha(DT.iA)}) hasta el ${fFecha(DT.finA)} (último dato cargado), comparadas en % con las de la ${DT.tP} en el mismo tramo (${fFecha(DT.iP)} al ${fFecha(DT.finP)}${DT.faltan.length ? `, una semana menos por cada semana sin datos este año: ${DT.faltan.map((w) => fFecha(w).slice(0, 5)).join(', ')}` : ''}); +% vendiste más que el año pasado, −% menos, "nuevo" = el año pasado no se vendió. ` : ''}${ultCi ? `"Vendido desde el cierre" = facturas y remitos cargados del ${fFecha(ultCi.fecha)} a hoy; los potes del local no están, porque se conocen recién en el próximo cierre del lunes. ` : ''}Referencias: "Venta año pasado" = lo que se vendió la semana del ${fFecha(La)} (semana de referencia de esta semana); "Semana anterior" = venta de la última semana con datos; "Promedio últimas 4 sem." = venta promedio por semana de las 4 semanas anteriores con datos${p4.semanas.length ? ` (${p4.semanas.map((l) => fS(l)).reverse().join(', ')})` : ''}. Cada casillero: unidades a fabricar y, abajo, las vueltas (1 vuelta = 3 potes, ½ balde o 10 potecitos, o el rinde propio del sabor). La semana en curso descuenta el stock contado; las otras 3 son provisorias y descuentan lo que se calcula que va a sobrar. Si adelantás un sabor, corregí el plan y las semanas siguientes se recalculan. 3 vueltas = 1 tanda de base.</p>
      <p class="inf-pie">Generado el ${fFecha(hoy())} · ${esc(APP_VERSION)}</p>
    </article>
    <button class="btn ghost wide no-print" data-go="plan" data-lunes="${lunes}" data-cuatro="1">Ver o corregir el plan</button>
    <button class="btn ghost wide no-print" data-go="informe-compras" data-lunes="${lunes}">PDF de compras de estas 4 semanas</button>`,
    after() {
      document.querySelectorAll('[data-ipl]').forEach((b) => (b.onclick = () => reemplazar('informe-plan', { lunes: b.dataset.ipl })));
      $('#vi-ok').onclick = () => { const d = $('#vi-d').value, h = $('#vi-h').value; if (!d || !h || h < d) { toast('Poné desde y hasta', 'err'); return; } S.config.vacInvierno = [...(S.config.vacInvierno || []), { desde: d, hasta: h, creado: new Date().toISOString() }].sort((a, b) => a.desde.localeCompare(b.desde)); guardar(); toast('Vacaciones de invierno guardadas', 'ok'); render(); };
      document.querySelectorAll('[data-vib]').forEach((b) => (b.onclick = () => confirmar('Quitar vacaciones', 'Se quitan esas fechas de la temporada alta.', 'Quitar', () => { S.config.vacInvierno.splice(+b.dataset.vib, 1); guardar(); render(); })));
      $('#ip-pdf').onclick = () => { const pg = document.createElement('style'); pg.textContent = '@page{size:A4 landscape;margin:7mm}'; document.head.appendChild(pg); const t0 = document.title; document.title = `Fatto in Casa - Plan de produccion desde ${fFecha(lunes)}`.replace(/\//g, '-'); const fin = () => { document.title = t0; pg.remove(); window.removeEventListener('afterprint', fin); }; window.addEventListener('afterprint', fin); setTimeout(() => window.print(), 50); };
    } };
};
/* ----- Informe de pesos promedio por sabor y envase (pedido del usuario 8/12/2026): todos los sabores de cada línea, aunque no tengan pesadas,
   con cada medición (fecha, envases pesados, peso, neto por envase) y el promedio acumulado. Solo datos cargados: sin pesadas, "–".
   Muestra (propuesta mía, a confirmar): menos de 10 envases pesados = poca; 10 a 29 = aceptable; 30 o más = buena. ----- */
function medicionesPeso(hId, env) {
  const t = promTara(env); const ms = [];
  const tandaDe = (prodId, fecha) => { const p = prodId && S.producciones.find((x) => x.id === prodId); const b = p ? basesDe(p) : []; return b.length ? b.slice().sort().join('+') : 'dia-' + fecha; };
  for (const x of pesadasLlenos(hId, env)) ms.push({ fecha: x.fecha, n: x.unidades, bruto: x.g, neto: t ? x.g / x.unidades - t.g : null, origen: x.prod ? 'producción' : 'pesaje suelto', nota: x.nota || '', tanda: tandaDe(x.prod, x.fecha) });
  for (const p of prodsValidas()) if (p.helado === hId && (p.pesajes?.[env] || []).length) { const v = p.pesajes[env]; ms.push({ fecha: p.fecha, n: v.length, bruto: null, neto: v.reduce((a, b) => a + b, 0) / v.length, origen: 'producción (neto)', tanda: tandaDe(p.id, p.fecha) }); }
  return ms.sort((a, b) => a.fecha.localeCompare(b.fecha));
}
/* [Reemplazado en v94 por NIVEL_PESO] Muestra suficiente (criterio del 8/12/2026): pote ½ kg 10 envases de 3 tandas distintas; potecito 10 de 2 tandas; balde 4 de 2 tandas;
   y la última medición mueve el promedio menos de 15 g en el pote (3 % del envase: 90 g en el balde, 5 g en el potecito).
   Épocas por temperatura (definidas por el usuario 8/12/2026): cálida = diciembre a marzo, fría = abril a agosto, intermedia = septiembre a noviembre.
   Noviembre depende del año: si fue caluroso, se marca "Noviembre AAAA fue cálido" (S.config.noviembreCalido[AAAA]) y sus pesadas pasan a la época cálida. */
/* v94 (8/12/2026, pedido del usuario; reemplaza el criterio anterior de 10 envases/tandas/estabilidad): el promedio real se muestra siempre,
   con 1 o 100 pesadas. Calidad del peso real por cantidad de envases pesados, igual para todos los envases:
   30 o más = seguro (verde); 20 a 29 = aceptable (amarillo); menos de 20 = inaceptable (rojo). Pasar a la fórmula: desde "seguro". */
const NIVEL_PESO = { seguro: 30, aceptable: 20 };
const nivelPeso = (n) => (n >= NIVEL_PESO.seguro ? { k: 'seguro', txt: 'peso real seguro', cls: 'ip-m3' } : n >= NIVEL_PESO.aceptable ? { k: 'aceptable', txt: 'peso real aceptable', cls: 'ip-m1' } : { k: 'inaceptable', txt: 'peso real inaceptable', cls: 'ip-m4' });
const epocaDe = (f) => { const m = +f.slice(5, 7); if (m === 11) return S.config.noviembreCalido?.[f.slice(0, 4)] ? 'calida' : 'templada'; return m >= 4 && m <= 8 ? 'fria' : m >= 9 && m <= 11 ? 'templada' : 'calida'; };
function estadoMuestra(hId, env) {
  const ms = medicionesPeso(hId, env).filter((m) => m.neto != null);
  const prom = (xs) => { const n = xs.reduce((a, m) => a + m.n, 0); return n ? { g: xs.reduce((a, m) => a + m.neto * m.n, 0) / n, n } : null; };
  const tot = prom(ms), tandas = new Set(ms.map((m) => m.tanda)).size, sinUlt = prom(ms.slice(0, -1));
  const mov = tot && sinUlt ? Math.abs(tot.g - sinUlt.g) : null;
  const niv = nivelPeso(tot?.n || 0); const ok = niv.k === 'seguro';
  const ep = { calida: prom(ms.filter((m) => epocaDe(m.fecha) === 'calida')), fria: prom(ms.filter((m) => epocaDe(m.fecha) === 'fria')), templada: prom(ms.filter((m) => epocaDe(m.fecha) === 'templada')) };
  return { tot, tandas, mov, ok, niv, ep, ult: prom(ms.slice(-3)), falta: ok ? '' : `${NIVEL_PESO.seguro - (tot?.n || 0)} envases más para seguro` };
}
V['informe-pesos'] = () => {
  const pos = posConteo(); const todos = S.helados.filter((h) => h.activa !== false).sort((a, b) => pos(a.id) - pos(b.id) || a.nombre.localeCompare(b.nombre));
  const histEnv = (h, e) => (HIST?.filas || []).some((f) => f[1] === e && f[6] > 0 && heladoPorNombre(f[2])?.id === h.id);
  const enLinea = (h, e) => e === 'pote' || h.rinde?.[e] > 0 || prodsValidas().some((p) => p.helado === h.id && p.envases?.[e] > 0) || medicionesPeso(h.id, e).length > 0 || histEnv(h, e);
  let totMed = 0; const listos = [];
  const hojas = ENVASES.map((e, ie) => {
    const t = promTara(e.id); const hs = todos.filter((h) => enLinea(h, e.id));
    const filas = hs.map((h) => { const ms = medicionesPeso(h.id, e.id); totMed += ms.length; const pp = pesoPromedio(h.id, e.id); const vals = ms.filter((m) => m.neto != null).map((m) => m.neto);
      const em = estadoMuestra(h.id, e.id); const form = h.pesos?.[e.id] ?? e.gProv; const std = Math.round((em.tot?.g || 0) / 5) * 5;
      const [mt, mc] = !em.tot?.n ? (pp?.faltaTara ? ['falta tara', 'ip-m1'] : ['sin pesadas', 'ip-m0']) : [em.niv.txt + (em.ok && Math.abs(std - form) < 5 ? ' · en la fórmula' : ''), em.niv.cls];
      if (em.ok && Math.abs(std - form) >= 5) listos.push({ h, e, std, form, n: em.tot.n, t: em.tandas });
      return `<tbody class="ip-grp"><tr class="ip-sab"><td><b>${esc(h.nombre)}</b></td><td class="n">${fNum(form)} g</td><td class="n"><b class="ip-prom ${em.tot?.n ? 'ip-pc-' + em.niv.k : ''}">${pp?.n ? fNum(pp.g) + ' g' : (() => { const ll = pesadasLlenos(h.id, e.id); const u = ll.reduce((a, x) => a + x.unidades, 0); return u ? `${fNum(ll.reduce((a, x) => a + x.g, 0) / u)} g <small class="mut">con envase (falta tara)</small>` : '–'; })()}</b></td><td class="n">${pp?.n ? `${pp.g >= form ? '+' : ''}${fNum(pp.g - form)} g` : ''}</td><td class="n">${fNum(pp?.n || pesadasLlenos(h.id, e.id).reduce((a, x) => a + x.unidades, 0))}</td><td class="n">${em.tandas}</td><td class="n">${vals.length > 1 ? `${fNum(Math.min(...vals))} – ${fNum(Math.max(...vals))} g` : ''}</td><td class="n">${['calida', 'templada', 'fria'].map((k) => (em.ep[k] ? fNum(em.ep[k].g) : '–')).join(' / ')}</td><td class="c"><span class="ip-m ${mc}">${mt}</span></td></tr>
        ${ms.length ? `<tr class="ip-med"><td colspan="9">${ms.map((m) => `<span class="ip-chip"><b>${fFecha(m.fecha).slice(0, 5)}</b> · ${m.n} ${m.n === 1 ? 'envase' : 'envases'}${m.bruto != null ? ` · ${fNum(m.bruto)} g con envase` : ''} → <b>${m.neto != null ? fNum(m.neto) + ' g c/u' : 'falta tara'}</b></span>`).join('')}</td></tr>` : ''}</tbody>`; }).join('');
    return `<section class="ic-g${ie ? ' ip-nueva' : ''}"><header class="ic-gh"><span>${e.nombre}</span><small>tara (envase vacío): ${t ? fNum(t.g, 1) + ' g' : 'sin pesar: los llenos no se pueden descontar'} · ${hs.length} sabores</small></header><div class="ic-wrap"><table class="ic-t ipz-t">
      <thead><tr><th>Sabor</th><th class="n">Fórmula</th><th class="n">Promedio real</th><th class="n">Diferencia</th><th class="n">Envases pesados</th><th class="n">Tandas</th><th class="n">Rango</th><th class="n">Cálida / intermedia / fría</th><th class="c">Peso real</th></tr></thead>${filas}</table></div></section>`;
  }).join('');
  const listosHtml = listos.length ? `<div class="card no-print"><p class="lbl" style="margin-top:0">Peso real seguro (30 o más envases): pasar a la fórmula</p><div class="list">${listos.map((x, i) => `<div class="li static"><span><b>${esc(x.h.nombre)}</b> · ${x.e.nombre}<br><small class="mut">${fNum(x.form)} g → <b>${fNum(x.std)} g</b> (${x.n} envases, ${x.t} tandas)</small></span><button type="button" class="btn ghost iz-inc" data-i="${i}">Incorporar</button></div>`).join('')}</div><p class="hint">Se guarda como versión nueva del helado (la anterior queda en el historial). Cambian los kilos de stock y producción de ese sabor; el costo por envase sigue saliendo del rinde por tanda.</p></div>` : '';
  return { titulo: 'Pesos por sabor', html: `${listosHtml}
    ${(() => { const ys = [...new Set([hoy().slice(0, 4), ...S.helados.flatMap((h) => ENVASES.flatMap((e) => medicionesPeso(h.id, e.id).filter((m) => m.fecha.slice(5, 7) === '11').map((m) => m.fecha.slice(0, 4))))])].sort(); return `<div class="card no-print"><p class="lbl" style="margin-top:0">Noviembre</p><p class="hint" style="margin-top:0">Va en la época intermedia. Si ese año fue caluroso, marcalo y sus pesadas pasan a la cálida (no cambia ninguna pesada, solo cómo se agrupan).</p>${ys.map((y) => `<label class="check"><input type="checkbox" class="iz-nov" data-y="${y}" ${S.config.noviembreCalido?.[y] ? 'checked' : ''}> Noviembre ${y} fue cálido</label>`).join('')}</div>`; })()}
    ${(() => { const sinT = ENVASES.filter((e) => !promTara(e.id)); const llenosSinT = sinT.filter((e) => S.helados.some((h) => pesadasLlenos(h.id, e.id).length)); return llenosSinT.length ? `<div class="note warn no-print"><b>Falta la tara de: ${llenosSinT.map((e) => e.nombre).join(', ')}.</b> Hay pesadas de envases llenos que no se pueden pasar a neto hasta pesar los vacíos.${llenosSinT.some((e) => e.id === 'pote') ? ' El 4/12 me pasaste: 10 potes ½ kg vacíos con tapa = 45 g. <button type="button" class="linkbtn" id="iz-tara">Cargar esa tara</button>' : ''}</div>` : ''; })()}
    <div class="no-print"><button class="btn primary wide" id="iz-pdf">Guardar PDF</button><p class="hint">Se abre la ventana de imprimir: elegí "Guardar como PDF". Sale en hoja horizontal.</p></div>
    <article class="inf inf-h2">
      <header class="inf-top"><img src="icon-192.png" alt="" onerror="this.remove()"><div><p class="inf-marca">Fatto in Casa · Chascomús</p><h2 class="inf-tit">Pesos promedio por sabor</h2><p class="inf-per">Todas las pesadas registradas hasta el ${fFecha(hoy())} · ${totMed} ${totMed === 1 ? 'medición' : 'mediciones'}</p></div></header>
      ${hojas}
      <p class="inf-nota">Promedio real = peso neto de helado por envase (peso con envase − tara), promediando todos los envases pesados del sabor. Fórmula = el peso que tiene cargado el helado hoy. Debajo de cada sabor, cada medición: fecha, cuántos envases se pesaron juntos, el peso con envase y el neto por envase. El promedio real se usa siempre, con las pesadas que haya. Calidad del peso real según los envases pesados: 30 o más = seguro (verde); 20 a 29 = aceptable (amarillo); menos de 20 = inaceptable (rojo). Con peso real seguro, el promedio redondeado a 5 g puede pasar a la fórmula como peso estándar, con tu confirmación. Épocas por temperatura: cálida = diciembre a marzo, intermedia = septiembre a noviembre, fría = abril a agosto (el peso cambia con la estación; para comparar en las revisiones semestrales).${Object.entries(S.config.noviembreCalido || {}).filter(([, v]) => v).map(([y]) => ` Noviembre ${y} fue cálido: sus pesadas cuentan en la época cálida.`).join('')}</p>
      <p class="inf-pie">Generado el ${fFecha(hoy())} · ${esc(APP_VERSION)}</p>
    </article>
    <button class="btn ghost wide no-print" data-go="envases-peso">Cargar una pesada</button>`,
    after() {
      const tz = $('#iz-tara'); if (tz) tz.onclick = () => confirmar('Tara del pote ½ kg', 'Se carga un pesaje de envases vacíos: 10 potes ½ kg con tapa = 45 g (4,5 g cada uno), fecha 4/12/2026. Se descuenta de todas las pesadas de potes llenos.', 'Cargar', () => { S.pesajesEnv = S.pesajesEnv || []; S.pesajesEnv.push({ id: uid('pe'), clase: 'vacio', env: 'pote', unidades: 10, g: 45, fecha: '2026-12-04', nota: 'Dato del usuario (4/12/2026), cargado desde el informe de pesos', creado: new Date().toISOString() }); guardar(); toast('Tara cargada', 'ok'); render(); });
      document.querySelectorAll('.iz-nov').forEach((c) => (c.onchange = () => { S.config.noviembreCalido = { ...(S.config.noviembreCalido || {}), [c.dataset.y]: c.checked }; guardar(); render(); }));
      document.querySelectorAll('.iz-inc').forEach((b) => (b.onclick = () => { const x = listos[+b.dataset.i]; const h = x.h;
        confirmar('Peso estándar', `${esc(h.nombre)}, ${x.e.nombre.toLowerCase()}: ${fNum(x.form)} g → ${fNum(x.std)} g. Se crea la versión ${(h.version || 1) + 1} del helado.`, 'Incorporar', () => {
          h.historial = [...(h.historial || []), { ...JSON.parse(JSON.stringify(h)), historial: undefined, hasta: new Date().toISOString() }];
          h.pesos = { ...(h.pesos || {}), [x.e.id]: x.std }; h.version = (h.version || 1) + 1; h.motivo = `Peso estándar ${x.e.nombre} con peso real seguro (${x.n} envases, ${x.t} tandas)`; h.pesoEstandar = { ...(h.pesoEstandar || {}), [x.e.id]: { g: x.std, fecha: hoy(), n: x.n, tandas: x.t } };
          guardar(); toast(`${h.nombre}: ${fNum(x.std)} g por ${x.e.nombre.toLowerCase()}`, 'ok'); render(); }); }));
      $('#iz-pdf').onclick = () => { const pg = document.createElement('style'); pg.textContent = '@page{size:A4 landscape;margin:9mm}'; document.head.appendChild(pg); const t0 = document.title; document.title = `Fatto in Casa - Pesos por sabor ${fFecha(hoy())}`.replace(/\//g, '-'); const fin = () => { document.title = t0; pg.remove(); window.removeEventListener('afterprint', fin); }; window.addEventListener('afterprint', fin); setTimeout(() => window.print(), 50); };
    } };
};
/* ----- Bloqueo de la app (huella / PIN). Es un bloqueo de pantalla: los datos siguen guardados en este dispositivo sin cifrar. ----- */
let DESBLOQUEADA = false, OCULTA_DESDE = 0;
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
async function hashPin(pin, salt) { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + '|' + pin)); return b64(d); }
const hayHuella = () => !!(window.PublicKeyCredential && navigator.credentials && window.isSecureContext);
const bloqueo = () => S?.config?.bloqueo || null;
function sinBloqueo(o) { const c = JSON.parse(JSON.stringify(o)); if (c.config) delete c.config.bloqueo; return c; }
async function pedirHuella() {
  const bl = bloqueo(); if (!bl?.credId) return false;
  try {
    await navigator.credentials.get({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), allowCredentials: [{ type: 'public-key', id: unb64(bl.credId), transports: ['internal'] }], userVerification: 'required', timeout: 60000 } });
    return true;
  } catch (e) { return false; }
}
async function registrarHuella() {
  const cred = await navigator.credentials.create({ publicKey: {
    challenge: crypto.getRandomValues(new Uint8Array(32)), rp: { name: 'Fatto in Casa' },
    user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'fatto-in-casa', displayName: 'Fatto in Casa' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' }, timeout: 60000 } });
  return b64(cred.rawId);
}
/* Pide huella (o PIN) antes de una acción delicada. Sin bloqueo configurado, pide confirmar y sugiere activarlo. */
async function verificarIdentidad(titulo, ok) {
  const bl = bloqueo();
  if (!bl) { confirmar(titulo, 'Para que pida la huella antes de modificar, activá el bloqueo en Respaldo → Bloqueo de la app. ¿Seguir sin huella esta vez?', 'Seguir', ok); return; }
  if (bl.credId && hayHuella() && (await pedirHuella())) { ok(); return; }
  confirmar(titulo, `${bl.credId ? 'No se pudo leer la huella. ' : ''}Escribí tu PIN:<br><input id="vi-pin" type="password" inputmode="numeric" maxlength="8" autocomplete="off" style="margin-top:8px;width:100%">`, 'Confirmar', async () => {
    const v = (document.getElementById('vi-pin')?.value || '').trim();
    if ((await hashPin(v, bl.salt)) === bl.pinHash) ok(); else toast('PIN incorrecto', 'err');
  });
  setTimeout(() => document.getElementById('vi-pin')?.focus(), 50);
}
function pantallaBloqueo() {
  const bl = bloqueo();
  $('#title').textContent = 'Fatto in Casa'; $('#back').hidden = true; $('#brand').hidden = false;
  $('#main').innerHTML = `<div class="card" style="text-align:center"><p class="big-name">App bloqueada</p>
    ${bl.credId && hayHuella() ? '<button class="btn primary wide" id="lk-h">Entrar con huella</button>' : ''}
    <form id="lk-f" class="form" autocomplete="off"><label for="lk-p">PIN</label><input id="lk-p" type="password" inputmode="numeric" autocomplete="off" maxlength="8"><button class="btn ${bl.credId && hayHuella() ? 'ghost' : 'primary'} wide" type="submit">Entrar con PIN</button></form>
    <button type="button" class="linkbtn" id="lk-olv">Me olvidé el PIN</button></div>`;
  const entrar = () => { DESBLOQUEADA = true; render(); };
  const h = $('#lk-h'); if (h) { h.onclick = async () => { if (await pedirHuella()) entrar(); else toast('No se pudo leer la huella. Probá de nuevo o usá el PIN.', 'err'); }; setTimeout(() => h.click(), 300); }
  $('#lk-f').onsubmit = async (e) => { e.preventDefault(); if ((await hashPin($('#lk-p').value.trim(), bl.salt)) === bl.pinHash) entrar(); else { toast('PIN incorrecto', 'err'); $('#lk-p').value = ''; } };
  $('#lk-olv').onclick = () => confirmar('Me olvidé el PIN', 'Sin el PIN no se puede entrar. La salida es borrar los datos de este dispositivo y volver a cargarlos desde tu última copia de respaldo (.json). Lo que hayas cargado después de esa copia se pierde. ¿Borrar este dispositivo ahora?', 'Borrar y recuperar', async () => { try { const db = await idb(); await new Promise((res) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').clear(); t.oncomplete = res; t.onerror = res; }); } catch (er) {} try { localStorage.clear(); } catch (er) {} S = null; HIST = null; DESBLOQUEADA = false; bienvenida(); }, true);
}
/* Al salir de la app (o pasarla a segundo plano), si hay cambios sin subir y el permiso de Drive está vigente, se suben enseguida
   en vez de esperar los 15 s (pedido del usuario 22/12/2026). */
function subirAlSalir() {
  try { if (!driveOk() || DRV.otro || !S.config?.drive?.pendiente) return; clearTimeout(DRV.timer); subirDrive().catch((e) => { DRV.error = e.message; }); } catch (e) {}
}
window.addEventListener('pagehide', subirAlSalir);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { OCULTA_DESDE = Date.now(); subirAlSalir(); }
  else if (bloqueo() && DESBLOQUEADA && OCULTA_DESDE && Date.now() - OCULTA_DESDE > 5 * 60 * 1000) { DESBLOQUEADA = false; pantallaBloqueo(); }
});
V.bloqueo = () => {
  const bl = bloqueo();
  return { titulo: 'Bloqueo de la app', html: `
    <p class="hint">Pide huella o PIN al abrir la app y después de 5 minutos fuera de ella. Es un bloqueo de pantalla: evita que alguien con tu celular abra la app, pero los datos siguen en el dispositivo sin cifrar.</p>
    ${bl ? `<div class="card"><p class="big-name">Bloqueo activado</p><p class="mut">PIN${bl.credId ? ' y huella' : ''}.</p></div>
      ${!bl.credId && hayHuella() ? '<button class="btn primary wide" id="bl-h">Agregar huella</button>' : ''}
      <form id="bl-off" class="form"><label for="bl-pa">PIN actual (para cambiar o desactivar)</label><input id="bl-pa" type="password" inputmode="numeric" autocomplete="off" maxlength="8">
      <button class="btn ghost wide" type="button" id="bl-cambiar">Cambiar PIN</button><button class="btn ghost danger-t wide" type="submit">Desactivar bloqueo</button></form>`
    : `<div class="note warn"><b>Antes de activarlo, bajá una copia de respaldo</b> (Respaldo → Bajar copia completa). Si te olvidás el PIN, la única forma de volver a entrar es borrar este dispositivo y recuperar desde esa copia.${S.config.ultimoRespaldo ? ' Tu última copia es del ' + fFecha(S.config.ultimoRespaldo) + '.' : ' Todavía no bajaste ninguna.'}</div>
      <button class="btn ghost wide" data-go="respaldo">Ir a Respaldo</button>
      <form id="bl-on" class="form"><label for="bl-p1">PIN nuevo (4 a 8 números)</label><input id="bl-p1" type="password" inputmode="numeric" autocomplete="off" maxlength="8">
      <label for="bl-p2">Repetí el PIN</label><input id="bl-p2" type="password" inputmode="numeric" autocomplete="off" maxlength="8">
      ${hayHuella() ? '<label class="check"><input type="checkbox" id="bl-hu" checked> Usar también la huella</label>' : '<p class="hint">La huella se puede usar desde la app instalada en el celular (no en este navegador).</p>'}
      <button class="btn primary wide" type="submit">Activar bloqueo</button></form>`}`,
    after() {
      const on = $('#bl-on');
      if (on) on.onsubmit = async (e) => {
        e.preventDefault();
        const p1 = $('#bl-p1').value.trim(), p2 = $('#bl-p2').value.trim();
        if (!/^\d{4,8}$/.test(p1)) { toast('El PIN tiene que ser de 4 a 8 números', 'err'); return; }
        if (p1 !== p2) { toast('Los PIN no coinciden', 'err'); return; }
        const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
        const nb = { salt, pinHash: await hashPin(p1, salt), credId: null, desde: new Date().toISOString() };
        if ($('#bl-hu')?.checked) { try { nb.credId = await registrarHuella(); } catch (er) { toast('No se pudo registrar la huella; queda solo el PIN', 'err'); } }
        S.config.bloqueo = nb; DESBLOQUEADA = true; guardar(); toast('Bloqueo activado', 'ok'); render();
      };
      const bh = $('#bl-h'); if (bh) bh.onclick = async () => { try { bloqueo().credId = await registrarHuella(); guardar(); toast('Huella agregada', 'ok'); render(); } catch (er) { toast('No se pudo registrar la huella', 'err'); } };
      const off = $('#bl-off');
      if (off) {
        const ok = async () => (await hashPin($('#bl-pa').value.trim(), bloqueo().salt)) === bloqueo().pinHash;
        off.onsubmit = async (e) => { e.preventDefault(); if (!(await ok())) { toast('PIN incorrecto', 'err'); return; } delete S.config.bloqueo; guardar(); toast('Bloqueo desactivado', 'ok'); render(); };
        $('#bl-cambiar').onclick = async () => { if (!(await ok())) { toast('PIN incorrecto', 'err'); return; } const cred = bloqueo().credId; delete S.config.bloqueo; guardar(); render(); toast('Elegí el PIN nuevo' + (cred ? ' (y volvé a registrar la huella)' : ''), 'ok'); };
      }
    } };
};
function render() {
  KGH = new Map(); SUCIO = MANTENER_SUCIO && SUCIO; MANTENER_SUCIO = false;
  if (bloqueo() && !DESBLOQUEADA) { pantallaBloqueo(); return; }
  const st = vista();
  let out;
  try { out = (V[st.v] || V.inicio)(st); }
  catch (er) { console.error(er); out = { titulo: 'Algo falló', html: `<div class="note crit"><b>Esta pantalla no se pudo mostrar.</b> Sacale una captura a este mensaje y mandámela: con eso lo arreglo.<br><small>${esc(APP_VERSION)} · ${esc(st.v)}${st.base ? ' · ' + esc(st.base) : ''}${st.tab ? ' · ' + esc(st.tab) : ''}<br>${esc(String(er && er.message || er))}<br>${esc(String(er && er.stack || '').split('\n').slice(1, 3).join(' | '))}</small></div><button class="btn primary wide" id="err-back">Volver</button>`, after() { $('#err-back').onclick = () => { if (pila.length > 1) atras(); else { pila = [{ v: 'inicio' }]; render(); } }; } }; }
  $('#title').textContent = out.titulo;
  $('#back').hidden = !!out.inicio || pila.length <= 1;
  $('#brand').hidden = !out.inicio;
  /* Aviso en todas las pantallas (pedido del usuario 22/12/2026): hay cambios sin guardar en Drive y el permiso venció: un toque y se guarda. */
  const avD = !out.inicio && !NO_PERSIST && S.config?.drive?.conectado && (DRV.otro || (S.config.drive.pendiente && !driveOk()));
  $('#main').innerHTML = (avD ? `<button class="aviso no-print" id="av-drive" style="width:100%;margin-bottom:10px">${DRV.otro ? '<b>Otro equipo guardó cambios en Drive.</b> Tocá para sincronizar.' : '<b>Hay cambios sin guardar en Drive.</b> Tocá para guardarlos (un toque).'}</button>` : '') + out.html;
  if (avD) $('#av-drive').onclick = () => sincronizarDrive();
  try { out.after && out.after(); } catch (er) { console.error(er); toast('Error en la pantalla: ' + (er && er.message || er), 'err'); }
}
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-go],[data-tab-set]');
  if (!t || t.disabled) return;
  if (t.dataset.tabSet) { reemplazar(vista().v, { tab: t.dataset.tabSet }); return; }
  const d = { ...t.dataset }; const v = d.go; delete d.go;
  if (d.ver) d.ver = +d.ver;
  ir(v, d);
});
document.getElementById('back').onclick = atrasUsuario;
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#modal').hidden) $('#modal').hidden = true; });

/* Unificaciones confirmadas por el usuario el 2/12/2026 (para datos guardados antes) */
function migrar() {
  S.migraciones = S.migraciones || [];
  if (S.migraciones.includes('unif-2026-12-02')) return;
  const pares = { 'mp-yemas': 'mp-yema', 'mp-huevos-enteros': 'mp-huevo-entero', 'mp-frutillas': 'mp-frutilla', 'mp-chocolate-semiamargo': 'mp-chocolate', 'mp-colorante-amarillo': 'mp-colorante' };
  for (const [de, a] of Object.entries(pares)) {
    const m = mpPor(de), dest = mpPor(a); if (!m || !dest) continue;
    const rep = (o) => { if (o && o.mp === de) o.mp = a; };
    S.bases.forEach((b) => { b.ingredientes.forEach(rep); (b.extrasSugeridos || []).forEach(rep); });
    S.helados.forEach((h) => (h.extras || []).forEach(rep));
    S.compras.forEach(rep);
    S.producciones.forEach((p) => (p.consumos || []).forEach(rep));
    S.ajustes.forEach((x) => { if (x.tipo === 'mp' && x.ref === de) x.ref = a; });
    dest.alias = [...new Set([...dest.alias, m.nombre, ...m.alias])]; dest.unificado = true;
    S.mps = S.mps.filter((x) => x.id !== de);
  }
  S.migraciones.push('unif-2026-12-02'); guardar();
}
function migrar2() {
  if (S.migraciones.includes('colorante-g')) return;
  const c = mpPor('mp-colorante'); if (c) c.unidad = 'g';
  S.bases.forEach((b) => b.ingredientes.forEach((i) => { if (i.mp === 'mp-colorante' && i.unidad === 'ml') { i.pendientePesar = true; i.nota = 'Pendiente: pesar en g (el usuario maneja el colorante en g; 6 ml queda como dato histórico, sin convertir)'; } }));
  S.migraciones.push('colorante-g'); guardar();
}
/* Licor de chocolate: la botella trae 750 g y se pagó lo que dice el stock inicial (confirmado por el usuario 30/12/2026). Estaba cargado como si
   los 300 g que quedaban, o un kilo, valieran la botella entera. Se corrige una sola vez y solo si nadie lo cambió; lo anterior queda en el historial. */
/* El Pistacho es caro a propósito y atrae clientes (dicho por el usuario 30/12/2026): no se marca como problema. Se puede volver a activar en Subas. */
function migrarPistachoOk() {
  if (!S.migraciones || S.migraciones.includes('pistacho-ok')) return; const h = heladoPorNombre('Pistacho'); if (!h) return;
  S.config = S.config || {}; S.config.margenOk = { ...(S.config.margenOk || {}), ...Object.fromEntries(ENVASES.map((e) => [h.id + '|' + e.id, true])) }; S.migraciones.push('pistacho-ok');
}
function migrarLicor() {
  if (S.migraciones?.includes('licor-750')) return false; const m = mpPor('mp-licor-de-chocolate'), g = 750; if (!m) return false;
  const c = S.compras.find((x) => x.mp === m.id && x.inicial && !x.anulada && x.cantidad === 300 && x.precio > 0 && !(x.historial || []).length); if (!c) return false;
  const bot = c.precio, ahora = new Date().toISOString(), ant = JSON.parse(JSON.stringify(c));
  c.historial = [{ ...ant, hasta: ahora, cambios: ['precio'] }]; c.precio = Math.round((bot * c.cantidad / g) * 100) / 100; c.editado = ahora;
  if (m.precioRef && Math.abs(m.precioRef.porKg - bot) < 0.01) { m.precioRefHist = [...(m.precioRefHist || []), { ...m.precioRef, hasta: ahora, motivo: 'la botella trae 750 g, no un kilo' }]; m.precioRef = { porKg: Math.round((bot / g) * 1e5) / 100, fecha: hoy(), creado: ahora }; }
  S.migraciones = [...(S.migraciones || []), 'licor-750']; return true;
}
/* Envases confirmados por el usuario el 30/12/2026. Además corrige "balde 5 kg", que la app leía como "bal" (error del texto libre de "Cómo viene").
   No toca cantidades, precios ni stock. Lo anterior queda en presentacionesHist. */
function migrarEnvases() {
  if (S.migraciones?.includes('envases-2')) return;
  for (const m of S.mps) if (presDe(m).some((x) => x.nombre === 'bal')) guardarEnvs(m, presDe(m).map((x) => (x.nombre === 'bal' ? { ...x, nombre: 'balde' } : x)));
  for (const c of S.compras) if (c.presentacion?.nombre === 'bal') c.presentacion.nombre = 'balde';
  const tarro = (id, g) => { const m = mpPor(id); if (!m) return; const ps = presDe(m); guardarEnvs(m, [{ nombre: 'tarro', cant: g }, ...ps.filter((x) => x.cant !== g)]); for (const c of S.compras) if (c.mp === id && c.presentacion?.nombre === 'balde' && c.presentacion.cant === g) c.presentacion.nombre = 'tarro'; };
  tarro('mp-dulce-de-leche-repostero', 12000); tarro('mp-dulce-de-leche-natural', 4000);
  const suma = (id, env) => { const m = mpPor(id); if (m && !presDe(m).some((x) => mismoEnv(x, env))) guardarEnvs(m, [...presDe(m), env]); };
  suma('mp-frutilla', { nombre: 'bolsa', cant: 400 }); suma('mp-frutilla', { nombre: 'caja', cant: 8000, trae: { n: 10, nombre: 'bolsa' } }); suma('mp-licor-de-chocolate', { nombre: 'botella', cant: 750 });
  /* Segunda respuesta del usuario (30/12/2026). Los litros quedan 1 l = 1 kg provisorio hasta pesarlos. */
  suma('mp-leche-en-polvo', { nombre: 'bolsa', cant: 25000 }); suma(HUEVOS_ID, { nombre: 'maple', cant: 30 }); suma('mp-chocolate-para-granizado', { nombre: 'balde', cant: 10000 });
  suma('mp-esencia-de-menta', { nombre: 'botella', cant: 1000, vol: 1000, volProv: true }); suma('mp-esencia-de-vainilla', { nombre: 'botella', cant: 1000, vol: 1000, volProv: true });
  suma('mp-neutro', { nombre: 'paquete', cant: 6000 }); suma('mp-pasta-100-pistacho', { nombre: 'balde', cant: 5000 }); suma('mp-pulpa-de-frutos-del-bosque', { nombre: 'lata', cant: 940 });
  /* Densidad del Marsala: el usuario pidió buscarla (30/12/2026). Marsala dulce a granel, 8,56 lb por galón de EE. UU. = 1,026 kg/l. Es de otra marca. */
  { const m = mpPor('mp-vino-marsala'); if (m && !m.densidad) m.densidad = { v: 1.026, ref: 'https://www.bulkwinery.com/specifications/marsala/', fuente: 'web', fecha: '2026-12-30' }; }
  suma('mp-vino-marsala', { nombre: 'bidón', ...pesoVol(20000, 1.026) });
  suma(ENV_MP.pote.id, { nombre: 'paquete', cant: 100, trae: { n: 5, nombre: 'tira' } }); suma(ENV_MP.balde.id, { nombre: 'bolsa', cant: 10 }); suma(ENV_MP.potecito.id, { nombre: 'paquete', cant: 200 });
  for (const id of ['mp-almendras', 'mp-pistachos-tostados', 'mp-neutro-fruta']) { const m = mpPor(id); if (m) m.porPeso = true; }
  for (const e of ENVASES) { const m = mpPor(ENV_MP[e.id].id); if (m && !/tapa/i.test(m.nota || '')) m.nota = ((m.nota || '') + ' Se compra con la tapa incluida.').trim(); }
  S.migraciones = [...(S.migraciones || []), 'envases-2'];
}
function migrar3() {
  S.gastos = S.gastos || []; S.equipos = S.equipos || []; S.ventas = S.ventas || []; S.cierres = S.cierres || []; S.precios = S.precios || [];
  (S.helados || []).forEach((x) => { if (!x.id) x.id = uid('he'); });
  { const b = mpPor('mp-banana'); if (b && !b.esPelada) { b.alias = [...new Set([...(b.alias || []), b.nombre])].filter((x) => x !== 'Banana'); b.nombre = 'Banana'; b.esPelada = true; b.nota = ((b.nota || '') + ' Desde 3/12/2026 es la banana pelada (lo que lleva la receta). La que se compra es "Banana entera"; el pelado se registra en Producir → Fruta.').trim(); } }
  { const b = mpPor('mp-banana'); if (b && b.nombre === 'Banana pelada') { b.nombre = 'Banana'; b.alias = [...new Set([...(b.alias || []).filter((x) => x !== 'Banana'), 'Banana pelada'])]; } }
  if (!S.migraciones?.includes('pres-1')) { const sem = { 'mp-frutilla': [{ nombre: 'bolsa', cant: 400 }], 'mp-durazno-en-almibar': [{ nombre: 'lata', cant: 435 }] }; for (const [id, ps] of Object.entries(sem)) { const m = mpPor(id); if (m && !presDe(m).length) m.presentaciones = ps; } S.migraciones = S.migraciones || []; S.migraciones.push('pres-1'); }
  asegurarMPsLimon();
  if (!mpPor(HUEVOS_ID)) { S.mps.push({ id: HUEVOS_ID, nombre: 'Huevos', alias: ['Huevo', 'Maple de huevos'], unidad: 'unidad', controlStock: true, minimo: 0, unificado: false, nota: 'Stock en unidades (pedido del usuario 3/12/2026). Las recetas siguen en gramos de huevo entero y yema; al producir se convierten a huevos con el promedio del pesaje.' }); for (const t of Object.values(HUEVOS)) { const m = mpPor(t.mp); if (m) { m.controlStock = false; m.nota = ((m.nota || '') + ' Desde 3/12/2026 el stock se lleva en Huevos (unidades).').trim(); } } }
  migrarNutri(); migrarNutriWeb();
  for (const e of ENVASES) if (!mpPor(ENV_MP[e.id].id)) S.mps.push({ ...ENV_MP[e.id], alias: [], unidad: 'unidad', controlStock: true, minimo: 0, unificado: false, nota: 'Envase: se descuenta al producir helado' });
  migrarLicor(); migrarPistachoOk(); migrarEnvases(); migrarChocAmargo();
  migrarBanoGranizado(); migrarNeutroEstEmu(); migrarNeutroFruta();
}
/* Chocolate amargo separado del semiamargo (decisión del usuario 7/12/2026: "son distintas materias primas"; el semiamargo va al helado de chocolate,
   el amargo al de chocolate amargo). Crea la MP, renombra la existente a "Chocolate semiamargo" y BAS-013 pasa a una versión nueva con el amargo.
   No toca producciones, compras ni stock ya registrados. */
/* 7/12/2026, aclaración del usuario: lo que figuraba como "Chocolate para granizado" es un baño de repostería para granizar.
   Solo cambia el nombre (mismo id, stock, compras y fórmulas); el nombre anterior queda como alias para cargas de archivos y compras. */
/* Renombre pedido por el usuario 13/12/2026: el neutro (Main Fusion Neutro 5) pasa a llamarse "Neutro est/emu" (estabilizante/emulsionante).
   Mismo ítem (mismo id): compras, stock, lotes, costos y fórmulas no cambian. Más adelante se sumará "Neutro fruta" como materia prima aparte. */
function migrarNeutroEstEmu() {
  S.migraciones = S.migraciones || []; if (S.migraciones.includes('neutro-est-emu-1')) return;
  const m = mpPor('mp-neutro'); if (!m) return;
  if (m.nombre !== 'Neutro est/emu') {
    const ant = m.nombre; m.nombre = 'Neutro est/emu';
    m.alias = [...new Set([...(m.alias || []), ant, 'Neutro Fusión', 'Main Fusion Neutro 5', 'Neutro', 'Estabilizante', 'Emulsionante', 'Neutro estabilizante emulsionante'])];
    m.nombreHist = [...(m.nombreHist || []), { nombre: ant, hasta: new Date().toISOString(), motivo: 'Renombrado a pedido del usuario (13/12/2026)' }];
  }
  S.migraciones.push('neutro-est-emu-1'); guardar();
}
/* "Neutro fruta" (pedido del usuario 13/12/2026): materia prima nueva, stock en cero, sin uso en fórmulas hasta que haya stock
   (después reemplaza al Neutro est/emu en las bases de fruta). El alias "Estabilizante frutas" pasa del neutro est/emu a este. */
function migrarNeutroFruta() {
  S.migraciones = S.migraciones || []; if (S.migraciones.includes('neutro-fruta-1')) return;
  if (!mpPor('mp-neutro-fruta')) S.mps.push({ id: 'mp-neutro-fruta', nombre: 'Neutro fruta', alias: ['Neutro frutas', 'Neutro agua', 'Estabilizante frutas'], unidad: 'g', controlStock: true, minimo: 0, nota: 'Agregada el 13/12/2026 a pedido del usuario. Todavía no se usa en fórmulas: cuando haya stock, reemplaza al Neutro est/emu en las bases de fruta.', nutri: { v: {}, estab: true }, creado: new Date().toISOString() });
  const n = mpPor('mp-neutro'); if (n) n.alias = (n.alias || []).filter((a) => a !== 'Estabilizante frutas');
  S.migraciones.push('neutro-fruta-1'); guardar();
}
function migrarBanoGranizado() {
  S.migraciones = S.migraciones || []; if (S.migraciones.includes('bano-granizado-1')) return;
  const m = mpPor('mp-chocolate-para-granizado') || S.mps.find((x) => norm(x.nombre) === 'chocolate para granizado');
  if (!m) return;
  if (norm(m.nombre) === 'chocolate para granizado') {
    const ant = m.nombre; m.nombre = 'Baño de repostería para granizado';
    m.alias = [...new Set([...(m.alias || []), ant, 'Baño de repostería', 'Baño para granizar'])];
    m.nota = ((m.nota ? m.nota + ' ' : '') + 'Antes "Chocolate para granizado": es un baño de repostería para granizar (aclaración del usuario 7/12/2026).').trim();
  }
  if (m) { S.migraciones.push('bano-granizado-1'); guardar(); }
}
function migrarChocAmargo() {
  S.migraciones = S.migraciones || []; if (S.migraciones.includes('choc-amargo-1')) return;
  const semi = mpPor('mp-chocolate');
  if (semi && semi.nombre === 'Chocolate') { semi.nombre = 'Chocolate semiamargo'; semi.alias = [...new Set([...(semi.alias || []).filter((a) => a !== 'Chocolate semiamargo'), 'Chocolate'])]; }
  let am = S.mps.find((m) => [m.nombre, ...(m.alias || [])].some((a) => norm(a) === 'chocolate amargo'));
  if (!am) { am = { id: 'mp-chocolate-amargo', nombre: 'Chocolate amargo', alias: [], unidad: 'g', controlStock: true, minimo: 0, unificado: false, nota: 'Separado del semiamargo el 7/12/2026 (pedido del usuario). Lo usa BAS-013 Chocolate Amargo.', creado: new Date().toISOString() }; S.mps.push(am); }
  const b = S.bases.find((x) => x.id === 'BAS-013' && x.activa);
  if (b && b.ingredientes.some((i) => i.mp === 'mp-chocolate')) {
    const nb = JSON.parse(JSON.stringify(b)); b.activa = false;
    S.bases.push({ ...nb, version: Math.max(...S.bases.filter((x) => x.id === 'BAS-013').map((x) => x.version)) + 1, ingredientes: nb.ingredientes.map((i) => (i.mp === 'mp-chocolate' ? { ...i, mp: am.id } : i)), motivo: 'Chocolate amargo como materia prima propia (antes figuraba como "Chocolate", el mismo que BAS-002). Mismas cantidades.', origen: 'Separación de materia prima, pedido del usuario 7/12/2026', activa: true, creadaEn: new Date().toISOString() });
  }
  S.migraciones.push('choc-amargo-1'); guardar();
}
const ENV_MP = { pote: { id: 'mp-envase-pote', nombre: 'Envase: pote telgopor ½ kg' }, balde: { id: 'mp-envase-balde', nombre: 'Envase: balde plástico 3 kg' }, potecito: { id: 'mp-envase-potecito', nombre: 'Envase: potecito polipapel 180 g' } };
function consumosEnvases(envases) {
  const usado = consumosPorCompra();
  return ENVASES.filter((e) => envases[e.id] > 0 && mpPor(ENV_MP[e.id].id)).map((e) => { const a = asignarFIFO(ENV_MP[e.id].id, envases[e.id], usado); return { mp: ENV_MP[e.id].id, g: envases[e.id], unidad: 'unidad', lotes: a.lotes, sinLote: a.sinLote, envase: true }; });
}

/* Primera vez sin recetario incluido: se carga desde un archivo (las recetas no van en el código público) */
function bienvenida() {
  /* Pedido del usuario 18/12/2026 (instalando en la PC): la primera pantalla tiene que dejar traer TODOS los datos del otro equipo,
     no solo el recetario. Opciones: Drive automático, archivo de respaldo completo, o recetario inicial (equipo nuevo desde cero). */
  $('#title').textContent = 'Fatto in Casa'; $('#back').hidden = true;
  $('#main').innerHTML = `<div class="card"><p class="big-name">Bienvenido</p>
    <p><b>¿Ya usás la app en otro equipo (por ejemplo el celular)?</b> Traé todos tus datos: recetas, stock, compras, producciones, ventas y cierres.</p>
    <button class="btn primary wide" id="w-drive">Traer mis datos desde Drive</button>
    <p class="hint">Usa la copia automática que guarda el celular en tu Drive. Entrá con la misma cuenta de Google y marcá el permiso de Drive.</p>
    <div class="form"><label for="w-resp">O elegí un archivo de respaldo completo (fatto-in-casa_….json)</label><input type="file" id="w-resp" accept=".json,application/json"></div></div>
    <div class="card"><p><b>¿Es la primera vez y no tenés datos en otro equipo?</b> Cargá el recetario inicial (<b>recetario-inicial.json</b>).</p>
    <div class="form"><label for="w-file">Recetario inicial</label><input type="file" id="w-file" accept=".json,application/json"></div>
    <p class="hint">Las recetas quedan solo en este dispositivo y en tus copias de respaldo.</p></div>`;
  const listo = (msg) => { migrar(); migrar2(); migrar3(); guardar(); toast(msg, 'ok'); pila = [{ v: 'inicio' }]; render(); };
  const cargar = (f, completo) => {
    if (!f) return; const r = new FileReader();
    r.onload = async () => {
      let d; try { d = JSON.parse(r.result); } catch (er) { toast('El archivo no es válido', 'err'); return; }
      if (!d || !Array.isArray(d.bases) || !Array.isArray(d.mps)) { toast('El archivo no tiene datos de esta app', 'err'); return; }
      if (completo && !d.esquema) { toast('Ese archivo es el recetario, no un respaldo completo: cargalo abajo', 'err'); return; }
      if (d.historial) { HIST = d.historial; await guardarHist(); delete d.historial; }
      S = d.esquema ? d : estadoInicial(d); S.config = S.config || {}; delete S.config.bloqueo; S.migraciones = S.migraciones || [];
      if (!HIST) HIST = await leerHist();
      listo(d.esquema ? `Datos recuperados: ${S.compras?.length || 0} compras, ${S.producciones?.length || 0} producciones` : `Cargadas ${new Set(S.bases.map((b) => b.id)).size} bases`);
    };
    r.readAsText(f);
  };
  $('#w-file').onchange = (e) => cargar(e.target.files[0], false);
  $('#w-resp').onchange = (e) => cargar(e.target.files[0], true);
  $('#w-drive').onclick = async () => {
    NO_PERSIST = true; S = { config: {} };
    try {
      await conectarDrive(); toast('Conectado. Buscando tu copia…');
      const d = await bajarDrive();
      if (!d || !Array.isArray(d.bases)) { NO_PERSIST = false; S = null; toast('No encontré la copia en tu Drive. En el celular: Respaldo → Conectar Drive, y probá de nuevo.', 'err'); return; }
      NO_PERSIST = false; aplicarRespaldo(d); if (!HIST) HIST = await leerHist();
      listo(`Datos traídos de Drive: ${S.compras?.length || 0} compras, ${S.producciones?.length || 0} producciones`);
    } catch (e) { NO_PERSIST = false; S = null; toast(e.message || 'No se pudo conectar con Drive', 'err'); }
  };
}

/* Pantalla de apertura con el logo (pedido del usuario 8/12/2026): se ve al menos 1,2 s y se va sola. */
const T_SPLASH = Date.now();
{ const sv = document.getElementById('splash-v'); if (sv) sv.textContent = (APP_VERSION.match(/v\d+/) || [''])[0]; }
function sacarSplash() { const sp = document.getElementById('splash'); if (!sp) return; setTimeout(() => { sp.classList.add('fuera'); setTimeout(() => sp.remove(), 500); }, Math.max(0, 1200 - (Date.now() - T_SPLASH))); }
setTimeout(sacarSplash, 6000);
(async function iniciar() {
  sacarSplash();
  S = await leer();
  if (!S && SEED) S = estadoInicial();
  /* El service worker se registra siempre, también en la primera pantalla: sin él la PC no ofrece instalar la app (error del 18/12/2026). */
  if ('serviceWorker' in navigator && location.protocol === 'https:' && !/claude|claudeusercontent/.test(location.hostname)) {
    try { navigator.serviceWorker.register('sw.js'); } catch (e) {}
  }
  if (!S) { bienvenida(); return; }
  const nMig = S.migraciones?.length || 0; migrar(); migrar2(); migrar3();
  HIST = await leerHist();
  if (!S.actualizado || (S.migraciones?.length || 0) !== nMig) guardar();
  render();
  if (driveSinGuardar() && !driveOk() && !(bloqueo() && !DESBLOQUEADA)) setTimeout(() => { if ($('#modal').hidden) modalSalir(true); }, 1500);
})();
