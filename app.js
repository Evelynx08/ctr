'use strict';
{
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const lee = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } };
const pon = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { avisa('Este navegador no guarda datos') } };

// ---------- Datos y cola ----------
// Lo que se ve es la última copia de GitHub más los cambios en cola. La cola guarda operaciones y no
// el estado entero: así, si el PC y el móvil escriben a la vez, cada uno solo pisa lo que tocó.
let cfg = lee('ctr.cfg', null), copia = lee('ctr.copia', null), cola = lee('ctr.cola', []);
let E, T, ID;
const VACIO = { hechas: {}, fuera: {}, met: {}, ed: {}, extra: {} };
function aplica(base, ops) {
  const e = structuredClone({ ...VACIO, ...base });
  for (const { k, id, v } of ops) v == null ? delete e[k][id] : e[k][id] = v;
  return e;
}
function monta() {
  E = aplica(copia.estado, cola);
  const propias = Object.entries(E.extra).map(([id, x]) => ({ id, ph: 'mias', c: x.n, n: x.n, ch: [x.ch], a: x.a, b: x.a, mia: true }));
  T = [...copia.plan.tareas, ...propias].map(t => {
    const a = E.ed[t.id]?.a;
    return { dep: [], ...t, a0: t.a, a: a || t.a, b: a || t.b };
  });
  ID = Object.fromEntries(T.map(t => [t.id, t]));
}
function cambia(...ops) {
  cola.push(...ops); pon('ctr.cola', cola); monta(); pinta(); programa();
}

// ---------- GitHub ----------
let temporizador, subiendo = false, red = 'va';
class Fallo extends Error { constructor(estado) { super(estado); this.estado = estado } }
async function api(archivo, opciones = {}) {
  const r = await fetch(`https://api.github.com/repos/${cfg.repo}/contents/${archivo}`, {
    ...opciones, cache: 'no-store',
    // Con mala cobertura una petición puede no terminar nunca, y con ella se pararía toda la sincronización.
    signal: AbortSignal.timeout(15000),
    headers: { Authorization: `Bearer ${cfg.token}`, Accept: 'application/vnd.github+json' },
  });
  if (!r.ok) throw new Fallo(r.status);
  return r.json();
}
async function baja(archivo) {
  const j = await api(archivo);
  const bytes = Uint8Array.from(atob(j.content.replace(/\s/g, '')), c => c.charCodeAt(0));
  return { sha: j.sha, datos: JSON.parse(new TextDecoder().decode(bytes)) };
}
const base64 = o => { let s = ''; for (const b of new TextEncoder().encode(JSON.stringify(o, null, 1) + '\n')) s += String.fromCharCode(b); return btoa(s) };
const programa = () => { estadoRed('va'); clearTimeout(temporizador); temporizador = setTimeout(sincroniza, 1200) };

async function sincroniza() {
  if (!cfg || subiendo) return;
  subiendo = true; clearTimeout(temporizador); estadoRed('va');
  try {
    const plan = (await baja('plan.json')).datos;
    // Lo escribe el script de YouTube; hasta su primera ejecución no existe.
    const yt = await baja('videos.json').then(r => r.datos, e => { if (e.estado === 404) return null; throw e });
    for (let intento = 0; ; intento++) {
      const { sha, datos } = await baja('estado.json'), n = cola.length;
      const estado = aplica(datos, cola.slice(0, n));
      if (n) {
        try {
          await api('estado.json', { method: 'PUT', body: JSON.stringify({ message: 'Actualiza el estado desde el centro de control', content: base64(estado), sha }) });
        } catch (e) {
          // 409: otro dispositivo escribió entre la lectura y la escritura; se relee y se repite.
          if (e.estado === 409 && intento < 4) continue;
          throw e;
        }
      }
      copia = { plan, estado, yt }; cola = cola.slice(n);
      pon('ctr.copia', copia); pon('ctr.cola', cola);
      if (!cola.length) break;
    }
    monta(); estadoRed('bien');
    // Repintar con un campo activo borraría lo que se está escribiendo.
    if (!document.activeElement?.matches('main input')) pinta();
  } catch (e) {
    estadoRed(e instanceof Fallo ? e.estado : 'sinred');
    if (!copia) throw e;
  } finally { subiendo = false }
}
// El panel no puede llamar a YouTube: deja una petición en el repo y el script de Google, que mira cada
// minuto, la atiende y anota `fin`. Así el token sigue sin poder salir a ningún sitio que no sea GitHub.
let pidiendo = false;
const espera = ms => new Promise(r => setTimeout(r, ms));
const repinta = () => { if (copia && !document.activeElement?.matches('main input')) pinta() };
async function pideYouTube() {
  if (pidiendo) return;
  pidiendo = true; repinta(); avisa('Pidiendo datos a YouTube: tarda uno o dos minutos');
  try {
    const sha = await api('pedido.json').then(j => j.sha, e => { if (e.estado !== 404) throw e });
    await api('pedido.json', { method: 'PUT', body: JSON.stringify({ message: 'Pide datos de YouTube', content: base64({ t: new Date().toISOString() }), sha }) });
    for (const tope = Date.now() + 3e5; Date.now() < tope;) {
      await espera(1e4);
      const { datos } = await baja('pedido.json');
      if (!datos.fin) continue;
      while (subiendo) await espera(300);
      await sincroniza();
      return avisa(datos.error ? 'YouTube ha fallado: mira el correo de marketing' : 'Datos de YouTube al día');
    }
    avisa('YouTube tarda: los datos llegarán solos');
  } catch { avisa('No se han podido pedir los datos de YouTube') } finally { pidiendo = false; repinta() }
}
const MOTIVO = { 401: 'Token caducado', 403: 'Sin permiso', 404: 'Repo no encontrado', sinred: 'Sin conexión' };
function estadoRed(s) {
  red = s; const b = $('#red'), mal = s !== 'bien' && s !== 'va';
  b.className = 'red' + (mal ? ' mal' : s === 'va' ? ' va' : '');
  b.textContent = mal ? MOTIVO[s] ?? `Error ${s}` : '';
  b.ariaLabel = mal ? `${b.textContent}. ${cola.length} cambios sin subir` : s === 'va' ? 'Sincronizando' : 'Sincronizado';
}

