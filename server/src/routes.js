import express, { Router } from 'express'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { db } from './db.js'
import {
  COOKIE_LOCAL, cookieOptions, esGestor, firmarTokenLocal, hashPassword,
  requireAdmin, requireAuth, requireGestor, sesionOpcional, usuarioPublico, verificarPassword,
} from './auth.js'
import {
  CAMPOS_REGISTRALES, CARACTER_BIEN, CATEGORIAS, ESTADOS, ESTADOS_CIVILES, MARCAS, MARCAS_MOTOR, MOTIVOS, PROVINCIAS,
  TIPOS, TIPOS_REGISTRALES, USOS, claves, tipoDe,
} from './catalogo.js'
import { dominioValido, normalizarDominio } from './dominio.js'
import { DOCUMENTOS_DDJJ, generarDDJJ } from './ddjj.js'
import { generarAnexo08D } from './anexo08d.js'
import { extraerTexto, extraerTextosTarjeta, interpretar } from './documentos.js'
import { interpretarDni, partirDomicilio } from './dni.js'
import { CONTACTO_DNRPA, datosDnrpa } from './dnrpa.js'
import { armarZip } from './zip.js'
import { obtenerNormativa } from './normativa.js'
import { armarMensaje } from './mail-plantilla.js'
import { CAMPOS_VENTA, armarAvisoVenta } from './venta.js'
import { destinatariosSugeridos, filtrarPermitidos, listaDeDestinatarios } from './destinatarios.js'
import { AJUSTES, ajusteDe, guardarAjustes, leerAjustes } from './ajustes.js'
import { armarMailDocumentacion, revisarPeso } from './documentacion.js'
import { nombrarAdjunto, revisarGuardado } from './nombre-archivo.js'
import { CLASES } from './clasificar.js'
import { datosCatCompletos, interpretarCat, limpiarDatosCat } from './cat.js'
import { ErrorTitulo, descargarTitulo } from './titulo.js'
import { enviarMail, estadoAvisos } from './avisos.js'
import { CAMPOS_PLANILLA, estadoSincronizacion, sincronizar } from './sincronizar.js'

export const api = Router()

const texto = (v, max = 500) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const textoLargo = (v, max = 4000) => String(v ?? '').trim().slice(0, max)

api.get('/health', (_req, res) => {
  try {
    db.prepare('SELECT 1').get()
    res.json({ ok: true })
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message })
  }
})

/* ----------------------------- sesion ----------------------------- */

api.get('/auth/me', sesionOpcional, (req, res) => {
  if (!req.usuario) return res.status(401).json({ error: 'No autenticado' })
  db.prepare("UPDATE usuarios SET ultimo_ingreso = datetime('now') WHERE id = ?").run(req.usuario.id)
  res.json({ usuario: usuarioPublico(req.usuario, req.via) })
})

// Login de respaldo. Solo sirve si el usuario ya definio su contrasena desde
// adentro de la app, si un administrador le puso una, o si es el usuario de
// emergencia del .env.
api.post('/auth/login', (req, res) => {
  const email = String(req.body?.email || '').trim()
  const password = String(req.body?.password || '')
  if (!email || !password) return res.status(400).json({ error: 'Ingresá el usuario y la contraseña' })

  const usuario = db.prepare('SELECT * FROM usuarios WHERE email = ?').get(email)
  if (!usuario || !usuario.activo || !verificarPassword(password, usuario.password)) {
    // Un solo mensaje para los tres casos: decir cual fallo le confirma a
    // quien prueba si el usuario existe.
    return res.status(401).json({ error: 'Usuario o contraseña incorrectos' })
  }

  res.cookie(COOKIE_LOCAL, firmarTokenLocal(usuario), cookieOptions(Boolean(req.body?.recordar)))
  res.json({ usuario: usuarioPublico(usuario, 'local') })
})

// Solo borra la cookie propia. La del portal se cierra desde el portal: si la
// borraramos aca, salir de esta app cerraria tambien todas las demas.
api.post('/auth/logout', (_req, res) => {
  res.clearCookie(COOKIE_LOCAL, { ...cookieOptions(false), maxAge: undefined })
  res.json({ ok: true })
})

api.post('/auth/password', requireAuth, (req, res) => {
  const nueva = String(req.body?.nueva || '')
  if (nueva.length < 8) return res.status(400).json({ error: 'La contraseña tiene que tener al menos 8 caracteres' })
  // Si ya tenia una, hay que saberla: una sesion robada no alcanza para
  // quedarse con la cuenta.
  if (req.usuario.password && !verificarPassword(String(req.body?.actual || ''), req.usuario.password)) {
    return res.status(400).json({ error: 'La contraseña actual no coincide' })
  }
  db.prepare('UPDATE usuarios SET password = ? WHERE id = ?').run(hashPassword(nueva), req.usuario.id)
  res.json({ ok: true })
})

/* --------------- bot del DNRPA: datos por enlace de un uso --------------- */

// El bot corre en la PC y no tiene la sesion del navegador: la app le pasa un
// enlace con una clave al azar que sirve UNA vez y vence a los 10 minutos.
// Las claves viven en memoria (un reinicio las anula, y se pide otra).
const ENLACE_MINUTOS = 10
const enlacesBot = new Map() // clave -> { id, vence }
const limpiarEnlaces = () => { for (const [k, e] of enlacesBot) if (e.vence < Date.now()) enlacesBot.delete(k) }

api.get('/dnrpa/datos/:clave', (req, res) => {
  limpiarEnlaces()
  const e = enlacesBot.get(req.params.clave)
  if (!e) return res.status(404).json({ error: 'El enlace venció o ya se usó: volvé a tocar «Abrir el bot» en el trámite.' })
  enlacesBot.delete(req.params.clave)
  const t = leerTramite(e.id)
  if (!t) return res.status(404).json({ error: 'El trámite ya no existe' })
  res.set('Cache-Control', 'no-store')
  res.json(datosDnrpa(t))
})

/* ------------------- de aca para abajo, con sesion ------------------- */

api.use(requireAuth)

// Lista base + lo que ya se cargo en la flota, sin repetir (sin distinguir
// mayusculas ni tildes) y en orden alfabetico salvo la base, que va primero.
function lista(base, ...columnas) {
  const vistos = new Set()
  const clave = (v) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
  const salida = []
  const agregar = (v) => {
    const t = String(v || '').trim()
    if (!t || vistos.has(clave(t))) return
    vistos.add(clave(t))
    salida.push(t)
  }
  base.forEach(agregar)
  const extra = columnas.flatMap((c) =>
    db.prepare(`SELECT DISTINCT ${c} AS v FROM vehiculos WHERE ${c} <> ''`).all().map((r) => r.v))
  extra.sort((a, b) => a.localeCompare(b, 'es')).forEach(agregar)
  return salida
}

api.get('/catalogo', (_req, res) => {
  res.json({
    listas: {
      marcas: lista(MARCAS, 'marca_chasis'),
      marcasMotor: lista(MARCAS_MOTOR, 'marca_motor', 'marca_chasis'),
      usos: lista(USOS, 'uso'),
      tiposRegistrales: lista(TIPOS_REGISTRALES, 'tipo_registral'),
      marcasPlanilla: lista([], 'marca'),
      titulares: lista([], 'titular'),
      localidades: lista([], 'localidad'),
      sectores: lista([], 'sector'),
      estadosFlota: lista([], 'estado'),
      estadosCiviles: ESTADOS_CIVILES,
      caracterBien: CARACTER_BIEN,
      provincias: PROVINCIAS,
    },
    tipos: TIPOS, motivos: MOTIVOS, estados: ESTADOS, categorias: CATEGORIAS,
    camposRegistrales: CAMPOS_REGISTRALES, documentosDdjj: DOCUMENTOS_DDJJ,
    // Contacto que el bot carga en la Transferencia Digital, siempre el mismo.
    dnrpa: { email: CONTACTO_DNRPA.email(), telefono: CONTACTO_DNRPA.telefono() },
    // Aviso por mail antes de una transferencia: si esta configurado y a quien va.
    avisos: estadoAvisos(),
    // A quienes propone el aviso de venta de una transferencia.
    ventaAviso: destinatariosSugeridos(),
    ddjj: {
      lugar: process.env.DDJJ_LUGAR || 'Buenos Aires',
      seccional: process.env.DDJJ_SECCIONAL || '',
      // A quien va dirigido el Anexo 08 D ("Al Sr. Encargado del Registro
      // Automotor: ...").
      registro: process.env.DDJJ_REGISTRO || (process.env.DDJJ_SECCIONAL ? `Registro Seccional Nº ${process.env.DDJJ_SECCIONAL}` : ''),
    },
  })
})

/* ---------------------------- vehiculos ---------------------------- */

const faltantes = (v) => CAMPOS_REGISTRALES.filter((c) => !String(v[c.clave] || '').trim()).map((c) => c.clave)

// Un vehiculo con lo que depende de sus tramites (si tiene transferencia,
// cuantos estan abiertos): asi "vendido" sale igual en la lista y en la ficha.
const SELECT_VEHICULO = `
  SELECT v.*,
         (SELECT COUNT(*) FROM tramites t WHERE t.dominio = v.dominio AND t.estado <> 'TERMINADO') AS abiertos,
         (SELECT COUNT(*) FROM tramites t WHERE t.dominio = v.dominio AND t.tipo = 'TRANSFERENCIA') AS transferencias
    FROM vehiculos v
`
const leerVehiculo = (id) => {
  const v = db.prepare(`${SELECT_VEHICULO} WHERE v.id = ?`).get(id)
  return v ? { ...vehiculoPublico(v), tramitesAbiertos: v.abiertos } : null
}

const vehiculoPublico = (v) => ({
  id: v.id,
  dominio: v.dominio,
  categoria: v.categoria,
  unidad: v.unidad,
  rol: v.rol,
  marca: v.marca,
  modelo: v.modelo,
  configuracion: v.configuracion,
  anio: v.anio,
  chofer: v.chofer,
  estado: v.estado,
  titular: v.titular,
  localidad: v.localidad,
  sector: v.sector,
  tipoRegistral: v.tipo_registral,
  modeloRegistral: v.modelo_registral,
  marcaChasis: v.marca_chasis,
  nroChasis: v.nro_chasis,
  marcaMotor: v.marca_motor,
  nroMotor: v.nro_motor,
  uso: v.uso,
  nroTitulo: v.nro_titulo,
  nroCedula: v.nro_cedula,
  observaciones: v.observaciones,
  // Vendido: marcado a mano, o porque tiene una transferencia. En el listado
  // de la flota alcanza con `vendido`; los otros dos son para la ficha.
  vendido: Boolean(v.vendido) || Number(v.transferencias || 0) > 0,
  vendidoManual: Boolean(v.vendido),
  vendidoEn: v.vendido_en || '',
  transferencias: Number(v.transferencias || 0),
  fuente: v.fuente,
  origen: v.origen,
  enPlanilla: Boolean(v.en_planilla),
  manuales: JSON.parse(v.manuales || '[]'),
  faltan: faltantes(v),
  sincronizadoEn: v.sincronizado_en,
  actualizadoEn: v.actualizado_en,
})

