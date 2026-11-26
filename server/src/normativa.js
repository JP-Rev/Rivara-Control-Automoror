import { db } from './db.js'
import { configMail, enviarMail } from './avisos.js'
import { armarMensaje } from './mail-plantilla.js'

// Normativa: las disposiciones y circulares de APROA, por el feed RSS que
// publica su propio sitio (es un WordPress: /feed/ son las ultimas diez
// publicaciones, que es justo lo que se ve en "Disposiciones y circulares").
//
// Antes se usaba un feed armado en rss.app, que dejo de andar cuando vencio
// la prueba gratis ("402 Trial expired"): el del sitio es oficial, gratis y
// no caduca. Con NORMATIVA_FEED_URL se puede apuntar a otro.
//
// El feed lo baja el servidor y no el navegador: el sitio no deja que otra
// pagina lo lea directo (CORS), y asi se pide una vez para todos. Se guarda
// en memoria NORMATIVA_MINUTOS (30 por defecto); si al renovarlo falla, se
// sigue mostrando lo ultimo que se leyo, con el aviso.
//
// Ademas el servidor lo mira solo cada NORMATIVA_CHEQUEO_MINUTOS y manda un
// mail cuando APROA publica algo nuevo, o cuando hace horas que el feed no
// se puede leer (ver "aviso por mail", al final).

const FEED_POR_DEFECTO = 'https://www.aproa.org.ar/feed/'
const TIMEOUT_MS = 15_000

let cache = null // { items, leidoEn, error }
let pidiendo = null

const ENTIDADES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
function decodificar(s) {
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTIDADES[n.toLowerCase()] ?? m)
}

// El contenido de <etiqueta>…</etiqueta>, con o sin CDATA.
function etiqueta(xml, nombre) {
  const m = xml.match(new RegExp(`<${nombre}(?:\\s[^>]*)?>([\\s\\S]*?)</${nombre}>`, 'i'))
  if (!m) return ''
  const cdata = m[1].match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/)
  return cdata ? cdata[1] : decodificar(m[1])
}

// La descripcion viene en HTML: a la pantalla va solo el texto. APROA
// termina cada una con el texto del enlace al PDF ("<- Bajar"), que sin el
// enlace no dice nada: se saca.
const textoPlano = (html) => decodificar(String(html || '').replace(/<[^>]*>/g, ' '))
  .replace(/\s+/g, ' ')
  .replace(/\s*[<←]-?\s*Bajar\s*$/i, '')
  .trim()

const enlaceSeguro = (u) => (/^https?:\/\//i.test(String(u || '').trim()) ? String(u).trim() : '')

/** RSS 2.0 (y Atom, por si el feed cambia) -> [{ titulo, enlace, fecha, resumen }] */
export function interpretarFeed(xml) {
  const texto = String(xml || '')
  const bloques = [...texto.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)].map((m) => m[1])
  const atom = !bloques.length ? [...texto.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi)].map((m) => m[1]) : []
  const items = [...bloques, ...atom].map((b) => {
    const enlaceAtom = (b.match(/<link[^>]*href="([^"]+)"/i) || [])[1]
    const fechaCruda = etiqueta(b, 'pubDate') || etiqueta(b, 'dc:date') || etiqueta(b, 'published') || etiqueta(b, 'updated')
    const fecha = fechaCruda && !Number.isNaN(Date.parse(fechaCruda)) ? new Date(fechaCruda).toISOString() : ''
    const resumen = textoPlano(etiqueta(b, 'description') || etiqueta(b, 'summary') || etiqueta(b, 'content'))
    return {
      titulo: textoPlano(etiqueta(b, 'title')) || '(sin título)',
      enlace: enlaceSeguro(etiqueta(b, 'link') || decodificar(enlaceAtom) || etiqueta(b, 'guid')),
      fecha,
      resumen: resumen.length > 400 ? `${resumen.slice(0, 397)}…` : resumen,
    }
  })
  // Lo mas nuevo arriba; lo que no tiene fecha, al final en el orden del feed.
  return items.sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''))
}

