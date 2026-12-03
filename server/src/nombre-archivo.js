import { extraerTexto, interpretar } from './documentos.js'
import { clasificar } from './clasificar.js'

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

// Leer un PDF es rapido (pdftotext); una foto pasa por OCR y tarda unos
// segundos. Por eso los PDF se leen siempre (para saber de que se tratan) y
// las fotos solo cuando hace falta ponerles nombre.
const LIMITE_LECTURA = 8 * 1024 * 1024

async function leer(datos, mime) {
  if (datos.length > LIMITE_LECTURA) return null
  if (!/^(application\/pdf|image\/)/.test(mime)) return null
  try {
    const { texto } = await extraerTexto(datos)
    return { texto, clase: clasificar(texto), dominio: interpretar(texto).dominio }
  } catch {
    return null
  }
}

/**
 * Como deberia llamarse un adjunto y de que se trata.
 *
 * El nombre solo se cambia si el que trajo no dice nada: si alguien subio
 * "Boleto firmado.pdf", ese nombre queda. Lo que SI se mira siempre (en los
 * PDF) es de que se trata, para que la lista no diga "Adjunto" en un titulo.
 *
 * @param {Buffer} datos
 * @param {{ nombre: string, mime: string, dominio: string, fecha?: Date }} info
 */
export async function nombrarAdjunto(datos, { nombre, mime, dominio, fecha = new Date() }) {
  const hayQueNombrar = nombreSinSentido(nombre)
  const esPdf = mime === 'application/pdf'
  const lectura = (hayQueNombrar || esPdf) ? await leer(datos, mime) : null
  const clase = lectura?.clase || null

  if (!hayQueNombrar) return { nombre, renombrado: false, clase }

  const ext = extensionDe(nombre, mime) || 'bin'
  const patente = lectura?.dominio || dominio || ''
  if (clase) {
    return { nombre: [clase.archivo, patente].filter(Boolean).join('-') + `.${ext}`, renombrado: true, clase }
  }
  const dia = fecha.toISOString().slice(0, 10)
  return { nombre: ['Adjunto', patente, dia].filter(Boolean).join('-') + `.${ext}`, renombrado: true, clase: null }
}

/**
 * Lo mismo para un documento ya guardado. Siempre devuelve con que dejarlo,
 * aunque no se haya reconocido nada: asi queda anotado como revisado y no se
 * vuelve a leer (una foto cuesta varios segundos de OCR).
 */
export async function revisarGuardado({ datos, nombre, mime, dominio }) {
  const puesto = await nombrarAdjunto(datos, { nombre, mime, dominio }).catch(() => null)
  return {
    nombre: puesto?.renombrado ? puesto.nombre : nombre,
    clase: puesto?.clase || null,
  }
}
