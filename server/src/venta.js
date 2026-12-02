import { tipoDe } from './catalogo.js'
import { armarMensaje, urlTramite } from './mail-plantilla.js'

// Aviso de venta: cuando se carga la transferencia de una unidad vendida, se
// le avisa a administracion para que la facturen. Sale del mismo relay que el
// resto (remitente rivaras-a@rivara.com.ar), pero no va a la direccion fija
// de los avisos: va a la gente que se elige en cada envio.
//
// El texto sigue el mail que se mandaba a mano:
//
//   Venta Semirremolque AE550ZM
//   Buenas, les molesto para ir facturando este semi que se vendio a Sosa.
//   Va facturado a nombre de Ferro Delia (Prod 18811) - US$28600 Final - TC 1517
//
// Todos los datos de la venta son opcionales: lo que no se completa, no sale
// en el mail.

// Quienes aparecen tildados por defecto. Se pueden cambiar sin tocar el
// codigo con VENTA_AVISO_PARA y VENTA_AVISO_CC, en el formato
// "Nombre <mail@dominio>, Otro Nombre <otro@dominio>".
const PARA_POR_DEFECTO = [
  'Regina Frascino <regina@rivara.com.ar>',
  'Mauricio Mazzini <mauricio.mazzini@latranqueraverde.com.ar>',
  'Tomás Ischioli <tomas.ischioli@rivara.com.ar>',
  'Rubén Bruno <rubenbruno@rivara.com.ar>',
  'Franco García <francogarcia@rivara.com.ar>',
  'Julián Gazzotti <julian.gazzotti@rivara.com.ar>',
  'Mariana Rimoli <marianar@rivara.com.ar>',
].join(', ')
// En copia va tambien quien suele mandar el aviso, para que le quede en su
// casilla: el remitente es rivaras-a, asi que si no esta en la lista no
// recibe nada.
const CC_POR_DEFECTO = [
  'Claudia Gallo <claudia@rivara.com.ar>',
  'Juan Pablo Reale <jreale@rivara.com.ar>',
].join(', ')

const MAIL = /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/

/** "Nombre <mail>, otro@x.com" -> [{ nombre, mail }], sin repetidos. */
export function listaDeDestinatarios(texto) {
  const vistos = new Set()
  return String(texto || '').split(',').map((x) => x.trim()).filter(Boolean)
    .map((entrada) => {
      const m = entrada.match(/^(.*?)\s*<([^>]+)>$/)
      const mail = (m ? m[2] : entrada).trim()
      return { nombre: (m ? m[1] : '').trim() || mail, mail }
    })
    .filter((d) => MAIL.test(d.mail) && !vistos.has(d.mail.toLowerCase()) && vistos.add(d.mail.toLowerCase()))
}

// Una variable vacia vale lo mismo que no estar: el compose define
// VENTA_AVISO_PARA: ${VENTA_AVISO_PARA:-}, asi que en el contenedor SIEMPRE
// existe, vacia, cuando no esta en el .env.
const oPorDefecto = (valor, porDefecto) => (String(valor ?? '').trim() ? valor : porDefecto)

/** A quienes propone la pantalla: los de siempre, ya tildados. */
export function destinatariosSugeridos(env = process.env) {
  return {
    para: listaDeDestinatarios(oPorDefecto(env.VENTA_AVISO_PARA, PARA_POR_DEFECTO)),
    cc: listaDeDestinatarios(oPorDefecto(env.VENTA_AVISO_CC, CC_POR_DEFECTO)),
  }
}

// De las direcciones que llegan de la pantalla, solo se aceptan las que estan
// en la lista configurada: la app no es para mandar mail a cualquier lado.
export function filtrarPermitidos(mails, env = process.env) {
  const { para, cc } = destinatariosSugeridos(env)
  const permitidos = new Map([...para, ...cc].map((d) => [d.mail.toLowerCase(), d]))
  const salida = []
  const vistos = new Set()
  for (const m of mails || []) {
    const clave = String(m || '').trim().toLowerCase()
    const d = permitidos.get(clave)
    if (d && !vistos.has(clave)) { salida.push(d); vistos.add(clave) }
  }
  return salida
}

export const CAMPOS_VENTA = ['vendidoA', 'facturadoA', 'productor', 'moneda', 'monto', 'tipoCambio', 'nota']

const MONEDAS = { USD: 'US$', ARS: '$' }

// El monto puede venir escrito de varias formas: "28600", "28.600" (miles a
// la argentina), "28.600,50" o "28600.5" (como lo manda un campo numerico).
// Con un solo punto y tres digitos atras son miles; en cualquier otro caso,
// decimales.
function aNumero(crudo) {
  const s = String(crudo ?? '').trim().replace(/\s/g, '')
  if (!s) return NaN
  if (s.includes(',')) return Number(s.replace(/\./g, '').replace(',', '.'))
  const partes = s.split('.')
  if (partes.length > 2 || (partes.length === 2 && partes[1].length === 3)) return Number(partes.join(''))
  return Number(s)
}

// 28600 -> "28.600"; 28600.5 -> "28.600,50". Lo que no sea un numero sale tal
// cual: un "a convenir" escrito a mano tiene que pasar igual.
export function importe(monto, moneda) {
  const n = aNumero(monto)
  const simbolo = MONEDAS[moneda] || ''
  if (!String(monto ?? '').trim()) return ''
  if (!Number.isFinite(n)) return `${simbolo} ${monto}`.trim()
  const formateado = n.toLocaleString('es-AR', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })
  return `${simbolo} ${formateado}`.trim()
}

// "Semirremolque", "Camión"... para el asunto, de lo que diga la flota.
function queEs(vehiculo) {
  const registral = (vehiculo?.tipoRegistral || '').trim()
  if (registral) {
    const t = registral.toLowerCase()
    return t.charAt(0).toUpperCase() + t.slice(1)
  }
  return { CAMION: 'Camión', CAMIONETA: 'Camioneta', ACOPLADO: 'Acoplado' }[vehiculo?.categoria] || 'Unidad'
}

/**
 * @param {object} t  tramite publico (con vehiculo)
 * @param {object} v  datos de la venta (todos opcionales)
 */
export function armarAvisoVenta(t, v = {}) {
  const cosa = queEs(t.vehiculo)
  // "Ferro Delia (Prod 18811)", como se escribia a mano.
  const facturado = [v.facturadoA, v.productor && `(Prod ${v.productor})`].filter(Boolean).join(' ')
  const plata = importe(v.monto, v.moneda)
  return armarMensaje({
    asunto: `Venta ${cosa} ${t.dominio}`,
    titulo: `Venta ${cosa} ${t.dominio}`,
    // "unidad" y no el tipo: sirve para cualquiera (el camion, la camioneta)
    // sin tener que acertarle al genero, y el tipo ya esta en el asunto.
    intro: `Se informa la venta de la unidad ${t.dominio}${v.vendidoA ? ` a ${v.vendidoA}` : ''}, para su facturación.`,
    datos: [
      ['Dominio', t.dominio],
      ['Unidad', [t.vehiculo?.marca, t.vehiculo?.modelo].filter(Boolean).join(' ')],
      ['Comprador', v.vendidoA],
      ['Facturar a nombre de', facturado],
      ['Importe final', plata],
      ['Tipo de cambio', v.tipoCambio],
    ],
    boton: { texto: `Abrir el trámite #${t.id}`, url: urlTramite(t.id) },
    nota: v.nota || `Trámite de ${tipoDe(t.tipo)?.nombre?.toLowerCase() || 'transferencia'} cargado en Trámites del Registro Automotor.`,
  })
}
