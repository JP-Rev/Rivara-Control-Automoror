import { extraerTexto, interpretar } from './documentos.js'

// Los adjuntos llegan con el nombre que les puso el celular, el escáner o el
// sistema de donde salieron: "404e19ff-8e8f-4be9-b5cb-249b4068ad26.pdf",
// "IMG_20261130_101530.jpg", "scan0001.pdf". Esos nombres no dicen nada en
// una lista de documentos, asi que se reemplazan por uno con sentido.
//
// Solo se tocan los nombres que no dicen nada: si alguien subio
// "Boleto de compraventa firmado.pdf", ese nombre se respeta.

const EXTENSIONES = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
}

export const extensionDe = (nombre, mime) => {
  const delNombre = (String(nombre || '').match(/\.([a-z0-9]{1,5})$/i) || [])[1]
  return (delNombre || EXTENSIONES[mime] || '').toLowerCase()
}

const sinExtension = (nombre) => String(nombre || '').replace(/\.[a-z0-9]{1,5}$/i, '').trim()

// Nombres que no aportan nada. Son los que generan los aparatos y los
// sistemas: un UUID, una fecha con hora, un "documento (1)", "scan0001".
const SIN_SENTIDO = [
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, // UUID
  /^[0-9a-f]{16,}$/i, // un hash
  /^[\d\s._-]+$/, // solo numeros, fechas, guiones
  // "documento", "scan0001", "documento (1)", "IMG_20261130_101530".
  /^(img|image|imagen|foto|photo|pxl|dsc|scan|escaneo|doc|documento|archivo|file|adjunto|download|descarga|captura|screenshot)(?:[\s._()-]*\d+)*[\s._()-]*$/i,
  /^whatsapp (image|document|audio)/i,
  /^(imagen|documento) de whatsapp/i,
]

export function nombreSinSentido(nombre) {
  const base = sinExtension(nombre)
  if (!base) return true
  if (base.length > 60) return true // una ristra larga del sistema de origen
  return SIN_SENTIDO.some((re) => re.test(base))
}

const COMO_SE_LLAMA = { TITULO: 'Titulo', CEDULA: 'Cedula' }

/**
 * Como deberia llamarse un adjunto. Si el nombre que trajo dice algo, se
 * respeta. Si no, se mira QUE es: un titulo o una cedula se reconocen por su
 * texto, y el nombre sale de ahi ("Titulo-AE229CF.pdf"). Lo que no se
 * reconoce queda con el dominio y la fecha, que siempre es mejor que un UUID.
 *
 * @param {Buffer} datos
 * @param {{ nombre: string, mime: string, dominio: string, fecha?: Date }} info
 */
export async function nombrarAdjunto(datos, { nombre, mime, dominio, fecha = new Date() }) {
  if (!nombreSinSentido(nombre)) return { nombre, renombrado: false }

  const ext = extensionDe(nombre, mime) || 'bin'
  let lectura = null
  // Leer el documento cuesta (un PDF es rapido; una foto pasa por OCR y
  // tarda unos segundos): solo cuando hace falta y si no es enorme.
  if (/^(application\/pdf|image\/)/.test(mime) && datos.length <= 8 * 1024 * 1024) {
    try {
      const { texto } = await extraerTexto(datos)
      lectura = interpretar(texto)
    } catch {
      lectura = null
    }
  }

  const que = COMO_SE_LLAMA[lectura?.documento]
  const patente = lectura?.dominio || dominio || ''
  if (que) return { nombre: [que, patente].filter(Boolean).join('-') + `.${ext}`, renombrado: true, reconocido: lectura.documento }

  const dia = fecha.toISOString().slice(0, 10)
  return { nombre: ['Adjunto', patente, dia].filter(Boolean).join('-') + `.${ext}`, renombrado: true }
}
