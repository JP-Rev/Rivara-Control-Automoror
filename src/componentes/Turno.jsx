import { useState } from 'react'
import Modal from './Modal.jsx'
import { hoyISO } from '../formato.js'

// El turno en el Registro: el día y la hora a la que hay que estar.
//
// Se pide antes de tomar un trámite, en todos los tipos: es lo que dispara
// el aviso por mail media hora antes. También se usa para corregirlo
// después, si lo corrieron de día.

export default function Turno({ tramite, catalogo, titulo, aceptar, onConfirmar, onCerrar }) {
  const [fecha, setFecha] = useState(tramite.turno?.fecha || hoyISO())
  const [hora, setHora] = useState(tramite.turno?.hora || '')
  const [error, setError] = useState('')
  const [enviando, setEnviando] = useState(false)

  async function enviar(e) {
    e.preventDefault()
    setError('')
    if (!fecha) return setError('Poné el día del turno.')
    if (!hora) return setError('Poné la hora del turno.')
    setEnviando(true)
    try {
      await onConfirmar({ turnoFecha: fecha, turnoHora: hora })
    } catch (err) {
      setError(err.message)
      setEnviando(false)
    }
  }

  const avisa = catalogo?.avisos?.habilitado

  return (
    <Modal titulo={`${titulo} · ${tramite.dominio}`} onCerrar={onCerrar}>
      <form className="forma" onSubmit={enviar}>
        <p className="nota">
          ¿Cuándo es el turno en el Registro? {avisa
            ? <>Media hora antes sale un aviso por mail a {catalogo.avisos.para.join(', ')}.</>
            : 'Queda anotado en el trámite.'}
        </p>
        <div className="forma-fila">
          <label className={!fecha ? 'dato-ddjj dato-ddjj--falta' : ''}>
            Día
            <input type="date" value={fecha} required onChange={(e) => setFecha(e.target.value)} />
          </label>
          <label className={!hora ? 'dato-ddjj dato-ddjj--falta' : ''}>
            Hora
            <input type="time" value={hora} required autoFocus onChange={(e) => setHora(e.target.value)} />
          </label>
        </div>

        {error && <p className="error" role="alert">{error}</p>}

        <div className="forma-acciones">
          <button type="submit" className="boton" disabled={enviando}>{enviando ? 'Guardando…' : aceptar}</button>
          <button type="button" className="boton boton-suave" onClick={onCerrar}>Cancelar</button>
        </div>
      </form>
    </Modal>
  )
}
