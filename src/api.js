async function pedir(ruta, opciones = {}) {
  const res = await fetch(`/api${ruta}`, {
    credentials: 'same-origin',
    headers: opciones.body ? { 'Content-Type': 'application/json' } : undefined,
    ...opciones,
  })
  if (opciones.crudo && res.ok) return res
  const cuerpo = await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = new Error(cuerpo.error || 'Error inesperado')
    error.status = res.status
    throw error
  }
  return cuerpo
}

const json = (metodo, datos) => ({ method: metodo, body: JSON.stringify(datos ?? {}) })

export const me = () => pedir('/auth/me')
export const login = (email, password, recordar) => pedir('/auth/login', json('POST', { email, password, recordar }))
export const logout = () => pedir('/auth/logout', { method: 'POST' })
export const definirPassword = (actual, nueva) => pedir('/auth/password', json('POST', { actual, nueva }))

export const catalogo = () => pedir('/catalogo')
export const normativa = (forzar) => pedir(`/normativa${forzar ? '?forzar=1' : ''}`)

export const vehiculos = () => pedir('/vehiculos')
export const crearVehiculo = (datos) => pedir('/vehiculos', json('POST', datos))
export const editarVehiculo = (id, datos) => pedir(`/vehiculos/${id}`, json('PATCH', datos))
export const sincronizar = (forzar = false) => pedir('/sincronizar', json('POST', { forzar }))

export const tramites = () => pedir('/tramites')
export const tramite = (id) => pedir(`/tramites/${id}`)
export const crearTramite = (datos) => pedir('/tramites', json('POST', datos))
export const editarTramite = (id, datos) => pedir(`/tramites/${id}`, json('PATCH', datos))
export const borrarTramite = (id) => pedir(`/tramites/${id}`, { method: 'DELETE' })
// El turno (día y hora) hace falta para tomarlo: es lo que dispara el aviso.
export const tomar = (id, turno) => pedir(`/tramites/${id}/tomar`, json('POST', turno || {}))
export const cambiarTurno = (id, turno) => pedir(`/tramites/${id}/turno`, json('POST', turno))
export const soltar = (id) => pedir(`/tramites/${id}/soltar`, { method: 'POST' })
export const cambiarEstado = (id, datos) => pedir(`/tramites/${id}/estado`, json('POST', datos))
export const ajustes = () => pedir('/ajustes')
export const guardarAjustes = (ajustes) => pedir('/ajustes', json('PUT', { ajustes }))

export const agregarNota = (id, texto) => pedir(`/tramites/${id}/notas`, json('POST', { texto }))
export const editarNota = (id, nota, texto) => pedir(`/tramites/${id}/notas/${nota}`, json('PATCH', { texto }))
export const borrarNota = (id, nota) => pedir(`/tramites/${id}/notas/${nota}`, { method: 'DELETE' })

// Devuelve el PDF como Blob. Va por POST porque lleva los datos que se
// completaron en el formulario.
export async function ddjj(id, datos) {
  const res = await pedir(`/tramites/${id}/ddjj`, { ...json('POST', datos), crudo: true })
  return res.blob()
}

export const usuarios = () => pedir('/usuarios')
export const crearUsuario = (datos) => pedir('/usuarios', json('POST', datos))
export const editarUsuario = (id, datos) => pedir(`/usuarios/${id}`, json('PATCH', datos))

// Cedula o titulo (PDF o foto): el archivo va crudo en el cuerpo. Devuelve lo
// leido; no guarda nada.
export async function leerDocumento(archivo) {
  const res = await fetch('/api/documentos/leer', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': archivo.type || 'application/octet-stream' },
    body: archivo,
  })
  const cuerpo = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(cuerpo.error || 'No se pudo leer el documento')
  return cuerpo
}

// DNI del comprador (foto del dorso o del frente). Devuelve lo leido.
export async function leerDni(archivo) {
  const res = await fetch('/api/documentos/dni', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': archivo.type || 'application/octet-stream' },
    body: archivo,
  })
  const cuerpo = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(cuerpo.error || 'No se pudo leer el DNI')
  return cuerpo
}

// Transferencia Digital del DNRPA: lo que falta cargar antes de bajar los
// datos para el bot, y el enlace de un uso con el que el bot los toma.
export const faltanDnrpa = (id) => pedir(`/tramites/${id}/dnrpa`)
export const enlaceBotDnrpa = (id) => pedir(`/tramites/${id}/dnrpa/enlace`, { method: 'POST' })
export const URL_BOT_DNRPA = '/api/dnrpa/bot.zip'
export const probarAviso = () => pedir('/avisos/prueba', { method: 'POST' })

// Titulo Digital: la CAT en PDF (o los tres datos a mano, o nada para
// reintentar) y el servidor lo baja del DNRPA. Tarda: hasta un par de minutos.
export async function bajarTitulo(id, cat) {
  const esArchivo = cat instanceof Blob
  const res = await fetch(`/api/tramites/${id}/titulo`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': esArchivo ? 'application/pdf' : 'application/json' },
    body: esArchivo ? cat : JSON.stringify(cat || {}),
  })
  const cuerpo = await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = new Error(cuerpo.error || 'No se pudo bajar el título')
    error.captura = cuerpo.captura
    error.tramite = cuerpo.tramite
    throw error
  }
  return cuerpo
}
export const urlTitulo = (id, descargar) => `/api/tramites/${id}/titulo.pdf${descargar ? '?descargar=1' : ''}`
export const urlCapturaTitulo = (id) => `/api/tramites/${id}/titulo/captura.png?t=${Date.now()}`

// Documentos guardados (titulo, CAT, DDJJ, Anexo 08 D).
export const documentosDeTramite = (id) => pedir(`/tramites/${id}/documentos`)
export const documentosDeVehiculo = (id) => pedir(`/vehiculos/${id}/documentos`)
export const urlDocumento = (id, descargar) => `/api/documentos/${id}${descargar ? '?descargar=1' : ''}`

// Adjunto de un tramite: el archivo crudo, con su nombre en un encabezado.
export async function adjuntar(id, archivo) {
  const res = await fetch(`/api/tramites/${id}/adjuntos`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': archivo.type || 'application/octet-stream', 'X-Nombre': encodeURIComponent(archivo.name || 'archivo') },
    body: archivo,
  })
  const cuerpo = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(cuerpo.error || 'No se pudo adjuntar el archivo')
  return cuerpo
}
export const borrarDocumento = (id) => pedir(`/documentos/${id}`, { method: 'DELETE' })

// Aviso de venta de una transferencia (a administración, para que facturen).
export const avisoVenta = (id, datos) => pedir(`/tramites/${id}/aviso-venta`, json('POST', datos))

// Todos los documentos, para la pantalla que los junta y los filtra.
export const documentos = () => pedir('/documentos')
export const renombrarDocumento = (id, nombre) => pedir(`/documentos/${id}`, json('PATCH', { nombre }))
// Repasa los adjuntos ya guardados: los lee y los renombra según de qué sean.
export const revisarDocumentos = () => pedir('/documentos/revisar', { method: 'POST' })
// Manda por mail la documentación de un trámite, adjunta.
export const mandarDocumentacion = (id, datos) => pedir(`/tramites/${id}/documentacion`, json('POST', datos))
