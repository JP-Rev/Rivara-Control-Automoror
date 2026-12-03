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