async function leerFeed(url) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { 'User-Agent': 'Rivara-Automotor/1.0 (lector de normativa)', Accept: 'application/rss+xml, application/xml, text/xml' },
  })
  if (!res.ok) throw new Error(`el feed respondió ${res.status}`)
  const items = interpretarFeed(await res.text())
  if (!items.length) throw new Error('el feed no trae ninguna disposición')
  return items
}

/** Lo que muestra la seccion Normativa. forzar: lee ya, sin esperar el cache. */
export async function obtenerNormativa({ forzar = false } = {}) {
  const url = (process.env.NORMATIVA_FEED_URL || FEED_POR_DEFECTO).trim()
  const minutos = Number(process.env.NORMATIVA_MINUTOS) || 30
  // Si la ultima lectura fallo, se reintenta recien a los 2 minutos: un feed
  // caido no se pide en cada visita.
  const vigente = cache && (cache.error
    ? Date.now() - Date.parse(cache.intentoEn) < 2 * 60_000
    : Date.now() - Date.parse(cache.leidoEn) < minutos * 60_000)
  if (vigente && !forzar) return { ...cache, fuente: url }

  // Dos pedidos a la vez comparten la misma lectura.
  if (!pidiendo) {
    pidiendo = leerFeed(url)
      .then((items) => {
        const ahora = new Date().toISOString()
        cache = { items, leidoEn: ahora, intentoEn: ahora, error: '' }
      })
      .catch((e) => {
        const error = `No se pudo leer el feed de normativa: ${e.name === 'TimeoutError' ? 'no respondió a tiempo' : e.message}.`
        const ahora = new Date().toISOString()
        cache = { items: cache?.items || [], leidoEn: cache?.leidoEn || '', intentoEn: ahora, error }
      })
      .finally(() => { pidiendo = null })
  }
  await pidiendo
  return { ...cache, fuente: url }
}

/* ------------------------- aviso por mail ------------------------- */

// Cada cuanto se mira el feed por su cuenta (sin que nadie entre a la app).
const CHEQUEO_MINUTOS = () => Math.max(5, Number(process.env.NORMATIVA_CHEQUEO_MINUTOS) || 60)
// No se avisa a la primera falla (puede ser un rato de internet): recien
// cuando lleva este tiempo caido. Despues, un recordatorio por dia.
const HORAS_PARA_AVISAR = () => Math.max(1, Number(process.env.NORMATIVA_FALLA_HORAS) || 2)
const HORA_MS = 60 * 60_000

// Lo que identifica una disposicion. Casi siempre el enlace; si no viene,
// la fecha y el titulo.
export const claveDe = (it) => it.enlace || `${it.fecha}|${it.titulo}`

/**
 * Anota las disposiciones del feed y devuelve las que no estaban.
 * La primera vez (tabla vacia) se anotan todas sin avisar: si no, al
 * instalar la app saldrian diez mails de normativa vieja.
 */
export function registrarYDetectarNuevas(items) {
  const anotar = db.prepare('INSERT OR IGNORE INTO normativa_vista (clave, titulo, fecha, enlace) VALUES (?, ?, ?, ?)')
  const conocidas = db.prepare('SELECT COUNT(*) AS n FROM normativa_vista').get().n
  const nuevas = []
  db.transaction(() => {
    for (const it of items) {
      if (anotar.run(claveDe(it), it.titulo, it.fecha, it.enlace).changes > 0) nuevas.push(it)
    }
  })()
  return conocidas === 0 ? [] : nuevas
}

const fechaCorta = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : 'sin fecha')

export function armarMailNuevas(items) {
  const una = items.length === 1
  return armarMensaje({
    asunto: una ? `Normativa nueva: ${items[0].titulo}` : `${items.length} normativas nuevas de APROA`,
    titulo: una ? 'Normativa nueva de APROA' : `${items.length} normativas nuevas de APROA`,
    intro: una ? 'APROA publicó una disposición nueva:' : `APROA publicó ${items.length} disposiciones nuevas:`,
    items: items.map((it) => ({
      titulo: `${it.titulo} (${fechaCorta(it.fecha)})`,
      detalle: it.resumen,
      enlace: it.enlace,
    })),
    nota: 'Están también en Normativa, en Trámites del Registro Automotor.',
  })
}

