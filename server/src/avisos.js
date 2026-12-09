import nodemailer from 'nodemailer'
import { db } from './db.js'
import { ESTADOS, tipoDe } from './catalogo.js'
import { armarMensaje, urlTramite } from './mail-plantilla.js'
import { listaDeDestinatarios } from './destinatarios.js'
import { entorno } from './ajustes.js'

// Dos avisos por mail:
//
// 1. Media hora antes de una transferencia: el dia y la hora se preguntan al
//    imprimir el Anexo 08 D (la DDJJ lleva esa fecha). Se manda una vez por
//    turno: queda anotado en el tramite que turno se aviso, y si se cambia el
//    dia o la hora se vuelve a avisar. Si el servidor estuvo apagado y el
//    turno ya paso, no se manda.
//
// 2. Recordatorio de un tramite que sigue abierto: a la semana sin ningun
//    movimiento (ni cambio de estado, ni nota, ni edicion), un mail por
//    tramite, y otro cada semana mientras siga quieto. El mail no cuenta como
//    movimiento: solo se anota en tramites.recordado_en, no en el seguimiento.
//
// SMTP con los mismos nombres de variables que Informar CPE, asi los valores
// se copian tal cual. Sin SMTP_HABILITADO=true no se manda nada (y la app lo
// dice en el formulario).

const MINUTOS_ANTES = 30
const CADA_MS = 60_000
const DIA_MS = 24 * 60 * 60_000
// Entre las 8 y las 20 de Argentina: ni de madrugada, ni se pierde el aviso
// si el servidor estuvo apagado a las 8.
const DESDE_HORA = 8
const HASTA_HORA = 20

export const diasRecordatorio = (env = entorno()) => Math.max(1, Number(env.RECORDATORIO_DIAS) || 7)

// Avisos de placas: cuando se repone una placa, el Registro entrega placas
// PROVISORIAS, que vencen. A los PLACAS_AVISO_DIAS de presentado el tramite
// hay que ir a retirar las definitivas o renovar las provisorias, y para eso
// hay que presentarse con la cedula de identificacion y las provisorias.
//
// Va a su propia lista (PLACAS_AVISO_PARA), que no es la de los otros
// avisos: lo tiene que ver quien maneja la unidad, no solo quien gestiona.
// Los dos se configuran en Usuarios → Avisos por mail (ajustes.js).
export const diasPlacas = (env = entorno()) => Math.max(1, Number(env.PLACAS_AVISO_DIAS) || 60)
export function destinatariosPlacas(env = entorno()) {
  const propios = listaDeDestinatarios(env.PLACAS_AVISO_PARA)
  return propios.length ? propios.map((d) => d.mail) : configMail(env).para
}

// Argentina es UTC-3 todo el año: asi no depende de la zona del contenedor.
export const horaArgentina = (d = new Date()) => (d.getUTCHours() + 21) % 24

// "2026-11-05 13:00:00" de SQLite es UTC.
export function fechaSqlite(v) {
  if (!v) return null
  const s = String(v)
  const d = new Date(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s) ? `${s.replace(' ', 'T')}Z` : s)
  return Number.isNaN(d.getTime()) ? null : d
}

export function configMail(env = entorno()) {
  return {
    habilitado: /^(1|true|si|sí|yes)$/i.test(env.SMTP_HABILITADO || ''),
    // El relay interno de la intranet, que es quien habla con Office 365.
    servidor: (env.SMTP_SERVER || 'notificador').trim(),
    puerto: Number(env.SMTP_PORT || 25),
    usuario: (env.SMTP_USER || '').trim(),
    clave: env.SMTP_PASS || '',
    desde: (env.SMTP_FROM || env.SMTP_USER || '').trim(),
    para: listaDeDestinatarios(env.AVISO_TRANSFERENCIA_PARA || 'jreale@rivara.com.ar').map((d) => d.mail),
  }
}

// Lo que muestra la app: si hay aviso y a quien va. Nada de credenciales.
export function estadoAvisos() {
  const c = configMail()
  return {
    habilitado: c.habilitado && Boolean(c.desde),
    para: c.para,
    // Contra que servidor se manda: cuando algo falla, es el primer dato que
    // hace falta (y no es un secreto, a diferencia de la clave).
    servidor: `${c.servidor}:${c.puerto}`,
    desde: c.desde,
    conUsuario: Boolean(c.usuario),
    minutosAntes: MINUTOS_ANTES,
    diasRecordatorio: diasRecordatorio(),
    placas: { dias: diasPlacas(), para: destinatariosPlacas() },
  }
}