api.get('/vehiculos', (_req, res) => {
  const filas = db.prepare(`
    ${SELECT_VEHICULO} ORDER BY v.categoria, CAST(v.unidad AS INTEGER), v.unidad, v.dominio
  `).all()
  res.json({
    vehiculos: filas.map((v) => ({ ...vehiculoPublico(v), tramitesAbiertos: v.abiertos })),
    sincronizacion: estadoSincronizacion(),
  })
})

// Los nombres de la API (camelCase) contra las columnas. Los de planilla los
// puede pisar la sincronizacion salvo que se corrijan a mano; los registrales
// solo se cargan desde aca.
const CAMPOS_VEHICULO = {
  categoria: 'categoria', unidad: 'unidad', rol: 'rol', marca: 'marca', modelo: 'modelo',
  configuracion: 'configuracion', anio: 'anio', chofer: 'chofer', estado: 'estado',
  titular: 'titular', localidad: 'localidad', sector: 'sector',
  tipoRegistral: 'tipo_registral', modeloRegistral: 'modelo_registral',
  marcaChasis: 'marca_chasis', nroChasis: 'nro_chasis', marcaMotor: 'marca_motor',
  nroMotor: 'nro_motor', uso: 'uso', nroTitulo: 'nro_titulo', nroCedula: 'nro_cedula', observaciones: 'observaciones',
}

function limpiarCampoVehiculo(columna, valor) {
  if (columna === 'anio') {
    if (valor === '' || valor == null) return null
    const n = Number(valor)
    if (!Number.isInteger(n) || n < 1950 || n > new Date().getFullYear() + 1) throw new Error('El año no es válido')
    return n
  }
  if (columna === 'categoria') {
    if (!claves(CATEGORIAS).includes(valor)) throw new Error('Categoría desconocida')
    return valor
  }
  if (columna === 'observaciones') return textoLargo(valor, 2000)
  // Chasis y motor se guardan en mayusculas y sin espacios dobles: asi se
  // escriben en el titulo y asi hay que copiarlos en un formulario.
  if (['nro_chasis', 'nro_motor', 'nro_titulo', 'nro_cedula'].includes(columna)) return texto(valor, 60).toUpperCase()
  return texto(valor, 200)
}

api.post('/vehiculos', requireGestor, (req, res) => {
  const dominio = normalizarDominio(req.body?.dominio)
  if (!dominioValido(dominio)) return res.status(400).json({ error: 'El dominio no tiene un formato válido (AA123BB o ABC123)' })
  if (db.prepare('SELECT 1 FROM vehiculos WHERE dominio = ?').get(dominio)) {
    return res.status(409).json({ error: `${dominio} ya está en la flota` })
  }
  const datos = { categoria: 'OTRO' }
  try {
    for (const [campo, columna] of Object.entries(CAMPOS_VEHICULO)) {
      if (req.body?.[campo] !== undefined) datos[columna] = limpiarCampoVehiculo(columna, req.body[campo])
    }
  } catch (e) {
    return res.status(400).json({ error: e.message })
  }
  const cols = ['dominio', ...Object.keys(datos)]
  const info = db.prepare(`INSERT INTO vehiculos (${cols.join(', ')}) VALUES (${cols.map((c) => '@' + c).join(', ')})`)
    .run({ dominio, ...datos })
  res.status(201).json({ vehiculo: leerVehiculo(info.lastInsertRowid) })
})

api.patch('/vehiculos/:id', requireGestor, (req, res) => {
  const previo = db.prepare('SELECT * FROM vehiculos WHERE id = ?').get(req.params.id)
  if (!previo) return res.status(404).json({ error: 'No existe ese vehículo' })

  const cambios = {}
  try {
    for (const [campo, columna] of Object.entries(CAMPOS_VEHICULO)) {
      if (req.body?.[campo] === undefined) continue
      const valor = limpiarCampoVehiculo(columna, req.body[campo])
      if (String(previo[columna] ?? '') !== String(valor ?? '')) cambios[columna] = valor
    }
  } catch (e) {
    return res.status(400).json({ error: e.message })
  }

  // Un dato de planilla corregido a mano queda anotado para que la proxima
  // sincronizacion no lo vuelva al valor de la planilla. "liberar" lo
  // devuelve a la planilla.
  const manuales = new Set(JSON.parse(previo.manuales || '[]'))
  for (const col of Object.keys(cambios)) if (CAMPOS_PLANILLA.includes(col)) manuales.add(col)
  const liberar = Array.isArray(req.body?.liberar) ? req.body.liberar : []
  for (const campo of liberar) manuales.delete(CAMPOS_VEHICULO[campo] || campo)

  // Vendido: no es un dato de planilla, se marca a mano. Queda la fecha en
  // que se marcó, que es lo que se muestra en la ficha.
  if (req.body?.vendido !== undefined) {
    const vendido = req.body.vendido ? 1 : 0
    if (vendido !== (previo.vendido ? 1 : 0)) {
      cambios.vendido = vendido
      cambios.vendido_en = vendido ? new Date().toISOString().slice(0, 10) : ''
    }
  }

  const sets = Object.keys(cambios).map((c) => `${c} = @${c}`)
  db.prepare(`UPDATE vehiculos SET ${[...sets, 'manuales = @manuales', "actualizado_en = datetime('now')"].join(', ')} WHERE id = @id`)
    .run({ ...cambios, manuales: JSON.stringify([...manuales]), id: previo.id })
  res.json({ vehiculo: leerVehiculo(previo.id) })
})

