/**
 * Ruta Repositor — app del celular (funciona sin internet).
 * Todo se guarda en el teléfono (localStorage). Para mandarlo a la oficina se arma un archivo
 * que se comparte por WhatsApp. El archivo lleva TODOS los registros que siguen en el teléfono:
 * si se manda dos veces, Logicom App no duplica (cada registro tiene su uid).
 * Jornada del repositor (E.jornadas, una por fecha): empezar (en la empresa o en ruta), salgo a la ruta,
 * corte del mediodía opcional y terminar (o terminar sin salir a la ruta: "solo empresa"). Va en el mismo archivo ("jornadas"): todas las que siguen en el teléfono (como las visitas).
 * Limpieza de freezers (E.freezers, una por freezer y día): foto antes y después + observación. Las fotos viven en IndexedDB
 * (no en localStorage) y se borran del teléfono cuando el envío se confirma.
 * Auditorías (rr-v14, solo la supervisión: E.auditorias): entrada en un cliente, contador, fotos opcionales (también en IndexedDB),
 * 6 tildes Sí/No/No aplica, observación y salida. Solo se registra. Van en la clave "auditorias" del mismo archivo.
 * rr-v16: cada auditoría guarda el GPS de la entrada y de la salida (gps_entrada / gps_salida, como las visitas; no bloquea).
 */
