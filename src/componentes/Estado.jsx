import { useEffect, useRef, useState } from 'react'
import { diasDesde } from '../formato.js'

// SOLICITADO se parte en dos para quien mira: sin tomar es lo que espera a
// quien gestiona; tomado es que ya se esta preparando.
export function claveVisible(t) {
  if (t.estado === 'SOLICITADO') return t.gestor ? 'PREPARACION' : 'SIN_TOMAR'
  return t.estado
}

export const ESTADOS_VISIBLES = [
  { clave: 'SIN_TOMAR', nombre: 'Sin tomar' },
  { clave: 'PREPARACION', nombre: 'En preparación' },
  { clave: 'PRESENTADO', nombre: 'Presentado' },
  { clave: 'EN_ESPERA', nombre: 'En espera' },
  { clave: 'OBSERVADO', nombre: 'Observado' },
  { clave: 'TERMINADO', nombre: 'Terminado' },
]

export const nombreEstado = (clave) => ESTADOS_VISIBLES.find((e) => e.clave === clave)?.nombre || clave

// Desde cuando esta en el estado actual, que es lo que importa para saber si
// algo se quedo trabado.
export function desdeEstado(t) {
  if (t.estado === 'TERMINADO') return t.terminadoEn
  if (t.estado === 'SOLICITADO') return t.gestor ? t.tomadoEn : t.creadoEn
  return t.ultimoMovimiento
}

export function EstadoChip({ tramite, conDias = false }) {
  const clave = claveVisible(tramite)
  const dias = diasDesde(desdeEstado(tramite))
  return (
    <span className={`estado estado--${clave.toLowerCase()}`}>
      <i aria-hidden="true" />
      {nombreEstado(clave)}
      {conDias && clave !== 'TERMINADO' && dias > 0 && <small>{dias} {dias === 1 ? 'día' : 'días'}</small>}
    </span>
  )
}

// El chip del estado, pero para cambiarlo: se toca y salen los estados
// disponibles. Es el mismo camino que los pasos de abajo, a mano de quien
// mira la cabecera de la ficha.
export function SelectorEstado({ tramite, estados, conDias = false, onElegir, deshabilitado = false }) {
  const [abierto, setAbierto] = useState(false)
  const caja = useRef(null)

  useEffect(() => {
    if (!abierto) return
    const afuera = (e) => { if (!caja.current?.contains(e.target)) setAbierto(false) }
    const tecla = (e) => { if (e.key === 'Escape') setAbierto(false) }
    document.addEventListener('mousedown', afuera)
    document.addEventListener('keydown', tecla)
    return () => {
      document.removeEventListener('mousedown', afuera)
      document.removeEventListener('keydown', tecla)
    }
  }, [abierto])

  // "Solicitado" se llama "En preparación" cuando ya lo tomó alguien.
  const nombreDe = (clave) => (clave === 'SOLICITADO' && tramite.gestor ? 'En preparación' : nombreEstado(clave))
  const actual = claveVisible(tramite)
  const dias = diasDesde(desdeEstado(tramite))

  return (
    <div className="estado-elegir" ref={caja}>
      <button type="button" className={`estado estado--${actual.toLowerCase()}`}
              disabled={deshabilitado} aria-haspopup="true" aria-expanded={abierto}
              title="Cambiar el estado"
              onClick={() => setAbierto((x) => !x)}>
        <i aria-hidden="true" />
        {nombreEstado(actual)}
        {conDias && actual !== 'TERMINADO' && dias > 0 && <small>{dias} {dias === 1 ? 'día' : 'días'}</small>}
      </button>
      {abierto && (
        <ul className="estado-menu" role="menu">
          {estados.map((e) => (
            <li key={e.clave} role="none">
              <button type="button" role="menuitem"
                      className={`mi--${(e.clave === 'SOLICITADO' ? claveVisible({ ...tramite, estado: 'SOLICITADO' }) : e.clave).toLowerCase()}`}
                      aria-current={tramite.estado === e.clave}
                      onClick={() => { setAbierto(false); onElegir(e.clave) }}>
                <i aria-hidden="true" />
                {nombreDe(e.clave)}
                {tramite.estado === e.clave && <span className="apagado"> · ahora</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
