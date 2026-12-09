// Lo que se configura desde la app y no desde el .env: a quienes van los
// avisos y cada cuanto. Vive en la base (tabla ajustes) y se edita en
// Usuarios → Avisos por mail, que es donde lo necesita quien usa la app.
//
// El .env sigue valiendo como valor inicial: un ajuste que nunca se guardo,
// o que se guardo vacio, cae en la variable de entorno y, si tampoco esta,
// en el valor por defecto del codigo. Asi nada se rompe al actualizar, y
// borrar un ajuste en la pantalla es volver a como estaba.
//
// Las credenciales del SMTP NO estan aca a proposito: son del servidor, no
// de la app, y no tienen que poder leerse ni cambiarse desde una pantalla.
import { db } from './db.js'

export const AJUSTES = [
  {
    clave: 'AVISO_TRANSFERENCIA_PARA', tipo: 'personas',
    nombre: 'Avisos de trámites',
    detalle: 'El aviso del turno (media hora antes) y el recordatorio de los trámites que no se mueven.',
  },
  {
    clave: 'RECORDATORIO_DIAS', tipo: 'numero', min: 1, max: 365,
    nombre: 'Recordar un trámite quieto a los',
    unidad: 'días sin movimiento',
  },
  {
    clave: 'PLACAS_AVISO_PARA', tipo: 'personas',
    nombre: 'Avisos Placas',
    detalle: 'Placas provisorias de una reposición. Si queda vacío, va a los avisos de trámites.',
  },
  {
    clave: 'PLACAS_AVISO_DIAS', tipo: 'numero', min: 1, max: 365,
    nombre: 'Avisar por las placas provisorias a los',
    unidad: 'días de presentado el trámite',
  },
  {
    clave: 'VENTA_AVISO_PARA', tipo: 'personas',
    nombre: 'Aviso de venta · Para',
    detalle: 'Los que aparecen tildados al avisar una transferencia. También son los únicos a los que la app acepta mandar la documentación de un trámite.',
  },
  {
    clave: 'VENTA_AVISO_CC', tipo: 'personas',
    nombre: 'Aviso de venta · Copia',
  },
]

const CLAVES = new Set(AJUSTES.map((a) => a.clave))
export const ajusteDe = (clave) => AJUSTES.find((a) => a.clave === clave)

/** Lo guardado en la base, tal cual: { clave: valor }. */
export function leerAjustes() {
  // Si la tabla todavia no existe (base recien creada antes de migrate(), o
  // un test que no arma el esquema) vale lo mismo que no haber guardado
  // nada: se cae en el .env.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ajustes'").get()) return {}
  const salida = {}
  for (const f of db.prepare('SELECT clave, valor FROM ajustes').all()) salida[f.clave] = f.valor
  return salida
}

/**
 * El entorno que ven los modulos de avisos: process.env con lo guardado
 * encima. Un ajuste vacio no pisa nada (vale lo mismo que no estar).
 */
export function entorno() {
  const salida = { ...process.env }
  for (const [clave, valor] of Object.entries(leerAjustes())) {
    if (CLAVES.has(clave) && String(valor).trim()) salida[clave] = valor
  }
  return salida
}

/** Guarda lo que vino de la pantalla. Vacío = borrarlo y volver al .env. */
export const guardarAjustes = db.transaction((cambios, usuarioId = null) => {
  const poner = db.prepare(`
    INSERT INTO ajustes (clave, valor, usuario_id, actualizado_en) VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, usuario_id = excluded.usuario_id,
                                     actualizado_en = excluded.actualizado_en
  `)
  const sacar = db.prepare('DELETE FROM ajustes WHERE clave = ?')
  for (const [clave, valor] of Object.entries(cambios || {})) {
    if (!CLAVES.has(clave)) continue
    if (String(valor ?? '').trim()) poner.run(clave, String(valor).trim(), usuarioId)
    else sacar.run(clave)
  }
})