// ---------- Fechas: días enteros en UTC, para que el cambio de hora no mueva nada ----------
const dn = s => Date.parse(s + 'T00:00:00Z') / 864e5, iso = n => new Date(n * 864e5).toISOString().slice(0, 10);
const hoy = () => { const d = new Date(); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5 };
const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'], DS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const corta = n => { const d = new Date(n * 864e5); return `${d.getUTCDate()} ${MES[d.getUTCMonth()]}` };
const T0 = n => n ? `T${n < 0 ? '−' : '+'}${Math.abs(n)}` : 'T0';
function cuando(t) {
  if (t.t) return T0(t.t[0]);
  if (t.diaria) return 'A diario';
  if (!t.a) return '';
  if (t.a !== t.b) return dn(t.a) <= hoy() && hoy() <= dn(t.b) ? 'A diario' : `${corta(dn(t.a))} – ${corta(dn(t.b))}`;
  const n = dn(t.a), d = n - hoy();
  return d === 0 ? 'Hoy' : d === 1 ? 'Mañana' : d === -1 ? 'Ayer' : d > 1 && d < 7 ? `${DS[new Date(n * 864e5).getUTCDay()]} ${new Date(n * 864e5).getUTCDate()}` : corta(n);
}

// ---------- Estado de cada tarea ----------
const NOM = { hecha: 'Hecha', fuera: 'Descartada', revisar: 'Por revisar', borrador: 'En borrador', bloqueada: 'Bloqueada', pendiente: 'Pendiente' };
// Las diarias guardan la fecha en que se marcaron en vez de `true`: así vuelven a salir al día siguiente sin que nadie las reabra.
const hecha = t => t.diaria ? E.hechas[t.id] === iso(hoy()) : !!E.hechas[t.id];
const faltan = t => t.dep.filter(d => ID[d] && !E.hechas[d] && !E.fuera[d]);
const est = t => hecha(t) ? 'hecha' : E.fuera[t.id] ? 'fuera' : t.a && dn(t.b) < hoy() ? 'revisar' : t.dr ? 'borrador' : faltan(t).length ? 'bloqueada' : 'pendiente';
const abierta = t => !hecha(t) && !E.fuera[t.id];
const orden = (x, y) => (x.a ? dn(x.a) : x.t ? 1e6 + x.t[0] : 2e6) - (y.a ? dn(y.a) : y.t ? 1e6 + y.t[0] : 2e6);
const cuenta = l => { const v = l.filter(t => !E.fuera[t.id] && !t.diaria); return [v.filter(hecha).length, v.length] };

const G = { hecha: '<circle cx="12" cy="12" r="10" fill="currentColor" stroke="none"/><path d="m7.6 12.3 3 3 5.8-6.2" stroke="var(--fin)"/>', fuera: '<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>', revisar: '<circle cx="12" cy="12" r="9" stroke-dasharray="3.6 3.4"/>', borrador: '<circle cx="12" cy="12" r="9"/><path d="M12 7a5 5 0 0 1 0 10z" fill="currentColor" stroke="none"/>', bloqueada: '<circle cx="12" cy="12" r="9"/><path d="M12 7.500v5M12 16.200v.1"/>', pendiente: '<circle cx="12" cy="12" r="9"/>' };
const gl = e => `<svg class="x-${e}" viewBox="0 0 24 24" aria-hidden="true">${G[e]}</svg>`;
const FL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>';
const X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';
const canales = t => t.ch.map(c => copia.plan.canales[c] ?? c).join(', ');
const fila = (t, d) => `<li class="f${abierta(t) ? '' : ' fin'}"><button type="button" class="c" role="checkbox" aria-checked="${hecha(t)}" aria-label="${esc(t.c)}, ${NOM[est(t)]}" data-hecha="${esc(t.id)}">${gl(est(t))}</button><button type="button" class="n" data-id="${esc(t.id)}">${esc(t.c)}<span class="s">${esc(canales(t))}</span></button><span class="d">${esc(d ?? cuando(t))}</span></li>`;
const lista = (l, v) => l.length ? `<ul class="caja">${l.map(t => fila(t)).join('')}</ul>` : `<p class="caja vacio">${v}</p>`;
const pista = p => `<span class="pista"><i style="transform:scaleX(${p})"></i></span>`;