// "2026-11-05" + "10:30" en hora argentina (UTC-3, sin horario de verano),
// sin depender de la zona horaria del contenedor.
export const instanteDe = (fecha, hora) =>
  /^\d{4}-\d{2}-\d{2}$/.test(fecha || '') && /^\d{2}:\d{2}$/.test(hora || '') ? new Date(`${fecha}T${hora}:00-03:00`) : null

/** Tramites cuyo aviso de turno toca ahora: entre 30 minutos antes y la hora. */
export function avisosPendientes(filas, ahora = new Date()) {
  return filas.filter((t) => {
    const turno = instanteDe(t.turno_fecha, t.turno_hora)
    if (!turno || t.turno_avisado === `${t.turno_fecha} ${t.turno_hora}`) return false
    const falta = turno - ahora
    return falta > 0 && falta <= MINUTOS_ANTES * 60_000
  })
}

/**
 * Tramites abiertos que hace una semana (o mas) no se mueven y a los que
 * toca recordar: nunca se recordo, o se recordo hace otra semana, o hubo un
 * movimiento despues del ultimo recordatorio.
 * @param filas  tramites con ultimo_movimiento (MAX de sus eventos) y recordado_en
 */
export function recordatoriosPendientes(filas, ahora = new Date(), dias = diasRecordatorio()) {
  const plazo = dias * DIA_MS
  return filas.filter((t) => {
    const movimiento = fechaSqlite(t.ultimo_movimiento || t.creado_en)
    if (!movimiento || ahora - movimiento < plazo) return false
    const recordado = fechaSqlite(t.recordado_en)
    // Un movimiento posterior al ultimo recordatorio reinicia la cuenta.
    if (recordado && recordado > movimiento && ahora - recordado < plazo) return false
    return true
  })
}

/**
 * Reposiciones de placas presentadas hace PLACAS_AVISO_DIAS o mas, a las que
 * toca avisar: nunca se aviso, o se aviso hace otros tantos dias (las
 * provisorias se renuevan cada tanto, asi que el aviso se repite mientras el
 * tramite siga abierto).
 */
export function avisosDePlacas(filas, ahora = new Date(), dias = diasPlacas()) {
  const plazo = dias * DIA_MS
  return filas.filter((t) => {
    if (t.tipo !== 'REPOSICION_PLACAS') return false
    const presentado = fechaSqlite(t.presentado_en)
    if (!presentado || ahora - presentado < plazo) return false
    const avisado = fechaSqlite(t.placas_avisado_en)
    return !avisado || ahora - avisado >= plazo
  })
}

export function armarAvisoPlacas(t, ahora = new Date(), dias = diasPlacas()) {
  const presentado = fechaSqlite(t.presentado_en)
  const pasaron = Math.floor((ahora - presentado) / DIA_MS)
  const unidad = [t.marca, t.modelo].filter(Boolean).join(' ')
  return armarMensaje({
    asunto: `Placas provisorias de ${t.dominio}: hay que renovarlas`,
    titulo: `Placas provisorias de ${t.dominio}`,
    aviso: true,
    intro: `Hace ${pasaron} días que se presentó la reposición de placas de ${t.dominio}. Hay que retirar las placas definitivas o renovar las provisorias.`,
    datos: [
      ['Dominio', t.dominio],
      ['Unidad', unidad],
      ['Presentado', presentado.toISOString().slice(0, 10).split('-').reverse().join('/')],
      ['Nº del Registro', t.nro_registro],
      ['Lo gestiona', t.gestor],
    ],
    boton: { texto: `Abrir el trámite #${t.id}`, url: urlTramite(t.id) },
    nota: `Hay que presentarse en el Registro con la cédula de identificación y las placas provisorias. Si no se resuelve, este aviso se repite cada ${dias} días.`,
  })
}

const nombre = (p) => (!p ? '' : p.tipo === 'JURIDICA' ? p.razonSocial : [p.apellido, p.nombres].filter(Boolean).join(', '))

const nombreEstado = (c) => ESTADOS.find((e) => e.clave === c)?.nombre || c
const enDias = (n) => (n === 1 ? '1 día' : `${n} días`)