const estadoFeed = () => db.prepare('SELECT * FROM normativa_estado WHERE id = 1').get() || { fallando_desde: null, avisado_en: null }
const guardarEstado = (fallandoDesde, avisadoEn) =>
  db.prepare('INSERT INTO normativa_estado (id, fallando_desde, avisado_en) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET fallando_desde = excluded.fallando_desde, avisado_en = excluded.avisado_en')
    .run(fallandoDesde, avisadoEn)

/**
 * Decide si hay que avisar que el feed esta caido, sin mandar nada: avisa
 * recien cuando lleva horas fallando, y despues una vez por dia.
 */
export function avisoDeFalla(estado, ahora = new Date(), horas = HORAS_PARA_AVISAR()) {
  const desde = estado.fallando_desde ? Date.parse(estado.fallando_desde) : null
  if (!desde || ahora - desde < horas * HORA_MS) return false
  if (!estado.avisado_en) return true
  return ahora - Date.parse(estado.avisado_en) >= 24 * HORA_MS
}

async function revisarNormativa() {
  const { items, error, fuente } = await obtenerNormativa({ forzar: true })
  const c = configMail()
  const puedeAvisar = c.habilitado && Boolean(c.desde) && c.para.length > 0
  const ahora = new Date()
  const estado = estadoFeed()

  if (error) {
    const desde = estado.fallando_desde || ahora.toISOString()
    if (puedeAvisar && avisoDeFalla({ ...estado, fallando_desde: desde }, ahora)) {
      const horas = Math.round((ahora - Date.parse(desde)) / HORA_MS)
      try {
        await enviarMail(armarMensaje({
          asunto: 'No se puede leer la normativa de APROA',
          titulo: 'No se puede leer la normativa',
          aviso: true,
          intro: `Hace ${horas} h que la app no puede leer el feed de normativa de APROA.`,
          datos: [['Motivo', error], ['Feed', fuente]],
          nota: 'En la app se sigue mostrando lo último que se leyó. Si sigue así, llega un recordatorio por día.',
        }), c)
        guardarEstado(desde, ahora.toISOString())
        console.warn(`Aviso de feed de normativa caído enviado (${horas} h).`)
        return
      } catch (e) {
        console.warn(`No se pudo avisar que el feed de normativa falla: ${e.message}`)
      }
    }
    guardarEstado(desde, estado.avisado_en)
    return
  }

  // Volvio a andar: si se habia avisado, se avisa que se recupero.
  if (estado.fallando_desde) {
    if (puedeAvisar && estado.avisado_en) {
      await enviarMail(armarMensaje({
        asunto: 'La normativa de APROA se lee de nuevo',
        titulo: 'La normativa se lee de nuevo',
        intro: 'El feed de normativa de APROA volvió a responder.',
        datos: [['Feed', fuente]],
      }), c).catch((e) => console.warn(`No se pudo avisar la recuperación: ${e.message}`))
    }
    guardarEstado(null, null)
  }

  const nuevas = registrarYDetectarNuevas(items)
  if (!nuevas.length || !puedeAvisar) return
  try {
    await enviarMail(armarMailNuevas(nuevas), c)
    console.log(`Aviso de normativa nueva enviado: ${nuevas.map((n) => n.titulo).join(', ')}`)
  } catch (e) {
    // Ya quedaron anotadas: no se vuelve a avisar de estas. Es preferible a
    // repetir el mail en cada vuelta si el SMTP esta caido.
    console.warn(`No se pudo avisar la normativa nueva: ${e.message}`)
  }
}

export function iniciarNormativa() {
  const vuelta = () => revisarNormativa().catch((e) => console.warn(`Normativa: ${e.message}`))
  setInterval(vuelta, CHEQUEO_MINUTOS() * 60_000).unref()
  // Al arrancar, despues de la lectura de las planillas.
  setTimeout(vuelta, 20_000).unref()
}
