// De qué se trata un documento adjunto, mirando cómo empieza.
//
// Casi todo lo que se adjunta en un trámite dice qué es en su encabezado:
// "TITULO DEL AUTOMOTOR", "CONSTANCIA DE ASIGNACION DE TITULO", "INFORME DE
// DOMINIO". Con eso alcanza para ponerle un nombre y una etiqueta con
// sentido, en vez de dejarlo como "Adjunto".
//
// Se miran los PRIMEROS RENGLONES y no el documento entero: en el cuerpo de
// un boleto de compraventa aparece la palabra "título" y no por eso es un
// título. Las frases largas, que no se confunden con nada, se buscan un poco
// más abajo por si el encabezado viene cortado o con el logo en el medio.

const sinTildes = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '')

const ENCABEZADO = 5   // los primeros renglones: lo que dice qué es
const PRINCIPIO = 25   // un poco más abajo, por si el encabezado viene cortado

/**
 * Cada regla: qué busca, cómo se llama el tipo y con qué se nombra el
 * archivo. `soloEncabezado` es para las palabras sueltas, que en el cuerpo
 * de otro documento no significan nada.
 *
 * El orden importa dentro de cada pasada: la CAT dice "TITULO", así que va
 * antes que el título.
 */
const REGLAS = [
  { re: /CONSTANCIA DE ASIGNACION DE TITULO/, clase: 'CAT', nombre: 'Constancia de título', archivo: 'CAT' },
  { re: /TITULO DEL AUTOMOTOR|TITULO DIGITAL|DECRETO[\s-]*LEY 6582/, clase: 'TITULO', nombre: 'Título automotor', archivo: 'Titulo' },
  { re: /CEDULA DE IDENTIFICACION|CEDULA DEL AUTOMOTOR|CEDULA MERCOSUR/, clase: 'CEDULA', nombre: 'Cédula', archivo: 'Cedula' },
  { re: /INFORME (DE )?(ESTADO DE )?DOMINIO|ESTADO DE DOMINIO/, clase: 'INFORME', nombre: 'Informe de dominio', archivo: 'Informe-dominio' },
  { re: /SOLICITUD TIPO 08|FORMULARIO 08|SOLICITUD TIPO 02|FORMULARIO 02/, clase: 'SOLICITUD', nombre: 'Solicitud', archivo: 'Solicitud' },
  { re: /VERIFICACION (TECNICA|POLICIAL|DEL AUTOMOTOR)|CERTIFICADO DE VERIFICACION/, clase: 'VERIFICACION', nombre: 'Verificación', archivo: 'Verificacion' },
  { re: /BOLETO DE COMPRA ?-?VENTA/, clase: 'BOLETO', nombre: 'Boleto de compraventa', archivo: 'Boleto' },
  { re: /LIBRE (DE )?DEUDA/, clase: 'LIBRE_DEUDA', nombre: 'Libre deuda', archivo: 'Libre-deuda' },
  { re: /DECLARACION JURADA/, clase: 'DDJJ', nombre: 'Declaración jurada', archivo: 'DDJJ' },
  { re: /CERTIFICADO DE BAJA|BAJA DEL AUTOMOTOR/, clase: 'BAJA', nombre: 'Baja', archivo: 'Baja' },
  { re: /POLIZA|SEGURO AUTOMOTOR|COBERTURA/, soloEncabezado: true, clase: 'SEGURO', nombre: 'Seguro', archivo: 'Seguro' },
  { re: /\bFACTURA\b|COMPROBANTE DE PAGO|RECIBO\b/, soloEncabezado: true, clase: 'FACTURA', nombre: 'Factura', archivo: 'Factura' },
  // Las palabras sueltas van al final y solo en el encabezado: son las que
  // mas se confunden si aparecen en el cuerpo.
  { re: /\bTITULO\b/, soloEncabezado: true, clase: 'TITULO', nombre: 'Título automotor', archivo: 'Titulo' },
  { re: /\bCEDULA\b/, soloEncabezado: true, clase: 'CEDULA', nombre: 'Cédula', archivo: 'Cedula' },
  { re: /\bDNI\b|DOCUMENTO NACIONAL DE IDENTIDAD/, soloEncabezado: true, clase: 'DNI', nombre: 'DNI', archivo: 'DNI' },
]

export const CLASES = Object.fromEntries(REGLAS.map((r) => [r.clase, r.nombre]))

/**
 * @param {string} texto  lo que se pudo leer del documento
 * @returns {{ clase: string, nombre: string, archivo: string } | null}
 */
export function clasificar(texto) {
  const lineas = sinTildes(String(texto || '')).toUpperCase()
    .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean)
  if (!lineas.length) return null

  // Gana lo que aparece ANTES, no la primera regla de la lista: el
  // documento dice qué es arriba de todo. Así un boleto que en una cláusula
  // nombra "el título del automotor" sigue siendo un boleto, y una CAT no se
  // confunde con un título aunque la palabra esté en su encabezado.
  const primera = (texto, reglas) => {
    let mejor = null
    for (const r of reglas) {
      const donde = texto.search(r.re)
      if (donde >= 0 && (!mejor || donde < mejor.donde)) mejor = { donde, r }
    }
    return mejor && { clase: mejor.r.clase, nombre: mejor.r.nombre, archivo: mejor.r.archivo }
  }

  const encabezado = lineas.slice(0, ENCABEZADO).join(' \n ')
  const enElEncabezado = primera(encabezado, REGLAS)
  if (enElEncabezado) return enElEncabezado

  // Si el encabezado no dijo nada (un logo, una hoja membretada), se mira un
  // poco más abajo, pero solo las frases que no se confunden con nada.
  const principio = lineas.slice(0, PRINCIPIO).join(' \n ')
  return primera(principio, REGLAS.filter((r) => !r.soloEncabezado))
}