export function armarRecordatorio(t, ahora = new Date()) {
  const movimiento = fechaSqlite(t.ultimo_movimiento || t.creado_en)
  const dias = Math.floor((ahora - movimiento) / DIA_MS)
  const tipo = tipoDe(t.tipo)?.nombre || t.tipo
  const estado = t.gestor_id ? nombreEstado(t.estado) : `${nombreEstado(t.estado)}, sin tomar`
  return armarMensaje({
    asunto: `Pendiente hace ${enDias(dias)}: ${tipo} de ${t.dominio}`,
    titulo: `${tipo} de ${t.dominio}`,
    intro: `El trámite #${t.id} sigue abierto y hace ${enDias(dias)} que no se mueve.`,
    datos: [
      ['Dominio', t.dominio],
      ['Trámite', tipo],
      ['Estado', estado],
      // Si el Registro lo observo, el motivo es lo que hay que resolver.
      ['Qué observó el Registro', t.estado === 'OBSERVADO' ? t.observado_motivo : ''],
      ['Nº del Registro', t.nro_registro],
      ['Lo pidió', t.solicitante],
      ['Lo gestiona', t.gestor],
    ],
    // El atajo: abre este trámite, no la bandeja.
    boton: { texto: `Abrir el trámite #${t.id}`, url: urlTramite(t.id) },
    nota: 'Este aviso se repite cada semana mientras el trámite siga sin movimiento.',
  })
}

export function armarMail(t) {
  const tr = t.transferencia ? JSON.parse(t.transferencia) : null
  const vendedor = nombre(t.vendedor ? JSON.parse(t.vendedor) : null)
  const comprador = nombre(t.comprador ? JSON.parse(t.comprador) : null)
  const fecha = t.turno_fecha.split('-').reverse().join('/')
  const tipo = tipoDe(t.tipo)?.nombre || t.tipo
  return armarMensaje({
    asunto: `${tipo} ${t.dominio} a las ${t.turno_hora}`,
    titulo: `${tipo} de ${t.dominio}`,
    intro: `A las ${t.turno_hora} (${fecha}) es el turno de ${tipo.toLowerCase()} de ${t.dominio}.`,
    datos: [
      ['Dominio', t.dominio],
      ['Trámite', tipo],
      ['Vendedor', vendedor],
      ['Comprador', comprador],
      ['Registro', tr?.anexo?.registro],
      ['Solicitud 08 D', tr?.solicitud08d],
      ['Nº del Registro', t.nro_registro],
    ],
    boton: { texto: `Abrir el trámite #${t.id}`, url: urlTramite(t.id) },
  })
}

let transporte = null
/**
 * Como se conecta al servidor de correo.
 *
 * Hoy se manda al relay interno de la intranet (SMTP_SERVER=notificador,
 * puerto 25), que es el que habla con Office 365: la credencial vive ahi y
 * no en el .env de cada app.
 *
 * Sin SMTP_USER no se manda "auth" (ni siquiera vacio): el relay no pide
 * usuario, y mandarle credenciales en blanco lo haria fallar.
 *
 * El relay tampoco pide TLS. Si igual ofreciera STARTTLS, seria con un
 * certificado propio que no valida contra ninguna autoridad: como no se le
 * manda ninguna credencial y la conexion no sale de la red interna de
 * Docker, no se verifica el certificado. Cuando SI hay usuario y clave
 * (Office 365 directo), se verifica como siempre.
 */
export function opcionesTransporte(c) {
  const conAuth = Boolean(c.usuario)
  return {
    host: c.servidor,
    port: c.puerto,
    secure: c.puerto === 465,
    ...(conAuth ? { auth: { user: c.usuario, pass: c.clave } } : {}),
    ...(conAuth || c.puerto === 465 ? {} : { tls: { rejectUnauthorized: false } }),
    // Sin estos limites, un servidor mal configurado deja el envio colgado
    // dos minutos: quien aprieta "Probar aviso por mail" no ve ni el error.
    // El relay esta en la misma red de Docker y contesta al instante.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
  }
}

function transportador(c) {
  // Se rearma si cambio la configuracion (otro servidor, otro puerto).
  const huella = JSON.stringify([c.servidor, c.puerto, c.usuario])
  if (!transporte || transporte.rivaraHuella !== huella) {
    transporte = nodemailer.createTransport(opcionesTransporte(c))
    transporte.rivaraHuella = huella
  }
  return transporte
}

/**
 * @param m  { asunto, texto, html } y, opcionalmente:
 *   para / cc      a quien va (por defecto, AVISO_TRANSFERENCIA_PARA)
 *   responderA     para que la respuesta no vuelva al buzon del relay
 *   adjuntos       archivos: [{ filename, content }]
 */
