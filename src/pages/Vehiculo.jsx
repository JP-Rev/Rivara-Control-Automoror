import { useState } from 'react'
import Documentos from '../componentes/Documentos.jsx'
import * as api from '../api.js'
import { EstadoChip } from '../componentes/Estado.jsx'
import Modal from '../componentes/Modal.jsx'
import Selector from '../componentes/Selector.jsx'
import { Icono } from '../iconos.jsx'
import { fechaHora } from '../formato.js'

// Los datos que vienen de la planilla y los que se cargan a mano, separados:
// los primeros los puede pisar la proxima lectura de la red (salvo que se
// corrijan aca, y entonces quedan marcados), los segundos solo cambian desde
// aca.
// [campo, etiqueta, lista del catalogo]. Con lista, el campo es un selector
// que sugiere esos valores (y los que ya hay en la flota) pero acepta uno nuevo.
const PLANILLA = [
  ['unidad', 'Unidad (Nº interno)'], ['marca', 'Marca', 'marcasPlanilla'],
  ['modelo', 'Modelo'], ['configuracion', 'Tipo / cabina'], ['anio', 'Año'], ['chofer', 'Chofer / responsable'],
  ['estado', 'Estado', 'estadosFlota'], ['titular', 'Titular', 'titulares'], ['localidad', 'Localidad', 'localidades'],
  ['sector', 'Sector', 'sectores'],
]
const REGISTRALES = [
  ['marcaChasis', 'Marca de chasis', 'marcas'], ['nroChasis', 'Nº de chasis'],
  ['marcaMotor', 'Marca de motor', 'marcasMotor'], ['nroMotor', 'Nº de motor'],
  ['uso', 'Uso', 'usos'], ['tipoRegistral', 'Tipo (como figura en el título)', 'tiposRegistrales'],
  ['modeloRegistral', 'Modelo (como figura en el título)'],
  ['nroTitulo', 'Nº de título'], ['nroCedula', 'Nº de cédula'],
]
// Nombre de columna (lo que devuelve "manuales") -> campo de la API.
const COLUMNA_A_CAMPO = { configuracion: 'configuracion', anio: 'anio' }