// Lee una cedula o un titulo (PDF o foto) y devuelve lo que entendio, junto
// con el vehiculo de la flota que corresponde al dominio. NO guarda nada: la
// pantalla muestra lo leido al lado de lo que ya hay y la persona elige que
// usar (despues va por PATCH /vehiculos/:id como cualquier edicion). El
// archivo tampoco se guarda: tiene datos personales del titular.
const formatoArchivo = (b) => {
  if (b.length < 12) return null
  if (b.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf'
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpg'
  if (b.subarray(0, 4).toString('hex') === '89504e47') return 'png'
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp'
  if (b.subarray(4, 8).toString('latin1') === 'ftyp') return 'heic'
  if (['II*\u0000', 'MM\u0000*'].includes(b.subarray(0, 4).toString('latin1'))) return 'tif'
  return null
}

api.post('/documentos/leer', requireGestor, express.raw({ type: () => true, limit: '15mb' }), async (req, res) => {
  const buffer = req.body
  if (!Buffer.isBuffer(buffer) || !buffer.length) return res.status(400).json({ error: 'No llegó ningún archivo' })
  const formato = formatoArchivo(buffer)
  if (!formato) return res.status(400).json({ error: 'El archivo tiene que ser un PDF o una foto (JPG, PNG, WEBP)' })

  try {
    const { texto, metodo } = await extraerTexto(buffer)
    const lectura = interpretar(texto)
    const v = lectura.dominio ? db.prepare('SELECT * FROM vehiculos WHERE dominio = ?').get(lectura.dominio) : null
    res.json({ ...lectura, metodo, formato, vehiculo: v ? vehiculoPublico(v) : null })
  } catch (e) {
    res.status(500).json({ error: `No se pudo leer el documento: ${e.message}` })
  }
})

// DNI del comprador (transferencias y denuncias de venta). Lo puede usar
// cualquiera que cargue tramites, no solo quien gestiona: quien vende suele
// ser quien tiene la foto. Tampoco guarda nada: devuelve lo leido para
// revisarlo, y se guarda con PATCH /tramites/:id.
api.post('/documentos/dni', express.raw({ type: () => true, limit: '15mb' }), async (req, res) => {
  const buffer = req.body
  if (!Buffer.isBuffer(buffer) || !buffer.length) return res.status(400).json({ error: 'No llegó ningún archivo' })
  if (!formatoArchivo(buffer)) return res.status(400).json({ error: 'El archivo tiene que ser un PDF o una foto (JPG, PNG, WEBP)' })
  try {
    const { textos, metodo } = await extraerTextosTarjeta(buffer)
    res.json({ ...interpretarDni(textos), metodo })
  } catch (e) {
    res.status(500).json({ error: `No se pudo leer el DNI: ${e.message}` })
  }
})

// Sin "forzar" respeta el minimo entre lecturas: es lo que llama la app al
// abrirse. Con "forzar" lee ya, aunque el archivo no haya cambiado.
api.post('/sincronizar', async (req, res) => {
  const resultado = await sincronizar({ forzar: Boolean(req.body?.forzar) })
  res.json(resultado)
})

api.get('/sincronizacion', (_req, res) => res.json({ sincronizacion: estadoSincronizacion() }))

// Normativa (disposiciones y circulares de APROA, por RSS). ?forzar=1 lee el
// feed ya, sin esperar el cache.
api.get('/normativa', async (req, res) => {
  res.json(await obtenerNormativa({ forzar: Boolean(req.query.forzar) }))
})

/* ----------------------------- tramites ----------------------------- */

const SELECT_TRAMITE = `
  SELECT t.*,
         s.nombre AS solicitante_nombre, s.email AS solicitante_email,
         g.nombre AS gestor_nombre, g.email AS gestor_email,
         v.id AS v_id,
         (SELECT COUNT(*) FROM tramite_eventos e WHERE e.tramite_id = t.id AND e.tipo = 'NOTA') AS notas,
         -- Para el encabezado de la seccion Documentos, que se ve plegada.
         (SELECT COUNT(*) FROM documentos d WHERE d.tramite_id = t.id) AS documentos,
         (SELECT MAX(e.creado_en) FROM tramite_eventos e WHERE e.tramite_id = t.id) AS ultimo_movimiento
    FROM tramites t
    LEFT JOIN usuarios s ON s.id = t.solicitante_id
    LEFT JOIN usuarios g ON g.id = t.gestor_id
    LEFT JOIN vehiculos v ON v.dominio = t.dominio
`

// Compradores cargados antes de que el domicilio se guardara por partes:
// se parte el del DNI al vuelo.
function conDomicilioPartido(c) {
  if (c.calle || c.localidad || !c.domicilio) return c
  const partes = partirDomicilio(c.domicilio)
  return { ...c, ...Object.fromEntries(Object.entries(partes).filter(([k, v]) => v && !c[k])) }
}

// El Nro. de Control Web da acceso al titulo: a la pantalla va tapado.
const tituloPublico = (d) => ({ ...d, control: d.control ? `••••${d.control.slice(-4)}` : '' })

function tramitePublico(t, vehiculos) {
  const v = t.v_id ? vehiculos.get(t.v_id) : null
  return {
    id: t.id,
    dominio: t.dominio,
    tipo: t.tipo,
    motivo: t.motivo,
    estado: t.estado,
    observadoMotivo: t.observado_motivo || '',
    observaciones: t.observaciones,
    nroRegistro: t.nro_registro,
    solicitante: t.solicitante_id ? { id: t.solicitante_id, nombre: t.solicitante_nombre || t.solicitante_email } : null,
    gestor: t.gestor_id ? { id: t.gestor_id, nombre: t.gestor_nombre || t.gestor_email } : null,
    tomadoEn: t.tomado_en,
    presentadoEn: t.presentado_en,
    terminadoEn: t.terminado_en,
    creadoEn: t.creado_en,
    actualizadoEn: t.actualizado_en,
    ultimoMovimiento: t.ultimo_movimiento || t.creado_en,
    turno: t.turno_fecha ? { fecha: t.turno_fecha, hora: t.turno_hora, avisado: t.turno_avisado === `${t.turno_fecha} ${t.turno_hora}` } : null,
    notas: t.notas,
    documentos: t.documentos,
    ddjj: t.ddjj ? JSON.parse(t.ddjj) : null,
    comprador: t.comprador ? conDomicilioPartido(JSON.parse(t.comprador)) : null,
    vendedor: t.vendedor ? JSON.parse(t.vendedor) : null,
    tituloDigital: t.titulo_digital ? tituloPublico(JSON.parse(t.titulo_digital)) : null,
    transferencia: t.transferencia ? JSON.parse(t.transferencia) : null,
    vehiculo: v ? vehiculoPublico(v) : null,
  }
}

const mapaVehiculos = (ids) => {
  const unicos = [...new Set(ids.filter(Boolean))]
  if (!unicos.length) return new Map()
  const filas = db.prepare(`SELECT * FROM vehiculos WHERE id IN (${unicos.map(() => '?').join(',')})`).all(...unicos)
  return new Map(filas.map((v) => [v.id, v]))
}

function leerTramite(id) {
  const t = db.prepare(`${SELECT_TRAMITE} WHERE t.id = ?`).get(id)
  if (!t) return null
  return tramitePublico(t, mapaVehiculos([t.v_id]))
}

function eventosDe(id) {
  return db.prepare(`
    SELECT e.*, u.nombre AS usuario_nombre, u.email AS usuario_email
      FROM tramite_eventos e LEFT JOIN usuarios u ON u.id = e.usuario_id
     WHERE e.tramite_id = ? ORDER BY e.creado_en, e.id
  `).all(id).map((e) => ({
    id: e.id,
    tipo: e.tipo,
    estadoDesde: e.estado_desde,
    estadoHasta: e.estado_hasta,
    texto: e.texto,
    usuario: e.usuario_id ? (e.usuario_nombre || e.usuario_email) : 'Sistema',
    usuarioId: e.usuario_id,
    creadoEn: e.creado_en,
    editadoEn: e.editado_en || null,
  }))
}

const evento = (tramiteId, usuarioId, tipo, extra = {}) =>
  db.prepare(`INSERT INTO tramite_eventos (tramite_id, usuario_id, tipo, estado_desde, estado_hasta, texto)
              VALUES (?, ?, ?, ?, ?, ?)`)
    .run(tramiteId, usuarioId, tipo, extra.desde || null, extra.hasta || null, extra.texto || '')

const tocar = (id) => db.prepare("UPDATE tramites SET actualizado_en = datetime('now') WHERE id = ?").run(id)

function cargarTramite(req, res) {
  const t = db.prepare('SELECT * FROM tramites WHERE id = ?').get(req.params.id)
  if (!t) res.status(404).json({ error: 'No existe ese trámite' })
  return t
}

// Quien lo pidio puede corregirlo o borrarlo mientras nadie lo tomo; despues
// es de quien lo gestiona.
const puedeEditar = (u, t) => esGestor(u) || (t.solicitante_id === u.id && !t.gestor_id && t.estado === 'SOLICITADO')

const CAMPOS_COMPRADOR = [
  'apellido', 'nombres', 'dni', 'cuil', 'sexo', 'fechaNacimiento', 'nacionalidad', 'domicilio', 'telefono', 'email',
  'estadoCivil', 'ocupacion',
  // Domicilio por partes, como lo pide la Transferencia Digital.
  'calle', 'numero', 'piso', 'depto', 'localidad', 'partido', 'provincia', 'cp',
  'conyugeDni', 'conyugeNombre', 'conyugeApellido', 'caracterBien',
]
function limpiarComprador(c) {
  const salida = {}
  for (const k of CAMPOS_COMPRADOR) salida[k] = texto(c?.[k], 160)
  salida.dni = salida.dni.replace(/\D/g, '')
  salida.cuil = salida.cuil.replace(/[^\d-]/g, '')
  salida.sexo = ['M', 'F', 'X'].includes(salida.sexo) ? salida.sexo : ''
  if (salida.fechaNacimiento && !/^\d{4}-\d{2}-\d{2}$/.test(salida.fechaNacimiento)) salida.fechaNacimiento = ''
  if (!ESTADOS_CIVILES.includes(salida.estadoCivil)) salida.estadoCivil = ''
  if (!CARACTER_BIEN.includes(salida.caracterBien)) salida.caracterBien = ''
  salida.conyugeDni = salida.conyugeDni.replace(/\D/g, '')
  // Marca de como se cargo, para el seguimiento: leido de un DNI y
  // verificado con los digitos de control, o escrito a mano.
  salida.verificado = Boolean(c?.verificado)
  return salida
}

// Quien vende en una transferencia: persona fisica (DNI, CUIT, estado civil
// al comprar el vehiculo) o juridica (razon social y CUIT).
const CAMPOS_VENDEDOR = ['tipo', 'apellido', 'nombres', 'dni', 'cuil', 'estadoCivil', 'razonSocial']
function limpiarVendedor(v) {
  const salida = {}
  for (const k of CAMPOS_VENDEDOR) salida[k] = texto(v?.[k], 160)
  salida.tipo = salida.tipo === 'JURIDICA' ? 'JURIDICA' : 'FISICA'
  salida.dni = salida.dni.replace(/\D/g, '')
  salida.cuil = salida.cuil.replace(/[^\d-]/g, '')
  if (!ESTADOS_CIVILES.includes(salida.estadoCivil)) salida.estadoCivil = ''
  salida.verificado = Boolean(v?.verificado)
  return salida
}

// SI / NO / sin indicar: la voluntad de pago de la Disp. 142/2024.
const siNo = (v) => (['SI', 'NO'].includes(String(v || '').toUpperCase()) ? String(v).toUpperCase() : '')
function limpiarTransferencia(c, previo = {}) {
  return {
    ...previo,
    solicitud08d: c?.solicitud08d !== undefined ? texto(c.solicitud08d, 40).toUpperCase() : previo.solicitud08d || '',
    sellos: c?.sellos !== undefined ? siNo(c.sellos) : previo.sellos || '',
    patentes: c?.patentes !== undefined ? siNo(c.patentes) : previo.patentes || '',
    infracciones: c?.infracciones !== undefined ? siNo(c.infracciones) : previo.infracciones || '',
  }
}

// Dia y hora del turno en el Registro. Los dos o ninguno: media fecha no
// sirve para avisar.
const FECHA = /^\d{4}-\d{2}-\d{2}$/
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/
function leerTurno(cuerpo) {
  const fecha = String(cuerpo?.turnoFecha ?? '').trim()
  const hora = String(cuerpo?.turnoHora ?? '').trim()
  if (!fecha && !hora) return { vacio: true, fecha: '', hora: '' }
  if (!FECHA.test(fecha)) return { error: 'Poné el día del turno' }
  if (!HORA.test(hora)) return { error: 'Poné la hora del turno' }
  return { fecha, hora }
}

const enFlota = (dominio) => Boolean(db.prepare('SELECT 1 FROM vehiculos WHERE dominio = ?').get(dominio))

function validarTipoYMotivo(tipo, motivo, observaciones) {
  const def = tipoDe(tipo)
  if (!def) return 'Elegí qué trámite hay que hacer'
  if (def.motivo && motivo && !claves(MOTIVOS).includes(motivo)) return 'Motivo desconocido'
  if (tipo === 'OTRO' && !observaciones) return 'Para «Otro trámite» contá en observaciones qué hay que hacer'
  return null
}

api.get('/tramites', (_req, res) => {
  const filas = db.prepare(`${SELECT_TRAMITE} ORDER BY t.id DESC`).all()
  const vehiculos = mapaVehiculos(filas.map((t) => t.v_id))
  res.json({ tramites: filas.map((t) => tramitePublico(t, vehiculos)) })
})

api.get('/tramites/:id', (req, res) => {
  const t = leerTramite(req.params.id)
  if (!t) return res.status(404).json({ error: 'No existe ese trámite' })
  res.json({ tramite: t, eventos: eventosDe(t.id) })
})

api.post('/tramites', (req, res) => {
  const dominio = normalizarDominio(req.body?.dominio)
  if (!dominioValido(dominio)) return res.status(400).json({ error: 'Elegí el dominio de la lista de la flota' })
  // Solo dominios de la flota: un dominio mal tipeado generaba un tramite
  // huerfano, sin vehiculo, que despues nadie encontraba.
  if (!enFlota(dominio)) return res.status(400).json({ error: `${dominio} no está en la flota. Si es un vehículo nuevo, primero hay que agregarlo en Flota.` })
  const tipo = String(req.body?.tipo || '')
  const motivo = tipoDe(tipo)?.motivo ? String(req.body?.motivo || '') : ''
  const observaciones = textoLargo(req.body?.observaciones)
  const error = validarTipoYMotivo(tipo, motivo, observaciones)
  if (error) return res.status(400).json({ error })

  const id = db.transaction(() => {
    const transferencia = tipoDe(tipo)?.anexo08d && req.body?.transferencia
      ? JSON.stringify(limpiarTransferencia(req.body.transferencia)) : null
    const info = db.prepare(`INSERT INTO tramites (dominio, tipo, motivo, observaciones, solicitante_id, transferencia) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(dominio, tipo, motivo, observaciones, req.usuario.id, transferencia)
    evento(info.lastInsertRowid, req.usuario.id, 'CREADO', { hasta: 'SOLICITADO', texto: observaciones })
    return info.lastInsertRowid
  })()
  res.status(201).json({ tramite: leerTramite(id), eventos: eventosDe(id) })
})

api.patch('/tramites/:id', (req, res) => {
  const t = cargarTramite(req, res)
  if (!t) return
  // Solo los datos de las partes: los puede cargar tambien quien lo pidio,
  // aunque ya lo haya tomado alguien (suele ser quien tiene el DNI).
  const soloComprador = Object.keys(req.body || {}).every((k) => ['comprador', 'vendedor', 'transferencia'].includes(k))
  const puedeComprador = soloComprador && (esGestor(req.usuario) || t.solicitante_id === req.usuario.id)
  if (!puedeEditar(req.usuario, t) && !puedeComprador) {
    return res.status(403).json({ error: 'Ya lo tomó quien gestiona: pedile el cambio con una nota' })
  }

  const nuevo = {
    dominio: req.body?.dominio !== undefined ? normalizarDominio(req.body.dominio) : t.dominio,
    tipo: req.body?.tipo ?? t.tipo,
    motivo: req.body?.motivo ?? t.motivo,
    observaciones: req.body?.observaciones !== undefined ? textoLargo(req.body.observaciones) : t.observaciones,
    nro_registro: req.body?.nroRegistro !== undefined ? texto(req.body.nroRegistro, 60) : t.nro_registro,
  }
  if (!dominioValido(nuevo.dominio)) return res.status(400).json({ error: 'Elegí el dominio de la lista de la flota' })
  if (nuevo.dominio !== t.dominio && !enFlota(nuevo.dominio)) {
    return res.status(400).json({ error: `${nuevo.dominio} no está en la flota. Si es un vehículo nuevo, primero hay que agregarlo en Flota.` })
  }
  if (!tipoDe(nuevo.tipo)?.motivo) nuevo.motivo = ''
  const error = validarTipoYMotivo(nuevo.tipo, nuevo.motivo, nuevo.observaciones)
  if (error) return res.status(400).json({ error })

  // Datos del comprador: un objeto con campos conocidos, nada mas. Se
  // compara como JSON para saber si cambio.
  if (req.body?.comprador !== undefined) {
    const c = req.body.comprador
    nuevo.comprador = c ? JSON.stringify(limpiarComprador(c)) : null
  } else {
    nuevo.comprador = t.comprador
  }
  if (req.body?.vendedor !== undefined) {
    nuevo.vendedor = req.body.vendedor ? JSON.stringify(limpiarVendedor(req.body.vendedor)) : null
  } else {
    nuevo.vendedor = t.vendedor
  }
  nuevo.transferencia = req.body?.transferencia !== undefined
    ? JSON.stringify(limpiarTransferencia(req.body.transferencia, t.transferencia ? JSON.parse(t.transferencia) : {}))
    : t.transferencia

  const etiquetas = { dominio: 'dominio', tipo: 'trámite', motivo: 'motivo', observaciones: 'observaciones', nro_registro: 'nº de trámite del Registro' }
  const cambiados = Object.keys(nuevo).filter((k) => String(nuevo[k] ?? '') !== String(t[k] ?? ''))
  if (!cambiados.length) return res.json({ tramite: leerTramite(t.id), eventos: eventosDe(t.id) })

  db.transaction(() => {
    db.prepare(`UPDATE tramites SET dominio = @dominio, tipo = @tipo, motivo = @motivo, observaciones = @observaciones,
                nro_registro = @nro_registro, comprador = @comprador, vendedor = @vendedor, transferencia = @transferencia,
                actualizado_en = datetime('now') WHERE id = @id`).run({ ...nuevo, id: t.id })
    const detalle = cambiados.map((k) => {
      if (k === 'observaciones') return 'observaciones'
      if (k === 'comprador') return 'los datos del comprador'
      if (k === 'vendedor') return 'los datos del vendedor'
      if (k === 'transferencia') {
        const tr = JSON.parse(nuevo.transferencia || '{}')
        const sn = (v) => (v === 'SI' ? 'sí' : v === 'NO' ? 'no' : 'sin indicar')
        return `voluntad de pago: sellos ${sn(tr.sellos)}, patentes ${sn(tr.patentes)}, infracciones ${sn(tr.infracciones)}` +
          (tr.solicitud08d ? `; solicitud 08 D ${tr.solicitud08d}` : '')
      }
      if (k === 'tipo') return `trámite: ${tipoDe(nuevo.tipo)?.nombre}`
      if (k === 'motivo') return `motivo: ${MOTIVOS.find((m) => m.clave === nuevo.motivo)?.nombre || 'sin motivo'}`
      return `${etiquetas[k]}: ${nuevo[k] || '—'}`
    })
    evento(t.id, req.usuario.id, 'EDITADO', { texto: `Cambió ${detalle.join(', ')}` })
  })()
  res.json({ tramite: leerTramite(t.id), eventos: eventosDe(t.id) })
})

api.delete('/tramites/:id', (req, res) => {
  const t = cargarTramite(req, res)
  if (!t) return
  const propioSinTomar = t.solicitante_id === req.usuario.id && !t.gestor_id && t.estado === 'SOLICITADO'
  if (!req.usuario.es_admin && !propioSinTomar) {
    return res.status(403).json({ error: 'Solo se puede borrar un trámite propio que todavía nadie tomó' })
  }
  db.prepare('DELETE FROM tramites WHERE id = ?').run(t.id)
  res.json({ ok: true })
})

api.post('/tramites/:id/tomar', requireGestor, (req, res) => {
  const t = cargarTramite(req, res)
  if (!t) return
  if (t.gestor_id === req.usuario.id) return res.json({ tramite: leerTramite(t.id), eventos: eventosDe(t.id) })
  if (t.gestor_id && !req.usuario.es_admin) {
    const quien = db.prepare('SELECT nombre, email FROM usuarios WHERE id = ?').get(t.gestor_id)
    return res.status(409).json({ error: `Ya lo tomó ${quien?.nombre || quien?.email || 'otra persona'}` })
  }
  // Para tomarlo hay que saber cuándo es el turno: es lo que dispara el
  // aviso por mail media hora antes. Si ya lo tenía, no se vuelve a pedir.
  const turno = leerTurno(req.body)
  if (turno.error) return res.status(400).json({ error: turno.error, faltaTurno: true })
  if (turno.vacio && !t.turno_fecha) {
    return res.status(400).json({ error: 'Antes de tomarlo, poné el día y la hora del turno', faltaTurno: true })
  }
  const fecha = turno.vacio ? t.turno_fecha : turno.fecha
  const hora = turno.vacio ? t.turno_hora : turno.hora
  const cambia = fecha !== t.turno_fecha || hora !== t.turno_hora

  db.transaction(() => {
    db.prepare(`UPDATE tramites SET gestor_id = ?, tomado_en = datetime('now'), turno_fecha = ?, turno_hora = ?,
                turno_avisado = CASE WHEN ? THEN '' ELSE turno_avisado END, actualizado_en = datetime('now') WHERE id = ?`)
      .run(req.usuario.id, fecha, hora, cambia ? 1 : 0, t.id)
    evento(t.id, req.usuario.id, 'TOMADO', { texto: t.gestor_id ? 'Lo reasignó a su nombre' : '' })
    if (cambia) evento(t.id, req.usuario.id, 'TURNO', { texto: `Turno: ${fecha.split('-').reverse().join('/')} ${hora}` })
  })()
  res.json({ tramite: leerTramite(t.id), eventos: eventosDe(t.id) })
})

// Cambiar el turno de un trámite ya tomado (lo corrieron, o se cargó mal).
api.post('/tramites/:id/turno', (req, res) => {
  const t = cargarTramite(req, res)
  if (!t) return
  if (!puedeEditar(req.usuario, t)) return res.status(403).json({ error: 'Ya lo tomó quien gestiona: pedile el cambio con una nota' })
  const turno = leerTurno(req.body)
  if (turno.error) return res.status(400).json({ error: turno.error })
  if (turno.vacio) return res.status(400).json({ error: 'Poné el día y la hora del turno' })
  if (turno.fecha === t.turno_fecha && turno.hora === t.turno_hora) {
    return res.json({ tramite: leerTramite(t.id), eventos: eventosDe(t.id) })
  }
  db.transaction(() => {
    // Turno nuevo: se vuelve a avisar, aunque ya se hubiera avisado el viejo.
    db.prepare("UPDATE tramites SET turno_fecha = ?, turno_hora = ?, turno_avisado = '', actualizado_en = datetime('now') WHERE id = ?")
      .run(turno.fecha, turno.hora, t.id)
    evento(t.id, req.usuario.id, 'TURNO', { texto: `Turno: ${turno.fecha.split('-').reverse().join('/')} ${turno.hora}` })
  })()
  res.json({ tramite: leerTramite(t.id), eventos: eventosDe(t.id) })
})

api.post('/tramites/:id/soltar', requireGestor, (req, res) => {
  const t = cargarTramite(req, res)
  if (!t) return
  if (t.gestor_id !== req.usuario.id && !req.usuario.es_admin) return res.status(403).json({ error: 'Lo tiene otra persona' })
  if (t.estado !== 'SOLICITADO') return res.status(400).json({ error: 'Ya está presentado: cambiale el estado en vez de soltarlo' })
  db.transaction(() => {
    db.prepare("UPDATE tramites SET gestor_id = NULL, tomado_en = NULL, actualizado_en = datetime('now') WHERE id = ?").run(t.id)
    evento(t.id, req.usuario.id, 'SOLTADO')
  })()
  res.json({ tramite: leerTramite(t.id), eventos: eventosDe(t.id) })
})

api.post('/tramites/:id/estado', requireGestor, (req, res) => {
  const t = cargarTramite(req, res)
  if (!t) return
  const estado = String(req.body?.estado || '')
  if (!claves(ESTADOS).includes(estado)) return res.status(400).json({ error: 'Estado desconocido' })
  const nota = textoLargo(req.body?.nota, 2000)
  const nroRegistro = req.body?.nroRegistro !== undefined ? texto(req.body.nroRegistro, 60) : t.nro_registro
  // Observado sin motivo no sirve: lo primero que se pregunta es que observaron.
  if (estado === 'OBSERVADO' && !nota && !t.observado_motivo) {
    return res.status(400).json({ error: 'Escribí qué observó el Registro' })
  }
  if (estado === t.estado && !nota && nroRegistro === t.nro_registro) {
    return res.json({ tramite: leerTramite(t.id), eventos: eventosDe(t.id) })
  }
  // El motivo vive en el tramite para verlo de un vistazo; al salir de
  // Observado se limpia, pero la nota queda en el seguimiento.
  const motivo = estado === 'OBSERVADO' ? (nota || t.observado_motivo) : ''

  db.transaction(() => {
    // Mover un tramite que nadie tenia es tomarlo: no tiene sentido que quede
    // presentado y "sin tomar".
    const gestor = t.gestor_id || req.usuario.id
    db.prepare(`
      UPDATE tramites SET estado = @estado, gestor_id = @gestor,
        tomado_en = COALESCE(tomado_en, datetime('now')),
        presentado_en = CASE WHEN @estado IN ('PRESENTADO', 'EN_ESPERA', 'OBSERVADO', 'TERMINADO') THEN COALESCE(presentado_en, datetime('now')) ELSE presentado_en END,
        terminado_en = CASE WHEN @estado = 'TERMINADO' THEN COALESCE(terminado_en, datetime('now')) ELSE NULL END,
        observado_motivo = @motivo,
        nro_registro = @nro, actualizado_en = datetime('now')
      WHERE id = @id
    `).run({ estado, gestor, nro: nroRegistro, motivo, id: t.id })
    if (!t.gestor_id) evento(t.id, req.usuario.id, 'TOMADO')
    if (estado !== t.estado) evento(t.id, req.usuario.id, 'ESTADO', { desde: t.estado, hasta: estado, texto: nota })
    else if (nota) evento(t.id, req.usuario.id, 'NOTA', { texto: nota })
    if (nroRegistro !== t.nro_registro) evento(t.id, req.usuario.id, 'EDITADO', { texto: `Nº de trámite del Registro: ${nroRegistro || '—'}` })
  })()
  res.json({ tramite: leerTramite(t.id), eventos: eventosDe(t.id) })
})

api.post('/tramites/:id/notas', (req, res) => {
  const t = cargarTramite(req, res)
  if (!t) return
  const nota = textoLargo(req.body?.texto, 2000)
  if (!nota) return res.status(400).json({ error: 'Escribí la nota' })
  evento(t.id, req.usuario.id, 'NOTA', { texto: nota })
  tocar(t.id)
  res.json({ tramite: leerTramite(t.id), eventos: eventosDe(t.id) })
})

// Una nota la corrige o la borra quien la escribio; un admin, cualquiera. El
// resto del seguimiento (estados, adjuntos, DDJJ) no se toca: es el registro
// de lo que paso.
function cargarNota(req, res) {
  const t = cargarTramite(req, res)
  if (!t) return null
  const e = db.prepare("SELECT * FROM tramite_eventos WHERE id = ? AND tramite_id = ? AND tipo = 'NOTA'")
    .get(req.params.nota, t.id)
  if (!e) {
    res.status(404).json({ error: 'No existe esa nota' })
    return null
  }
  if (e.usuario_id !== req.usuario.id && !req.usuario.es_admin) {
    res.status(403).json({ error: 'La nota la escribió otra persona' })
    return null
  }
  return { t, e }
}

api.patch('/tramites/:id/notas/:nota', (req, res) => {
  const encontrado = cargarNota(req, res)
  if (!encontrado) return
  const nota = textoLargo(req.body?.texto, 2000)
  if (!nota) return res.status(400).json({ error: 'Escribí la nota' })
  db.prepare("UPDATE tramite_eventos SET texto = ?, editado_en = datetime('now') WHERE id = ?")
    .run(nota, encontrado.e.id)
  tocar(encontrado.t.id)
  res.json({ tramite: leerTramite(encontrado.t.id), eventos: eventosDe(encontrado.t.id) })
})

api.delete('/tramites/:id/notas/:nota', (req, res) => {
  const encontrado = cargarNota(req, res)
  if (!encontrado) return
  db.prepare('DELETE FROM tramite_eventos WHERE id = ?').run(encontrado.e.id)
  tocar(encontrado.t.id)
  res.json({ tramite: leerTramite(encontrado.t.id), eventos: eventosDe(encontrado.t.id) })
})

// DDJJ de extravio. Recibe lo que se ve en el formulario (que puede venir
// completado a mano) y devuelve el PDF. Lo impreso se guarda en el tramite
// para poder reimprimirlo igual, y si quien gestiona lo pide, los datos del
// automotor quedan en la flota para la proxima.
api.post('/tramites/:id/ddjj', (req, res) => {
  const t = cargarTramite(req, res)
  if (!t) return
  if (!tipoDe(t.tipo)?.ddjj) return res.status(400).json({ error: 'La DDJJ de extravío es para reposición de placas o duplicados' })
  if (t.motivo !== 'EXTRAVIO') return res.status(400).json({ error: 'La DDJJ es solo para extravío: cambiá el motivo del trámite' })

  const b = req.body || {}
  const docs = b.documentos || {}
  const datos = {
    lugar: texto(b.lugar, 60) || 'Buenos Aires',
    fecha: /^\d{4}-\d{2}-\d{2}$/.test(b.fecha || '') ? b.fecha : new Date().toISOString().slice(0, 10),
    seccional: texto(b.seccional, 20),
    documentos: Object.fromEntries(DOCUMENTOS_DDJJ.map(({ clave }) => [clave, texto(docs[clave], 40).toUpperCase()])),
    dominio: t.dominio,
    marca: texto(b.marca, 60).toUpperCase(),
    tipo: texto(b.tipo, 60).toUpperCase(),
    modelo: texto(b.modelo, 90).toUpperCase(),
    motor: texto(b.motor, 60).toUpperCase(),
    declaranteNombre: texto(b.declaranteNombre, 60),
    declaranteDocumento: texto(b.declaranteDocumento, 20),
  }

  db.transaction(() => {
    db.prepare("UPDATE tramites SET ddjj = ?, actualizado_en = datetime('now') WHERE id = ?").run(JSON.stringify(datos), t.id)
    evento(t.id, req.usuario.id, 'DDJJ', { texto: 'Generó la DDJJ de extravío' })

    if (b.guardarEnVehiculo && esGestor(req.usuario)) {
      const v = db.prepare('SELECT * FROM vehiculos WHERE dominio = ?').get(t.dominio)
      const registrales = {
        marca_chasis: datos.marca, tipo_registral: datos.tipo, modelo_registral: datos.modelo, nro_motor: datos.motor,
      }
      if (v) {
        // Solo lo que se completo: un campo que en el formulario quedo vacio
        // no borra lo que la flota ya tenia.
        const sets = Object.entries(registrales).filter(([, val]) => val)
        if (sets.length) {
          db.prepare(`UPDATE vehiculos SET ${sets.map(([k]) => `${k} = ?`).join(', ')}, actualizado_en = datetime('now') WHERE id = ?`)
            .run(...sets.map(([, val]) => val), v.id)
        }
      } else {
        db.prepare(`INSERT INTO vehiculos (dominio, marca_chasis, tipo_registral, modelo_registral, nro_motor)
                    VALUES (?, ?, ?, ?, ?)`).run(t.dominio, ...Object.values(registrales))
      }
    }
  })()

  generarDDJJ(datos).then((pdf) => {
    // Cada impresion queda guardada tal cual salio.
    guardarDocumento(t.id, 'DDJJ', `DDJJ-extravio-${t.dominio}.pdf`, Buffer.from(pdf), req.usuario.id)
    res.set('Content-Type', 'application/pdf')
    res.set('Content-Disposition', `inline; filename="DDJJ-extravio-${t.dominio}.pdf"`)
    res.send(Buffer.from(pdf))
  }).catch((e) => res.status(500).json({ error: `No se pudo generar el PDF: ${e.message}` }))
})

// Lo que falta cargar para la Transferencia Digital del DNRPA, para avisarlo
// antes de abrir el bot (ver bot-dnrpa/LEEME.txt).
api.get('/tramites/:id/dnrpa', (req, res) => {
  const t = cargarTramite(req, res)
  if (!t) return
  if (!tipoDe(t.tipo)?.vendedor) return res.status(400).json({ error: 'La Transferencia Digital es para transferencias' })
  if (!esGestor(req.usuario) && t.solicitante_id !== req.usuario.id) {
    return res.status(403).json({ error: 'Lo puede bajar quien gestiona o quien pidió el trámite' })
  }
  res.json({ faltan: datosDnrpa(leerTramite(t.id)).faltan })
})

// Enlace de un uso para que el bot tome los datos del servidor.
api.post('/tramites/:id/dnrpa/enlace', (req, res) => {
  const t = cargarTramite(req, res)
  if (!t) return
  if (!tipoDe(t.tipo)?.vendedor) return res.status(400).json({ error: 'La Transferencia Digital es para transferencias' })
  if (!esGestor(req.usuario) && t.solicitante_id !== req.usuario.id) {
    return res.status(403).json({ error: 'Lo puede abrir quien gestiona o quien pidió el trámite' })
  }
  limpiarEnlaces()
  const clave = crypto.randomBytes(24).toString('base64url')
  enlacesBot.set(clave, { id: t.id, vence: Date.now() + ENLACE_MINUTOS * 60_000 })
  res.json({ ruta: `/api/dnrpa/datos/${clave}` })
})

// El bot, para bajarlo una vez en cada PC. Se arma con los archivos de
// bot-dnrpa/ del repo; .cmd y .txt con fin de linea de Windows.
const DIR_BOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../bot-dnrpa')
const ARCHIVOS_BOT = ['Cargar DNRPA.cmd', 'LEEME.txt', 'dnrpa.mjs', 'package.json']
api.get('/dnrpa/bot.zip', (_req, res) => {
  try {
    const archivos = ARCHIVOS_BOT.map((nombre) => {
      let datos = fs.readFileSync(path.join(DIR_BOT, nombre))
      if (/\.(cmd|txt)$/.test(nombre)) datos = Buffer.from(datos.toString('utf8').replace(/\r?\n/g, '\r\n'))
      return { nombre: `bot-dnrpa/${nombre}`, datos }
    })
    res.set('Content-Disposition', 'attachment; filename="bot-dnrpa.zip"')
    res.type('application/zip').send(armarZip(archivos))
  } catch (e) {
    res.status(500).json({ error: `No se pudo armar el bot: ${e.message}` })
  }
})

// Mail de prueba del aviso de transferencias, para verificar el SMTP.
api.post('/avisos/prueba', requireAdmin, async (_req, res) => {
  const estado = estadoAvisos()
  if (!estado.habilitado) return res.status(400).json({ error: 'El aviso por mail está apagado: falta SMTP_HABILITADO=true y SMTP_FROM en el .env.' })
  try {
    await enviarMail(armarMensaje({
      asunto: 'Prueba: avisos de Trámites del Registro Automotor',
      titulo: 'Prueba de los avisos',
      intro: 'Si llegó este mail, los avisos por mail de la app funcionan.',
      datos: [
        ['Turno de transferencia', `${estado.minutosAntes} minutos antes`],
        ['Trámites sin movimiento', `a los ${estado.diasRecordatorio} días`],
        ['Normativa de APROA', 'cuando se publica una nueva'],
      ],
      nota: 'Lo manda «Probar aviso por mail», en Usuarios.',
    }))
    res.json({ ok: true, para: estado.para, servidor: estado.servidor })
  } catch (e) {
    // Con el servidor a la vista: casi siempre el problema es que apunta a
    // donde no debe, y el mensaje solo no lo dice.
    res.status(502).json({ error: `No se pudo mandar por ${estado.servidor}: ${e.message}` })
  }
})

/* ----------------------- mandar la documentación ----------------------- */

// Manda por mail los documentos de un trámite, adjuntos. Es para cuando el
// trámite termina: la documentación queda igual guardada en el trámite y en
// la ficha del dominio, el mail es una copia para quien la necesite.
api.post('/tramites/:id/documentacion', async (req, res) => {
  const t = cargarTramite(req, res)
  if (!t) return
  if (!esGestor(req.usuario) && t.solicitante_id !== req.usuario.id) {
    return res.status(403).json({ error: 'La puede mandar quien gestiona o quien pidió el trámite' })
  }
  const estado = estadoAvisos()
  if (!estado.habilitado) return res.status(400).json({ error: 'El correo está apagado: falta SMTP_HABILITADO=true y SMTP_FROM en el .env.' })

  const para = filtrarPermitidos(req.body?.para)
  const cc = filtrarPermitidos(req.body?.cc)
  if (!para.length) return res.status(400).json({ error: 'Elegí al menos un destinatario' })

  // Solo documentos de ESTE trámite, y solo los que la persona puede ver.
  const pedidos = Array.isArray(req.body?.documentos) ? req.body.documentos.map(Number).filter(Number.isInteger) : []
  if (!pedidos.length) return res.status(400).json({ error: 'Elegí al menos un documento' })
  const docs = db.prepare(`${SELECT_DOCUMENTO.replace('length(d.datos) AS bytes', 'd.datos, length(d.datos) AS bytes')}
                           WHERE d.tramite_id = ? AND d.id IN (${pedidos.map(() => '?').join(',')})`)
    .all(t.id, ...pedidos)
    .filter((d) => puedeVerDocumento(req.usuario, d))
  if (!docs.length) return res.status(400).json({ error: 'No se encontraron esos documentos en el trámite' })

  const pesado = revisarPeso(docs)
  if (pesado) return res.status(400).json({ error: pesado })

  const tramite = leerTramite(t.id)
  const publicos = docs.map((d) => documentoPublico(d, req.usuario))
  try {
    await enviarMail({
      ...armarMailDocumentacion(tramite, publicos, texto(req.body?.nota, 500)),
      para: para.map((d) => d.mail),
      cc: cc.map((d) => d.mail),
      responderA: req.usuario.email,
      adjuntos: docs.map((d) => ({ filename: d.nombre, content: d.datos, contentType: d.mime })),
    })
  } catch (e) {
    return res.status(502).json({ error: `No se pudo mandar por ${estado.servidor}: ${e.message}` })
  }

  evento(t.id, req.usuario.id, 'DOCUMENTACION', {
    texto: `Mandó la documentación (${publicos.map((d) => d.nombre).join(', ')}) a ${[...para, ...cc].map((d) => d.nombre).join(', ')}`,
  })
  res.json({ tramite: leerTramite(t.id), eventos: eventosDe(t.id), para: para.map((d) => d.nombre), cc: cc.map((d) => d.nombre) })
})

/* --------------------------- aviso de venta --------------------------- */

// Le avisa a administracion que se vendio la unidad, para que la facturen.
// Va a los destinatarios que se eligen en la pantalla, siempre dentro de la
// lista configurada (ver venta.js).
api.post('/tramites/:id/aviso-venta', async (req, res) => {
  const t = cargarTramite(req, res)
  if (!t) return
  if (!tipoDe(t.tipo)?.vendedor) return res.status(400).json({ error: 'El aviso de venta es para transferencias' })
  if (!esGestor(req.usuario) && t.solicitante_id !== req.usuario.id) {
    return res.status(403).json({ error: 'Lo puede mandar quien gestiona o quien pidió el trámite' })
  }
  const estado = estadoAvisos()
  if (!estado.habilitado) return res.status(400).json({ error: 'El correo está apagado: falta SMTP_HABILITADO=true y SMTP_FROM en el .env.' })

  const para = filtrarPermitidos(req.body?.para)
  const cc = filtrarPermitidos(req.body?.cc)
  if (!para.length) return res.status(400).json({ error: 'Elegí al menos un destinatario' })

  const venta = {}
  for (const k of CAMPOS_VENTA) venta[k] = texto(req.body?.[k], k === 'nota' ? 500 : 80)
  venta.moneda = ['USD', 'ARS'].includes(venta.moneda) ? venta.moneda : ''

  const tramite = leerTramite(t.id)
  try {
    await enviarMail({
      ...armarAvisoVenta(tramite, venta),
      para: para.map((d) => d.mail),
      cc: cc.map((d) => d.mail),
      // Si contestan, que le llegue a quien lo mandó y no al buzón del relay.
      responderA: req.usuario.email,
    })
  } catch (e) {
    return res.status(502).json({ error: `No se pudo mandar por ${estado.servidor}: ${e.message}` })
  }

  db.transaction(() => {
    const previo = t.transferencia ? JSON.parse(t.transferencia) : {}
    const nuevo = { ...previo, venta: { ...venta, avisadoEn: new Date().toISOString(), para: para.map((d) => d.mail), cc: cc.map((d) => d.mail) } }
    db.prepare("UPDATE tramites SET transferencia = ?, actualizado_en = datetime('now') WHERE id = ?").run(JSON.stringify(nuevo), t.id)
    evento(t.id, req.usuario.id, 'VENTA', { texto: `Avisó la venta a ${[...para, ...cc].map((d) => d.nombre).join(', ')}` })
  })()
  res.json({ tramite: leerTramite(t.id), eventos: eventosDe(t.id), para: para.map((d) => d.nombre), cc: cc.map((d) => d.nombre) })
})

/* ------------------------------ documentos ------------------------------ */

// Archivos guardados en la base: el titulo bajado del DNRPA, la CAT, cada
// DDJJ y Anexo 08 D tal como se imprimieron, y los adjuntos que sube la gente
// (en cualquier estado del tramite, tambien terminado). Se ven desde el
// tramite y desde la ficha del vehiculo (todos los de ese dominio).
const TIPOS_DOCUMENTO = { TITULO: 'Título digital', CAT: 'CAT', DDJJ: 'DDJJ de extravío', ANEXO_08D: 'Anexo 08 D', ADJUNTO: 'Adjunto' }

function guardarDocumento(tramiteId, tipo, nombre, datos, usuarioId, mime = 'application/pdf', clase = '') {
  return db.prepare('INSERT INTO documentos (tramite_id, tipo, nombre, datos, usuario_id, mime, clase) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(tramiteId, tipo, nombre, datos, usuarioId || null, mime, clase).lastInsertRowid
}

// Lo que el navegador puede mostrar sin riesgo. Cualquier otra cosa (un
// .html, un .svg, un Word) se baja: mostrada en la app podria ejecutar codigo.
const MIME_EN_PANTALLA = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif'])
const nombreArchivo = (s) => String(s || '').replace(/[\\/\x00-\x1f"<>|:*?]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150) || 'archivo'

const SELECT_DOCUMENTO = `
  SELECT d.id, d.tramite_id, d.tipo, d.nombre, d.mime, d.clase, d.usuario_id, d.creado_en, length(d.datos) AS bytes,
         t.dominio, t.tipo AS tramite_tipo, t.solicitante_id, u.nombre AS usuario_nombre, u.email AS usuario_email
    FROM documentos d
    JOIN tramites t ON t.id = d.tramite_id
    LEFT JOIN usuarios u ON u.id = d.usuario_id
`
// Un adjunto lo borra quien lo subio o quien gestiona; lo que genera la app
// (titulo, CAT, DDJJ, Anexo) no se borra.
const puedeBorrarDocumento = (u, d) => d.tipo === 'ADJUNTO' && (esGestor(u) || d.usuario_id === u.id)

const documentoPublico = (d, u) => ({
  id: d.id, tramite: d.tramite_id, tramiteTipo: d.tramite_tipo, dominio: d.dominio,
  // Un adjunto que se reconocio muestra que es, no "Adjunto".
  tipo: d.tipo, clase: (d.clase && CLASES[d.clase]) ? d.clase : '',
  tipoNombre: (d.clase && CLASES[d.clase]) || TIPOS_DOCUMENTO[d.tipo] || d.tipo, nombre: d.nombre, mime: d.mime,
  enPantalla: MIME_EN_PANTALLA.has(d.mime),
  creadoEn: d.creado_en, bytes: d.bytes, usuario: d.usuario_nombre || d.usuario_email || '',
  puedeBorrar: puedeBorrarDocumento(u, d),
})

// La CAT trae el Nº de control web, que da acceso al titulo: la ve quien
// gestiona o quien pidio el tramite.
const puedeVerDocumento = (u, d) => d.tipo !== 'CAT' || esGestor(u) || d.solicitante_id === u.id

api.get('/tramites/:id/documentos', (req, res) => {
  const t = cargarTramite(req, res)
  if (!t) return
  const docs = db.prepare(`${SELECT_DOCUMENTO} WHERE d.tramite_id = ? ORDER BY d.creado_en DESC, d.id DESC`).all(t.id)
  res.json({ documentos: docs.filter((d) => puedeVerDocumento(req.usuario, d)).map((d) => documentoPublico(d, req.usuario)) })
})

// Adjuntar un archivo: el archivo crudo en el cuerpo, su nombre en X-Nombre
// (codificado) y su tipo en Content-Type. Vale en cualquier estado.
api.post('/tramites/:id/adjuntos', express.raw({ type: () => true, limit: '15mb' }), async (req, res) => {
  const t = cargarTramite(req, res)
  if (!t) return
  if (!esGestor(req.usuario) && t.solicitante_id !== req.usuario.id) {
    return res.status(403).json({ error: 'Adjunta quien gestiona o quien pidió el trámite' })
  }
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'No llegó ningún archivo' })
  let nombre = 'archivo'
  try { nombre = nombreArchivo(decodeURIComponent(req.get('X-Nombre') || '')) } catch { nombre = nombreArchivo(req.get('X-Nombre')) }
  const tipoMime = String(req.get('Content-Type') || '').split(';')[0].trim().toLowerCase()
  const mime = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(tipoMime) ? tipoMime : 'application/octet-stream'
  // Un nombre que no dice nada (un UUID, "IMG_1234") se cambia por uno con
  // sentido; si el archivo es un título o una cédula, se reconoce por su texto.
  const puesto = await nombrarAdjunto(req.body, { nombre, mime, dominio: t.dominio }).catch(() => ({ nombre }))
  db.transaction(() => {
    guardarDocumento(t.id, 'ADJUNTO', puesto.nombre, req.body, req.usuario.id, mime, puesto.clase?.clase || '')
    evento(t.id, req.usuario.id, 'ADJUNTO', {
      texto: puesto.renombrado ? `Adjuntó «${nombre}», guardado como «${puesto.nombre}»` : `Adjuntó «${puesto.nombre}»`,
    })
    tocar(t.id)
  })()
  res.status(201).json({ tramite: leerTramite(t.id), eventos: eventosDe(t.id), nombre: puesto.nombre })
})

api.delete('/documentos/:id', (req, res) => {
  const d = db.prepare(`${SELECT_DOCUMENTO} WHERE d.id = ?`).get(req.params.id)
  if (!d) return res.status(404).json({ error: 'No existe ese documento' })
  if (!puedeBorrarDocumento(req.usuario, d)) {
    return res.status(403).json({ error: d.tipo === 'ADJUNTO' ? 'Lo borra quien lo subió o quien gestiona' : 'Los documentos que genera la app no se borran' })
  }
  db.transaction(() => {
    db.prepare('DELETE FROM documentos WHERE id = ?').run(d.id)
    evento(d.tramite_id, req.usuario.id, 'ADJUNTO', { texto: `Borró el adjunto «${d.nombre}»` })
    tocar(d.tramite_id)
  })()
  res.json({ tramite: leerTramite(d.tramite_id), eventos: eventosDe(d.tramite_id) })
})

api.get('/vehiculos/:id/documentos', (req, res) => {
  const v = db.prepare('SELECT dominio FROM vehiculos WHERE id = ?').get(req.params.id)
  if (!v) return res.status(404).json({ error: 'No existe ese vehículo' })
  const docs = db.prepare(`${SELECT_DOCUMENTO} WHERE t.dominio = ? ORDER BY d.creado_en DESC, d.id DESC`).all(v.dominio)
  res.json({ documentos: docs.filter((d) => puedeVerDocumento(req.usuario, d)).map((d) => documentoPublico(d, req.usuario)) })
})

// Todos los documentos, para la pantalla que los junta y los filtra. Solo
// los datos: el archivo se pide de a uno.
api.get('/documentos', (req, res) => {
  const docs = db.prepare(`${SELECT_DOCUMENTO} ORDER BY d.creado_en DESC, d.id DESC`).all()
  res.json({ documentos: docs.filter((d) => puedeVerDocumento(req.usuario, d)).map((d) => documentoPublico(d, req.usuario)) })
})

// Repasa los adjuntos ya guardados: los lee, ve de qué se tratan y los
// renombra. Es para los que se subieron antes de que la app los reconociera.
//
// Leer cuesta (una foto pasa por OCR), así que trabaja por tandas: revisa
// hasta que se le acaba el tiempo y dice cuántos quedan, para volver a
// llamarlo. Solo toca adjuntos; lo que genera la app ya tiene su nombre.
const SEGUNDOS_REVISION = 45

api.post('/documentos/revisar', requireGestor, async (req, res) => {
  const pendientes = db.prepare(`
    SELECT d.id, d.nombre, d.mime, t.dominio
      FROM documentos d JOIN tramites t ON t.id = d.tramite_id
     WHERE d.tipo = 'ADJUNTO' AND d.clase = ''
     ORDER BY d.id DESC
  `).all()

  const hasta = Date.now() + SEGUNDOS_REVISION * 1000
  const cambiados = []
  let revisados = 0
  for (const d of pendientes) {
    if (Date.now() > hasta) break
    revisados++
    const fila = db.prepare('SELECT datos FROM documentos WHERE id = ?').get(d.id)
    if (!fila) continue
    const nuevo = await revisarGuardado({ datos: fila.datos, nombre: d.nombre, mime: d.mime, dominio: d.dominio })
    // «OTRO» es «ya lo miré y no lo reconocí»: así no se vuelve a leer.
    db.prepare('UPDATE documentos SET nombre = ?, clase = ? WHERE id = ?')
      .run(nuevo.nombre, nuevo.clase?.clase || 'OTRO', d.id)
    if (nuevo.nombre !== d.nombre || nuevo.clase) {
      cambiados.push({ id: d.id, antes: d.nombre, ahora: nuevo.nombre, que: nuevo.clase?.nombre || '' })
    }
  }
  res.json({ revisados, cambiados, quedan: Math.max(0, pendientes.length - revisados) })
})

// Cambiarle el nombre a un adjunto: para los que ya estaban guardados con un
// nombre que no dice nada, o cuando no se pudo reconocer que era.
api.patch('/documentos/:id', (req, res) => {
  const d = db.prepare(`${SELECT_DOCUMENTO} WHERE d.id = ?`).get(req.params.id)
  if (!d) return res.status(404).json({ error: 'No existe ese documento' })
  if (!puedeBorrarDocumento(req.usuario, d)) {
    return res.status(403).json({ error: d.tipo === 'ADJUNTO' ? 'Lo renombra quien lo subió o quien gestiona' : 'Los documentos que genera la app no se renombran' })
  }
  const nombre = nombreArchivo(req.body?.nombre)
  if (!nombre || nombre === 'archivo') return res.status(400).json({ error: 'Escribí el nombre del archivo' })
  if (nombre === d.nombre) return res.json({ documento: documentoPublico({ ...d, nombre }, req.usuario) })
  db.transaction(() => {
    db.prepare('UPDATE documentos SET nombre = ? WHERE id = ?').run(nombre, d.id)
    evento(d.tramite_id, req.usuario.id, 'ADJUNTO', { texto: `Renombró «${d.nombre}» a «${nombre}»` })
  })()
  res.json({ documento: documentoPublico({ ...d, nombre }, req.usuario) })
})

api.get('/documentos/:id', (req, res) => {
  const d = db.prepare(`${SELECT_DOCUMENTO.replace('length(d.datos) AS bytes', 'd.datos')} WHERE d.id = ?`).get(req.params.id)
  if (!d) return res.status(404).json({ error: 'No existe ese documento' })
  if (!puedeVerDocumento(req.usuario, d)) return res.status(403).json({ error: 'La CAT la ve quien gestiona o quien pidió el trámite' })
  const enPantalla = MIME_EN_PANTALLA.has(d.mime) && !req.query.descargar
  // Lo que no se muestra en pantalla va como archivo generico: el navegador
  // solo lo baja, nunca lo interpreta.
  res.set('Content-Type', MIME_EN_PANTALLA.has(d.mime) ? d.mime : 'application/octet-stream')
  res.set('X-Content-Type-Options', 'nosniff')
  res.set('Cache-Control', 'no-store')
  // Nombre con tildes: filename* (RFC 5987) y uno ASCII para los viejos.
  const ascii = d.nombre.normalize('NFD').replace(/[^\x20-\x7e]/g, '').replace(/"/g, '') || 'archivo'
  res.set('Content-Disposition', `${enPantalla ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(d.nombre)}`)
  res.send(d.datos)
})

/* ---------------------- Titulo Digital (con la CAT) ---------------------- */

// Ultima captura de pantalla de una descarga fallida, por tramite: sirve
// para ver donde quedo el sitio. Solo en memoria (tiene datos personales).
const capturasTitulo = new Map() // id -> { png, vence }

// Recibe la CAT en PDF (cuerpo crudo) o los tres datos a mano (JSON), o nada
// para reintentar con lo ya guardado; los guarda y baja el titulo del DNRPA.
api.post('/tramites/:id/titulo', express.raw({ type: 'application/pdf', limit: '5mb' }), express.json(), async (req, res) => {
  const t = cargarTramite(req, res)
  if (!t) return
  if (!tipoDe(t.tipo)?.cat) return res.status(400).json({ error: 'El título digital es para transferencias y duplicados de título' })
  if (!esGestor(req.usuario) && t.solicitante_id !== req.usuario.id) {
    return res.status(403).json({ error: 'Lo puede bajar quien gestiona o quien pidió el trámite' })
  }
  const previo = t.titulo_digital ? JSON.parse(t.titulo_digital) : {}
  let nuevo = { ...previo }

  if (Buffer.isBuffer(req.body)) {
    if (!formatoArchivo(req.body) || formatoArchivo(req.body) !== 'pdf') return res.status(400).json({ error: 'La CAT tiene que ser el PDF que manda el Registro' })
    const { texto } = await extraerTexto(req.body).catch(() => ({ texto: '' }))
    const cat = interpretarCat(texto)
    if (!cat.esCat || !datosCatCompletos(cat)) {
      return res.status(400).json({ error: 'No parece una CAT (Constancia de Asignación de Título): no se encontraron Registro, Nº de trámite y Nº de control web.' })
    }
    if (cat.dominio && cat.dominio !== t.dominio) {
      return res.status(400).json({ error: `La CAT es del dominio ${cat.dominio} y el trámite es de ${t.dominio}.` })
    }
    nuevo = { ...nuevo, ...limpiarDatosCat(cat), dominio: cat.dominio, nroTitulo: cat.nroTitulo, fechaCat: cat.fecha }
    // La CAT queda como respaldo de donde salieron los datos (la ultima).
    db.transaction(() => {
      db.prepare("DELETE FROM documentos WHERE tramite_id = ? AND tipo = 'CAT'").run(t.id)
      guardarDocumento(t.id, 'CAT', `CAT-${t.dominio}${cat.tramite ? `-${cat.tramite}` : ''}.pdf`, req.body, req.usuario.id)
    })()
  } else if (req.body && Object.keys(req.body).length) {
    const manual = limpiarDatosCat(req.body)
    // El control llega tapado si no se cambio: se queda el guardado.
    if (!manual.control && previo.control) manual.control = previo.control
    nuevo = { ...nuevo, ...manual }
  }
  if (!datosCatCompletos(nuevo)) return res.status(400).json({ error: 'Faltan datos de la CAT: Registro Seccional, Nº de trámite y Nº de control web.' })

  // Los datos quedan guardados aunque la descarga falle: se puede reintentar.
  const guardar = (d) => db.prepare("UPDATE tramites SET titulo_digital = ?, actualizado_en = datetime('now') WHERE id = ?").run(JSON.stringify(d), t.id)
  guardar({ ...nuevo, error: '' })

  try {
    const pdf = await descargarTitulo(nuevo, { log: (x) => console.log(`Título ${t.dominio}: ${x}`) })
    db.transaction(() => {
      db.prepare("DELETE FROM documentos WHERE tramite_id = ? AND tipo = 'TITULO'").run(t.id)
      const doc = guardarDocumento(t.id, 'TITULO', `Titulo-${t.dominio}${nuevo.nroTitulo ? `-${nuevo.nroTitulo}` : ''}.pdf`, pdf, req.usuario.id)
      guardar({ ...nuevo, error: '', documento: doc, descargadoEn: new Date().toISOString() })
      // El numero del titulo nuevo es el que vale para el dominio de ahora en
      // mas (el anterior queda anulado): se anota en la flota.
      if (nuevo.nroTitulo) {
        db.prepare("UPDATE vehiculos SET nro_titulo = ?, actualizado_en = datetime('now') WHERE dominio = ?").run(nuevo.nroTitulo, t.dominio)
      }
      evento(t.id, req.usuario.id, 'TITULO', { texto: `Bajó el título digital del DNRPA${nuevo.nroTitulo ? ` (Nº ${nuevo.nroTitulo})` : ''}` })

      // Con el titulo en la mano el tramite esta hecho: pasa a Terminado, como
      // si lo moviera quien gestiona (fechas incluidas). El Nº de tramite de
      // la CAT es el del Registro: se anota si faltaba.
      const actual = db.prepare('SELECT * FROM tramites WHERE id = ?').get(t.id)
      if (actual.estado !== 'TERMINADO') {
        const gestor = actual.gestor_id || (esGestor(req.usuario) ? req.usuario.id : null)
        db.prepare(`
          UPDATE tramites SET estado = 'TERMINADO', gestor_id = @gestor,
            tomado_en = CASE WHEN @gestor IS NULL THEN tomado_en ELSE COALESCE(tomado_en, datetime('now')) END,
            presentado_en = COALESCE(presentado_en, datetime('now')),
            terminado_en = COALESCE(terminado_en, datetime('now')),
            nro_registro = CASE WHEN nro_registro = '' THEN @nro ELSE nro_registro END,
            actualizado_en = datetime('now')
          WHERE id = @id
        `).run({ gestor, nro: nuevo.tramite || '', id: t.id })
        if (!actual.gestor_id && gestor) evento(t.id, req.usuario.id, 'TOMADO')
        evento(t.id, req.usuario.id, 'ESTADO', { desde: actual.estado, hasta: 'TERMINADO', texto: 'Terminado al bajar el título digital' })
      }
    })()
    capturasTitulo.delete(t.id)
    res.json({ tramite: leerTramite(t.id), eventos: eventosDe(t.id) })
  } catch (e) {
    const mensaje = e instanceof ErrorTitulo ? e.message : `No se pudo bajar el título: ${e.message}`
    guardar({ ...nuevo, error: mensaje })
    if (e.captura) capturasTitulo.set(t.id, { png: e.captura, vence: Date.now() + 60 * 60_000 })
    res.status(502).json({ error: mensaje, captura: Boolean(e.captura), tramite: leerTramite(t.id) })
  }
})

api.get('/tramites/:id/titulo.pdf', (req, res) => {
  const t = cargarTramite(req, res)
  if (!t) return
  const doc = db.prepare("SELECT nombre, datos FROM documentos WHERE tramite_id = ? AND tipo = 'TITULO' ORDER BY id DESC LIMIT 1").get(t.id)
  if (!doc) return res.status(404).json({ error: 'Todavía no se bajó el título de este trámite' })
  res.set('Content-Type', 'application/pdf')
  res.set('Cache-Control', 'no-store')
  res.set('Content-Disposition', `${req.query.descargar ? 'attachment' : 'inline'}; filename="${doc.nombre}"`)
  res.send(doc.datos)
})

api.get('/tramites/:id/titulo/captura.png', (req, res) => {
  const t = cargarTramite(req, res)
  if (!t) return
  const c = capturasTitulo.get(t.id)
  if (!c || c.vence < Date.now()) return res.status(404).json({ error: 'No hay captura (dura una hora)' })
  res.set('Content-Type', 'image/png')
  res.set('Cache-Control', 'no-store')
  res.send(c.png)
})

// Anexo 08 D de una transferencia. Recibe lo que se ve en el formulario,
// guarda en el tramite lo impreso (y la voluntad de pago), y devuelve el PDF.
api.post('/tramites/:id/anexo08d', async (req, res) => {
  const t = cargarTramite(req, res)
  if (!t) return
  if (!tipoDe(t.tipo)?.anexo08d) return res.status(400).json({ error: 'El Anexo 08 D es para transferencias' })
  if (!esGestor(req.usuario) && t.solicitante_id !== req.usuario.id) {
    return res.status(403).json({ error: 'Lo puede imprimir quien gestiona o quien pidió el trámite' })
  }

  const b = req.body || {}
  const datos = {
    lugar: texto(b.lugar, 60),
    fecha: FECHA.test(b.fecha || '') ? b.fecha : '',
    registro: texto(b.registro, 90),
    solicitud: texto(b.solicitud, 40).toUpperCase(),
    dominio: t.dominio,
    marca: texto(b.marca, 60), tipo: texto(b.tipo, 60), modelo: texto(b.modelo, 90),
    marcaMotor: texto(b.marcaMotor, 60), nroMotor: texto(b.nroMotor, 60),
    marcaChasis: texto(b.marcaChasis, 60), nroChasis: texto(b.nroChasis, 60),
    observaciones: textoLargo(b.observaciones, 900),
    sellos: siNo(b.sellos), patentes: siNo(b.patentes), infracciones: siNo(b.infracciones),
  }

  // Lleva la fecha de la transferencia, no la de impresion: viene del turno,
  // y se puede corregir en el formulario.
  if (!datos.fecha) return res.status(400).json({ error: 'Indicá qué día se hace la transferencia: la DDJJ lleva esa misma fecha.' })

  db.transaction(() => {
    const previo = t.transferencia ? JSON.parse(t.transferencia) : {}
    const nuevo = {
      ...limpiarTransferencia({ solicitud08d: datos.solicitud, sellos: datos.sellos, patentes: datos.patentes, infracciones: datos.infracciones }, previo),
      fecha: datos.fecha,
      anexo: datos,
    }
    db.prepare("UPDATE tramites SET transferencia = ?, actualizado_en = datetime('now') WHERE id = ?").run(JSON.stringify(nuevo), t.id)
    evento(t.id, req.usuario.id, 'DDJJ', { texto: 'Generó el Anexo 08 D' })
    // El día que dice la DDJJ es el día de la transferencia: si no es el del
    // turno, manda este y se vuelve a avisar.
    if (datos.fecha !== t.turno_fecha) {
      db.prepare("UPDATE tramites SET turno_fecha = ?, turno_avisado = '' WHERE id = ?").run(datos.fecha, t.id)
      evento(t.id, req.usuario.id, 'TURNO', { texto: `Turno: ${datos.fecha.split('-').reverse().join('/')}${t.turno_hora ? ` ${t.turno_hora}` : ''}` })
    }

    // Igual que en la DDJJ de extravio: quien gestiona puede dejar los datos
    // del automotor en la flota. Solo lo completado; lo vacio no borra.
    if (b.guardarEnVehiculo && esGestor(req.usuario)) {
      const v = db.prepare('SELECT * FROM vehiculos WHERE dominio = ?').get(t.dominio)
      if (v) {
        const registrales = {
          marca_chasis: datos.marcaChasis || datos.marca, tipo_registral: datos.tipo, modelo_registral: datos.modelo,
          marca_motor: datos.marcaMotor, nro_motor: datos.nroMotor, nro_chasis: datos.nroChasis,
        }
        const sets = Object.entries(registrales).filter(([, val]) => val).map(([k, val]) => [k, val.toUpperCase()])
        if (sets.length) {
          db.prepare(`UPDATE vehiculos SET ${sets.map(([k]) => `${k} = ?`).join(', ')}, actualizado_en = datetime('now') WHERE id = ?`)
            .run(...sets.map(([, val]) => val), v.id)
        }
      }
    }
  })()

  try {
    const pdf = await generarAnexo08D(datos)
    guardarDocumento(t.id, 'ANEXO_08D', `Anexo-08D-${t.dominio}.pdf`, Buffer.from(pdf), req.usuario.id)
    res.set('Content-Type', 'application/pdf')
    res.set('Content-Disposition', `inline; filename="Anexo-08D-${t.dominio}.pdf"`)
    res.send(Buffer.from(pdf))
  } catch (e) {
    res.status(500).json({ error: `No se pudo generar el PDF: ${e.message}` })
  }
})

/* ----------------------------- usuarios ----------------------------- */

const usuarioAdmin = (u) => ({
  ...usuarioPublico(u),
  esGestorPropio: Boolean(u.es_gestor),
  activo: Boolean(u.activo),
  ultimoIngreso: u.ultimo_ingreso,
  creadoEn: u.creado_en,
})

api.get('/usuarios', requireAdmin, (_req, res) => {
  const filas = db.prepare('SELECT * FROM usuarios ORDER BY activo DESC, nombre COLLATE NOCASE').all()
  res.json({ usuarios: filas.map(usuarioAdmin) })
})

// Los ajustes de los avisos: a quienes van y cada cuanto. Se editan en
// Usuarios → Avisos por mail. Lo que no este guardado cae en el .env, y la
// pantalla muestra el valor que esta rigiendo.
api.get('/ajustes', requireAdmin, (_req, res) => {
  res.json({ campos: AJUSTES, guardados: leerAjustes(), avisos: estadoAvisos(), venta: destinatariosSugeridos() })
})

api.put('/ajustes', requireAdmin, (req, res) => {
  const cambios = {}
  for (const [clave, crudo] of Object.entries(req.body?.ajustes || {})) {
    const campo = ajusteDe(clave)
    if (!campo) return res.status(400).json({ error: `No se puede configurar ${clave} desde acá` })
    const valor = String(crudo ?? '').trim()
    if (!valor) { cambios[clave] = ''; continue }

    if (campo.tipo === 'numero') {
      const n = Number(valor)
      if (!Number.isInteger(n) || n < campo.min || n > campo.max) {
        return res.status(400).json({ error: `${campo.nombre}: tiene que ser un número entero entre ${campo.min} y ${campo.max}` })
      }
      cambios[clave] = String(n)
    } else {
      // Se guarda normalizado ("Nombre <mail>, Otro <mail>"): lo que no sea
      // una direccion valida no entra, asi no se descubre al mandar el mail.
      const entradas = valor.split(',').map((x) => x.trim()).filter(Boolean)
      const gente = listaDeDestinatarios(valor)
      // Si alguna no es una direccion valida se avisa, en vez de guardarla a
      // medias y que falle recien al mandar el mail. (Repetidas no cuentan.)
      if (!gente.length || gente.length < new Set(entradas.map((x) => x.toLowerCase())).size) {
        return res.status(400).json({ error: `${campo.nombre}: revisá las direcciones, hay alguna que no es un mail válido` })
      }
      cambios[clave] = gente.map((d) => (d.nombre === d.mail ? d.mail : `${d.nombre} <${d.mail}>`)).join(', ')
    }
  }
  guardarAjustes(cambios, req.usuario.id)
  res.json({ campos: AJUSTES, guardados: leerAjustes(), avisos: estadoAvisos(), venta: destinatariosSugeridos() })
})

// Alta de alguien que no tiene cuenta en el portal. Si despues entra por el
// portal con el mismo email, se le adopta el id del portal (ver
// autoProvisionar) y no queda duplicado.
api.post('/usuarios', requireAdmin, (req, res) => {
  const email = texto(req.body?.email, 120).toLowerCase()
  const nombre = texto(req.body?.nombre, 80)
  const password = String(req.body?.password || '')
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'El email no es válido' })
  if (password.length < 8) return res.status(400).json({ error: 'La contraseña tiene que tener al menos 8 caracteres' })
  if (db.prepare('SELECT 1 FROM usuarios WHERE email = ?').get(email)) return res.status(409).json({ error: 'Ya existe un usuario con ese email' })

  const id = crypto.randomUUID()
  db.prepare('INSERT INTO usuarios (id, email, nombre, password, es_gestor) VALUES (?, ?, ?, ?, ?)')
    .run(id, email, nombre || email, hashPassword(password), req.body?.esGestor ? 1 : 0)
  res.status(201).json({ usuario: usuarioAdmin(db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id)) })
})

api.patch('/usuarios/:id', requireAdmin, (req, res) => {
  const u = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(req.params.id)
  if (!u) return res.status(404).json({ error: 'No existe ese usuario' })
  const b = req.body || {}
  // Sin esto un admin se puede desactivar a si mismo y dejar la app sin nadie
  // que la administre.
  if (u.id === req.usuario.id && b.activo === false) return res.status(400).json({ error: 'No podés desactivar tu propio usuario' })

  const cambios = {}
  if (b.nombre !== undefined) cambios.nombre = texto(b.nombre, 80) || u.email
  if (b.esGestor !== undefined) cambios.es_gestor = b.esGestor ? 1 : 0
  if (b.activo !== undefined) cambios.activo = b.activo ? 1 : 0
  if (b.password !== undefined && b.password !== '') {
    if (String(b.password).length < 8) return res.status(400).json({ error: 'La contraseña tiene que tener al menos 8 caracteres' })
    cambios.password = hashPassword(String(b.password))
  }
  if (Object.keys(cambios).length) {
    db.prepare(`UPDATE usuarios SET ${Object.keys(cambios).map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`)
      .run({ ...cambios, id: u.id })
  }
  res.json({ usuario: usuarioAdmin(db.prepare('SELECT * FROM usuarios WHERE id = ?').get(u.id)) })
})
