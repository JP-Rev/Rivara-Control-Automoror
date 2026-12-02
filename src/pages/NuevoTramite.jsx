import { useState } from 'react'
import * as api from '../api.js'
import DominioInput from '../componentes/DominioInput.jsx'
import { EstadoChip } from '../componentes/Estado.jsx'
import Modal from '../componentes/Modal.jsx'
import Selector from '../componentes/Selector.jsx'
import SiNo, { VOLUNTAD_DE_PAGO } from '../componentes/SiNo.jsx'
import AvisoVenta, { VENTA_VACIA, destinatariosIniciales, mandarAvisoVenta } from '../componentes/AvisoVenta.jsx'

// Alta de un tramite. Lo minimo es el dominio y que hay que hacer: el resto
// lo completa quien lo gestiona. Los dos campos se buscan escribiendo: el
// dominio por patente, chofer, unidad o marca; el tramite por como lo dice la
// gente ("chapa", "cédula verde", "08").
export default function NuevoTramite({ catalogo, vehiculos, tramites = [], dominioInicial = '', onCreado, onAbrir, onAgregarVehiculo, onCerrar }) {
  const [dominio, setDominio] = useState(dominioInicial)
  // Reposicion de placas por defecto: es, por lejos, el que mas se carga.
  const [tipo, setTipo] = useState('REPOSICION_PLACAS')
  const [motivo, setMotivo] = useState('')
  const [observaciones, setObservaciones] = useState('')
  // Transferencias: voluntad de pago (Disp. 142/2024), sale en el Anexo 08 D.
  const [pago, setPago] = useState({ sellos: '', patentes: '', infracciones: '' })
  // Transferencias: avisarle a administracion que se vendio, para facturar.
  const [avisar, setAvisar] = useState(false)
  const [venta, setVenta] = useState(VENTA_VACIA)
  const [elegidos, setElegidos] = useState(() => destinatariosIniciales(catalogo))
  const [error, setError] = useState('')
  const [enviando, setEnviando] = useState(false)

  const def = catalogo.tipos.find((t) => t.clave === tipo)
  const listo = dominio && tipo && (tipo !== 'OTRO' || observaciones.trim())

  // Lo que ese dominio ya tiene en curso: el error mas comun es cargar dos
  // veces lo mismo desde dos personas distintas.
  const abiertos = dominio ? tramites.filter((t) => t.dominio === dominio && t.estado !== 'TERMINADO') : []
  const repetido = abiertos.find((t) => t.tipo === tipo)

  async function enviar(e) {
    e.preventDefault()
    setError('')
    if (!dominio) return setError('Elegí el vehículo de la lista de la flota.')
    if (!tipo) return setError('Elegí qué trámite hay que hacer.')
    setEnviando(true)
    try {
      const { tramite } = await api.crearTramite({
        dominio, tipo, motivo: def?.motivo ? motivo : '', observaciones,
        ...(def?.anexo08d ? { transferencia: pago } : {}),
      })
      // El trámite ya quedó cargado: si el mail falla, se avisa pero no se
      // pierde la carga (se puede reintentar desde el trámite).
      let aviso = ''
      if (avisar && def?.vendedor) {
        try {
          aviso = await mandarAvisoVenta(tramite.id, venta, elegidos)
        } catch (err) {
          aviso = `El trámite quedó cargado, pero no se pudo mandar el aviso de venta: ${err.message}`
        }
      }
      onCreado(tramite, aviso)
    } catch (err) {
      setError(err.message)
      setEnviando(false)
    }
  }

  return (
    <Modal titulo="Nuevo trámite" tamano="medio" onCerrar={onCerrar}>
      <form className="forma" onSubmit={enviar}>
        <label>
          Dominio
          <DominioInput valor={dominioInicial} onCambio={setDominio} vehiculos={vehiculos} autoFocus={!dominioInicial}
                        onAgregar={onAgregarVehiculo} />
        </label>

        {abiertos.length > 0 && (
          <div className={`nota ${repetido ? 'error' : ''}`}>
            <p>
              {repetido
                ? <>Ese dominio ya tiene un trámite de <b>{def?.nombre.toLowerCase()}</b> abierto. ¿No es el mismo?</>
                : <>{dominio} ya tiene {abiertos.length === 1 ? 'un trámite abierto' : `${abiertos.length} trámites abiertos`}:</>}
            </p>
            <ul className="mini-lista">
              {abiertos.map((t) => (
                <li key={t.id}>
                  <button type="button" onClick={() => onAbrir(t.id)}>
                    <span>#{t.id} · {catalogo.tipos.find((x) => x.clave === t.tipo)?.nombre}</span>
                    <EstadoChip tramite={t} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <label>
          ¿Qué hay que hacer?
          <Selector valor={tipo} opciones={catalogo.tipos} onCambio={setTipo}
                    placeholder="Escribí: transferencia, chapa, cédula, título, venta…" />
        </label>

        {def?.motivo && (
          <label>
            <span>Motivo <span className="apagado">(si no lo sabés, dejalo; lo completa quien gestiona)</span></span>
            <Selector valor={motivo} opciones={catalogo.motivos} onCambio={setMotivo} placeholder="Extravío, robo o deterioro" />
            {motivo === 'EXTRAVIO' && (
              <small className="ayuda-campo">Por extravío se presenta la DDJJ de la Disposición 235/03: se imprime desde el trámite, con los datos del vehículo.</small>
            )}
          </label>
        )}

        <label>
          <span>Observaciones {tipo === 'OTRO' ? '' : <span className="apagado">(opcional)</span>}</span>
          <textarea rows={3} value={observaciones} onChange={(e) => setObservaciones(e.target.value)}
                    placeholder={tipo === 'OTRO' ? 'Contá qué trámite hay que hacer' : 'Comprador, urgencia, dónde está la documentación…'} />
        </label>

        {def?.anexo08d && (
          <fieldset className="opciones">
            <legend>Opta abonar <span className="apagado">(Disp. 142/2024 · sale en el Anexo 08 D; si no lo sabés, dejalo sin marcar)</span></legend>
            <div className="voluntad">
              {VOLUNTAD_DE_PAGO.map(([k, nombre]) => (
                <SiNo key={k} etiqueta={nombre} valor={pago[k]} onCambio={(v) => setPago((p) => ({ ...p, [k]: v }))} />
              ))}
            </div>
          </fieldset>
        )}

        {def?.vendedor && (
          <fieldset className="opciones">
            <legend>Avisar la venta <span className="apagado">(a administración, para que la facturen)</span></legend>
            <label className="check">
              <input type="checkbox" checked={avisar} onChange={(e) => setAvisar(e.target.checked)} />
              Mandar el mail al cargar el trámite
            </label>
            {avisar && (
              <AvisoVenta catalogo={catalogo} venta={venta} onVenta={setVenta} elegidos={elegidos} onElegidos={setElegidos} />
            )}
          </fieldset>
        )}

        {error && <p className="error" role="alert">{error}</p>}

        <div className="forma-acciones">
          <button type="submit" className="boton" disabled={enviando || !listo}>
            {enviando ? 'Cargando…' : avisar && def?.vendedor ? 'Cargar y avisar la venta' : 'Cargar trámite'}
          </button>
          <button type="button" className="boton boton-suave" onClick={onCerrar}>Cancelar</button>
        </div>
      </form>
    </Modal>
  )
}