// ---------- Vistas ----------
let v = 'hoy', canal = '', dia = null, mes = null, abiertas = null;
const TIT = { hoy: 'Hoy', plan: 'Plan', videos: 'Vídeos', mes: 'Mes', datos: 'Datos', revisar: 'Por revisar' };
const VISTAS = {
  videos: () => copia.yt ? youtube(copia.yt) : '<p class="caja vacio">Aún no hay datos de YouTube</p>',
  hoy() {
    const h = hoy(), l = T.filter(t => abierta(t) && !t.diaria && t.a && dn(t.b) >= h).sort(orden);
    // Las tareas de varios días no pueden ser «lo siguiente»: taparían todo lo demás durante semanas.
    const sig = l.find(t => t.a === t.b && !faltan(t).length) ?? l[0];
    const prox = l.filter(t => t !== sig).slice(0, 5), rev = T.filter(t => est(t) === 'revisar').length;
    // Las diarias ya marcadas siguen a la vista hasta mañana, para poder desmarcarlas.
    const diarias = T.filter(t => t.diaria && !E.fuera[t.id] && dn(t.b) >= h), desde = Math.min(...diarias.map(t => dn(t.a)));
    const C = copia.yt?.canal, met = k => E.met[k]?.v;
    const fase = sig && copia.plan.fases[sig.ph], [a, b] = cuenta(fase ? T.filter(t => t.ph === sig.ph) : T);
    const mirar = (copia.yt?.videos ?? []).filter(x => /^(Retiene peor|Corrige)/.test(x.ver));
    return kpi([
      ...(C ? [['Vistas', num(C.vistas), `${copia.yt.videos.length} publicaciones`, 'videos'],
        ['Suscriptores', num(C.subs), C.ganados != null && C.dias?.length ? `${num(C.ganados)} ganados desde el ${corta(dn(C.dias[0][0]))}` : '', 'videos'],
        ['CTR', pct(C.ctr), `${num(C.impr)} impresiones`, 'videos']]
        : [['Vistas', num(met('yt_vistas')), '', 'datos'], ['Suscriptores', num(met('yt_subs')), '', 'datos'], ['CTR', pct(met('yt_ctr')), '', 'datos']]),
      [fase ? fase.n : 'Plan', `${a}/${b}`, 'tareas hechas', 'plan']]) + `<div class="cols"><div>
      ${sig ? `<section class="caja sig"><span class="s">Lo siguiente, ${esc(cuando(sig).toLowerCase())}</span><h2>${esc(sig.c)}</h2>${sig.q ? `<p>${esc(sig.q)}</p>` : ''}<div class="dos"><button type="button" class="b p" data-hecha="${esc(sig.id)}">Marcar hecha</button><button type="button" class="b" data-id="${esc(sig.id)}">Ver detalle</button></div></section>` : '<p class="caja vacio">Nada pendiente con fecha</p>'}
      ${prox.length ? `<section class="caja"><h2>Próximas</h2><ul>${prox.map(t => fila(t)).join('')}</ul></section>` : ''}
    </div><div>
      ${diarias.length ? `<section class="caja"><h2>A diario${desde > h ? `, desde el ${corta(desde)}` : ''}</h2><ul>${diarias.map(t => fila(t, (t.h ?? '').replace(' al día', ''))).join('')}</ul></section>` : ''}
      ${rev || mirar.length ? `<section class="caja"><h2>Para mirar</h2><ul>${rev ? `<li class="f ojo"><button type="button" class="n" data-v="revisar">${rev} por revisar<span class="s">Pasó su fecha sin marcarse</span></button></li>` : ''}${mirar.map(x => `<li class="f ojo"><button type="button" class="n" data-yt="${esc(x.id)}">${esc(titulo(x))}<span class="s">${esc(x.ver)}</span></button></li>`).join('')}</ul></section>` : ''}
      ${barras(C?.dias)}
    </div></div>`;
  },
  plan() {
    const fases = { ...copia.plan.fases, mias: { n: 'Mis tareas' } };
    if (!abiertas) abiertas = new Set(Object.keys(fases).filter(k => T.some(t => t.ph === k && abierta(t) && t.a && dn(t.b) >= hoy())));
    return `<div class="chips" role="group" aria-label="Canal">${[['', 'Todo'], ...Object.entries(copia.plan.canales)].map(([k, n]) => `<button type="button" data-canal="${esc(k)}" aria-pressed="${canal === k}">${esc(n)}</button>`).join('')}</div>` +
      (Object.entries(fases).map(([k, p]) => {
        const l = T.filter(t => t.ph === k && (!canal || t.ch.includes(canal))).sort(orden);
        return { k, p, l, n: cuenta(l) };
        // Las terminadas, al final: arriba solo empujarían hacia abajo lo que queda por hacer.
      }).filter(x => x.l.length).sort((x, y) => (x.n[0] === x.n[1]) - (y.n[0] === y.n[1])).map(({ k, p, l, n: [a, b] }) => {
        return `<details class="caja" data-fase="${esc(k)}"${abiertas.has(k) ? ' open' : ''}><summary><span>${esc(p.n)}</span>${pista(b ? a / b : 0)}<span class="s">${a}/${b}</span></summary><ul>${l.map(t => fila(t)).join('')}</ul></details>`;
      }).join('') || '<p class="caja vacio">Nada en este canal</p>');
  },
  mes() {
    dia ??= hoy(); const d = new Date((mes ?? dia) * 864e5), y = d.getUTCFullYear(), m = d.getUTCMonth();
    const n1 = Date.UTC(y, m, 1) / 864e5, fin = Date.UTC(y, m + 1, 0) / 864e5, hueco = (new Date(n1 * 864e5).getUTCDay() + 6) % 7;
    mes = n1;
    // Las de varios días solo salen el primero: repetirlas llenaría el mes de puntos iguales.
    const del = n => T.filter(t => t.a && dn(t.a) === n && !E.fuera[t.id]);
    let r = [...'LMXJVSD'].map(x => `<span aria-hidden="true">${x}</span>`).join('') + '<i></i>'.repeat(hueco);
    for (let n = n1; n <= fin; n++) { const l = del(n); r += `<button type="button" data-dia="${n}" aria-pressed="${n === dia}" class="${n === hoy() ? 'hoy' : ''}" aria-label="${corta(n)}, ${l.length} tareas">${n - n1 + 1}<span class="pts">${l.slice(0, 4).map(t => `<i class="x-${est(t)}"></i>`).join('')}</span></button>` }
    const nombre = d.toLocaleDateString('es', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    return `<div class="cols"><section class="caja mes"><div class="cab"><button type="button" class="ico" data-mes="-1" aria-label="Mes anterior"><svg viewBox="0 0 24 24"><path d="m15 5-7 7 7 7"/></svg></button><b>${nombre}</b><button type="button" class="ico" data-mes="1" aria-label="Mes siguiente">${FL}</button></div><div class="rej">${r}</div></section><div><h2>${corta(dia)}</h2>${lista(del(dia), 'Nada este día')}</div></div>`;
  },
  datos() {
    // Con los datos por vídeo, las cifras sueltas de YouTube sobran: están en la pestaña Vídeos.
    const metricas = copia.plan.metricas.filter(m => !copia.yt || m.g !== 'YouTube');
    const grupos = Object.groupBy ? Object.groupBy(metricas, m => m.g) : metricas.reduce((o, m) => ((o[m.g] ??= []).push(m), o), {});
    return `<div class="cols"><div><p class="caja ver" id="ver" role="status"></p>${Object.entries(grupos).map(([g, l]) => `<h2>${esc(g)}</h2><div class="caja tes">${l.map(m => `<label class="te"><input type="text" inputmode="decimal" data-met="${esc(m.k)}" placeholder="–" value="${E.met[m.k] ? num(E.met[m.k].v) : ''}"><span>${esc(m.n)} <em data-sube="${esc(m.k)}"></em></span></label>`).join('')}</div>`).join('')}</div>
      <div><h2>Objetivos del mes</h2><div class="caja" id="obj"></div></div></div>`;
  },
  revisar() {
    const l = T.filter(t => est(t) === 'revisar').sort(orden);
    return l.length ? `<p class="s" style="margin:0 6px 10px">¿Se hizo o se descarta?</p><ul class="caja">${l.map(t => `<li class="f rev"><button type="button" class="n" data-id="${esc(t.id)}">${esc(t.c)} <span class="s">${cuando(t)}</span></button><button type="button" class="c x-fuera" data-fuera="${esc(t.id)}" aria-label="Descartar ${esc(t.c)}">${X}</button><button type="button" class="c" data-hecha="${esc(t.id)}" aria-label="Hecha: ${esc(t.c)}">${gl('hecha')}</button></li>`).join('')}</ul>` : '<p class="caja vacio">Todo revisado</p>';
  },
};

// ---------- YouTube ----------
const pct = n => n == null ? '–' : `${num(n)} %`;
// Los hashtags del título solo sirven dentro de YouTube.
const titulo = x => x.n.split(' #')[0];
const kpi = l => `<section class="caja kpi" aria-label="Resumen">${l.map(([n, x, pie, ir]) => `<${ir ? `button type="button" data-v="${ir}"` : 'div'}><span>${esc(n)}</span><b>${x}</b><em>${esc(pie)}</em></${ir ? 'button' : 'div'}>`).join('')}</section>`;
const tes = l => `<div class="caja tes">${l.filter(([, x]) => x != null).map(([n, x, u = '']) => `<div class="te"><b>${num(x)}${u}</b><span>${n}</span></div>`).join('')}</div>`;
const FUENTE = { SUBSCRIBER: 'Exploración', YT_SEARCH: 'Búsqueda', RELATED_VIDEO: 'Sugeridos', SHORTS: 'Feed de Shorts', YT_CHANNEL: 'Página del canal', YT_OTHER_PAGE: 'Otras páginas de YouTube', EXT_URL: 'Webs y apps externas', NO_LINK_OTHER: 'Directo o desconocido', NO_LINK_EMBEDDED: 'Insertado', NOTIFICATION: 'Notificaciones', PLAYLIST: 'Listas', END_SCREEN: 'Pantallas finales' };
function origen(fuentes = [], cab = '') {
  const total = fuentes.reduce((s, [, n]) => s + n, 0);
  return total ? `<div class="caja orig">${cab}${fuentes.slice(0, 4).map(([k, n]) => `<div class="ob"><span>${esc(FUENTE[k] ?? k)}</span>${pista(n / total)}<span class="s">${num(Math.round(1000 * n / total) / 10)} %</span></div>`).join('')}</div>` : '';
}
function barras(dias = []) {
  if (dias.length < 2) return '';
  const de = Object.fromEntries(dias), b = dn(dias.at(-1)[0]);
  // Siete como mucho: con más, las cifras de encima no caben en el móvil. YouTube omite los días sin
  // visualizaciones: sin rellenarlos, el eje saltaría fechas.
  const a = Math.max(dn(dias[0][0]), b - 6), todos = Array.from({ length: b - a + 1 }, (_, i) => de[iso(a + i)] ?? 0), max = Math.max(1, ...todos);
  return `<section class="caja"><h2>Vistas por día, del ${corta(a)} al ${corta(b)}</h2><div class="bars">${todos.map((n, i) => `<div><span>${num(n)}</span><i style="height:${Math.max(3, Math.round(92 * n / max))}px"></i><span class="s">${new Date((a + i) * 864e5).getUTCDate()}</span></div>`).join('')}</div></section>`;
}
// Solo entre piezas del mismo tipo y con 100 vistas: un Short y un vídeo no se cuentan igual, y con
// menos público manda el azar.
function mejor(x, k, videos) {
  const s = videos.filter(y => y.tipo === x.tipo && y.vistas >= 100 && y[k] != null);
  return s.length > 1 && s.includes(x) && s.every(y => y === x || y[k] < x[k]);
}
const curva = c => `<svg viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true"><polygon points="0,60 ${puntos(c)} 100,60"/><polyline points="${puntos(c)}"/></svg>`;
const puntos = c => { const max = Math.max(100, ...c); return c.map((r, i) => `${100 * i / (c.length - 1)},${60 - 58 * r / max}`).join(' ') };
// En un Short, hq720 trae la portada vertical centrada entre bandas y el CSS las recorta; la vertical de
// YouTube (oar2) no es la portada, sino un fotograma.
function pieza(x, videos) {
  const cifra = (k, t) => `<td class="nu${mejor(x, k, videos) ? ' top' : ''}">${t}</td>`;
  return `<tr><td><button type="button" class="vi" data-yt="${esc(x.id)}"><img src="https://i.ytimg.com/vi/${esc(x.id)}/hq720.jpg" alt="" width="96" height="54" loading="lazy"><span><b>${esc(titulo(x))}</b><span class="s">${x.tipo === 'short' ? 'Short' : 'Vídeo'}, ${corta(dn(x.pub))}, ${x.dur} s</span></span></button></td>
    ${cifra('vistas', num(x.vistas))}${cifra('ctr', pct(x.ctr))}${cifra('pct', pct(x.pct))}<td class="nu">${num(x.com)}</td><td class="cg">${x.curva ? curva(x.curva) : '<span class="s">Pendiente</span>'}</td></tr>`;
}
function youtube({ canal: C, videos }) {
  const hasta = C.fa ? `hasta el ${corta(dn(C.fa))}` : '';
  return kpi([['Vistas', num(C.vistas), 'en total'], ['Suscriptores', num(C.subs), 'en total'], ['CTR', pct(C.ctr), hasta], ['Impresiones', num(C.impr), hasta]]) +
    (videos.length ? `<section class="caja"><table><thead><tr><th>Publicación</th><th>Vistas</th><th>CTR</th><th>Visto</th><th>Coment.</th><th>Retención</th></tr></thead><tbody>${[...videos].sort((x, y) => y.vistas - x.vistas).map(x => pieza(x, videos)).join('')}</tbody></table></section>` : '<p class="caja vacio">Ninguno publicado</p>') +
    `<div class="cols ig">${barras(C.dias)}${origen(C.fuentes, '<h2>De dónde llegan</h2>')}</div>`;
}
function fichaVideo(id) {
  const x = copia.yt.videos.find(y => y.id === id), n = x.curva?.length;
  abre(`<div><h2>${esc(x.n)}</h2>${cierraB}</div>
    <p class="est">${esc(x.ver)}<span class="s">${x.tipo === 'short' ? 'Short' : 'Vídeo'} de ${x.dur} s, publicado el ${corta(dn(x.pub))}</span></p>
    ${tes([['Vistas', x.vistas], ['Pasan del inicio', x.reales], ['Visto de media', x.pct, ' %'], ['Segundos de media', x.media], ['Retención 0:30', x.ret30, ' %'], ['Impresiones', x.impr], ['CTR', x.ctr, ' %'], ['Suscriptores', x.subs], ['Me gusta', x.gusta], ['Comentarios', x.com], ['Compartidos', x.comp], ['Horas vistas', x.horas]])}
    ${n ? `<figure class="graf">${curva(x.curva)}<figcaption><span>Inicio ${x.curva[0]} %</span><span>Más caída: segundo ${x.caida.s}</span><span>Final ${x.curva.at(-1)} %</span></figcaption></figure>
    ${x.rel != null ? `<p class="s">Retiene mejor que el ${num(Math.round(100 * x.rel))} % de los vídeos de YouTube de duración parecida</p>` : ''}` : ''}
    ${origen(x.fuentes)}
    ${x.f ? `<p class="s">Estadísticas hasta el ${corta(dn(x.f))}</p>` : ''}
    <a class="b" href="https://studio.youtube.com/video/${esc(x.id)}/analytics" target="_blank" rel="noopener">Abrir en Studio</a>`);
}
const num = n => n == null ? '–' : n.toLocaleString('es', { maximumFractionDigits: 2, useGrouping: 'always' });
// Aparte de la vista: al anotar una cifra hay que refrescar esto sin quitar el foco del campo siguiente.
function derivados() {
  if (v !== 'datos') return;
  const x = k => E.met[k]?.v, r = x('yt_ret30'), vis = x('yt_vistas');
  // Umbrales de la estrategia (16, medición), fijados antes de publicar.
  // Con datos por vídeo, cada uno lleva su veredicto en la ficha.
  $('#ver').hidden = !!copia.yt && !(x('confusion') >= 2);
  $('#ver').textContent = x('confusion') >= 2 ? 'Frena: corrige el texto de descarga' : r == null ? 'Falta la retención a 0:30' : vis == null || vis < 100 || x('yt_externo') > 50 ? 'Aún no concluyente' : r >= 60 ? 'Mantén la apertura' : r > 40 ? 'No cambies nada' : 'Corrige el tramo con más caída';
  document.querySelectorAll('[data-sube]').forEach(e => { const m = E.met[e.dataset.sube], d = m?.p == null ? 0 : m.v - m.p; e.textContent = d ? (d > 0 ? '+' : '−') + num(Math.abs(d)) : '' });
  $('#obj').innerHTML = copia.plan.objetivos.map(o => {
    if (o.t) { const a = o.t.filter(i => E.hechas[i]).length; return `<div class="ob"><span>${esc(o.n)}</span>${pista(a / o.t.length)}<span class="s">${a}/${o.t.length}</span></div>` }
    const m = x(o.m); return `<div class="ob"><span>${esc(o.n)}</span>${pista(Math.min(1, (m ?? 0) / o.min))}<span class="s">${num(m)}/${o.min}${esc(o.u)}</span></div>`;
  }).join('');
}
function pinta() {
  $('#cab').hidden = $('#nav').hidden = false;
  $('#titulo').textContent = TIT[v];
  const f = copia.yt?.canal.f;
  $('#corte').textContent = f ? `Datos hasta el ${corta(dn(f))}` : '';
  $('#act').disabled = pidiendo; $('#act span').textContent = pidiendo ? 'Actualizando' : 'Actualizar';
  $('#nav').querySelectorAll('[data-v]').forEach(b => b.dataset.v === (v === 'revisar' ? 'hoy' : v) ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  $('#nav').style.setProperty('--i', PEST.indexOf(v === 'revisar' ? 'hoy' : v));
  const chips = $('.chips')?.scrollLeft;
  $('#vista').innerHTML = VISTAS[v]();
  if (chips) $('.chips')?.scrollTo(chips, 0);
  derivados();
}

// ---------- Hojas ----------
const hoja = $('#hoja');
const abre = h => {
  hoja.innerHTML = `<div class="in">${h}</div>`;
  // La hoja ocupa una entrada del historial para que el gesto o el botón de volver la cierre en vez de salir del panel.
  if (!hoja.open) { hoja.showModal(); history.pushState({ hoja: true }, '') }
  hoja.scrollTop = 0;
};
hoja.addEventListener('close', () => { if (history.state?.hoja) history.back() });
const cierraB = `<button type="button" class="ico" data-cierra aria-label="Cerrar">${X}</button>`;
// Las vecinas son las que se ven en la lista de debajo, con su filtro y sus fases plegadas.
const vecinas = id => { const l = [...document.querySelectorAll('#vista .f .n')].filter(b => b.offsetParent).map(b => b.dataset.id), i = l.indexOf(id); return i < 0 ? [] : [l[i - 1], l[i + 1]] };
const flecha = (id, n, p) => `<button type="button" class="ico" data-pasa="${esc(id)}" aria-label="${n}"${id ? '' : ' disabled'}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${p}"/></svg></button>`;
function ficha(id) {
  const t = ID[id], e = est(t), f = faltan(t), P = copia.plan, [ant, sig] = vecinas(id);
  const dato = (k, x) => x ? `<p><b>${k}:</b> ${esc(x)}</p>` : '';
  abre(`<div><h2>${esc(t.c)}</h2>${ant || sig ? flecha(ant, 'Tarea anterior', 'm15 5-7 7 7 7') + flecha(sig, 'Tarea siguiente', 'm9 5 7 7-7 7') : ''}${cierraB}</div>
    <div class="est">${gl(e)}${NOM[e]}<span class="s">${esc(t.ch.map(c => P.canales[c] ?? c).join(', '))}</span></div>
    ${t.q ? `<p>${esc(t.q)}</p>` : ''}
    <div class="dos"><button type="button" class="b p" data-hecha="${esc(id)}">${hecha(t) ? 'Reabrir' : 'Hecha'}</button>${t.mia ? `<button type="button" class="b mal" data-borra="${esc(id)}">Borrar</button>` : hecha(t) ? '' : `<button type="button" class="b" data-fuera="${esc(id)}">${E.fuera[id] ? 'Recuperar' : 'Descartar'}</button>`}</div>
    ${t.t ? '' : t.a0 && t.a0 !== t.b && !E.ed[id]?.a ? '' : `<label class="k">Fecha<input type="date" data-fecha="${esc(id)}" value="${esc(t.a)}"></label>`}
    <label class="k">Notas<textarea data-nota="${esc(id)}">${esc(E.ed[id]?.nota)}</textarea></label>
    ${f.length ? `<details open><summary><span>Espera a</span><span class="s">${f.length}</span></summary><ul>${f.map(d => fila(ID[d])).join('')}</ul></details>` : ''}
    ${t.mia ? '' : `<details open><summary><span>Detalles</span></summary>${dato('Título', t.n !== t.c && t.n)}${dato('Formato', t.pub)}${dato('Hora', t.hora)}${dato('Gancho', t.g)}${dato('Métrica', t.m)}${dato('Tiempo', t.h)}${dato('Archivos', t.f)}${t.x ? `<p>${esc(t.x)}</p>` : ''}${dato('Fuente', t.src)}</details>`}`);
}
function nueva() {
  abre(`<div><h2>Nueva tarea</h2>${cierraB}</div><label class="k">Título<input id="nt" maxlength="80" autocomplete="off"></label>
    <label class="k">Fecha<input type="date" id="nf" value="${iso(v === 'mes' && dia ? dia : hoy())}"></label>
    <label class="k">Canal<select id="nc">${Object.entries(copia.plan.canales).map(([k, n]) => `<option value="${esc(k)}">${esc(n)}</option>`).join('')}</select></label>
    <button type="button" class="b p" data-crea>Añadir</button>`);
  $('#nt').focus();
}
function conexion() {
  abre(`<div><h2>${red === 'bien' ? 'Sincronizado' : red === 'va' ? 'Sincronizando' : MOTIVO[red] ?? 'Error ' + red}</h2>${cierraB}</div>
    <p class="s">${esc(cfg.repo)}${cola.length ? `. ${cola.length} cambios sin subir` : ''}</p>
    <div class="dos">${[401, 403, 404].includes(red) ? '<button type="button" class="b p" data-token>Cambiar token</button>' : '<button type="button" class="b p" data-sinc>Sincronizar</button>'}<button type="button" class="b mal" data-sale>Desconectar</button></div>`);
}
function alta(error = '') {
  $('#cab').hidden = $('#nav').hidden = true;
  $('#vista').innerHTML = `<section class="alta"><img src="icono.svg" alt=""><h1>Centro de control</h1>
    <label class="k">Repo privado<input id="ar" placeholder="usuario/repo" autocapitalize="none" autocorrect="off" spellcheck="false" value="${esc(cfg?.repo)}"></label>
    <label class="k">Token de GitHub<input id="at" type="password" autocomplete="off"></label>
    ${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}
    <button type="button" class="b p" data-entra>Conectar</button>
    <a class="s" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">Crear un token</a></section>`;
}
// En Chromium y Brave los archivos locales comparten almacenamiento, así que abriendo esta página
// desde el disco se recupera lo que se marcó en marketing/roadmap.html. Se hace una sola vez.
function migra() {
  const r = location.protocol === 'file:' && !lee('ctr.migrado', false) && lee('bookos.roadmap.v1', null);
  if (!r) return;
  pon('ctr.migrado', true);
  const ops = [];
  for (const [id, x] of Object.entries(r.hechas ?? {})) ops.push({ k: 'hechas', id, v: x || null });
  for (const [id, x] of Object.entries(r.met ?? {})) ops.push({ k: 'met', id, v: x });
  for (const [id, x] of Object.entries(r.ed ?? {})) ops.push({ k: 'ed', id, v: x });
  if (ops.length) { cambia(...ops); avisa(`${ops.length} cambios traídos del roadmap`) }
}
async function entra() {
  const repo = $('#ar').value.trim().replace(/^https:\/\/github\.com\/|\.git$|\/$/g, ''), token = $('#at').value.trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !token) return alta('Escribe usuario/repo y el token');
  const antes = cfg?.repo;
  if (antes && antes !== repo) { copia = null; cola = [] }
  cfg = { repo, token }; $('[data-entra]').textContent = 'Conectando';
  copia = null;
  try { await sincroniza() } catch (e) {
    return alta({ 401: 'El token no vale', 403: 'El token no tiene permiso', 404: 'No encuentro el repo, o el token no llega a él' }[e.estado] ?? (e instanceof Fallo ? `Error ${e.estado}` : 'Sin conexión o datos no válidos'));
  }
  pon('ctr.cfg', cfg); pinta(); migra();
}

// ---------- Navegación ----------
const PEST = [...$('#nav').querySelectorAll('[data-v]')].map(b => b.dataset.v);
const alturas = {};
history.scrollRestoration = 'manual';
const deURL = () => { const h = location.hash.slice(1); return Object.hasOwn(TIT, h) ? h : 'hoy' };
function muestra(x) { alturas[v] = scrollY; v = x; pinta(); scrollTo(0, alturas[v] ?? 0) }
function va(x) {
  // Tocar la pestaña en la que ya estás sube al principio.
  if (x === v) return scrollTo(0, 0);
  history.pushState(null, '', '#' + x); muestra(x);
}
// ---------- Gestos del móvil ----------
const movil = matchMedia('(max-width:899px)');
// Sigue el dedo en un eje. Los 10 px de margen distinguen un toque de un arrastre; `suelta` recibe además la velocidad en px/ms.
function arrastre(el, eje, vale, mueve, suelta) {
  let p = null, tras = false;
  el.addEventListener('pointerdown', e => { tras = false; p = movil.matches && e.isPrimary && vale(e) ? { o: e[eje], x: e[eje], t: e.timeStamp, vel: 0, va: false } : null });
  el.addEventListener('pointermove', e => {
    if (!p) return;
    if (!p.va) { if (Math.abs(e[eje] - p.o) < 10) return; p.va = tras = true; el.setPointerCapture(e.pointerId) }
    const dt = e.timeStamp - p.t;
    if (dt > 0) { p.vel = (e[eje] - p.x) / dt; p.x = e[eje]; p.t = e.timeStamp }
    mueve(e[eje], e[eje] - p.o);
  });
  const fin = e => {
    const q = p; p = null;
    // Parar el dedo antes de soltar no es un lanzamiento.
    if (q?.va) suelta(q.x, q.x - q.o, e.timeStamp - q.t > 80 ? 0 : q.vel, e.type === 'pointercancel');
  };
  el.addEventListener('pointerup', fin); el.addEventListener('pointercancel', fin);
  // Tras un arrastre corto el navegador aún manda el clic del botón donde empezó.
  el.addEventListener('click', e => { if (tras) { tras = false; e.stopPropagation(); e.preventDefault() } }, true);
}
const nav = $('#nav');
const enNav = x => { const r = nav.getBoundingClientRect(); return Math.max(0, Math.min(PEST.length - 1, (x - r.left - 4) / ((r.width - 8) / PEST.length) - .5)) };
arrastre(nav, 'clientX', () => true,
  x => { nav.classList.add('arrastra'); nav.style.setProperty('--i', enNav(x)) },
  (x, _, vel, anulado) => {
    nav.classList.remove('arrastra');
    const actual = PEST.indexOf(v === 'revisar' ? 'hoy' : v), i = anulado ? actual : Math.round(enNav(x + vel * 60));
    nav.style.setProperty('--i', i);
    if (i !== actual) va(PEST[i]);
  });
// Solo desde la cabecera: en el resto de la hoja el mismo gesto desplaza el contenido.
arrastre(hoja, 'clientY', e => e.target.closest('.in>div:first-child'),
  (_, d) => { hoja.style.transition = 'none'; hoja.style.transform = `translateY(${d > 0 ? d : d / 6}px)` },
  (_, d, vel, anulado) => {
    hoja.style.transition = hoja.style.transform = '';
    if (!anulado && d + vel * 200 > hoja.offsetHeight / 3) hoja.close();
  });
// En iOS tocar un botón no quita el foco del campo, y sin perderlo la nota escrita no se guardaría.
function pasa(id) { document.activeElement?.blur(); ficha(id) }
addEventListener('popstate', () => { if (hoja.open) hoja.close(); if (copia && deURL() !== v) muestra(deURL()) });
document.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey || !copia || e.target.matches('input, textarea, select')) return;
  if (hoja.open) { const b = { ArrowLeft: 'anterior', ArrowRight: 'siguiente' }[e.key]; if (b) hoja.querySelector(`[aria-label="Tarea ${b}"]:enabled`)?.click(); return }
  const b = $('#nav').querySelectorAll('[data-v]')[e.key - 1];
  if (b) va(b.dataset.v); else if (e.key === 'n') { e.preventDefault(); nueva() }
});

