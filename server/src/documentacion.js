import { tipoDe } from './catalogo.js'
import { armarMensaje, urlTramite } from './mail-plantilla.js'

// Mandar por mail la documentación de un trámite terminado: el título que
// bajó la app, la CAT, la DDJJ, el Anexo 08 D y lo que se haya adjuntado.
//
// Los archivos van ADJUNTOS al mail, no como enlaces: quien lo recibe no
// necesariamente entra a la app, y un enlace a 192.168.0.200 no sirve fuera
// de la red. Los documentos siguen guardados en el trámite y se ven en la
// ficha del dominio, así que el mail es una copia, no el único lugar donde
// quedan.

// Office 365 corta los mails grandes. Se deja margen porque adjuntar un
// archivo lo agranda un tercio (va codificado en texto).
export const MAXIMO_ADJUNTOS = 20 * 1024 * 1024

export const pesoDe = (docs) => docs.reduce((n, d) => n + (d.bytes ?? d.datos?.length ?? 0), 0)

// En KB cuando son chicos: "0.0 MB" no le dice nada a nadie.
const enMegas = (bytes) => (bytes >= 1024 * 1024
  ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
  : `${Math.max(1, Math.round(bytes / 1024))} KB`)

/** Si entran o no en un mail. */
export function revisarPeso(docs) {
  const peso = pesoDe(docs)
  if (peso <= MAXIMO_ADJUNTOS) return null
  return `Los documentos elegidos pesan ${enMegas(peso)} y el máximo es ${enMegas(MAXIMO_ADJUNTOS)}. Mandá menos archivos.`
}

/**
 * @param {object} t     tramite publico (con vehiculo)
 * @param {object[]} docs  [{ nombre, tipoNombre, bytes }]
 * @param {string} nota  texto libre de quien lo manda
 */
export function armarMailDocumentacion(t, docs, nota = '') {
  const tipo = tipoDe(t.tipo)?.nombre || t.tipo
  const unidad = [t.vehiculo?.marca, t.vehiculo?.modelo].filter(Boolean).join(' ')
  return armarMensaje({
    asunto: `${tipo} ${t.dominio} · documentación`,
    titulo: `${tipo} de ${t.dominio}`,
    intro: `Terminó el trámite de ${tipo.toLowerCase()} de ${t.dominio}. Va adjunta la documentación.`,
    datos: [
      ['Dominio', t.dominio],
      ['Unidad', unidad],
      ['Trámite', tipo],
      ['Nº del Registro', t.nroRegistro],
      ['Adjuntos', `${docs.length} archivo${docs.length === 1 ? '' : 's'} (${enMegas(pesoDe(docs))})`],
    ],
    // Que diga qué va adjunto: en el celular no siempre se ven los adjuntos.
    items: docs.map((d) => ({ titulo: d.nombre, detalle: d.tipoNombre })),
    boton: { texto: `Abrir el trámite #${t.id}`, url: urlTramite(t.id) },
    nota: nota || 'La documentación queda también en la ficha del dominio, en Trámites del Registro Automotor.',
  })
}
