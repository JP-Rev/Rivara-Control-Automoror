import { useEffect, useState } from 'react'
import * as api from '../api.js'
import Modal from './Modal.jsx'
import { Icono } from '../iconos.jsx'

/* A quiénes van los avisos por mail y cada cuánto.
 *
 * Antes esto estaba en el .env del servidor: para cambiar un destinatario
 * había que entrar por SSH y reiniciar el contenedor. Ahora se guarda en la
 * base y se edita acá; el .env queda como valor inicial, así que vaciar un
 * campo es volver a lo que diga el servidor.
 *
 * Las credenciales del SMTP NO se editan acá a propósito: son del servidor.
 */

// "Nombre <mail>, otro@x.com" ⇄ [{ nombre, mail }]
const aLista = (texto) => String(texto || '').split(',').map((x) => x.trim()).filter(Boolean)
  .map((entrada) => {
    const m = entrada.match(/^(.*?)\s*<([^>]+)>$/)
    return m ? { nombre: m[1].trim(), mail: m[2].trim() } : { nombre: '', mail: entrada }
  })
const aTexto = (gente) => gente.filter((d) => d.mail.trim())
  .map((d) => (d.nombre.trim() ? `${d.nombre.trim()} <${d.mail.trim()}>` : d.mail.trim()))
  .join(', ')

function Gente({ campo, valor, efectivo, onCambio }) {
  // Las filas viven acá y no se derivan del texto guardado: una fila recién
  // agregada todavía no tiene mail, y al serializarla se perdía sola.
  const [gente, setGente] = useState(() => aLista(valor))
  const poner = (filas) => { setGente(filas); onCambio(aTexto(filas)) }
  const cambiar = (i, parte, v) => poner(gente.map((d, j) => (j === i ? { ...d, [parte]: v } : d)))
  return (
    <div className="ajuste">
      <div className="ajuste-cabeza">
        <strong>{campo.nombre}</strong>
        {campo.detalle && <small className="apagado">{campo.detalle}</small>}
      </div>
      {gente.length === 0 && (
        <p className="nota">
          Sin nadie cargado: se usa lo que diga el servidor
          {efectivo?.length ? <> — hoy, <b>{efectivo.join(', ')}</b></> : null}.
        </p>
      )}
      <ul className="gente">
        {gente.map((d, i) => (
          <li key={i}>
            <input type="text" value={d.nombre} placeholder="Nombre (opcional)" aria-label="Nombre"
                   onChange={(e) => cambiar(i, 'nombre', e.target.value)} />
            <input type="email" value={d.mail} placeholder="mail@rivara.com.ar" aria-label="Mail"
                   onChange={(e) => cambiar(i, 'mail', e.target.value)} />
            <button type="button" className="link" title="Sacar de la lista"
                    onClick={() => poner(gente.filter((_, j) => j !== i))}>
              Sacar
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="boton boton-chico boton-suave"
              onClick={() => poner([...gente, { nombre: '', mail: '' }])}>
        <Icono clave="mas" tamano={14} /> Agregar a alguien
      </button>
    </div>
  )
}

export default function AjustesAvisos({ onCerrar }) {
  const [datos, setDatos] = useState(null)
  const [valores, setValores] = useState({})
  const [error, setError] = useState('')
  const [aviso, setAviso] = useState('')
  const [guardando, setGuardando] = useState(false)
  // Cambia al guardar: remonta las listas para que muestren lo normalizado.
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let vivo = true
    api.ajustes()
      .then((r) => { if (vivo) { setDatos(r); setValores(r.guardados) } })
      .catch((e) => vivo && setError(e.message))
    return () => { vivo = false }
  }, [])

  const poner = (clave, valor) => { setAviso(''); setValores((v) => ({ ...v, [clave]: valor })) }

  const guardar = async (e) => {
    e.preventDefault()
    setGuardando(true)
    setError('')
    try {
      // Se mandan todos los campos: uno vacío es "borralo y usá el .env".
      const ajustes = Object.fromEntries(datos.campos.map((c) => [c.clave, valores[c.clave] || '']))
      const r = await api.guardarAjustes(ajustes)
      setDatos(r)
      setValores(r.guardados)
      setVersion((v) => v + 1)
      setAviso('Guardado. Los próximos avisos salen con esto.')
    } catch (err) {
      setError(err.message)
    } finally {
      setGuardando(false)
    }
  }

  const campo = (clave) => datos.campos.find((c) => c.clave === clave)
  const numero = (clave) => {
    const c = campo(clave)
    return (
      <label className="ajuste-numero">
        <span>{c.nombre}</span>
        <input type="number" min={c.min} max={c.max} value={valores[c.clave] || ''}
               placeholder={clave === 'PLACAS_AVISO_DIAS' ? String(datos.avisos.placas.dias) : String(datos.avisos.diasRecordatorio)}
               onChange={(e) => poner(c.clave, e.target.value)} />
        <small className="apagado">{c.unidad}</small>
      </label>
    )
  }

  return (
    <Modal titulo="Avisos por mail" tamano="ancho" onCerrar={onCerrar}>
      {!datos ? (
        error ? <p className="nota error">{error}</p> : <p className="aviso">Cargando…</p>
      ) : (
        <form className="ajustes" onSubmit={guardar}>
          <p className="nota">
            {datos.avisos.habilitado
              ? <>Los avisos salen de <b>{datos.avisos.desde}</b> por <b>{datos.avisos.servidor}</b>.</>
              : <>Los avisos están <b>apagados</b>: falta <code>SMTP_HABILITADO=true</code> y <code>SMTP_FROM</code> en el <code>.env</code> del servidor.</>}
            {' '}Un campo vacío usa lo que diga el servidor.
          </p>

          <Gente key={`AVISO_TRANSFERENCIA_PARA-${version}`} campo={campo('AVISO_TRANSFERENCIA_PARA')} valor={valores.AVISO_TRANSFERENCIA_PARA || ''}
                 efectivo={datos.avisos.para} onCambio={(v) => poner('AVISO_TRANSFERENCIA_PARA', v)} />
          {numero('RECORDATORIO_DIAS')}

          <hr />
          <Gente key={`PLACAS_AVISO_PARA-${version}`} campo={campo('PLACAS_AVISO_PARA')} valor={valores.PLACAS_AVISO_PARA || ''}
                 efectivo={datos.avisos.placas.para} onCambio={(v) => poner('PLACAS_AVISO_PARA', v)} />
          {numero('PLACAS_AVISO_DIAS')}

          <hr />
          <Gente key={`VENTA_AVISO_PARA-${version}`} campo={campo('VENTA_AVISO_PARA')} valor={valores.VENTA_AVISO_PARA || ''}
                 efectivo={datos.venta.para.map((d) => d.mail)} onCambio={(v) => poner('VENTA_AVISO_PARA', v)} />
          <Gente key={`VENTA_AVISO_CC-${version}`} campo={campo('VENTA_AVISO_CC')} valor={valores.VENTA_AVISO_CC || ''}
                 efectivo={datos.venta.cc.map((d) => d.mail)} onCambio={(v) => poner('VENTA_AVISO_CC', v)} />

          {error && <p className="nota error" role="alert">{error}</p>}
          {aviso && <p className="nota ok" role="status">{aviso}</p>}
          <div className="forma-acciones">
            <button type="submit" className="boton" disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar'}</button>
            <button type="button" className="boton boton-suave" onClick={onCerrar}>Cerrar</button>
          </div>
        </form>
      )}
    </Modal>
  )
}