export default function Vehiculo({ vehiculo, catalogo, usuario, tramites, onGuardado, onNuevoTramite, onAbrirTramite, onLeerDocumento, onCerrar }) {
  // vehiculo: el objeto de la flota, o { nuevo: true, dominio } para un alta
  // (con el dominio ya escrito si viene desde el alta de un tramite).
  const nuevo = !vehiculo || vehiculo.nuevo
  const editable = usuario.esGestor
  const [f, setF] = useState(() => {
    const base = { dominio: vehiculo?.nuevo ? vehiculo.dominio || '' : '', categoria: 'CAMIONETA', observaciones: '', vendido: false }
    for (const [k] of [...PLANILLA, ...REGISTRALES]) base[k] = ''
    return vehiculo && !vehiculo.nuevo ? { ...base, ...Object.fromEntries(Object.entries(vehiculo).map(([k, v]) => [k, v ?? ''])) } : base
  })
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [listo, setListo] = useState(false)
  const manuales = new Set((nuevo ? [] : vehiculo.manuales || []).map((c) => COLUMNA_A_CAMPO[c] || c))
  const delDominio = nuevo ? [] : tramites.filter((t) => t.dominio === vehiculo.dominio)

  const set = (k, v) => {
    setF((x) => {
      const n = { ...x, [k]: v }
      // La marca de motor casi siempre es la del chasis: la sigue mientras
      // no se haya escrito otra (un acoplado no tiene motor).
      if (k === 'marcaChasis' && x.categoria !== 'ACOPLADO' && (!x.marcaMotor || x.marcaMotor === x.marcaChasis)) n.marcaMotor = v
      return n
    })
    setListo(false)
  }

  async function guardar(e, extra = {}) {
    e?.preventDefault()
    setError('')
    setGuardando(true)
    try {
      const datos = { categoria: f.categoria, observaciones: f.observaciones, vendido: Boolean(f.vendido), ...extra }
      for (const [k] of [...PLANILLA, ...REGISTRALES]) datos[k] = f[k]
      const { vehiculo: v } = nuevo ? await api.crearVehiculo({ ...datos, dominio: f.dominio }) : await api.editarVehiculo(vehiculo.id, datos)
      onGuardado(v)
      setListo(true)
      if (nuevo) onCerrar()
    } catch (err) {
      setError(err.message)
    } finally {
      setGuardando(false)
    }
  }

  // Las listas vienen del catalogo del servidor: la base (marcas, usos) mas
  // lo que ya se cargo en la flota, asi un valor nuevo aparece para todos.
  const opcionesDe = (lista) => (catalogo.listas?.[lista] || []).map((v) => ({ clave: v, nombre: v }))
  const campo = (k, etiqueta, lista) => (
    <label key={k} className={manuales.has(k) ? 'corregido' : ''}>
      <span>{etiqueta}{manuales.has(k) && <small> · corregido a mano</small>}</span>
      {lista && editable
        ? <Selector libre valor={f[k]} opciones={opcionesDe(lista)} onCambio={(v) => set(k, v)} placeholder="Elegí de la lista o escribí uno nuevo" />
        : <input type={k === 'anio' ? 'number' : 'text'} value={f[k]} readOnly={!editable} onChange={(e) => set(k, e.target.value)} />}
    </label>
  )

  return (
    <Modal titulo={nuevo ? 'Agregar un vehículo' : `Vehículo ${vehiculo.dominio}`} tamano="ancho" onCerrar={onCerrar}>
      <form className="forma" onSubmit={guardar}>
        {nuevo ? (
          <div className="forma-fila">
            <label>Dominio<input type="text" value={f.dominio} autoCapitalize="characters" onChange={(e) => set('dominio', e.target.value)} /></label>
            <label>
              Tipo de vehículo
              <Selector valor={f.categoria} opciones={catalogo.categorias} onCambio={(c) => set('categoria', c)} />
            </label>
          </div>
        ) : (
          <p className="apagado">
            <b className="patente">{vehiculo.dominio}</b>{' '}
            {catalogo.categorias.find((c) => c.clave === vehiculo.categoria)?.nombre} · {vehiculo.origen}
            {vehiculo.fuente && !vehiculo.enPlanilla && <span className="falta"> · Ya no figura en la planilla</span>}
          </p>
        )}

        {/* Vendido: se marca a mano, o lo marca una transferencia cargada. */}
        {!nuevo && (
          <div className="vendido-caja">
            <label className="check">
              <input type="checkbox" checked={Boolean(f.vendido)} disabled={!editable || vehiculo.transferencias > 0}
                     onChange={(e) => set('vendido', e.target.checked)} />
              Vendido
            </label>
            <small className="apagado">
              {vehiculo.transferencias > 0
                ? `Tiene ${vehiculo.transferencias === 1 ? 'una transferencia cargada' : `${vehiculo.transferencias} transferencias cargadas`}: se da por vendido solo.`
                : f.vendido
                  ? `Marcado a mano${vehiculo.vendidoEn ? ` el ${vehiculo.vendidoEn.split('-').reverse().join('/')}` : ''}.`
                  : 'Marcalo si se vendió y todavía no se cargó la transferencia.'}
            </small>
          </div>
        )}

        <fieldset className="opciones">
          <legend>Datos registrales <span className="apagado">(no están en la planilla: se cargan acá)</span></legend>
          {editable && !nuevo && onLeerDocumento && (
            <button type="button" className="boton boton-chico boton-leer" onClick={() => onLeerDocumento(vehiculo)}>
              <Icono clave="documento" tamano={16} /> Completar desde la cédula o el título
            </button>
          )}
          {!nuevo && vehiculo.faltan.length > 0 && (
            <p className="falta">Faltan: {vehiculo.faltan.map((c) => catalogo.camposRegistrales.find((x) => x.clave === c)?.nombre).join(', ')}</p>
          )}
          <div className="grilla-campos">
            {REGISTRALES.map(([k, n, lista]) => campo(k, n, lista))}
          </div>
        </fieldset>

        <fieldset className="opciones">
          <legend>
            De la planilla{' '}
            <span className="apagado">
              {nuevo ? '(opcional)' : '(se actualizan solos al leer la red; si corregís uno, queda fijo)'}
            </span>
          </legend>
          <div className="grilla-campos">
            {PLANILLA.map(([k, n]) => campo(k, n))}
          </div>
          {editable && manuales.size > 0 && (
            <button type="button" className="link" disabled={guardando}
                    onClick={() => guardar(null, { liberar: [...manuales] })}>
              Volver a tomar de la planilla lo corregido a mano
            </button>
          )}
        </fieldset>

        <label>
          Observaciones
          <textarea rows={2} value={f.observaciones} readOnly={!editable} onChange={(e) => set('observaciones', e.target.value)} />
        </label>

        {error && <p className="error" role="alert">{error}</p>}
        {listo && <p className="nota ok" role="status">Guardado.</p>}

        {editable && (
          <div className="forma-acciones">
            <button type="submit" className="boton" disabled={guardando}>{guardando ? 'Guardando…' : nuevo ? 'Agregar' : 'Guardar'}</button>
            <button type="button" className="boton boton-suave" onClick={onCerrar}>Cerrar</button>
          </div>
        )}
      </form>

      {!nuevo && (
        <section className="detalle-bloque detalle-bloque--separado">
          <div className="fila-acciones">
            <h4 className="rv-eyebrow">Trámites de este dominio</h4>
            <button type="button" className="boton boton-chico" onClick={() => onNuevoTramite(vehiculo.dominio)}>Nuevo trámite</button>
          </div>
          {delDominio.length === 0 ? (
            <p className="apagado">Nunca se le hizo un trámite desde acá.</p>
          ) : (
            <ul className="mini-lista">
              {delDominio.map((t) => (
                <li key={t.id}>
                  <button type="button" onClick={() => onAbrirTramite(t.id)}>
                    <span>#{t.id} · {catalogo.tipos.find((x) => x.clave === t.tipo)?.nombre}</span>
                    <EstadoChip tramite={t} />
                    <small className="apagado">{fechaHora(t.creadoEn)}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {!nuevo && (
        <section className="detalle-bloque detalle-bloque--separado">
          <h4 className="rv-eyebrow">Documentos de este dominio</h4>
          <Documentos key={`${vehiculo.id}-${delDominio.length}`} conTramite onAbrirTramite={onAbrirTramite}
                      cargar={() => api.documentosDeVehiculo(vehiculo.id)}
                      vacio="Todavía no hay documentos: quedan acá los títulos, CAT, DDJJ y Anexos 08 D de sus trámites." />
        </section>
      )}
    </Modal>
  )
}