export async function enviarMail(m, c = configMail()) {
  const para = m.para?.length ? m.para : c.para
  if (!para.length) throw new Error('no hay a quién mandarlo')
  await transportador(c).sendMail({
    from: c.desde,
    to: para.join(', '),
    ...(m.cc?.length ? { cc: m.cc.join(', ') } : {}),
    ...(m.responderA ? { replyTo: m.responderA } : {}),
    // [{ filename, content }] para mandar la documentacion de un tramite.
    ...(m.adjuntos?.length ? { attachments: m.adjuntos } : {}),
    subject: m.asunto,
    text: m.texto,
    html: m.html,
  })
}

const SELECT_PENDIENTES = `
  SELECT t.*,
         s.nombre AS solicitante_nombre, s.email AS solicitante_email,
         g.nombre AS gestor_nombre, g.email AS gestor_email,
         (SELECT MAX(e.creado_en) FROM tramite_eventos e WHERE e.tramite_id = t.id) AS ultimo_movimiento,
         v.marca, v.modelo
    FROM tramites t
    LEFT JOIN usuarios s ON s.id = t.solicitante_id
    LEFT JOIN usuarios g ON g.id = t.gestor_id
    LEFT JOIN vehiculos v ON v.dominio = t.dominio
   WHERE t.estado <> 'TERMINADO'
`

// Los recordatorios no corren cada minuto como el aviso del turno: nada
// cambia tan rapido, y si el SMTP esta caido no se reintenta sin parar.
const CADA_RECORDATORIOS_MS = 15 * 60_000
let ultimaRevision = 0

async function revisarRecordatorios(c, ahora = new Date()) {
  if (ahora - ultimaRevision < CADA_RECORDATORIOS_MS) return
  ultimaRevision = ahora.getTime()
  const hora = horaArgentina(ahora)
  if (hora < DESDE_HORA || hora >= HASTA_HORA) return
  const filas = db.prepare(SELECT_PENDIENTES).all().map((t) => ({
    ...t,
    solicitante: t.solicitante_nombre || t.solicitante_email || '',
    gestor: t.gestor_nombre || t.gestor_email || '',
  }))
  for (const t of avisosDePlacas(filas, ahora)) {
    try {
      await enviarMail({ ...armarAvisoPlacas(t, ahora), para: destinatariosPlacas() }, c)
      db.prepare("UPDATE tramites SET placas_avisado_en = datetime('now') WHERE id = ?").run(t.id)
      console.log(`Aviso de placas provisorias enviado: trámite #${t.id} (${t.dominio})`)
    } catch (e) {
      console.warn(`No se pudo mandar el aviso de placas del trámite #${t.id}: ${e.message}`)
    }
  }

  for (const t of recordatoriosPendientes(filas, ahora)) {
    try {
      await enviarMail(armarRecordatorio(t, ahora), c)
      // Solo la marca del recordatorio: no toca actualizado_en ni el
      // seguimiento, para no reiniciar la cuenta de "sin movimiento".
      db.prepare("UPDATE tramites SET recordado_en = datetime('now') WHERE id = ?").run(t.id)
      console.log(`Recordatorio enviado: trámite #${t.id} (${t.dominio})`)
    } catch (e) {
      // Se reintenta en la vuelta siguiente.
      console.warn(`No se pudo mandar el recordatorio del trámite #${t.id}: ${e.message}`)
    }
  }
}

async function revisar() {
  const c = configMail()
  if (!c.habilitado || !c.desde || !c.para.length) return
  await revisarRecordatorios(c)
  const filas = db.prepare("SELECT * FROM tramites WHERE estado <> 'TERMINADO' AND turno_fecha <> ''").all()
  for (const t of avisosPendientes(filas)) {
    try {
      await enviarMail(armarMail(t), c)
      // Se anota que turno se aviso, para no repetirlo. Si despues cambian el
      // dia o la hora, vuelve a avisar.
      db.prepare('UPDATE tramites SET turno_avisado = ? WHERE id = ?').run(`${t.turno_fecha} ${t.turno_hora}`, t.id)
      console.log(`Aviso de turno enviado: ${t.dominio} ${t.turno_fecha} ${t.turno_hora}`)
    } catch (e) {
      // Se reintenta en la vuelta siguiente, mientras no pase el turno.
      console.warn(`No se pudo mandar el aviso de ${t.dominio}: ${e.message}`)
    }
  }
}

export function iniciarAvisos() {
  const c = configMail()
  if (!c.habilitado) {
    console.log('Avisos por mail apagados (SMTP_HABILITADO no está en true).')
    return
  }
  let corriendo = false
  const vuelta = async () => {
    if (corriendo) return
    corriendo = true
    try { await revisar() } finally { corriendo = false }
  }
  setInterval(vuelta, CADA_MS).unref()
  vuelta()
}