(() => {
  'use strict'
  const VERSION_APP = 'rr-v18'   // igual que VERSION en sw.js
  const CLAVE = 'rr-estado-v1'
  const DIAS = ['', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
  const DIAS_LARGO = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']
  const TOLERANCIA_MIN = 5          // minutos de gracia para dar por cumplidas las horas
  const $ = id => document.getElementById(id)
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

  // ---------- Estado ----------
  let estadoDanado = false   // el estado guardado no se pudo leer: no se barren las fotos "huérfanas" (podrían ser de ese estado)
  let E = leer()
  let diaVista = null   // 1..6
  let seccion = 'ruta'
  let filtroRep = ''    // ruta de supervisión: '' = todos los repositores
  // Archivo para enviar armado de antemano (compartir tiene que salir del toque, sin esperar a leer las fotos):
  // cada cambio guardado sube paqVersion y lo vuelve a armar; al tocar 📲 se usa si sigue vigente.
  let paqVersion = 0, paquete = null, paqError = null, tPaquete = null, armandoPaq = false, otraVezPaq = false

  function leer() {
    let e
    try { e = JSON.parse(localStorage.getItem(CLAVE)) || nuevo() } catch { e = nuevo(); estadoDanado = true }
    e.articulos ??= []
    e.jornadas ??= []     // estados guardados antes de la jornada
    e.freezers ??= []     // limpiezas de freezers (estados guardados antes de rr-v12)
    e.auditorias ??= []   // auditorías de supervisión (estados guardados antes de rr-v14)
    return e
  }
  function nuevo() { return { ruta: null, sesion: null, registros: [], articulos: [], jornadas: [], freezers: [], auditorias: [] } }
  function guardar() {
    try { localStorage.setItem(CLAVE, JSON.stringify(E)) }
    catch { avisar('⚠️ No se pudo guardar en el teléfono. No cierres la app y avisá a la oficina.'); return false }
    paqVersion++; programarPaquete()   // lo pendiente cambió: el archivo armado ya no sirve
    return true
  }

  // ---------- Fechas (siempre hora local del teléfono) ----------
  const dosD = n => String(n).padStart(2, '0')
  const isoFecha = d => `${d.getFullYear()}-${dosD(d.getMonth() + 1)}-${dosD(d.getDate())}`
  function isoLocal(d = new Date()) {
    const o = -d.getTimezoneOffset(), s = o >= 0 ? '+' : '-'
    return `${isoFecha(d)}T${dosD(d.getHours())}:${dosD(d.getMinutes())}:${dosD(d.getSeconds())}${s}${dosD(Math.floor(Math.abs(o) / 60))}:${dosD(Math.abs(o) % 60)}`
  }
  const hoy = () => isoFecha(new Date())
  const hora = iso => iso ? iso.slice(11, 16) : '--:--'
  /** Fecha (Date) del día 1..6 de esta semana (o de las semanas que siguen) */
  function fechaDelDia(dia, semanas = 0) {
    const d = new Date(); d.setHours(12, 0, 0, 0)
    const dow = d.getDay() || 7
    d.setDate(d.getDate() - dow + dia + semanas * 7)
    return d
  }
  const fechaCorta = iso => { const [a, m, d] = iso.split('-'); return `${d}/${m}` }
  const diaNombre = iso => DIAS_LARGO[new Date(iso + 'T12:00:00').getDay()]

  // ---------- Días de empresa: lunes, miércoles y viernes; si cae feriado, el día hábil siguiente ----------
  // Hábil = lunes a viernes que no sea feriado: nunca pasa a sábado ni domingo (viernes 25/12 feriado → lunes 28/12, que
  // ya era de empresa: queda uno solo). Misma regla que rp_dia_empresa() de Logicom App.
  const esFeriado = iso => (E.ruta?.feriados || []).includes(iso)
  /** Fechas ISO en que va a la empresa por los días de la semana indicada (-1 = la anterior, 0 = esta, 1 = la que viene) */
  function diasEmpresa(semana = 0) {
    const res = new Set()
    for (const d of E.ruta?.oficina?.dias || [1, 3, 5]) {
      const f = fechaDelDia(d, semana)
      while (esFeriado(isoFecha(f)) || f.getDay() === 0 || f.getDay() === 6) f.setDate(f.getDate() + 1)
      res.add(isoFecha(f))
    }
    return res
  }
  /** Días de empresa de la semana anterior, esta y la que viene (un viernes feriado de la anterior cae el lunes de esta) */
  const diasEmpresaCerca = () => new Set([-1, 0, 1].flatMap(s => [...diasEmpresa(s)]))
  const esDiaEmpresa = iso => diasEmpresaCerca().has(iso)
  function proximoDiaEmpresa() {
    const h = hoy()
    return [...diasEmpresaCerca()].filter(f => f > h).sort()[0]
  }
  function textoHoras(min) {
    if (min == null) return '—'
    const h = Math.floor(min / 60), m = Math.round(min % 60)
    return h ? `${h} h ${dosD(m)}` : `${m} min`
  }
  const horasPedidas = h => h ? textoHoras(h * 60) : 'sin horas'

  // ---------- Avisos ----------
  let tAviso
  function avisar(txt, ms = 3500) {
    const a = $('aviso'); a.textContent = txt; a.hidden = false
    clearTimeout(tAviso); tAviso = setTimeout(() => { a.hidden = true }, ms)
  }

  // ---------- Vistas ----------
  function mostrar(id) {
    for (const v of ['v-inicio', 'v-ingreso', 'v-ruta']) $(v).hidden = v !== id
  }
  const esDemo = () => [RUTA_PRUEBA.repositor.id, RUTA_PRUEBA_SUP.repositor.id].includes(E.ruta?.repositor.id)
  function arrancar() {
    if (!E.ruta) return mostrar('v-inicio')
    if (!E.sesion || E.sesion.fecha !== hoy()) {
      $('ingreso-nombre').textContent = `Hola, ${E.ruta.repositor.nombre}`
      $('in-pin').value = ''
      // Ruta de ejemplo: los datos de prueba son públicos (están en datos-prueba.js), se muestran para poder entrar
      const demo = esDemo()
      $('ingreso-prueba').hidden = !demo
      if (demo) $('ingreso-prueba').textContent = `🧪 Datos de ejemplo: teléfono ${RUTA_PRUEBA.repositor.telefono} · PIN 1234`
      return mostrar('v-ingreso')
    }
    const dow = new Date().getDay()
    diaVista ??= dow >= 1 && dow <= 6 ? dow : 1
    mostrar('v-ruta')
    pintar()
  }

  // ---------- Cargar la ruta ----------
  function validarRuta(r) {
    if (!r || r.tipo !== 'logicom-ruta') throw new Error('Ese archivo no es una ruta de Logicom.')
    if (!r.repositor?.id || !r.repositor?.pin_hash || !Array.isArray(r.visitas)) throw new Error('Al archivo le faltan datos. Pedile a la oficina que lo genere de nuevo.')
    return r
  }
  function usarRuta(r) {
    const pendientes = E.registros.filter(x => !x.enviado).length + E.jornadas.filter(j => !j.enviado).length + E.auditorias.filter(a => !a.enviado).length
    if (E.ruta && E.ruta.repositor.id !== r.repositor.id && (E.registros.length || E.jornadas.length || E.freezers.length || E.auditorias.length || E.articulos.some(a => a.estado === 'activo'))) {
      throw new Error(`Esta ruta es de ${r.repositor.nombre} y en el teléfono hay registros de ${E.ruta.repositor.nombre}. Enviálos a la oficina antes de cambiar.`)
    }
    const mismo = E.ruta && E.ruta.repositor.id === r.repositor.id
    E.ruta = r
    if (!mismo) E.sesion = null
    guardar()
    avisar(mismo ? `✅ Ruta actualizada (${r.visitas.length} visitas).${pendientes ? ' Tus registros siguen guardados.' : ''}` : '✅ Ruta cargada.')
    arrancar()
  }
  /** Pedidos del día (un archivo para todo el grupo): se queda solo con los clientes de esta ruta */
  function usarPedidos(d) {
    if (!E.ruta) throw new Error('Primero cargá tu ruta; después, el archivo de pedidos.')
    if (!d.reparto || !Array.isArray(d.pedidos)) throw new Error('Al archivo de pedidos le faltan datos. Pedile a la oficina que lo genere de nuevo.')
    const mios = new Set(E.ruta.visitas.map(v => v.cliente))
    const mapa = {}
    for (const p of d.pedidos) if (mios.has(p.cliente)) mapa[p.cliente] = (p.fleteros || []).map(String)
    E.pedidos = { reparto: d.reparto, generado: d.generado, fleteros: d.fleteros || {}, mapa }
    guardar()
    const n = Object.keys(mapa).length
    avisar(`🚚 Pedidos del ${fechaCorta(d.reparto)}: ${n ? `${n} ${n === 1 ? 'cliente tuyo tiene' : 'clientes tuyos tienen'} pedido` : 'ninguno de tus clientes tiene pedido'}.`, 5000)
    if (E.sesion?.fecha === hoy()) {
      const dow = new Date(d.reparto + 'T12:00').getDay()
      if (dow >= 1 && dow <= 6 && d.reparto >= isoFecha(fechaDelDia(1)) && d.reparto <= isoFecha(fechaDelDia(6))) diaVista = dow
    }
    arrancar()
  }
  /** La tarjetita del pedido para una visita en esa fecha ('' si no tiene) */
  function chipPedido(v, fecha) {
    const P = E.pedidos
    if (!P || P.reparto !== fecha || !P.mapa[v.cliente]) return ''
    const fl = P.mapa[v.cliente].map(c => {
      const x = P.fleteros[c] || {}
      const tel = String(x.telefono || '').replace(/\D/g, '')
      return `Fletero ${esc(c)}${x.nombre ? ' ' + esc(x.nombre) : ''}${tel ? ` · <a href="tel:${tel}">📞 Llamar</a>` : ''}`
    }).join(' · ')
    return `<div class="chip-pedido">🚚 ${fecha === hoy() ? 'Pedido hoy' : 'Pedido en reparto'} · ${fl}</div>`
  }
  async function leerArchivo(input, errEl) {
    const f = input.files?.[0]; input.value = ''
    if (!f) return
    try {
      const d = JSON.parse(await f.text())
      if (d?.tipo === 'logicom-pedidos') usarPedidos(d)
      else usarRuta(validarRuta(d))
    }
    catch (e) { const m = e instanceof SyntaxError ? 'No se pudo leer el archivo. ¿Es el que mandó la oficina?' : e.message; if (errEl) errEl.textContent = m; else avisar('⚠️ ' + m, 6000) }
  }

  // ---------- Ingreso ----------
  async function sha256(txt) {
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt))
    return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('')
  }
  const soloNumeros = v => String(v).replace(/\D/g, '').slice(-10)
  async function entrar(ev) {
    ev.preventDefault()
    const r = E.ruta.repositor, err = $('ingreso-error')
    err.textContent = ''
    if (soloNumeros($('in-tel').value) !== soloNumeros(r.telefono)) { err.textContent = 'Ese teléfono no es el de esta ruta.'; return }
    if (await sha256(`${r.sal}:${$('in-pin').value}`) !== r.pin_hash) { err.textContent = 'PIN incorrecto.'; $('in-pin').value = ''; return }
    E.sesion = { fecha: hoy(), desde: isoLocal() }
    guardar(); arrancar()
  }

  // ---------- GPS (no bloquea: si no anda, se registra igual) ----------
  function tomarGps() {
    return new Promise(res => {
      if (!navigator.geolocation) return res({ error: 'sin GPS' })
      navigator.geolocation.getCurrentPosition(
        p => res({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), precision: Math.round(p.coords.accuracy) }),
        e => res({ error: e.code === 1 ? 'permiso negado' : 'no se pudo ubicar' }),
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 })
    })
  }
  function distancia(a, b) {
    if (!a || a.lat == null || !b || b.lat == null) return null
    const R = 6371000, r = x => x * Math.PI / 180
    const dLa = r(b.lat - a.lat), dLo = r(b.lng - a.lng)
    const h = Math.sin(dLa / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLo / 2) ** 2
    return Math.round(2 * R * Math.asin(Math.sqrt(h)))
  }
  function textoGps(g, v) {
    if (!g) return ''
    if (g.error) return `📍 GPS: ${g.error}`
    const d = distancia(g, v)
    return d == null ? '📍 Ubicación guardada' : `📍 a ${d < 1000 ? d + ' m' : (d / 1000).toFixed(1) + ' km'} del negocio${d > 300 ? ' ⚠️' : ''}`
  }

  // ---------- Registros ----------
  const uid = (fecha, v) => `${E.ruta.repositor.id}-${fecha}-${v.id}`
  const registroDe = (fecha, v) => E.registros.find(x => x.uid === uid(fecha, v))
  const enCurso = () => E.registros.find(x => x.estado === 'curso')

  async function marcarEntrada(v) {
    const otro = enCurso()
    if (otro) { avisar(`Primero marcá la salida de ${otro.nombre}.`); return }
    const bloqueo = bloqueoEntrada()
    if (bloqueo) { avisar(bloqueo); return }
    const fecha = hoy()
    const reg = {
      uid: uid(fecha, v), visita_id: v.id, cliente: v.cliente, nombre: v.nombre, fecha, dia: v.dia, turno: v.turno,
      horas_pedidas: v.horas ?? null, estado: 'curso', entrada: isoLocal(), salida: null, minutos: null,
      gps_entrada: null, gps_salida: null, motivo: null, comentario: null, enviado: null
    }
    E.registros.push(reg); guardar(); pintar()
    avisar(`▶️ Entrada ${hora(reg.entrada)} en ${v.nombre}`)
    reg.gps_entrada = await tomarGps(); guardar(); pintar()
  }

  async function marcarSalida(reg) {
    const ahora = new Date(), min = Math.round((ahora - new Date(reg.entrada)) / 60000)
    const pedidas = (reg.horas_pedidas || 0) * 60
    if (reg.fecha !== hoy() || (pedidas && min > pedidas * 2 + 60)) {
      if (!confirm(`La entrada fue el ${reg.fecha.split('-').reverse().join('/')} a las ${hora(reg.entrada)} (${textoHoras(min)}). ¿Marcar la salida igual?`)) return
    }
    reg.salida = isoLocal(ahora); reg.minutos = min; reg.estado = 'visitado'
    guardar(); pintar()
    avisar(`⏹️ Salida ${hora(reg.salida)} · ${textoHoras(min)}`)
    reg.gps_salida = await tomarGps(); guardar(); pintar()
  }

  function quitar(reg, pregunta) {
    if (!confirm(pregunta)) return
    E.registros = E.registros.filter(x => x !== reg); guardar(); pintar()
  }

  // No visitado
  let nvVisita = null
  function abrirNoVisita(v) {
    nvVisita = v
    $('nv-cliente').textContent = v.nombre
    $('nv-motivos').innerHTML = '<legend>¿Qué pasó?</legend>' + (E.ruta.motivos || ['Negocio cerrado', 'No está el titular', 'Otro'])
      .map((m, i) => `<label><input type="radio" name="motivo" value="${esc(m)}"${i ? '' : ' required'}> ${esc(m)}</label>`).join('')
    $('nv-comentario').value = ''; $('nv-error').textContent = ''
    $('d-novisita').showModal()
  }
  async function guardarNoVisita(ev) {
    if (ev.submitter?.value !== 'ok') return
    ev.preventDefault()
    const motivo = $('form-novisita').querySelector('input[name=motivo]:checked')?.value
    const comentario = $('nv-comentario').value.trim()
    if (!motivo) { $('nv-error').textContent = 'Elegí qué pasó.'; return }
    if (motivo === 'Otro' && !comentario) { $('nv-error').textContent = 'Contá en el comentario qué pasó.'; return }
    const v = nvVisita, fecha = hoy()
    const reg = {
      uid: uid(fecha, v), visita_id: v.id, cliente: v.cliente, nombre: v.nombre, fecha, dia: v.dia, turno: v.turno,
      horas_pedidas: v.horas ?? null, estado: 'no_visitado', entrada: null, salida: null, minutos: null,
      registrado: isoLocal(), gps_entrada: null, gps_salida: null, motivo, comentario, enviado: null
    }
    E.registros.push(reg); guardar()
    $('d-novisita').close(); pintar()
    avisar('Guardado como no visitado.')
    reg.gps_entrada = await tomarGps(); guardar(); pintar()
  }

  // ---------- Jornada del repositor ----------
  // Una por fecha. Lunes a viernes no feriado se exigen 8:45 (ruta.jornada_min, si no 525). El corte no cuenta.
  // Mismo cálculo que rr_jornada_dia() de Logicom App: jornada = fin − inicio − corte · empresa = salida − inicio
  // (en ruta 0) · clientes = minutos de las visitas hechas ese día · traslados = jornada − empresa − clientes.
  // Corte en la empresa (antes de salir a la ruta): se descuenta también de empresa (salida − inicio − corte).
  // "Solo empresa" (terminó sin salir a la ruta: arrancó en la empresa, sin salida y con fin): empresa = jornada,
  // clientes 0 y traslados 0; las visitas hechas ese día cuentan como fuera de la jornada. Observación obligatoria siempre.
  const JORNADA_MIN = 525
  const jornadaMin = () => Number(E.ruta?.jornada_min) > 0 ? Number(E.ruta.jornada_min) : JORNADA_MIN
  const jornadaDe = fecha => E.jornadas.find(j => j.fecha === fecha)
  /** Supervisión (rr-v13): su jornada SOLO se registra: sin 8:45, sin faltantes, sin observación obligatoria y sin visitas ni freezers */
  const esSup = () => Boolean(E.ruta?.supervision)
  const exigible = iso => { if (esSup()) return false; const d = new Date(iso + 'T12:00:00').getDay(); return d >= 1 && d <= 5 && !esFeriado(iso) }
  /** Minutos como H:MM (8:45) */
  const hm = min => min == null ? '—' : `${min < 0 ? '-' : ''}${Math.floor(Math.abs(min) / 60)}:${dosD(Math.abs(min) % 60)}`
  /** Terminó (o va a terminar con ese fin) sin salir a la ruta: arrancó en la empresa, sin salida y con fin (no hay campo aparte) */
  const soloEmpresa = (j, fin = j.fin) => j.lugar_inicio === 'empresa' && !j.salida_empresa && !!fin
  /** sin · empresa (no salió a la ruta) · trabajando · corte · terminada */
  function momentoJornada(j) {
    if (!j) return 'sin'
    if (j.fin) return 'terminada'
    if (j.corte_inicio && !j.corte_fin) return 'corte'   // el corte puede ser en la empresa o en ruta
    if (j.lugar_inicio === 'empresa' && !j.salida_empresa) return 'empresa'
    return 'trabajando'
  }
  /** Cálculo del día con el fin que se pase (para el resumen antes de terminar, fin = ahora) */
  function calculoJornada(j, fin = j.fin) {
    const t = v => v ? new Date(v).getTime() : null
    const ini = t(j.inicio), f = t(fin), ci = t(j.corte_inicio), cf = t(j.corte_fin)
    const corte = ci != null && cf != null ? cf - ci : 0
    const jornada = f != null ? Math.floor((f - ini - corte) / 60000) : null
    const solo = soloEmpresa(j, fin), sal = t(j.salida_empresa)
    const corteEmpresa = sal != null && cf != null && cf <= sal ? corte : 0   // corte hecho antes de salir a la ruta
    const empresa = j.lugar_inicio === 'empresa'
      ? (sal != null ? Math.floor((sal - ini - corteEmpresa) / 60000) : (solo ? jornada : null)) : 0
    const hechas = E.registros.filter(x => x.fecha === j.fecha && x.estado === 'visitado')
    // Solo empresa: clientes y traslados en 0 (las visitas de ese día van como fuera de la jornada)
    const clientes = solo ? 0 : hechas.reduce((s, x) => s + (parseInt(x.minutos, 10) || 0), 0)
    const traslados = solo ? 0 : (jornada != null && empresa != null ? jornada - empresa - clientes : null)
    // Visitas con entrada antes del inicio, salida después del fin o que se pisan con el corte (como rr_jornada_dia).
    // Solo empresa: todas las visitas hechas ese día quedan fuera de la jornada.
    const fuera = solo ? hechas.length : hechas.filter(x => {
      const e = t(x.entrada); if (e == null) return false
      const s = t(x.salida) ?? e
      return e < ini || (f != null && s > f) || (ci != null && cf != null && e < cf && s > ci)
    }).length
    const exigido = exigible(j.fecha) ? jornadaMin() : null
    const corta = exigido != null && jornada != null && jornada < exigido - TOLERANCIA_MIN
    return { jornada, empresa, clientes, visitas: solo ? 0 : hechas.length, traslados, fuera, corte: Math.floor(corte / 60000), exigido, corta, faltan: corta ? exigido - jornada : 0,
      solo, pideObs: !esSup() && (corta || solo) }
  }
  /** Minutos trabajados hasta ahora (descuenta el corte, también el que está en curso) */
  function minJornadaEnCurso(j, ahora = Date.now()) {
    const t = v => new Date(v).getTime()
    const corte = j.corte_inicio ? (j.corte_fin ? t(j.corte_fin) : ahora) - t(j.corte_inicio) : 0
    return Math.max(0, Math.floor(((j.fin ? t(j.fin) : ahora) - t(j.inicio) - corte) / 60000))
  }
  function lineaMarcas(j) {
    const p = [`▶️ ${hora(j.inicio)} ${j.lugar_inicio === 'empresa' ? '🏢' : '🚗'}`]
    const sal = j.salida_empresa ? `🚗 ${hora(j.salida_empresa)}` : null
    const corte = j.corte_inicio ? `🍽️ ${hora(j.corte_inicio)}–${j.corte_fin ? hora(j.corte_fin) : '…'}` : null
    // Corte en la empresa (antes de salir a la ruta) → va antes de la salida
    const corteAntes = corte && sal && new Date(j.corte_inicio).getTime() < new Date(j.salida_empresa).getTime()
    p.push(...(corteAntes ? [corte, sal] : [sal, corte]).filter(Boolean))
    if (soloEmpresa(j)) p.push('🏢 Solo empresa')
    if (j.fin) p.push(`⏹️ ${hora(j.fin)}`)
    return p.join(' · ')
  }
  /** Por qué no se puede trabajar en clientes hoy según el momento de la jornada ('' = en ruta, se puede). Mismos mensajes para visitas y auditorías. */
  function bloqueoMomento() {
    return {
      sin: 'Empezá la jornada (arriba) para marcar entradas.',
      empresa: 'Marcá “🚗 Salgo a la ruta” (arriba) para marcar entradas.',
      corte: 'Estás en el corte del mediodía: marcá “↩️ Vuelvo del corte”.',
      terminada: 'Ya terminaste la jornada de hoy.'
    }[momentoJornada(jornadaDe(hoy()))] || ''
  }
  /** Por qué no se puede marcar la entrada a un cliente hoy ('' = se puede). La supervisión no marca visitas. */
  function bloqueoEntrada() {
    if (esSup()) return 'La supervisión registra solo su jornada: no marca visitas.'
    return bloqueoMomento()
  }
  /** Jornadas de días anteriores que quedaron sin terminar y todavía no se enviaron (no se cargan horas a mano: se avisa
   *  en la oficina). Las ya enviadas no se avisan: la oficina ya las ve como "abierta" en el Control de horas. */
  const jornadasAbiertas = () => E.jornadas.filter(j => j.fecha < hoy() && !j.fin && !j.enviado).sort((a, b) => a.fecha.localeCompare(b.fecha))

  /** Guarda la marca al instante y el GPS después (como la entrada a un cliente). Cualquier cambio la deja para enviar. */
  async function marcarJornada(j, campo, campoGps, texto, cuando = new Date()) {
    const marca = j[campo] = isoLocal(cuando); j.enviado = null
    guardar(); pintar(); avisar(`${texto} ${hora(marca)}`)
    if (!campoGps) return
    const g = await tomarGps()
    if (!E.jornadas.includes(j) || j[campo] !== marca) return   // la deshizo mientras buscaba el GPS
    j[campoGps] = g; j.enviado = null; guardar(); pintar()
  }
  /** Empieza la jornada. Por defecto donde toca ese día (🏢 los días de empresa, 🚗 los demás); con `otro` = true, al revés
   *  (le pidieron ir a la empresa un día de ruta, o un día de empresa no va). La oficina lo ve como dato, sin observación. */
  function empezarJornada(otro = false) {
    const ahora = new Date(), fecha = isoFecha(ahora)
    if (jornadaDe(fecha)) return
    const j = {
      fecha, lugar_inicio: esDiaEmpresa(fecha) !== otro ? 'empresa' : 'ruta', inicio: null, gps_inicio: null,
      salida_empresa: null, gps_salida_empresa: null, corte_inicio: null, corte_fin: null,
      fin: null, gps_fin: null, observacion: '', enviado: null
    }
    E.jornadas.push(j)
    // Fecha e inicio salen del mismo Date: si se empieza justo a medianoche no quedan en días distintos
    marcarJornada(j, 'inicio', 'gps_inicio', j.lugar_inicio === 'empresa' ? '▶️ Jornada empezada en la empresa' : '▶️ Jornada empezada en ruta', ahora)
  }
  function accionJornada(acc) {
    const j = jornadaDe(hoy()), m = momentoJornada(j), curso = enCurso()
    if (acc === 'empezar' && m === 'sin') return empezarJornada()
    if (acc === 'empezar-otro' && m === 'sin') return empezarJornada(true)
    if (acc === 'salgo' && m === 'empresa') return marcarJornada(j, 'salida_empresa', 'gps_salida_empresa', '🚗 Saliste a la ruta')
    // Corte del mediodía: una sola vez en el día, en la empresa o en ruta (al volver queda donde estaba)
    if (acc === 'corte' && (m === 'trabajando' || m === 'empresa') && !j.corte_inicio) {
      if (curso) return avisar(`Primero marcá la salida de ${curso.nombre}.`)
      return marcarJornada(j, 'corte_inicio', null, '🍽️ Corte del mediodía desde las')
    }
    if (acc === 'vuelvo' && m === 'corte') return marcarJornada(j, 'corte_fin', null, '↩️ Volviste del corte a las')
    if (acc === 'terminar' && m === 'trabajando') {
      if (curso) return avisar(`Primero marcá la salida de ${curso.nombre}.`)
      return abrirJornada(j, 'terminar')
    }
    // Días que no sale a la ruta (inventario, recepción de mercadería, reunión…): termina desde la empresa
    if (acc === 'solo' && m === 'empresa') {
      if (curso) return avisar(`Primero marcá la salida de ${curso.nombre}.`)
      return abrirJornada(j, 'solo')
    }
    if (acc === 'obs' && m === 'terminada') return abrirJornada(j, 'obs')
    if (acc === 'deshacer' && j) return deshacerJornada(j)
  }
  const MARCAS = [   // de la última a la primera
    ['fin', 'gps_fin', '⏹️ fin de la jornada'], ['corte_fin', null, '↩️ vuelta del corte'], ['corte_inicio', null, '🍽️ corte del mediodía'],
    ['salida_empresa', 'gps_salida_empresa', '🚗 salida a la ruta'], ['inicio', 'gps_inicio', '▶️ inicio de la jornada']
  ]
  /** Última marca hecha: la de hora más nueva (el corte puede ir antes o después de la salida a la ruta);
   *  con la misma hora manda el orden de MARCAS, salvo salida a la ruta contra vuelta del corte: la salida solo se
   *  marca en la empresa (después de volver del corte), así que en el empate se deshace primero la salida. */
  function ultimaMarca(j) {
    const t = v => new Date(v).getTime()
    const despues = (b, a) => t(j[b[0]]) > t(j[a[0]])
      || (t(j[b[0]]) === t(j[a[0]]) && b[0] === 'salida_empresa' && a[0] === 'corte_fin')
    return MARCAS.filter(([c]) => j[c]).reduce((a, b) => despues(b, a) ? b : a)
  }
  // No se deshace la salida a la ruta ni la vuelta del corte si después ya marcó visitas (quedarían visitas
  // "en la empresa" o "en el corte")
  const BLOQUEO_DESHACER = {
    salida_empresa: 'Ya marcaste visitas después de salir a la ruta: no se puede deshacer la salida.',
    corte_fin: 'Ya marcaste visitas después de volver del corte: no se puede deshacer la vuelta.'
  }
  function deshacerJornada(j) {
    const curso = enCurso()
    if (curso) return avisar(`Primero marcá la salida de ${curso.nombre}.`)
    const [campo, campoGps, nombre] = ultimaMarca(j)
    if (BLOQUEO_DESHACER[campo]) {
      const desde = new Date(j[campo]).getTime()
      if (E.registros.some(x => x.fecha === j.fecha && x.entrada && new Date(x.entrada).getTime() >= desde))
        return avisar(BLOQUEO_DESHACER[campo], 5000)
    }
    const yaEnviada = j.enviada_antes ? ' Ya la enviaste: en la oficina queda la versión enviada hasta que mandes una nueva.' : ''
    const extra = campo === 'inicio' ? ' Se borra la jornada de hoy.' + yaEnviada : (campo === 'fin' ? yaEnviada : '')
    if (!confirm(`¿Borrar la marca de ${nombre} (${hora(j[campo])})?${extra}`)) return
    if (campo === 'inicio') E.jornadas = E.jornadas.filter(x => x !== j)
    else { j[campo] = null; if (campoGps) j[campoGps] = null; j.enviado = null }
    guardar(); pintar()
  }

  // Terminar jornada / cambiar la observación
  let djJornada = null, djModo = null
  function resumenJornadaHtml(c, j) {
    if (esSup()) return `<div class="jor-total"><b>⏱️ Jornada ${hm(c.jornada)}</b></div>
      ${c.solo ? '<div class="jor-solo">🏢 Solo empresa: no saliste a la ruta</div>' : ''}
      ${j.lugar_inicio === 'empresa' ? `<div><span>🏢 En la empresa</span><b>${hm(c.empresa)}</b></div>` : ''}
      <div><span>🚗 En la ruta</span><b>${hm(c.traslados)}</b></div>
      ${c.corte ? `<div><span>🍽️ Corte (no cuenta)</span><b>${hm(c.corte)}</b></div>` : ''}`
    const est = c.exigido == null ? `no se exige (${esFeriado(j.fecha) ? 'feriado' : diaNombre(j.fecha).toLowerCase()})`
      : c.corta ? `⚠️ faltan ${c.faltan} min` : '✅ cumple'
    return `<div class="jor-total${c.corta ? ' corta' : ''}"><b>⏱️ Jornada ${hm(c.jornada)}</b>${c.exigido != null ? ` de ${hm(c.exigido)}` : ''} · ${est}</div>
      ${c.solo ? '<div class="jor-solo">🏢 Solo empresa: no saliste a la ruta</div>' : ''}
      ${j.lugar_inicio === 'empresa' ? `<div><span>🏢 Empresa</span><b>${hm(c.empresa)}</b></div>` : ''}
      <div><span>🛒 Clientes (${c.visitas})</span><b>${hm(c.clientes)}</b></div>
      <div><span>🚗 Traslados y otros</span><b>${hm(c.traslados)}</b></div>
      ${c.corte ? `<div><span>🍽️ Corte (no cuenta)</span><b>${hm(c.corte)}</b></div>` : ''}
      ${(c.traslados != null && c.traslados < 0) || c.fuera ? `<p class="jor-aviso">⚠️ Hay visitas marcadas fuera de la jornada${c.fuera ? ` (${c.fuera})` : ''}.</p>` : ''}`
  }
  /** Qué tiene que contar en la observación (solo empresa: siempre; si no, cuando no llega a la jornada) o '' */
  const pedidoObs = c => c.solo ? 'Contá por qué no saliste a la ruta (ej.: inventario en depósito)'
    : c.corta ? `Contá por qué no llegaste a ${hm(c.exigido)}` : ''
  const terminando = () => djModo === 'terminar' || djModo === 'solo'
  function pintarDialogoJornada() {
    const j = djJornada, c = calculoJornada(j, terminando() ? isoLocal() : j.fin)
    $('dj-resumen').innerHTML = resumenJornadaHtml(c, j)
    $('dj-obs-t').textContent = c.pideObs ? `${pedidoObs(c)} (obligatorio)` : 'Observación (opcional)'
  }
  function abrirJornada(j, modo) {
    djJornada = j; djModo = modo
    $('dj-titulo').textContent = { terminar: '⏹️ Terminar jornada', solo: '⏹️ Terminar sin salir a la ruta' }[modo] || '✏️ Observación de la jornada'
    $('dj-ok').textContent = modo === 'obs' ? 'Guardar' : '⏹️ Terminar'
    $('dj-obs').value = j.observacion || ''
    $('dj-error').textContent = ''
    pintarDialogoJornada()
    $('d-jornada').showModal()
  }
  async function guardarJornada(ev) {
    if (ev.submitter?.value !== 'ok') return
    ev.preventDefault()
    const j = djJornada, obs = $('dj-obs').value.trim().slice(0, 300), err = $('dj-error')
    const esperado = { terminar: 'trabajando', solo: 'empresa', obs: 'terminada' }[djModo]
    if (!E.jornadas.includes(j) || momentoJornada(j) !== esperado) { $('d-jornada').close(); pintar(); return }
    if (terminando() && enCurso()) return void (err.textContent = `Primero marcá la salida de ${enCurso().nombre}.`)
    const fin = terminando() ? isoLocal() : j.fin
    const c = calculoJornada(j, fin)   // se recalcula al confirmar
    if (c.pideObs && !obs) { pintarDialogoJornada(); err.textContent = `${pedidoObs(c)}.`; $('dj-obs').focus(); return }
    const cambio = terminando() || (j.observacion || '') !== obs
    if (terminando()) j.fin = fin
    j.observacion = obs
    if (cambio) j.enviado = null
    guardar(); $('d-jornada').close(); pintar()
    if (!terminando()) return avisar('✅ Observación guardada.')
    avisar(`⏹️ Jornada terminada ${hora(fin)} · ${hm(c.jornada)}${c.solo ? ' · 🏢 solo empresa' : ''}`)
    const g = await tomarGps()
    if (!E.jornadas.includes(j) || j.fin !== fin) return
    j.gps_fin = g; j.enviado = null; guardar(); pintar()
  }

  /** Bloque "⏱️ Mi jornada" (solo hoy; la supervisión solo la registra), bien separado de las visitas */
  function pintarJornada(mostrarlo) {
    $('jornada').hidden = !mostrarlo
    if (!mostrarlo) return
    const fHoy = hoy(), j = jornadaDe(fHoy), m = momentoJornada(j)
    const abiertas = jornadasAbiertas().map(x => `<p class="jor-aviso">⚠️ La jornada del ${fechaCorta(x.fecha)} quedó sin terminar: avisá en la oficina.</p>`).join('')
    const btn = (acc, txt, clase = 'btn-jor') => `<button type="button" class="btn ${clase}" data-jor="${acc}">${txt}</button>`
    const ESTADO = { sin: 'Sin empezar', empresa: '🏢 En la empresa', trabajando: '🚗 En ruta', corte: '🍽️ En el corte', terminada: '⏹️ Terminada' }
    let cuerpo = ''
    if (m === 'sin') {
      const enEmpresa = esDiaEmpresa(fHoy)
      cuerpo = `<p class="jor-ayuda">${esSup() ? 'La jornada se registra: no se exige un horario.' : exigible(fHoy) ? `Hoy se piden ${hm(jornadaMin())} (el corte del mediodía no cuenta).` : 'Hoy no se exigen horas, pero la jornada se registra igual.'}</p>
        <div class="jor-botones">${btn('empezar', `▶️ Empezar jornada ${enEmpresa ? '🏢 en la empresa' : '🚗 en ruta'}`, 'btn-jor btn-grande')}
          ${btn('empezar-otro', enEmpresa ? '🚗 Hoy no voy a la empresa' : '🏢 Hoy me pidieron ir a la empresa', 'btn-sec jor-solo-btn')}</div>`
    } else {
      const c = calculoJornada(j)
      const min = m === 'terminada' ? c.jornada : minJornadaEnCurso(j)
      const exig = exigible(fHoy) ? jornadaMin() : null
      const pct = exig ? Math.min(100, Math.round(min / exig * 100)) : 100
      cuerpo = `<div class="jor-marcas">${lineaMarcas(j)}</div>`
      if (m !== 'terminada') {
        cuerpo += `<div class="jor-reloj"><b data-jornada="${esc(j.fecha)}">${hm(min)}</b> <small>${esSup() ? '' : exig ? `de ${hm(exig)}` : 'hoy no se exige'}${m === 'corte' ? ' · en pausa' : ''}</small></div>
          ${esSup() ? '' : `<div class="barra-hs" aria-hidden="true"><i style="width:${pct}%"></i></div>`}`
      }
      if (m === 'empresa') cuerpo += `<div class="jor-botones">${btn('salgo', '🚗 Salgo a la ruta', 'btn-jor btn-grande')}</div>
          <div class="jor-botones${j.corte_inicio ? '' : ' dos'}">${j.corte_inicio ? '' : btn('corte', '🍽️ Corte del mediodía', 'btn-sec jor-solo-btn')}${btn('solo', '⏹️ Terminar sin salir a la ruta', 'btn-sec jor-solo-btn')}</div>`
      else if (m === 'trabajando') cuerpo += `<div class="jor-botones${j.corte_inicio ? '' : ' dos'}">${j.corte_inicio ? '' : btn('corte', '🍽️ Corte del mediodía', 'btn-sec')}${btn('terminar', '⏹️ Terminar jornada', 'btn-salida')}</div>`
      else if (m === 'corte') cuerpo += `<div class="jor-botones">${btn('vuelvo', '↩️ Vuelvo del corte', 'btn-jor btn-grande')}</div>`
      else {
        cuerpo += `<div class="jor-resumen">${resumenJornadaHtml(c, j)}</div>
          ${j.observacion ? `<div class="jor-obs">📝 “${esc(j.observacion)}”</div>` : c.pideObs ? `<p class="jor-aviso">Falta contar por qué no ${c.solo ? 'saliste a la ruta' : 'llegaste'}: tocá “✏️ Observación”.</p>` : ''}
          <div class="jor-botones">${btn('obs', '✏️ Observación', 'btn-sec')}</div>`
      }
      cuerpo += `<button type="button" class="btn btn-link jor-deshacer" data-jor="deshacer">↩️ Deshacer última marca</button>`
    }
    $('jornada').innerHTML = `<div class="jornada${m === 'terminada' ? ' terminada' : ''}">
        <h2><span>⏱️ Mi jornada</span><span class="jor-estado">${ESTADO[m]}</span></h2>
        ${abiertas}${cuerpo}
      </div>
      <h2 class="sep-clientes">🛒 Visitas a clientes</h2>`
  }

  // ---------- Limpieza de freezers ----------
  // Freezers DE LA EMPRESA de cada cliente: E.ruta.freezers (mapa "código de cliente" → [{serie, modelo, modelo_nombre}]).
  // Una limpieza por freezer y día (E.freezers): foto antes y después + observación, solo con la visita en curso.
  // Sin avisos de "toca limpiar" (regla de Cesar): si no carga nada, no se manda nada. En supervisión no se muestra.
  // Las fotos van en IndexedDB (localStorage tiene ~5 MB): en E queda solo la clave, la hora y el GPS de cada una.
  const FZ_LADO = 1024, FZ_CALIDAD = 0.7, FZ_MAX_BYTES = 180000
  const FZ_CAMPOS = { antes: 'Antes', despues: 'Después' }
  const FZ_MAX_FALLOS = 3   // envíos con una foto que no se puede convertir antes de mandarla como 'falta'
  /** La foto ya no se reintenta (dañada): llegó a FZ_MAX_FALLOS envíos fallidos, o a uno si la limpieza es de un día anterior.
   *  Con este umbral el envío siguiente la manda como 'falta' */
  const fotoRendida = (f, x) => (x?.fallos || 0) >= (f.fecha < hoy() ? 1 : FZ_MAX_FALLOS - 1)
  const FZ_BLOQUEO = 'Las fotos de los freezers se sacan con la visita en curso (entre “Marcar entrada” y “Marcar salida”).'
  const freezersDe = cliente => E.ruta?.supervision ? [] : (E.ruta?.freezers?.[String(cliente)] || [])
  const uidLimpieza = (fecha, serie) => `${E.ruta.repositor.id}-${fecha}-${serie}`
  const limpiezaDe = (fecha, serie) => E.freezers.find(f => f.uid === uidLimpieza(fecha, serie))
  const conContenido = f => !!(f.antes || f.despues || f.observacion)
  /** Va en el próximo envío: cambió desde el último (o nunca se mandó) y tiene algo (o ya se había mandado: la observación pudo quedar vacía) */
  const limpiezaParaEnviar = f => !f.enviado && (conContenido(f) || f.enviada_antes)

  // IndexedDB: base 'rr-fotos', almacén 'fotos', clave → Blob JPEG
  let fotosBase = null
  function fotosDb() {
    return fotosBase ??= new Promise((res, rej) => {
      const q = indexedDB.open('rr-fotos', 1)
      q.onupgradeneeded = () => q.result.createObjectStore('fotos')
      q.onsuccess = () => res(q.result)
      q.onerror = () => { fotosBase = null; rej(q.error) }
    })
  }
  async function fotosTx(modo, fn) {
    const db = await fotosDb()
    return new Promise((res, rej) => {
      const tx = db.transaction('fotos', modo)
      const q = fn(tx.objectStore('fotos'))
      tx.oncomplete = () => res(q?.result)
      tx.onerror = tx.onabort = () => rej(tx.error || q?.error || new Error('IndexedDB'))
    })
  }
  const fotoGuardar = (clave, blob) => fotosTx('readwrite', st => st.put(blob, clave))
  const fotoLeer = clave => fotosTx('readonly', st => st.get(clave))
  const fotosBorrar = claves => claves.length ? fotosTx('readwrite', st => { for (const c of claves) st.delete(c) }) : Promise.resolve()
  const fotosVaciar = () => fotosTx('readwrite', st => st.clear())
  /** Fotos de IndexedDB que ya no están en E.freezers (p. ej. se cerró la app justo al sacarla). Las de los últimos
   *  10 minutos se dejan (puede estar guardándose una); la hora sale del final de la clave. */
  async function limpiarFotosHuerfanas() {
    const usadas = new Set([...E.freezers.flatMap(f => [f.antes?.clave, f.despues?.clave]), ...E.auditorias.flatMap(a => a.fotos.map(x => x.clave))].filter(Boolean))
    const claves = await fotosTx('readonly', st => st.getAllKeys())
    const viejas = (claves || []).filter(c => !usadas.has(c) && !(Date.now() - parseInt(String(c).split('-').pop(), 36) <= 10 * 60000))
    await fotosBorrar(viejas)
  }

  // Miniaturas: URL de cada foto (se arma una vez y se suelta al borrarla)
  const miniaturas = new Map()
  function soltarMiniatura(clave) { const u = miniaturas.get(clave); if (u) { URL.revokeObjectURL(u); miniaturas.delete(clave) } }
  async function cargarMiniaturas() {
    for (const img of document.querySelectorAll('img[data-foto]')) {
      const clave = img.dataset.foto
      if (!miniaturas.has(clave)) {
        const b = await fotoLeer(clave).catch(() => null)
        if (!b) { img.replaceWith(Object.assign(document.createElement('small'), { textContent: '(foto no encontrada)' })); continue }
        if (!miniaturas.has(clave)) miniaturas.set(clave, URL.createObjectURL(b))
      }
      img.src = miniaturas.get(clave)
    }
  }

  /** Achica la foto en el teléfono: máx. 1024 px del lado mayor, JPEG ~0.7 (100–150 KB), respetando la orientación.
   *  Primero lee las medidas con <img> (ya derechas, aplica la orientación de la cámara) y después pide a
   *  createImageBitmap la imagen ya achicada, así no decodifica la foto entera; si no puede, dibuja el <img>. */
  async function achicarFoto(file) {
    const url = URL.createObjectURL(file)
    try {
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('No se pudo leer la foto.')); i.src = url })
      const w = img.naturalWidth, h = img.naturalHeight
      const k = Math.min(1, FZ_LADO / Math.max(w, h))
      const ancho = Math.max(1, Math.round(w * k)), alto = Math.max(1, Math.round(h * k))
      let fuente = img, bmp = null
      try {
        bmp = await createImageBitmap(file, { imageOrientation: 'from-image', resizeWidth: ancho, resizeHeight: alto, resizeQuality: 'high' })
        // Si el teléfono la devolvió girada (proporción distinta), se descarta y se usa el <img>
        if (Math.abs(bmp.width / bmp.height - ancho / alto) < 0.02) fuente = bmp
      } catch { /* sin createImageBitmap con opciones: se usa el <img> */ }
      const c = document.createElement('canvas')
      c.width = ancho; c.height = alto
      c.getContext('2d').drawImage(fuente, 0, 0, ancho, alto)
      bmp?.close?.()
      const jpeg = q => new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('No se pudo achicar la foto.')), 'image/jpeg', q))
      const b = await jpeg(FZ_CALIDAD)
      return b.size > FZ_MAX_BYTES ? await jpeg(0.55) : b
    } finally { URL.revokeObjectURL(url) }
  }

  /** La limpieza de ese freezer ese día (la crea si no está) */
  function limpiezaParaEditar(fecha, cliente, serie, registroUid) {
    let f = limpiezaDe(fecha, serie)
    if (!f) {
      f = { uid: uidLimpieza(fecha, serie), fecha, cliente, serie, registro_uid: registroUid, antes: null, despues: null, observacion: '', enviado: null }
      E.freezers.push(f)
    }
    f.registro_uid = registroUid
    return f
  }
  /** Visita en curso de hoy en ese cliente (las fotos y la observación solo se cargan ahí) */
  const visitaEnCurso = v => { const reg = registroDe(hoy(), v); return reg?.estado === 'curso' ? reg : null }

  let fzPendiente = null   // freezer y foto que se está sacando
  function pedirFoto(v, serie, campo) {
    const reg = visitaEnCurso(v)
    if (!reg) return avisar(FZ_BLOQUEO, 5000)
    fzPendiente = { fecha: hoy(), cliente: v.cliente, serie, campo, registro_uid: reg.uid }
    $('fz-camara').value = ''
    $('fz-camara').click()
  }
  async function fotoElegida(file) {
    const p = fzPendiente; fzPendiente = null
    if (!p || !file || !FZ_CAMPOS[p.campo]) return
    const cuando = isoLocal()
    let blob
    try { blob = await achicarFoto(file) } catch (e) { return avisar(`⚠️ ${e.message || 'No se pudo usar la foto.'}`, 6000) }
    const clave = `${p.fecha}-${p.serie}-${p.campo}-${Date.now().toString(36)}`
    try { await fotoGuardar(clave, blob) } catch (e) {
      return avisar(e?.name === 'QuotaExceededError'
        ? '⚠️ No hay lugar en el teléfono para guardar la foto. Enviá a la oficina (las fotos enviadas se borran solas) y sacala de nuevo.'
        : `⚠️ No se pudo guardar la foto (${e?.name || 'error'}). Probá de nuevo.`, 9000)
    }
    const habia = limpiezaDe(p.fecha, p.serie)
    const f = limpiezaParaEditar(p.fecha, p.cliente, p.serie, p.registro_uid)
    const antes = { ...f }, vieja = f[p.campo]?.clave
    f[p.campo] = { clave, hora: cuando, gps: null, enviada: false }
    f.enviado = null
    if (!guardar()) {   // no entró en el estado: se deshace y la foto nueva no queda suelta en IndexedDB
      if (habia) Object.assign(f, antes); else E.freezers = E.freezers.filter(x => x !== f)
      fotosBorrar([clave]).catch(() => {}); pintar(); return
    }
    pintar()
    if (vieja) { soltarMiniatura(vieja); fotosBorrar([vieja]).catch(() => {}) }   // la reemplaza
    avisar(`📷 Foto ${FZ_CAMPOS[p.campo].toLowerCase()} guardada (${Math.round(blob.size / 1024)} KB)`)
    const g = await tomarGps()
    if (!E.freezers.includes(f) || f[p.campo]?.clave !== clave) return   // la volvió a sacar mientras buscaba el GPS
    f[p.campo].gps = g; f.enviado = null; guardar(); pintar()
  }
  function cambiarObsFreezer(v, serie, texto) {
    const reg = visitaEnCurso(v)
    if (!reg) return
    const f = limpiezaParaEditar(hoy(), v.cliente, serie, reg.uid)
    f.observacion = texto.trim().slice(0, 300); f.enviado = null
    // Vacía (sin fotos, sin observación y nunca enviada): no queda guardada
    if (!conContenido(f) && !f.enviada_antes) E.freezers = E.freezers.filter(x => x !== f)
    guardar(); actualizarBotonEnviar()   // sin pintar: no se pierde lo que está escribiendo
  }

  /** Sección "🧊 Freezers" de la carta (solo si el cliente tiene freezers de la empresa) */
  function seccionFreezers(v, fecha, esHoy) {
    const lista = freezersDe(v.cliente)
    if (!lista.length) return ''
    const enCursoAca = esHoy && !!visitaEnCurso(v)
    if (!esHoy && !lista.some(fz => limpiezaDe(fecha, fz.serie))) return ''
    const items = lista.map(fz => {
      const f = limpiezaDe(fecha, fz.serie)
      const celda = campo => {
        const x = f?.[campo], txt = FZ_CAMPOS[campo]
        const foto = !x ? '<span class="tenue">sin foto</span>'
          : x.enviada ? `<span class="fz-enviada">✅ enviada ${hora(x.hora)}</span>`
          : fotoRendida(f, x) ? `<span class="fz-danada">⚠️ Dañada, no se mandó${enCursoAca ? ': sacala de nuevo' : ''}</span>`
          : `<img class="fz-mini" data-foto="${esc(x.clave)}" alt="Foto ${txt.toLowerCase()} de ${esc(fz.serie)}"><small>${hora(x.hora)}</small>`
        const boton = esHoy ? `<button type="button" class="btn btn-sec fz-foto" data-acc="fzfoto" data-id="${v.id}" data-serie="${esc(fz.serie)}" data-campo="${campo}"${enCursoAca ? '' : ' disabled'}>📷 ${txt}${x ? ' (otra)' : ''}</button>` : `<b>${txt}</b>`
        return `<div class="fz-celda">${boton}${foto}</div>`
      }
      const obs = esHoy
        ? `<textarea class="fz-obs" rows="2" maxlength="300" placeholder="Observación (opcional)" data-fzobs="1" data-id="${v.id}" data-serie="${esc(fz.serie)}"${enCursoAca ? '' : ' disabled'}>${esc(f?.observacion || '')}</textarea>`
        : (f?.observacion ? `<div class="tenue">“${esc(f.observacion)}”</div>` : '')
      return `<div class="fz-item"><div class="fz-nombre">${esc(fz.modelo_nombre || fz.modelo || 'Freezer')} <small>· serie ${esc(fz.serie)}</small></div>
        <div class="fz-fotos">${celda('antes')}${celda('despues')}</div>${obs}</div>`
    }).join('')
    return `<details class="fz-zona"${enCursoAca ? ' open' : ''}><summary>🧊 Freezers (${lista.length})</summary>${items}
      ${esHoy && !enCursoAca ? `<div class="bloqueo">🔒 ${esc(FZ_BLOQUEO)}</div>` : ''}</details>`
  }

  // ---------- Auditorías de la supervisión (rr-v14) ----------
  // Solo con esSup(). Una sola abierta a la vez (E.auditorias, salida null). Se guarda en cada cambio: se puede cerrar la app y seguir.
  // Solo se registra: sin horas exigidas ni avisos. El tiempo en clientes = suma de (salida - entrada); las abiertas cuentan en
  // pantalla en vivo, pero el servidor solo suma las cerradas. Las fotos van en IndexedDB (como las de freezers).
  const AU_TILDES = [
    ['repositor_presente', 'Repositor presente en el cliente'], ['freezer_limpio', 'Freezer limpio y en orden'],
    ['gondola_ordenada', 'Góndola / exhibición ordenada'], ['fechas_vigentes', 'Productos con fecha vigente (sin vencidos)'],
    ['marketing_precios', 'Material de marketing y precios colocados'], ['reposicion_stock', 'Reposición / stock adecuado']
  ]
  const AU_VALORES = [['si', 'Sí'], ['no', 'No'], ['na', 'No aplica']]
  const AU_MAX_FOTOS = 10, AU_MAX_OBS = 500, AU_MAX_ARCHIVO = 100, AU_MAX_BYTES = 1000000
  const auditoriaAbierta = () => E.auditorias.find(a => !a.salida)
  /** Minutos en el cliente (la abierta, hasta ahora) */
  const minAuditoria = (a, ahora = Date.now()) => Math.max(0, Math.round(((a.salida ? new Date(a.salida).getTime() : ahora) - new Date(a.entrada).getTime()) / 60000))
  /** Copia sin "enviado" (para saber si cambió mientras se compartía) */
  const fotoAuditoria = a => JSON.stringify({ ...a, enviado: null, enviada_antes: null })
  /** Cualquier cambio: nueva versión (generado) y queda para enviar */
  const tocarAuditoria = a => { a.generado = isoLocal(); a.enviado = null }
  /** Ubicación del negocio de la auditoría (de la ruta, si la trae) para medir la distancia como en las visitas */
  const negocioAud = a => E.ruta?.visitas?.find(v => v.cliente === a.cliente && v.lat != null) || null
  /** Texto del GPS de la auditoría (mismo que las visitas). Abierta: la entrada (o "buscando"); cerrada y resumido: entrada y salida */
  function textoGpsAud(a, resumen = false) {
    const n = negocioAud(a)
    if (resumen) return [a.gps_entrada && `Entrada ${textoGps(a.gps_entrada, n)}`, a.gps_salida && `Salida ${textoGps(a.gps_salida, n)}`].filter(Boolean).join(' · ')
    return textoGps(a.gps_entrada, n) || '📍 Buscando ubicación…'
  }
  /** Toma el GPS sin bloquear y lo guarda en la auditoría (campo = 'gps_entrada' | 'gps_salida'). La hora ya está guardada.
   *  Si mientras buscaba la auditoría se canceló, o ese GPS ya se guardó, no se pisa nada. Actualiza solo el renglón del GPS
   *  (no repinta todo: no le saca el foco a la observación que se esté escribiendo). */
  async function guardarGpsAud(a, campo) {
    const g = await tomarGps()
    if (!E.auditorias.includes(a) || a[campo]) return
    a[campo] = g; tocarAuditoria(a); guardar()
    const el = document.querySelector(`[data-au-gps="${a.id}"]`)
    if (el && campo === 'gps_entrada') el.textContent = textoGpsAud(a)
    if (campo === 'gps_salida') pintar()   // ya está cerrada: no hay nada que escribir
  }
  /** Repositores de la ruta de supervisión (con id) y clientes (con los repositores de cada uno) */
  function datosAuditoria() {
    const reps = new Map(), clientes = new Map(), dow = new Date().getDay()
    for (const v of E.ruta?.visitas || []) {
      if (v.repositor_id) reps.set(v.repositor_id, v.repositor || `Repositor ${v.repositor_id}`)
      const c = clientes.get(v.cliente) || { cliente: v.cliente, nombre: v.nombre, reps: [], hoy: null }
      if (v.repositor_id) { c.reps.push(v.repositor_id); if (v.dia === dow && !c.hoy) c.hoy = v.repositor_id }
      clientes.set(v.cliente, c)
    }
    return { reps, clientes: [...clientes.values()].sort((a, b) => a.nombre.localeCompare(b.nombre)) }
  }
  function textoResumenAud() {
    const h = hoy(), lista = E.auditorias.filter(a => a.fecha === h)
    const min = lista.reduce((s, a) => s + minAuditoria(a), 0)
    return `<b>${lista.length}</b> ${lista.length === 1 ? 'auditoría' : 'auditorías'} hoy · ⏱️ <b>${textoHoras(min)}</b> en clientes`
  }
  function pintarResumenAud() { const el = document.querySelector('[data-aud-resumen]'); if (el) el.innerHTML = textoResumenAud() }

  function pintarAuditoria(mostrarlo) {
    const z = $('auditoria')
    z.hidden = !(esSup() && mostrarlo)
    if (z.hidden) return
    const a = auditoriaAbierta(), h = hoy()
    let cuerpo
    if (!a) {
      const motivo = bloqueoMomento()   // rr-v17: sin salir a la ruta no se abre una auditoría
      cuerpo = `<button type="button" class="btn btn-prim btn-grande" data-au="nueva">🔍 Nueva auditoría</button>${motivo ? `<p class="tenue">${esc(motivo)}</p>` : ''}`
    } else {
      const fotos = a.fotos.map(x => `<div class="au-foto">${x.enviada
        ? `<span class="fz-enviada">${x.descartada ? '⚠️ foto perdida' : `✅ enviada ${hora(x.hora)}`}</span>`
        : `<img class="fz-mini" data-foto="${esc(x.clave)}" alt="Foto de la auditoría"><small>${hora(x.hora)}</small><button type="button" class="btn btn-link" data-au="delfoto" data-fid="${esc(x.id)}" aria-label="Quitar la foto">✖ Quitar</button>`}</div>`).join('')
      const tildes = AU_TILDES.map(([k, txt]) => `<div class="au-til"><div class="au-til-t">${esc(txt)}</div><div class="au-opc">${AU_VALORES.map(([v, t]) =>
        `<button type="button" class="btn au-op au-${v}" data-au="til" data-k="${k}" data-v="${v}" aria-pressed="${a.tildes[k] === v}">${t}</button>`).join('')}</div></div>`).join('')
      cuerpo = `<article class="carta curso au-abierta">
          <h3>${esc(a.cliente_nombre || `Cliente ${a.cliente}`)}</h3>
          <div class="linea"><span>👤 ${esc(a.repositor_nombre)} · entrada ${a.fecha !== h ? fechaCorta(a.fecha) + ' ' : ''}${hora(a.entrada)}</span><span class="etiqueta">En el cliente</span></div>
          <div class="reloj" data-desde="${esc(a.entrada)}">${textoHoras(minAuditoria(a))}</div>
          <div class="gps" data-au-gps="${esc(a.id)}">${textoGpsAud(a)}</div>
          <div class="au-fotos">${fotos}</div>
          <button type="button" class="btn btn-sec" data-au="foto"${a.fotos.length >= AU_MAX_FOTOS ? ' disabled' : ''}>📷 Sacar foto (${a.fotos.length}/${AU_MAX_FOTOS})</button>
          ${tildes}
          <label>Observación (opcional)
            <textarea class="fz-obs" rows="3" maxlength="${AU_MAX_OBS}" data-auobs="1" placeholder="Qué viste, qué quedó pendiente…">${esc(a.observacion)}</textarea>
          </label>
          <div class="acciones">
            <button type="button" class="btn btn-salida" data-au="salida">⏹️ Marcar salida</button>
            <button type="button" class="btn btn-link" data-au="cancelar">Cancelar</button>
          </div>
        </article>`
    }
    const cerradas = E.auditorias.filter(x => x.salida && x.fecha === h).sort((x, y) => x.entrada.localeCompare(y.entrada))
      .map(x => `<div class="au-cerrada${x.enviado ? ' enviada' : ''}"><span>${hora(x.entrada)}–${hora(x.salida)} · ${esc(x.cliente_nombre || x.cliente)}</span><span class="tenue">${esc(x.repositor_nombre)} · ${textoHoras(minAuditoria(x))}${x.enviado ? ' · ✅ enviada' : ''}</span>${x.gps_entrada || x.gps_salida ? `<span class="gps">${esc(textoGpsAud(x, true))}</span>` : ''}</div>`).join('')
    z.innerHTML = `<div class="jornada au-zona"><h2><span>🔍 Auditorías</span></h2>
        <div class="au-resumen" data-aud-resumen>${textoResumenAud()}</div>${cuerpo}${cerradas}</div>`
    cargarMiniaturas().catch(() => {})
  }

  // Nueva auditoría: cliente (con buscador) + repositor auditado + entrada
  let auCliente = null
  function pintarListaClientes() {
    const q = $('au-buscar').value.trim().toLowerCase(), { clientes } = datosAuditoria()
    const lista = clientes.filter(c => !q || String(c.cliente).includes(q) || c.nombre.toLowerCase().includes(q)).slice(0, 60)
    $('au-clientes').innerHTML = lista.map(c => `<button type="button" class="au-cli" data-cli="${c.cliente}" aria-pressed="${c.cliente === auCliente}">${esc(c.nombre)} <small>· ${c.cliente}</small></button>`).join('')
      || '<p class="tenue">No hay clientes con eso.</p>'
  }
  function elegirClienteAud(cliente) {
    auCliente = cliente
    const { reps, clientes } = datosAuditoria(), c = clientes.find(x => x.cliente === cliente)
    $('au-rep').innerHTML = [...reps].sort((x, y) => x[1].localeCompare(y[1])).map(([id, n]) => `<option value="${id}">${esc(n)}</option>`).join('')
    $('au-rep').value = String(c?.hoy ?? c?.reps[0] ?? '')
    pintarListaClientes()
  }
  function abrirAuditoria() {
    if (!esSup()) return
    if (auditoriaAbierta()) return avisar('Ya tenés una auditoría abierta: marcá su salida primero.')
    const bloqueo = bloqueoMomento()   // rr-v17: solo con la jornada en ruta
    if (bloqueo) return avisar(bloqueo, 5000)
    if (!datosAuditoria().reps.size) return avisar('La ruta no trae el ID de cada repositor. Pedile a la oficina que la genere de nuevo (Logicom App actualizada).', 8000)
    auCliente = null
    $('au-buscar').value = ''; $('au-error').textContent = ''; $('au-rep').innerHTML = ''
    pintarListaClientes()
    $('d-auditoria').showModal()
  }
  function guardarAuditoriaNueva(ev) {
    if (ev.submitter?.value !== 'ok') return
    ev.preventDefault()
    const bloqueo = bloqueoMomento()   // la jornada pudo cambiar con el diálogo abierto
    if (bloqueo) { $('d-auditoria').close(); return avisar(bloqueo, 5000) }
    const err = $('au-error'), repId = +$('au-rep').value
    const { reps, clientes } = datosAuditoria(), c = clientes.find(x => x.cliente === auCliente)
    if (!c) return void (err.textContent = 'Elegí el cliente.')
    if (!repId || !reps.has(repId)) return void (err.textContent = 'Elegí el repositor auditado.')
    if (auditoriaAbierta()) { $('d-auditoria').close(); return avisar('Ya tenés una auditoría abierta.') }
    const ahora = isoLocal()
    const a = {
      id: `${E.ruta.repositor.id}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
      cliente: c.cliente, cliente_nombre: c.nombre, repositor_id: repId, repositor_nombre: reps.get(repId),
      fecha: ahora.slice(0, 10), entrada: ahora, salida: null, gps_entrada: null, gps_salida: null,
      tildes: {}, observacion: '', generado: ahora, fotos: [], enviado: null
    }
    E.auditorias.push(a)
    guardar(); $('d-auditoria').close(); pintar()
    avisar(`▶️ Entrada ${hora(ahora)} en ${c.nombre}`)
    guardarGpsAud(a, 'gps_entrada')   // la hora ya quedó guardada; el GPS llega después y no bloquea
  }
  function salidaAuditoria(a) {
    if (a.salida) return
    const faltan = AU_TILDES.filter(([k]) => !a.tildes[k]).length
    if (a.fecha !== hoy() && !confirm(`La entrada fue el ${a.fecha.split('-').reverse().join('/')} a las ${hora(a.entrada)} (${textoHoras(minAuditoria(a))}). ¿Marcar la salida igual?`)) return
    if (faltan && !confirm(`Faltan ${faltan} ${faltan === 1 ? 'tilde' : 'tildes'} sin responder. ¿Marcar la salida igual?`)) return
    const ahora = isoLocal()
    a.salida = ahora < a.entrada ? a.entrada : ahora   // el reloj del teléfono pudo atrasarse: nunca antes de la entrada
    tocarAuditoria(a); guardar(); pintar()
    avisar(`⏹️ Salida ${hora(a.salida)} · ${textoHoras(minAuditoria(a))} en ${a.cliente_nombre}`)
    guardarGpsAud(a, 'gps_salida')
  }
  function cancelarAuditoria(a) {
    if (a.enviada_antes) return avisar('Esta auditoría ya se envió (abierta): no se puede cancelar. Marcá la salida.', 6000)
    if (!confirm(`¿Cancelar la auditoría en ${a.cliente_nombre}? Se borran la hora de entrada, las fotos y los tildes.`)) return
    const claves = a.fotos.map(x => x.clave)
    E.auditorias = E.auditorias.filter(x => x !== a); guardar(); pintar()
    for (const c of claves) soltarMiniatura(c)
    fotosBorrar(claves).catch(() => {})
  }
  function tildarAuditoria(a, k, v) {
    if (a.salida || !AU_TILDES.some(([x]) => x === k) || !AU_VALORES.some(([x]) => x === v)) return
    if (a.tildes[k] === v) delete a.tildes[k]; else a.tildes[k] = v   // tocarlo de nuevo lo desmarca
    tocarAuditoria(a); guardar(); pintar()
  }
  function cambiarObsAuditoria(a, texto) {
    a.observacion = texto.trim().slice(0, AU_MAX_OBS); tocarAuditoria(a)
    guardar(); actualizarBotonEnviar()   // sin pintar: no se pierde lo que está escribiendo
  }
  let auFotoPara = null
  function pedirFotoAuditoria(a) {
    if (a.fotos.length >= AU_MAX_FOTOS) return avisar(`Máximo ${AU_MAX_FOTOS} fotos por auditoría.`)
    auFotoPara = a.id
    $('au-camara').value = ''
    $('au-camara').click()
  }
  async function fotoAuditoriaElegida(file) {
    const a = E.auditorias.find(x => x.id === auFotoPara); auFotoPara = null
    if (!a || !file || a.salida) return
    let blob
    try { blob = await achicarFoto(file) } catch (e) { return avisar(`⚠️ ${e.message || 'No se pudo usar la foto.'}`, 6000) }
    if (blob.size > AU_MAX_BYTES) return avisar('⚠️ La foto quedó muy pesada. Probá de nuevo.', 6000)
    if (a.fotos.length >= AU_MAX_FOTOS) return avisar(`Máximo ${AU_MAX_FOTOS} fotos por auditoría.`)
    const t = Date.now().toString(36), fid = `f${t}${Math.random().toString(36).slice(2, 4)}`
    const clave = `aud-${a.id}-${fid}-${t}`   // la hora va al final (limpiarFotosHuerfanas)
    // Durante los await la auditoría pudo borrarse o cerrarse: se revalida antes de guardar y después
    const vigente = () => E.auditorias.includes(a) && !a.salida
    if (!vigente()) return
    try { await fotoGuardar(clave, blob) } catch (e) {
      return avisar(e?.name === 'QuotaExceededError'
        ? '⚠️ No hay lugar en el teléfono para guardar la foto. Enviá a la oficina (las fotos enviadas se borran solas) y sacala de nuevo.'
        : `⚠️ No se pudo guardar la foto (${e?.name || 'error'}). Probá de nuevo.`, 9000)
    }
    if (!vigente() || a.fotos.length >= AU_MAX_FOTOS) { fotosBorrar([clave]).catch(() => {}); return }
    const x = { id: fid, clave, hora: isoLocal(), enviada: false }
    const antes = { generado: a.generado, enviado: a.enviado }
    a.fotos.push(x); tocarAuditoria(a)
    if (!guardar()) { a.fotos.pop(); Object.assign(a, antes); fotosBorrar([clave]).catch(() => {}); pintar(); return }
    pintar()
    avisar(`📷 Foto guardada (${Math.round(blob.size / 1024)} KB)`)
  }
  function quitarFotoAuditoria(a, fid) {
    const x = a.fotos.find(y => y.id === fid)
    if (!x || x.enviada || a.salida) return
    a.fotos = a.fotos.filter(y => y !== x); tocarAuditoria(a); guardar(); pintar()
    soltarMiniatura(x.clave); fotosBorrar([x.clave]).catch(() => {})
  }
  /** Auditorías para el archivo: todas las que siguen en el teléfono, abiertas y cerradas (rr-v15; el servidor no duplica por id,
   *  toma la de `generado` mayor y cuenta como repetida la que no cambió). Por foto: 'nueva' (base64) o 'enviada' (ya se mandó, sin foto). Una foto que no se puede leer deja la
   *  auditoría "sin enviar" (se reintenta en el próximo envío); una que no está se manda sin ella, con aviso. */
  async function auditoriasArchivo() {
    const lista = [], incl = [], faltan = []
    // Todas las que siguen en el teléfono (como las jornadas): si un archivo no llega a la oficina, el siguiente la vuelve a traer.
    // Tope del servidor: primero las pendientes, después las más recientes (así nunca se rechaza el archivo ni se pierde una pendiente).
    const orden = [...E.auditorias].sort((x, y) => (!x.enviado ? 0 : 1) - (!y.enviado ? 0 : 1) || String(y.generado || '').localeCompare(String(x.generado || '')))
    for (const a of orden.slice(0, AU_MAX_ARCHIVO)) {
      const fotos = [], viajan = [], fallan = [], descartar = []
      let error = false
      for (const x of a.fotos) {
        if (x.descartada === true) continue   // se dio por perdida en un envío anterior: no viaja
        if (x.enviada === true) { fotos.push({ id: x.id, hora: x.hora, estado: 'enviada' }); continue }
        const donde = `de la auditoría en ${a.cliente_nombre || a.cliente}`
        let b, falla = null
        try { b = await fotoLeer(x.clave); if (!b) { descartar.push([x.id, x.clave]); faltan.push(`no se encontró una foto ${donde}: se mandó sin ella`); continue } }
        catch { falla = 'leer' }
        if (!falla) {
          try { fotos.push({ id: x.id, hora: x.hora, estado: 'nueva', foto: await blobABase64(b) }); viajan.push([x.id, x.clave]); continue }
          catch { falla = 'convertir' }
        }
        // Foto que no se puede leer/convertir: se reintenta hasta el tope de envíos (como en freezers); después se manda
        // la auditoría sin ella y la foto queda descartada (así la auditoría llega a "enviada" y no se repite el aviso)
        if (fotoRendida(a, x)) { descartar.push([x.id, x.clave]); faltan.push(`no se pudo ${falla} una foto ${donde} en varios envíos (está dañada): se mandó sin ella`) }
        else { error = true; fallan.push([x.id, x.clave]); faltan.push(`no se pudo ${falla} una foto ${donde} (queda para el próximo envío)`) }
      }
      incl.push([a, fotoAuditoria(a), viajan, error, fallan, descartar])
      lista.push({
        id: a.id, cliente: a.cliente, cliente_nombre: a.cliente_nombre, repositor_id: a.repositor_id, fecha: a.fecha,
        entrada: a.entrada, salida: a.salida || null, gps_entrada: a.gps_entrada || null, gps_salida: a.gps_salida || null, tildes: { ...a.tildes }, observacion: a.observacion || '', generado: a.generado, fotos
      })
    }
    return { lista, incl, faltan }
  }

  // ---------- Pintar ----------
  function pintar() {
    const r = E.ruta, fHoy = hoy()
    $('r-nombre').textContent = r.repositor.nombre
    $('r-fecha').textContent = `${DIAS_LARGO[new Date().getDay()]} ${fHoy.split('-').reverse().join('/')}`
    for (const b of document.querySelectorAll('.seccion')) b.setAttribute('aria-pressed', String(b.dataset.sec === seccion))
    $('sec-ruta').hidden = seccion !== 'ruta'
    $('sec-venc').hidden = seccion !== 'venc'
    const urgentes = E.articulos.filter(a => a.estado === 'activo' && diasPara(a.vence) <= 30).length
    $('venc-cuenta').hidden = !urgentes; $('venc-cuenta').textContent = urgentes
    pintarVencimientos()
    actualizarBotonEnviar()

    // Días (🏢 = va a la empresa)
    const dowHoy = new Date().getDay(), empresa = diasEmpresaCerca()
    $('dias').innerHTML = [1, 2, 3, 4, 5, 6].map(d => {
      const f = isoFecha(fechaDelDia(d))
      const extra = esFeriado(f) ? ' feriado' : ''
      return `<button type="button" class="dia${d === dowHoy ? ' hoy' : ''}${extra}" data-dia="${d}" aria-pressed="${d === diaVista}"
        aria-label="${DIAS_LARGO[d]} ${fechaCorta(f)}${empresa.has(f) ? ', día de empresa' : ''}${extra ? ', feriado' : ''}">${DIAS[d]}<small>${fechaCorta(f)}</small>${empresa.has(f) ? '<span class="ofi">🏢 EMPRESA</span>' : ''}</button>`
    }).join('')

    const supervision = Boolean(r.supervision)
    $('filtro-rep').hidden = !supervision
    if (supervision) {
      const nombres = [...new Set(r.visitas.map(v => v.repositor || ''))].filter(Boolean).sort()
      if (filtroRep && !nombres.includes(filtroRep)) filtroRep = ''
      $('f-rep').innerHTML = `<option value="">Todos (${nombres.length})</option>` +
        nombres.map(n => `<option value="${esc(n)}"${n === filtroRep ? ' selected' : ''}>${esc(n)}</option>`).join('')
    }

    const fecha = isoFecha(fechaDelDia(diaVista))
    const esHoy = fecha === fHoy, pasado = fecha < fHoy
    const visitas = r.visitas.filter(v => v.dia === diaVista && (!filtroRep || v.repositor === filtroRep)).sort((a, b) => (a.turno > b.turno) - (a.turno < b.turno) || (a.orden ?? 0) - (b.orden ?? 0))

    // Resumen del día
    const regs = visitas.map(v => registroDe(fecha, v)).filter(Boolean)
    const hechas = regs.filter(x => x.estado === 'visitado').length
    const minReal = regs.reduce((s, x) => s + (x.minutos || 0), 0)
    const minPed = visitas.reduce((s, v) => s + (v.horas || 0) * 60, 0)
    const sinEnviar = pendientesEnvio()
    let empresaTxt
    if (esHoy && esDiaEmpresa(fHoy)) {
      empresaTxt = `<p class="aviso-dia oficina">🏢 Hoy venís a la empresa${sinEnviar ? `: enviá tu registro (${sinEnviar} sin enviar)` : ''}.</p>`
    } else if (esHoy) {
      const p = proximoDiaEmpresa()
      empresaTxt = p ? `<p class="aviso-dia">🏢 Próximo día en la empresa: ${diaNombre(p).toLowerCase()} ${fechaCorta(p)}</p>` : ''
    } else if (esFeriado(fecha)) {
      empresaTxt = '<p class="aviso-dia">🎉 Feriado.</p>'
    } else {
      empresaTxt = `<p class="aviso-dia">${pasado ? '👀 Día pasado: solo para mirar.' : '📅 Día que viene: vas a poder marcar ese día.'}${esDiaEmpresa(fecha) ? ' 🏢 Ese día venís a la empresa.' : ''}</p>`
    }
    const conPedido = visitas.filter(v => chipPedido(v, fecha)).length
    if (conPedido) empresaTxt += `<p class="aviso-dia">🚚 ${conPedido} ${conPedido === 1 ? 'cliente tiene' : 'clientes tienen'} pedido ${esHoy ? 'hoy' : 'ese día'}: pasá a armar la góndola.</p>`
    $('resumen').innerHTML = `
      <div class="dato"><b>${hechas}/${visitas.length}</b><span>visitas</span></div>
      <div class="dato"><b>${textoHoras(minReal)}</b><span>de ${textoHoras(minPed)}</span></div>
      <div class="dato"><b>${sinEnviar}</b><span>sin enviar</span></div>
      ${empresaTxt}`

    // Jornada (solo hoy y fuera de supervisión) y por qué no se puede marcar la entrada
    pintarJornada(esHoy)      // también en supervisión (rr-v13): solo registra su jornada
    pintarAuditoria(esHoy)    // solo supervisión (rr-v14)
    const bloqueo = esHoy ? bloqueoEntrada() : ''

    // Cartas
    const curso = enCurso()
    let turnoAnt = null
    const html = visitas.map(v => {
      const reg = registroDe(fecha, v)
      let t = ''
      if (v.turno !== turnoAnt) { t = v.turno || turnoAnt ? `<h2 class="turno">${esc(v.turno || 'SIN TURNO')}</h2>` : ''; turnoAnt = v.turno }
      const mapa = v.lat != null ? `<a href="https://www.google.com/maps/search/?api=1&query=${v.lat},${v.lng}" target="_blank" rel="noopener">🗺️ Mapa</a>` : ''
      const cab = `${supervision && v.repositor ? `<span class="chip-rep">👤 ${esc(v.repositor)}</span>` : ''}<h3>${esc(v.nombre)}</h3><div class="dir">${esc(v.direccion || '')} ${mapa}</div>${chipPedido(v, fecha)}`
      let clase = '', cuerpo = ''
      if (!reg) {
        const estado = pasado ? '<span class="etiqueta">Sin registrar</span>' : `<span class="etiqueta">${horasPedidas(v.horas)}</span>`
        cuerpo = `<div class="linea"><span class="tenue">Pedido: ${horasPedidas(v.horas)}</span>${estado}</div>`
        if (esHoy && !supervision) cuerpo += `<div class="acciones">
            <button type="button" class="btn btn-ok" data-acc="entrada" data-id="${v.id}"${curso || bloqueo ? ' disabled' : ''}>▶️ Marcar entrada</button>
            <button type="button" class="btn btn-sec" data-acc="novisita" data-id="${v.id}" aria-label="No pude visitar ${esc(v.nombre)}">🚫 No</button>
          </div>${bloqueo ? `<div class="bloqueo">🔒 ${esc(bloqueo)}</div>` : ''}`
      } else if (reg.estado === 'curso') {
        clase = 'curso'
        cuerpo = `<div class="linea"><span>Entrada ${hora(reg.entrada)} · pedido ${horasPedidas(v.horas)}</span><span class="etiqueta">En el local</span></div>
          <div class="reloj" data-desde="${reg.entrada}">${textoHoras(Math.round((Date.now() - new Date(reg.entrada)) / 60000))}</div>
          <div class="gps">${textoGps(reg.gps_entrada, v) || '📍 Buscando ubicación…'}</div>
          <div class="acciones">
            <button type="button" class="btn btn-salida" data-acc="salida" data-id="${v.id}">⏹️ Marcar salida</button>
            <button type="button" class="btn btn-link" data-acc="deshacer" data-id="${v.id}">Cancelar</button>
          </div>`
      } else if (reg.estado === 'visitado') {
        const ped = (v.horas || 0) * 60, cumple = !ped || reg.minutos >= ped - TOLERANCIA_MIN
        clase = cumple ? 'ok' : 'ok corto'
        const pct = ped ? Math.min(100, Math.round(reg.minutos / ped * 100)) : 100
        cuerpo = `<div class="linea"><span>${hora(reg.entrada)} → ${hora(reg.salida)}</span><span class="etiqueta">${cumple ? '✅' : '⚠️'} ${textoHoras(reg.minutos)} de ${horasPedidas(v.horas)}</span></div>
          <div class="barra-hs" aria-hidden="true"><i style="width:${pct}%"></i></div>
          <div class="gps">${textoGps(reg.gps_entrada, v)}</div>
          ${esHoy && !reg.enviado ? `<button type="button" class="btn btn-link" data-acc="corregir" data-id="${v.id}">Corregir</button>` : ''}`
      } else {
        clase = 'nv'
        cuerpo = `<div class="linea"><span>🚫 ${esc(reg.motivo)}</span><span class="etiqueta">No visitado</span></div>
          ${reg.comentario ? `<div class="tenue">“${esc(reg.comentario)}”</div>` : ''}
          ${esHoy && !reg.enviado ? `<button type="button" class="btn btn-link" data-acc="corregir" data-id="${v.id}">Corregir</button>` : ''}`
      }
      if (reg?.enviado) clase += ' enviada'
      const prods = E.articulos.filter(a => a.cliente === v.cliente && a.estado === 'activo')
      const urg = prods.filter(a => diasPara(a.vence) <= 30).length
      const venc = `<button type="button" class="btn btn-sec btn-venc" data-acc="venc" data-id="${v.id}">📦 ${prods.length ? `Vencimientos (${prods.length})${urg ? ' ⚠️' : ''}` : 'Cargar vencimiento'}</button>`
      return `${t}<article class="carta ${clase}">${cab}${cuerpo}${seccionFreezers(v, fecha, esHoy)}${venc}</article>`
    }).join('')
    $('lista').innerHTML = html || `<p class="vacio">No tenés visitas el ${DIAS_LARGO[diaVista].toLowerCase()}.</p>`
    cargarMiniaturas().catch(() => {})

    // Si quedó una visita abierta en otro día, avisarlo arriba
    if (curso && curso.fecha !== fecha) {
      $('lista').insertAdjacentHTML('afterbegin', `<p class="aviso-dia">⏱️ Tenés abierta la visita a <b>${esc(curso.nombre)}</b> (${curso.fecha.split('-').reverse().join('/')}). Andá a ese día para marcar la salida.</p>`)
    }
  }
  function actualizarBotonEnviar() {
    const n = pendientesEnvio()
    $('btn-enviar').textContent = n ? `📲 Enviar a la oficina (${n})` : '📲 Enviar a la oficina'
  }
  /** Registros cerrados sin enviar + productos cambiados desde el último envío + jornadas sin enviar o cambiadas
   *  + limpiezas de freezers sin enviar o cambiadas */
  const pendientesEnvio = () => E.registros.filter(x => !x.enviado && x.estado !== 'curso').length
    + E.articulos.filter(a => !a.enviado || a.actualizado > a.enviado).length
    + E.jornadas.filter(j => !j.enviado).length
    + E.freezers.filter(limpiezaParaEnviar).length
    + E.auditorias.filter(a => !a.enviado).length

  // ---------- Vencimientos ----------
  // Etapas: 60 días → aviso al grupo · 30 → vendedor + supervisor deciden · 10 → regalar
  const ETAPAS = {
    vencido: { orden: 0, titulo: '⚫ Vencido', accion: 'Retirarlo de la góndola y avisar a la oficina.' },
    regalar: { orden: 1, titulo: '🔴 10 días o menos', accion: 'Acción: regalar el producto.' },
    decidir: { orden: 2, titulo: '🟠 30 días o menos', accion: 'Hablar con el vendedor (participa el supervisor): ¿se acciona?' },
    aviso: { orden: 3, titulo: '🟡 60 días o menos', accion: 'Se avisa al grupo de supervisores y vendedores: estar atentos.' },
    ok: { orden: 4, titulo: '🟢 Más de 60 días', accion: 'Seguir mirándolo en cada visita.' },
    cerrado: { orden: 5, titulo: '✔ Resueltos', accion: '' }
  }
  function diasPara(iso) {
    const a = new Date(hoy() + 'T12:00:00'), b = new Date(iso + 'T12:00:00')
    return Math.round((b - a) / 86400000)
  }
  function etapaDe(a) {
    if (a.estado !== 'activo') return 'cerrado'
    const d = diasPara(a.vence)
    return d < 0 ? 'vencido' : d <= 10 ? 'regalar' : d <= 30 ? 'decidir' : d <= 60 ? 'aviso' : 'ok'
  }
  const textoDias = d => d < 0 ? `venció hace ${-d} día${d === -1 ? '' : 's'}` : d === 0 ? 'vence hoy' : `faltan ${d} día${d === 1 ? '' : 's'}`
  const ESTADOS = { vendido: 'Se vendió todo', regalado: 'Se regaló', retirado: 'Se retiró' }

  function pintarVencimientos() {
    const hace30 = isoFecha(new Date(Date.now() - 30 * 86400000))
    const lista = E.articulos.filter(a => a.estado === 'activo' || (a.actualizado || '').slice(0, 10) >= hace30)
    if (!lista.length) { $('venc-lista').innerHTML = '<p class="vacio">Todavía no cargaste productos. Cuando encuentres uno con fecha corta, cargalo acá o desde la visita.</p>'; return }
    const grupos = {}
    for (const a of lista) (grupos[etapaDe(a)] ??= []).push(a)
    $('venc-lista').innerHTML = Object.keys(grupos).sort((x, y) => ETAPAS[x].orden - ETAPAS[y].orden).map(k => {
      const items = grupos[k].sort((x, y) => x.vence.localeCompare(y.vence))
      return `<h2 class="grupo">${ETAPAS[k].titulo} <small>(${items.length})</small></h2>` + items.map(a => {
        const d = diasPara(a.vence)
        return `<article class="carta e-${k}">
          <h3>${esc(a.descripcion)}</h3>
          <div class="dir">${esc(a.cliente_nombre)}</div>
          <div class="linea"><span>${a.cantidad} u. · vence ${a.vence.split('-').reverse().join('/')}</span><span class="etiqueta">${k === 'cerrado' ? esc(ESTADOS[a.estado] || a.estado) : textoDias(d)}</span></div>
          ${ETAPAS[k].accion ? `<p class="accion">👉 ${ETAPAS[k].accion}</p>` : ''}
          ${a.nota ? `<div class="tenue">“${esc(a.nota)}”</div>` : ''}
          ${a.estado === 'activo' ? `<button type="button" class="btn btn-sec btn-venc" data-art="${esc(a.uid)}">✏️ Actualizar</button>` : ''}
        </article>`
      }).join('')
    }).join('')
  }

  let vcEditando = null
  function abrirVenc(cliente = null, art = null) {
    vcEditando = art
    const clientes = [...new Map(E.ruta.visitas.map(v => [v.cliente, v.nombre])).entries()].sort((a, b) => a[1].localeCompare(b[1]))
    $('vc-cliente').innerHTML = '<option value="">Elegí el cliente</option>' + clientes.map(([c, n]) => `<option value="${c}">${esc(n)}</option>`).join('')
    $('vc-catalogo').innerHTML = (E.ruta.articulos || []).map(p => `<option value="${esc(p.descripcion)}" label="${esc(p.codigo ?? '')}">${esc(p.codigo ?? '')}</option>`).join('')
    $('venc-titulo').textContent = art ? 'Actualizar producto' : 'Cargar producto'
    $('vc-cliente').value = String(art?.cliente ?? cliente ?? '')
    $('vc-cliente').disabled = !!art
    $('vc-producto').value = art?.descripcion ?? ''
    $('vc-producto').disabled = !!art
    $('vc-cantidad').value = art?.cantidad ?? ''
    $('vc-vence').value = art?.vence ?? ''
    $('vc-vence').min = isoFecha(new Date(Date.now() - 30 * 86400000))
    $('vc-estado-l').hidden = !art
    $('vc-estado').value = art?.estado ?? 'activo'
    $('vc-nota').value = art?.nota ?? ''
    $('vc-error').textContent = ''
    mostrarEtapa()
    $('d-venc').showModal()
  }
  function mostrarEtapa() {
    const v = $('vc-vence').value
    if (!v) { $('vc-etapa').textContent = ''; return }
    const k = etapaDe({ estado: 'activo', vence: v })
    $('vc-etapa').textContent = `${ETAPAS[k].titulo} · ${textoDias(diasPara(v))}. ${ETAPAS[k].accion}`
  }
  /** Producto del catálogo por descripción o, si no coincide ninguna, por código (comparado como texto: conserva ceros iniciales). null = texto libre */
  function buscarArticulo(txt, lista = E.ruta.articulos || []) {
    const t = String(txt).trim().toUpperCase()
    return lista.find(p => p.descripcion.toUpperCase() === t) ?? lista.find(p => p.codigo != null && String(p.codigo).trim().toUpperCase() === t) ?? null
  }
  function guardarVenc(ev) {
    if (ev.submitter?.value !== 'ok') return
    ev.preventDefault()
    const err = $('vc-error'); err.textContent = ''
    const cliente = +$('vc-cliente').value, escrito = $('vc-producto').value.trim().toUpperCase()
    const cant = Number($('vc-cantidad').value), vence = $('vc-vence').value
    if (!cliente) return void (err.textContent = 'Elegí el cliente.')
    if (!escrito) return void (err.textContent = 'Escribí el producto.')
    const prod = vcEditando ? null : buscarArticulo(escrito), desc = prod?.descripcion.toUpperCase() ?? escrito
    if (!Number.isInteger(cant) || cant < 0) return void (err.textContent = 'La cantidad tiene que ser un número entero.')
    if (!vence) return void (err.textContent = 'Poné la fecha de vencimiento.')
    const ahora = isoLocal(), nota = $('vc-nota').value.trim()
    if (vcEditando) {
      const a = vcEditando
      a.historial.push({ fecha: ahora, cantidad: a.cantidad, vence: a.vence, estado: a.estado, nota: a.nota })
      Object.assign(a, { cantidad: cant, vence, estado: cant === 0 && $('vc-estado').value === 'activo' ? 'vendido' : $('vc-estado').value, nota, actualizado: ahora })
    } else {
      const repe = E.articulos.find(a => a.estado === 'activo' && a.cliente === cliente && a.descripcion === desc && a.vence === vence)
      if (repe) return void (err.textContent = 'Ese producto con esa fecha ya está cargado en este cliente: actualizalo desde la lista.')
      E.articulos.push({
        uid: `${E.ruta.repositor.id}-${Date.now().toString(36)}`, cliente, cliente_nombre: E.ruta.visitas.find(v => v.cliente === cliente)?.nombre ?? '',
        codigo: prod?.codigo ?? null, descripcion: desc, cantidad: cant, vence, estado: 'activo', nota,
        alta: ahora, actualizado: ahora, historial: [], enviado: null
      })
    }
    $('vc-producto').value = desc   // muestra la descripción resuelta
    guardar(); $('d-venc').close(); pintar()
    avisar(vcEditando ? '✅ Producto actualizado.' : '✅ Producto cargado.')
  }

  // Reloj de la visita en curso
  setInterval(() => {
    for (const el of document.querySelectorAll('.reloj[data-desde]')) {
      el.textContent = textoHoras(Math.round((Date.now() - new Date(el.dataset.desde)) / 60000))
    }
    pintarResumenAud()
    for (const el of document.querySelectorAll('[data-jornada]')) {
      const j = jornadaDe(el.dataset.jornada)
      if (j) el.textContent = hm(minJornadaEnCurso(j))
    }
  }, 15000)

  // ---------- Enviar ----------
  /** Copia de la jornada sin "enviado" (para saber si cambió mientras se compartía) */
  const fotoJornada = j => JSON.stringify({ ...j, enviado: null, enviada_antes: null })
  /** Lo mismo para una limpieza de freezer (incluye la clave de cada foto: si la volvió a sacar, cambió) */
  const fotoLimpieza = f => JSON.stringify({ ...f, enviado: null, enviada_antes: null })
  const blobABase64 = b => new Promise((res, rej) => {
    const r = new FileReader()
    r.onload = () => res(String(r.result).split(',')[1] || '')   // sin el prefijo "data:image/jpeg;base64,"
    r.onerror = () => rej(r.error)
    r.readAsDataURL(b)
  })
  /** Copia de una visita sin "enviado" (para marcar enviadas solo las que viajaron y no cambiaron, como las jornadas) */
  const fotoRegistro = x => JSON.stringify({ ...x, enviado: null })
  /** Limpiezas de freezers para el archivo: solo las que cambiaron desde el último envío. Por foto, estado_*:
   *  'nueva' (va en base64), 'enviada' (se mandó en un archivo anterior y se borró del teléfono: foto null) o
   *  'falta' (no hay foto). Ninguna foto frena el envío; la que no viaja va como 'falta':
   *  - falló la lectura (error de IndexedDB o al convertir): la limpieza queda "sin enviar" y se reintenta en el próximo envío;
   *    si la que falla es la conversión, se rinde a los FZ_MAX_FALLOS envíos (al segundo si es de un día anterior) y va 'falta';
   *  - la foto no está: si es de hoy queda "sin enviar" (se puede sacar de nuevo); de un día anterior se marca enviada igual. */
  async function limpiezasArchivo() {
    const lista = [], incl = [], faltan = [], h = hoy()
    for (const f of E.freezers.filter(limpiezaParaEnviar)) {
      const foto = { antes: null, despues: null }, estado = { antes: 'falta', despues: 'falta' }, perdidas = [], errores = [], conversion = []
      for (const c of Object.keys(FZ_CAMPOS)) {
        const x = f[c]
        if (!x) continue
        if (x.enviada === true) { estado[c] = 'enviada'; continue }
        const texto = `la foto ${FZ_CAMPOS[c].toLowerCase()} de ${f.serie} del ${fechaCorta(f.fecha)}`
        let b
        try { b = await fotoLeer(x.clave) }
        catch { errores.push(c); faltan.push({ texto, hoy: f.fecha === h, error: true }); continue }   // falló IndexedDB: se reintenta
        if (!b) { perdidas.push(c); faltan.push({ texto, hoy: f.fecha === h, error: false }); continue }   // la foto no está: 'falta'
        try { foto[c] = await blobABase64(b); estado[c] = 'nueva' }
        catch {
          // La foto está pero no se puede convertir: se reintenta hasta FZ_MAX_FALLOS envíos (uno solo si es de un día
          // anterior); después va 'falta' y no se reintenta más (si no, una foto dañada dejaría la limpieza para siempre)
          if (fotoRendida(f, x)) faltan.push({ texto, hoy: f.fecha === h, error: false, rendida: true })
          else { errores.push(c); conversion.push(c); faltan.push({ texto, hoy: f.fecha === h, error: true }) }
        }
      }
      // [limpieza, copia, fotos que viajaron, queda pendiente, fotos que fallaron al convertir]: pendiente si falló la lectura
      // (cualquier día: se reintenta en el próximo envío) o si la foto no está y es de hoy (se puede sacar de nuevo). Si no
      // está y es de otro día, o ya se rindió de convertirla, va 'falta'. Las que fallaron al convertir suman un intento al enviar.
      incl.push([f, fotoLimpieza(f), Object.keys(FZ_CAMPOS).filter(c => foto[c]).map(c => [c, f[c].clave]),
        errores.length > 0 || (perdidas.length > 0 && f.fecha === h), conversion.map(c => [c, f[c].clave])])
      lista.push({
        fecha: f.fecha, cliente: f.cliente, serie: f.serie, registro_uid: f.registro_uid,
        hora_antes: f.antes?.hora ?? null, gps_antes: f.antes?.gps ?? null, estado_antes: estado.antes, foto_antes: foto.antes,
        hora_despues: f.despues?.hora ?? null, gps_despues: f.despues?.gps ?? null, estado_despues: estado.despues, foto_despues: foto.despues,
        observacion: f.observacion || ''
      })
    }
    return { lista, incl, faltan }
  }
  /** Arma el archivo. Devuelve solo lo que hace falta para enviar (el File y las copias para comparar), no los datos sueltos */
  async function armarArchivo() {
    const r = E.ruta.repositor
    // Todas las jornadas que siguen en el teléfono (Logicom App cuenta como repetidas las que ya tiene iguales)
    const jornadasIncl = E.jornadas.map(j => [j, fotoJornada(j)])
    const registrosIncl = E.registros.filter(x => x.estado !== 'curso').map(x => [x, fotoRegistro(x)])
    const fz = await limpiezasArchivo()
    const au = await auditoriasArchivo()
    const datos = {
      tipo: 'logicom-registro', version: 1, generado: isoLocal(),
      repositor: { id: r.id, nombre: r.nombre, telefono: r.telefono },
      ruta_generada: E.ruta.generado,
      registros: registrosIncl.map(([x]) => { const { enviado, ...y } = x; return y }),
      // Foto de todos los productos (la oficina se queda con la última versión de cada uid)
      articulos: E.articulos.map(({ enviado, ...a }) => ({ ...a, dias: diasPara(a.vence), etapa: etapaDe(a) })),
      // Marcas de jornada: todas (enviado solo sirve para el contador "sin enviar" y para "Borrar lo ya enviado")
      jornadas: jornadasIncl.map(([j]) => { const { enviado, enviada_antes, ...x } = j; return x }),
      // Limpiezas de freezers sin enviar o cambiadas (con las fotos que todavía no se mandaron)
      freezers: fz.lista,
      // Auditorías de supervisión: todas las que siguen en el teléfono (abiertas y cerradas; el servidor no duplica por id)
      auditorias: au.lista
    }
    const nombre = `registro-${r.nombre.replace(/[^A-Za-z0-9]+/g, '-')}-${hoy()}-${datos.generado.slice(11, 16).replace(':', '')}.txt`
    // .txt y no .json: Chrome en Android no deja compartir .json (da "Permission denied"). Adentro sigue siendo JSON.
    return { vacio: archivoVacio(datos), registrosIncl, jornadasIncl, freezersIncl: fz.incl, auditoriasIncl: au.incl, faltan: fz.faltan, faltanAud: au.faltan,
      archivo: new File([JSON.stringify(datos, null, 1)], nombre, { type: 'text/plain' }) }
  }
  const archivoVacio = d => !d.registros.length && !d.articulos.length && !d.jornadas.length && !d.freezers.length && !d.auditorias.length
  /** Vuelve a armar el archivo un rato después del último cambio (sin bloquear la pantalla). Uno por vez: si piden otro
   *  mientras se arma, se rearma una vez al terminar. Si falla, queda paqError (con su versión) para mostrarlo al tocar 📲. */
  function programarPaquete(ms = 400) {
    clearTimeout(tPaquete)
    if (!E.ruta) { paquete = null; return }
    tPaquete = setTimeout(async () => {
      if (armandoPaq) { otraVezPaq = true; return }
      armandoPaq = true
      const v = paqVersion
      try {
        const p = await armarArchivo()
        if (v === paqVersion) { paquete = { v, hecho: Date.now(), dia: hoy(), ...p }; paqError = null }
      } catch (e) {
        if (v === paqVersion) { paquete = null; paqError = { v, msg: e?.message || e?.name || 'error' } }
      } finally {
        armandoPaq = false
        if (otraVezPaq || v !== paqVersion) { otraVezPaq = false; programarPaquete(0) }
      }
    }, ms)
  }
  /** El archivo armado sirve si no cambió nada desde entonces, es de hoy y tiene menos de 10 minutos */
  const paqueteVigente = p => p && p.v === paqVersion && p.dia === hoy() && Date.now() - p.hecho < 10 * 60000
  /** Aviso de fotos que no viajaron: error de lectura (queda para el próximo envío); dañada tras varios envíos (se mandó
   *  sin esa foto); no encontrada de hoy (no se mandó, se
   *  puede sacar de nuevo); no encontrada de un día anterior (se mandó sin esa foto, estado 'falta') */
  function avisoFaltan(faltan, faltanAud = []) {
    const aud = faltanAud.length ? ` ⚠️ Auditorías: ${faltanAud.join('; ')}.` : ''
    const t = fn => faltan.filter(fn).map(x => x.texto)
    const errores = t(x => x.error), rendidas = t(x => x.rendida)
    const deHoy = t(x => !x.error && !x.rendida && x.hoy), viejas = t(x => !x.error && !x.rendida && !x.hoy)
    return (errores.length ? ` ⚠️ No se pudo leer ${errores.join(', ')} (error del teléfono): no se mandó, queda para el próximo envío.` : '')
      + (rendidas.length ? ` ⚠️ No se pudo leer ${rendidas.join(', ')} en varios envíos (está dañada): se mandó sin esa foto.` : '')
      + (deHoy.length ? ` ⚠️ No se encontró ${deHoy.join(', ')}: no se mandó. Sacala de nuevo con la visita en curso o avisá en la oficina.` : '')
      + (viejas.length ? ` ⚠️ No se encontró ${viejas.join(', ')}: se mandó sin esa foto.` : '')
      + aud
  }
  function descargar(archivo) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(archivo); a.download = archivo.name
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  }
  /** Lo ya enviado de días anteriores que no cambió después de enviarse: registros, jornadas (terminadas o abiertas)
   *  y limpiezas de freezers. Lo de hoy queda (la jornada, las cartas y el cálculo de 8:45 lo usan) y la visita en curso
   *  nunca está enviada. Lo usan "Borrar lo ya enviado" y el borrado automático al confirmar un envío. */
  function enviadosViejos() {
    const h = hoy()
    return {
      registros: E.registros.filter(x => x.enviado && x.fecha < h),
      jornadas: E.jornadas.filter(j => j.enviado && j.fecha < h),
      freezers: E.freezers.filter(f => f.enviado && f.fecha < h),
      auditorias: E.auditorias.filter(a => a.enviado && a.salida && a.fecha < h)   // las abiertas siguen editables: no se borran
    }
  }
  /** Saca del teléfono lo de enviadosViejos(); devuelve las claves de fotos que quedaban (para borrarlas de IndexedDB) */
  function quitarViejos(v) {
    E.registros = E.registros.filter(x => !v.registros.includes(x))
    E.jornadas = E.jornadas.filter(j => !v.jornadas.includes(j))
    E.freezers = E.freezers.filter(f => !v.freezers.includes(f))
    E.auditorias = E.auditorias.filter(a => !v.auditorias.includes(a))
    // Solo las fotos que ya se mandaron (las demás, si quedara alguna, las limpia limpiarFotosHuerfanas)
    return [...v.freezers.flatMap(f => [f.antes, f.despues]), ...v.auditorias.flatMap(a => a.fotos)].filter(x => x?.enviada === true).map(x => x.clave)
  }
  /** El envío se confirmó: marca lo enviado, borra del teléfono las fotos enviadas (si no se volvieron a sacar mientras
   *  se compartía) y corre solo lo de "Borrar lo ya enviado" (sin preguntar: lo pidió Cesar para no llenar el teléfono). */
  async function marcarEnviados(registrosIncl = [], jornadasIncl = [], freezersIncl = [], auditoriasIncl = []) {
    const ahora = isoLocal()
    // Solo las visitas que viajaron en este archivo y no cambiaron mientras se compartía (un GPS tardío la deja "sin enviar")
    for (const [x, foto] of registrosIncl) if (E.registros.includes(x) && !x.enviado && fotoRegistro(x) === foto) x.enviado = ahora
    for (const a of E.articulos) a.enviado = ahora
    // Solo las jornadas que no cambiaron mientras se compartía (por ejemplo, el GPS que llegó tarde): esas quedan "sin enviar"
    for (const [j, foto] of jornadasIncl) if (E.jornadas.includes(j) && fotoJornada(j) === foto) { j.enviado = ahora; j.enviada_antes = true }
    // Limpiezas: igual que las jornadas. Cada foto que viajó y sigue siendo la misma queda "enviada" y se borra del teléfono
    const borrar = []
    for (const [f, foto, fotos, conPerdidas, conversion = []] of freezersIncl) {
      if (!E.freezers.includes(f)) continue
      const igual = fotoLimpieza(f) === foto
      // Un envío más con la foto sin poder convertir (se cuenta por envío confirmado, no por cada armado del archivo)
      for (const [c, clave] of conversion) if (f[c]?.clave === clave) f[c].fallos = (f[c].fallos || 0) + 1
      for (const [c, clave] of fotos) if (f[c]?.clave === clave) { f[c].enviada = true; borrar.push(clave) }
      if (igual && !conPerdidas) f.enviado = ahora   // error de lectura (cualquier día) o foto de hoy que no está: queda "sin enviar"
      if (igual || fotos.length) f.enviada_antes = true
    }
    // Auditorías: igual que las limpiezas (cada foto que viajó queda "enviada"; si cambió mientras se compartía, sigue "sin enviar")
    for (const [a, foto, fotos, pendiente, fallan = [], descartar = []] of auditoriasIncl) {
      if (!E.auditorias.includes(a)) continue
      const igual = fotoAuditoria(a) === foto
      // Un envío más con la foto sin poder leer/convertir; la que ya llegó al tope se da por perdida (no viaja más)
      for (const [fid, clave] of fallan) { const x = a.fotos.find(y => y.id === fid); if (x?.clave === clave) x.fallos = (x.fallos || 0) + 1 }
      for (const [fid, clave] of descartar) { const x = a.fotos.find(y => y.id === fid); if (x?.clave === clave) { x.enviada = true; x.descartada = true; borrar.push(clave) } }
      for (const [fid, clave] of fotos) { const x = a.fotos.find(y => y.id === fid); if (x?.clave === clave) { x.enviada = true; borrar.push(clave) } }
      if (igual && !pendiente && !a.enviado) a.enviado = ahora   // las ya enviadas que viajan de nuevo no cambian su fecha
      if (igual || fotos.length) a.enviada_antes = true
    }
    borrar.push(...quitarViejos(enviadosViejos()))
    E.ultimo_envio = ahora; guardar(); pintar()
    for (const c of borrar) soltarMiniatura(c)
    await fotosBorrar(borrar).catch(() => {})
  }
  /** Envío: usa el archivo armado de antemano (compartir tiene que salir del toque, sin esperas). Si cambió algo y todavía
   *  se está armando, pide tocar de nuevo. Si compartir no está permitido, pasa a descarga + "¿Ya lo mandaste?". */
  let enviando = false
  async function enviar() {
    if (enviando) return
    const curso = enCurso()
    const p = paquete
    if (!paqueteVigente(p)) {
      if (paqError && paqError.v === paqVersion) { avisar(`⚠️ No se pudo armar el archivo (${paqError.msg}). Probá de nuevo; si sigue, avisá en la oficina.`, 9000); paqError = null }
      else avisar('⏳ Preparando el archivo… tocá 📲 de nuevo en un segundo.')
      programarPaquete(0); return
    }
    if (p.vacio) { avisar(curso ? 'Primero marcá la salida de la visita abierta.' : 'Todavía no hay nada para enviar.'); return }
    if (curso && !confirm(`La visita a ${curso.nombre} sigue abierta y no va en este envío. ¿Enviar lo demás?`)) return
    const jHoy = jornadaDe(hoy())   // rr-v18: avisa si se manda con la jornada de hoy sin terminar (se puede enviar igual)
    if (jHoy && !jHoy.fin && !confirm('Tu jornada de hoy sigue abierta: todavía no tocaste “Terminar jornada”. Si enviás ahora, la oficina la va a ver sin cerrar. ¿Enviar igual?')) return
    enviando = true; $('btn-enviar').disabled = true
    try {
      let compartir = !!(navigator.canShare && navigator.canShare({ files: [p.archivo] }))
      if (compartir) {
        try {
          await navigator.share({ files: [p.archivo], title: 'Registro de visitas' })   // sin text: algunos WhatsApp descartan el archivo si va con texto
          await marcarEnviados(p.registrosIncl, p.jornadasIncl, p.freezersIncl, p.auditoriasIncl)
          avisar('✅ Listo. Elegiste a quién mandarlo: tiene que ser el WhatsApp de la oficina.' + avisoFaltan(p.faltan, p.faltanAud), p.faltan.length || p.faltanAud.length ? 12000 : 5000)
          return
        } catch (e) {
          if (e.name === 'AbortError') return
          if (e.name !== 'NotAllowedError') { avisar(`⚠️ No se pudo compartir (${e.name}). Probá con “Guardar copia en archivo” en el menú ☰.`, 8000); return }
          compartir = false   // no dejó compartir: se baja el archivo
        }
      }
      descargar(p.archivo)
      if (confirm('Este teléfono no deja compartir directo. Se guardó el archivo en Descargas: mandalo por WhatsApp a la oficina. ¿Ya lo mandaste?')) {
        await marcarEnviados(p.registrosIncl, p.jornadasIncl, p.freezersIncl, p.auditoriasIncl)
        if (p.faltan.length || p.faltanAud.length) avisar(avisoFaltan(p.faltan, p.faltanAud).trim(), 12000)
      }
    } finally { enviando = false; $('btn-enviar').disabled = false }
  }

  // ---------- Eventos ----------
  $('archivo-ruta').addEventListener('change', e => leerArchivo(e.target, $('inicio-error')))
  $('archivo-ruta-2').addEventListener('change', e => { $('d-menu').close(); leerArchivo(e.target) })
  $('btn-demo-sup').addEventListener('click', () => {
    try { usarRuta(validarRuta(structuredClone(RUTA_PRUEBA_SUP))) } catch (e) { $('inicio-error').textContent = e.message }
  })
  $('btn-demo').addEventListener('click', () => {
    try {
      usarRuta(validarRuta(structuredClone(RUTA_PRUEBA)))
      if (!E.articulos.length) {
        const ahora = isoLocal()
        E.articulos = vencimientosPrueba().map(a => ({ ...a, estado: 'activo', nota: '', alta: ahora, actualizado: ahora, historial: [], enviado: null }))
        guardar()
      }
    } catch (e) { $('inicio-error').textContent = e.message }
  })
  document.querySelector('.secciones').addEventListener('click', e => { const b = e.target.closest('.seccion'); if (b) { seccion = b.dataset.sec; pintar(); scrollTo(0, 0) } })
  $('btn-nuevo-venc').addEventListener('click', () => abrirVenc())
  $('venc-lista').addEventListener('click', e => { const b = e.target.closest('[data-art]'); if (b) abrirVenc(null, E.articulos.find(a => a.uid === b.dataset.art)) })
  $('form-venc').addEventListener('submit', guardarVenc)
  $('vc-vence').addEventListener('input', mostrarEtapa)
  $('form-ingreso').addEventListener('submit', entrar)
  $('btn-volver').addEventListener('click', () => {
    const demo = esDemo()
    const hay = E.registros.length + E.jornadas.length + E.freezers.length + E.auditorias.length + (demo ? 0 : E.articulos.length)
    if (hay && !confirm(`En el teléfono hay ${hay} registros guardados de ${E.ruta.repositor.nombre}. Si volvés al inicio se borran. ¿Seguro?`)) return
    E = nuevo(); guardar(); $('inicio-error').textContent = ''; arrancar()
    for (const c of [...miniaturas.keys()]) soltarMiniatura(c)
    fotosVaciar().catch(() => {})   // las fotos de los freezers también
  })
  $('form-novisita').addEventListener('submit', guardarNoVisita)
  $('jornada').addEventListener('click', e => { const b = e.target.closest('[data-jor]'); if (b) accionJornada(b.dataset.jor) })
  $('form-jornada').addEventListener('submit', guardarJornada)
  $('btn-enviar').addEventListener('click', enviar)
  $('f-rep').addEventListener('change', e => { filtroRep = e.target.value; pintar() })
  $('dias').addEventListener('click', e => { const b = e.target.closest('.dia'); if (b) { diaVista = +b.dataset.dia; pintar() } })
  $('lista').addEventListener('click', e => {
    const b = e.target.closest('[data-acc]'); if (!b) return
    const v = E.ruta.visitas.find(x => x.id === +b.dataset.id)
    const fecha = isoFecha(fechaDelDia(diaVista)), reg = registroDe(fecha, v)
    if (b.dataset.acc === 'entrada') marcarEntrada(v)
    else if (b.dataset.acc === 'novisita') abrirNoVisita(v)
    else if (b.dataset.acc === 'venc') abrirVenc(v.cliente)
    else if (b.dataset.acc === 'salida') marcarSalida(reg)
    else if (b.dataset.acc === 'deshacer') quitar(reg, `¿Cancelar la entrada en ${v.nombre}? Se borra la hora de entrada.`)
    else if (b.dataset.acc === 'corregir') quitar(reg, `¿Borrar lo que marcaste en ${v.nombre} para hacerlo de nuevo?`)
    else if (b.dataset.acc === 'fzfoto') pedirFoto(v, b.dataset.serie, b.dataset.campo)
  })
  $('lista').addEventListener('input', e => {
    const t = e.target.closest('[data-fzobs]'); if (!t) return
    const v = E.ruta.visitas.find(x => x.id === +t.dataset.id)
    if (v) cambiarObsFreezer(v, t.dataset.serie, t.value)
  })
  $('fz-camara').addEventListener('change', e => fotoElegida(e.target.files?.[0]))
  // Auditorías (rr-v14)
  $('au-camara').addEventListener('change', e => fotoAuditoriaElegida(e.target.files?.[0]))
  $('form-auditoria').addEventListener('submit', guardarAuditoriaNueva)
  $('au-buscar').addEventListener('input', pintarListaClientes)
  $('au-clientes').addEventListener('click', e => { const b = e.target.closest('[data-cli]'); if (b) elegirClienteAud(+b.dataset.cli) })
  $('auditoria').addEventListener('click', e => {
    const b = e.target.closest('[data-au]'); if (!b) return
    const a = auditoriaAbierta(), acc = b.dataset.au
    if (acc === 'nueva') return abrirAuditoria()
    if (!a) return
    if (acc === 'foto') pedirFotoAuditoria(a)
    else if (acc === 'delfoto') quitarFotoAuditoria(a, b.dataset.fid)
    else if (acc === 'til') tildarAuditoria(a, b.dataset.k, b.dataset.v)
    else if (acc === 'salida') salidaAuditoria(a)
    else if (acc === 'cancelar') cancelarAuditoria(a)
  })
  $('auditoria').addEventListener('input', e => {
    const t = e.target.closest('[data-auobs]'), a = auditoriaAbierta()
    if (t && a) cambiarObsAuditoria(a, t.value)
  })
  $('btn-menu').addEventListener('click', () => {
    const r = E.ruta, n = E.registros.length
    $('menu-info').textContent = `${r.repositor.nombre} · ${r.visitas.length} visitas en la ruta · ${n} registros, ${E.jornadas.length} jornadas y ${E.freezers.length} limpiezas de freezers${E.auditorias.length ? ` y ${E.auditorias.length} auditorías` : ''} en el teléfono${E.ultimo_envio ? ' · último envío ' + E.ultimo_envio.slice(0, 16).replace('T', ' ') : ''} · versión ${VERSION_APP}`
    $('d-menu').showModal()
  })
  // Guardar copia: no cuenta como envío (no marca nada ni borra fotos)
  $('btn-copia').addEventListener('click', async () => {
    let p
    try { p = await armarArchivo() } catch (e) { return avisar(`⚠️ No se pudo armar el archivo (${e?.name || 'error'}).`, 8000) }
    if (p.vacio) return avisar('No hay nada para guardar.')
    descargar(p.archivo); avisar('💾 Copia guardada en Descargas.' + avisoFaltan(p.faltan, p.faltanAud), p.faltan.length || p.faltanAud.length ? 12000 : 3500)
  })
  // Lo mismo que se hace solo al confirmar un envío (enviadosViejos); queda por si alguien quiere limpiar sin enviar
  $('btn-borrar-env').addEventListener('click', () => {
    // También las jornadas abiertas de días anteriores ya enviadas (si cambiaron después de enviarse, enviado es null y se quedan)
    const v = enviadosViejos()
    if (!v.registros.length && !v.jornadas.length && !v.freezers.length && !v.auditorias.length) return avisar('No hay registros enviados de días anteriores.')
    if (!confirm(`¿Borrar del teléfono ${v.registros.length} registros${v.jornadas.length ? `, ${v.jornadas.length} jornadas` : ''}${v.freezers.length ? `, ${v.freezers.length} limpiezas de freezers` : ''}${v.auditorias.length ? `, ${v.auditorias.length} auditorías` : ''} ya enviados? Hacelo solo si la oficina te confirmó que los recibió.`)) return
    const claves = quitarViejos(v); guardar(); $('d-menu').close(); pintar(); avisar('🗑️ Borrados.')
    for (const c of claves) soltarMiniatura(c)
    fotosBorrar(claves).catch(() => {})
  })
  $('btn-salir').addEventListener('click', () => { E.sesion = null; guardar(); $('d-menu').close(); arrancar() })
  for (const b of document.querySelectorAll('[data-cerrar]')) b.addEventListener('click', () => b.closest('dialog').close())

  // ---------- Sin internet ----------
  // Cuando se instala una versión nueva, la app se recarga sola (una vez) para usarla
  if ('serviceWorker' in navigator) {
    const habia = !!navigator.serviceWorker.controller
    let recargada = false
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (habia && !recargada) { recargada = true; location.reload() } })
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => reg.update()).catch(() => {})
  }
  navigator.storage?.persist?.().catch(() => {})

  arrancar()
  programarPaquete(0)
  // Al volver a la app (pudo pasar mucho rato con los temporizadores frenados) se rearma el archivo
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') programarPaquete(0) })
  if ('indexedDB' in window && !estadoDanado) limpiarFotosHuerfanas().catch(() => {})
})()