// ---------- Acciones ----------
let tAviso;
function avisa(texto, deshace) {
  const a = $('#aviso'); a.innerHTML = `<span>${esc(texto)}</span>${deshace ? '<button type="button">Deshacer</button>' : '<i></i>'}`; a.hidden = false;
  clearTimeout(tAviso); tAviso = setTimeout(() => a.hidden = true, deshace ? 6000 : 3000);
  if (deshace) a.querySelector('button').onclick = () => { a.hidden = true; deshace() };
}
function alterna(k, id, texto) {
  const antes = E[k][id], era = k === 'hechas' ? hecha(ID[id]) : antes, otro = k === 'hechas' ? 'fuera' : 'hechas', eraOtro = E[otro][id];
  if (hoja.open) hoja.close();
  cambia({ k, id, v: era ? null : k === 'hechas' && ID[id].diaria ? iso(hoy()) : true }, ...(eraOtro ? [{ k: otro, id, v: null }] : []));
  avisa(era ? 'Reabierta' : texto, () => cambia({ k, id, v: antes ?? null }, { k: otro, id, v: eraOtro ?? null }));
}
const edita = (id, c, x) => { const e = { ...E.ed[id], [c]: x }; if (!x) delete e[c]; return { k: 'ed', id, v: Object.keys(e).length ? e : null } };
document.addEventListener('click', e => {
  if (e.target === hoja) return hoja.close();
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if (d.hecha) alterna('hechas', d.hecha, 'Hecha');
  else if (d.fuera) alterna('fuera', d.fuera, 'Descartada');
  else if (d.id) ficha(d.id);
  else if (d.pasa) pasa(d.pasa);
  else if (d.yt) fichaVideo(d.yt);
  else if (d.v) va(d.v);
  else if (d.canal != null) { canal = d.canal; pinta() }
  else if (d.dia) { dia = +d.dia; pinta() }
  else if (d.mes) { const f = new Date(mes * 864e5); dia = mes = Date.UTC(f.getUTCFullYear(), f.getUTCMonth() + +d.mes, 1) / 864e5; pinta() }
  else if ('nueva' in d) nueva();
  else if ('cierra' in d) hoja.close();
  else if ('crea' in d) {
    const n = $('#nt').value.trim(); if (!n) return $('#nt').focus();
    const op = { k: 'extra', id: 'm' + Date.now().toString(36), v: { n, ch: $('#nc').value, ...($('#nf').value && { a: $('#nf').value }) } };
    hoja.close(); abiertas?.add('mias'); cambia(op); avisa('Añadida');
  }
  else if (d.borra) {
    const id = d.borra, x = E.extra[id], h = E.hechas[id], n = E.ed[id]; hoja.close();
    cambia(...['extra', 'hechas', 'ed'].map(k => ({ k, id, v: null })));
    avisa('Borrada', () => cambia({ k: 'extra', id, v: x }, { k: 'hechas', id, v: h }, { k: 'ed', id, v: n }));
  }
  else if (b.id === 'red') conexion();
  else if ('sinc' in d) { if (hoja.open) hoja.close(); sincroniza(); pideYouTube() }
  else if ('token' in d) { hoja.close(); alta() }
  else if ('sale' in d) {
    if (cola.length && b.textContent !== 'Perder los cambios') return void (b.textContent = 'Perder los cambios');
    for (const k of ['ctr.cfg', 'ctr.copia', 'ctr.cola']) localStorage.removeItem(k);
    cfg = copia = null; cola = []; hoja.close(); alta();
  }
  else if ('entra' in d) entra();
});
document.addEventListener('change', e => {
  const i = e.target, d = i.dataset;
  if (d.met) {
    const s = i.value.trim().replace(/\./g, m => i.value.includes(',') || /\.\d{3}$/.test(i.value) ? '' : m).replace(',', '.'), x = s === '' ? null : Number(s);
    if (Number.isNaN(x) || x < 0) { i.value = E.met[d.met] ? num(E.met[d.met].v) : ''; return avisa('Escribe un número') }
    const f = iso(hoy()), m = E.met[d.met], p = m && (m.f === f ? m.p : m.v);
    cola.push({ k: 'met', id: d.met, v: x == null ? null : { v: x, f, ...(p != null && { p }) } });
    pon('ctr.cola', cola); monta(); derivados(); programa(); i.value = num(x) === '–' ? '' : num(x);
  }
  else if (d.fecha && i.validity.valid) cambia(edita(d.fecha, 'a', i.value === ID[d.fecha].a0 ? '' : i.value));
  else if (d.nota) cambia(edita(d.nota, 'nota', i.value.trim()));
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('#nt,#nf')) $('[data-crea]').click(); if (e.key === 'Enter' && e.target.matches('#ar,#at')) entra(); if (e.key === 'Enter' && e.target.dataset.met) e.target.blur() });
document.addEventListener('toggle', e => { const k = e.target.dataset?.fase; if (k) e.target.open ? abiertas.add(k) : abiertas.delete(k) }, true);
document.addEventListener('visibilitychange', () => { if (copia && (cola.length || !document.hidden)) sincroniza() });
addEventListener('online', () => copia && sincroniza());

v = deURL();
if (cfg && copia) { monta(); pinta(); sincroniza() } else alta();
}
