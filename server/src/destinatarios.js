// A quiénes les puede mandar mail la app: la gente de la empresa que recibe
// los avisos (la venta de una unidad, la documentación de un trámite).
//
// Es una lista cerrada a propósito: en la pantalla se elige a quién va cada
// mail, pero solo entre estos. La app no sirve para mandarle mail a
// cualquiera, aunque alguien manipule el pedido.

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

// Lo guardado desde la pantalla pisa al .env; ver ajustes.js.
import { entorno } from './ajustes.js'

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
export function destinatariosSugeridos(env = entorno()) {
  return {
    para: listaDeDestinatarios(oPorDefecto(env.VENTA_AVISO_PARA, PARA_POR_DEFECTO)),
    cc: listaDeDestinatarios(oPorDefecto(env.VENTA_AVISO_CC, CC_POR_DEFECTO)),
  }
}

// De las direcciones que llegan de la pantalla, solo se aceptan las que estan
// en la lista configurada: la app no es para mandar mail a cualquier lado.
export function filtrarPermitidos(mails, env = entorno()) {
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
