import { useCallback, useEffect, useState } from 'react'
import * as api from '../api.js'
import { EstadoChip, SelectorEstado } from '../componentes/Estado.jsx'
import Dnrpa from './Dnrpa.jsx'
import Turno from '../componentes/Turno.jsx'
import MandarDocumentacion from './MandarDocumentacion.jsx'
import Documentos from '../componentes/Documentos.jsx'
import Persona from './Persona.jsx'
import TituloDigital from './TituloDigital.jsx'
import AvisoVenta, { VENTA_VACIA, destinatariosIniciales, mandarAvisoVenta } from '../componentes/AvisoVenta.jsx'
import SiNo, { VOLUNTAD_DE_PAGO } from '../componentes/SiNo.jsx'
import { resumenVehiculo } from '../componentes/DominioInput.jsx'
import Modal from '../componentes/Modal.jsx'
import Bloque from '../componentes/Bloque.jsx'
import Selector from '../componentes/Selector.jsx'
import { fecha, fechaHora, haceCuanto } from '../formato.js'
import { useRecordado } from '../filtros.js'
import { Icono } from '../iconos.jsx'

// "SAN MARTIN 100 piso 2 dto B · ALBERTI, ALBERTI, BUENOS AIRES (6634)"
function domicilioTexto(c) {
  const calle = [c.calle, c.numero, c.piso && `piso ${c.piso}`, c.depto && `dto ${c.depto}`].filter(Boolean).join(' ')
  const lugar = [...new Set([c.localidad, c.partido])].filter(Boolean).concat(c.provincia || []).join(', ')
  const texto = [calle, lugar].filter(Boolean).join(' · ')
  return texto ? `${texto}${c.cp ? ` (${c.cp})` : ''}` : c.domicilio || ''
}

const ACCIONES_EVENTO = {
  CREADO: 'cargó el trámite',
  TOMADO: 'lo tomó',
  SOLTADO: 'lo soltó: queda sin tomar',
  NOTA: 'dejó una nota',
  EDITADO: 'lo editó',
  DDJJ: 'generó la DDJJ de extravío',
  TITULO: 'bajó el título digital',
  ADJUNTO: 'cambió los adjuntos',
  VENTA: 'avisó la venta',
  TURNO: 'puso el turno',
  DOCUMENTACION: 'mandó la documentación',
}

// La ficha abre con todo plegado: de un vistazo se ve que tiene el tramite
// (el encabezado de cada seccion dice que hay adentro y deja sus botones a
// la vista) y se abre solo lo que se va a usar. Como las deja cada uno se
// recuerda en su navegador.
const BLOQUES = {
  vehiculo: false, observaciones: false, vendedor: false, comprador: false,
  anexo: false, venta: false, dnrpa: false, titulo: false, ddjj: false,
  gestion: false, documentos: false, seguimiento: false,
}

// "PEREZ, Juan" o la razon social, para el encabezado plegado.
const nombreParte = (p) => (!p ? '' : p.tipo === 'JURIDICA' ? p.razonSocial : [p.apellido, p.nombres].filter(Boolean).join(', '))

export default function DetalleTramite({ id, catalogo, usuario, onCambio, onBorrado, onCerrar, onVehiculo, onDdjj, onAnexo08d }) {
  const [datos, setDatos] = useState(null)
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [nota, setNota] = useState('')
  // Nota que se esta corrigiendo: { id, texto }.
  const [notaEditada, setNotaEditada] = useState(null)
  const [notaBorrada, setNotaBorrada] = useState(null)
  const [pasarA, setPasarA] = useState('')
  const [notaEstado, setNotaEstado] = useState('')
  const [nroRegistro, setNroRegistro] = useState('')
  const [editando, setEditando] = useState(false)
  const [edicion, setEdicion] = useState({})
  const [confirmarBorrar, setConfirmarBorrar] = useState(false)
  const [bloques, setBloques] = useRecordado('automotor.detalle.secciones', BLOQUES)
  const [parte, setParte] = useState(null) // 'comprador' | 'vendedor'
  const [dnrpaAbierto, setDnrpaAbierto] = useState(false)
  // Aviso de venta: el formulario se abre a pedido (ya se mandó, o se carga
  // el trámite sin los datos de la venta y se avisa después).
  const [ventaAbierta, setVentaAbierta] = useState(false)
  const [venta, setVenta] = useState(VENTA_VACIA)
  const [elegidos, setElegidos] = useState(() => destinatariosIniciales(catalogo))
  const [avisoVenta, setAvisoVenta] = useState(null) // { ok, texto }
  const [mandando, setMandando] = useState(false)
  // Pedir el turno: al tomarlo, o para corregirlo después.
  const [turnoAbierto, setTurnoAbierto] = useState(null) // 'tomar' | 'cambiar'
  const [docsAbierto, setDocsAbierto] = useState(false)
  const [avisoDocs, setAvisoDocs] = useState('')

  const cargar = useCallback(async () => {
    try {
      setDatos(await api.tramite(id))
    } catch (e) {
      setError(e.message)
    }
  }, [id])
  useEffect(() => { cargar() }, [cargar])

  const nombreTipo = (c) => catalogo.tipos.find((t) => t.clave === c)?.nombre || c
  const nombreMotivo = (c) => catalogo.motivos.find((m) => m.clave === c)?.nombre || ''
  const nombreEstado = (c) => catalogo.estados.find((e) => e.clave === c)?.nombre || c

  async function hacer(fn) {
    setError('')
    setOcupado(true)
    try {
      const r = await fn()
      if (r?.tramite) {
        setDatos(r)
        onCambio(r.tramite)
      }
      return r
    } catch (e) {
      setError(e.message)
      return null
    } finally {
      setOcupado(false)
    }
  }

  if (!datos) {
    return (
      <Modal titulo={`Trámite #${id}`} tamano="ancho" onCerrar={onCerrar}>
        {error ? <p className="nota error">{error}</p> : <p className="aviso">Cargando…</p>}
      </Modal>
    )
  }

  const { tramite: t, eventos } = datos
  const def = catalogo.tipos.find((x) => x.clave === t.tipo)
  const esMio = t.gestor?.id === usuario.id
  const puedeEditar = usuario.esGestor || (t.solicitante?.id === usuario.id && !t.gestor && t.estado === 'SOLICITADO')
  const puedeBorrar = usuario.esAdmin || (t.solicitante?.id === usuario.id && !t.gestor && t.estado === 'SOLICITADO')
  const v = t.vehiculo
  // El comprador lo puede cargar tambien quien pidio el tramite, aunque ya lo
  // haya tomado alguien: suele ser quien tiene la foto del DNI.
  const puedeCargarComprador = usuario.esGestor || t.solicitante?.id === usuario.id

  const abrirEstado = (clave) => {
    setPasarA(clave)
    setNotaEstado('')
    setNroRegistro(t.nroRegistro || '')
    // Se puede abrir desde el chip de la cabecera: hay que desplegar Gestión
    // (si está cerrada no existe el formulario) y dejarlo a la vista, para
    // que no parezca que no pasó nada.
    setBloques((b) => ({ ...b, gestion: true }))
    setTimeout(() => document.getElementById('forma-estado')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 0)
  }

  const observando = pasarA === 'OBSERVADO'
  const plegable = (clave) => ({
    abierto: bloques[clave] ?? BLOQUES[clave],
    onAbrir: (si) => setBloques((b) => ({ ...b, [clave]: si })),
  })

  const confirmarEstado = async (e) => {
    e.preventDefault()
    if (observando && !notaEstado.trim() && !t.observadoMotivo) {
      setError('Escribí qué observó el Registro')
      return
    }
    const r = await hacer(() => api.cambiarEstado(t.id, { estado: pasarA, nota: notaEstado, nroRegistro }))
    if (r) setPasarA('')
  }

  const empezarEdicion = () => {
    setEdicion({ tipo: t.tipo, motivo: t.motivo, observaciones: t.observaciones, nroRegistro: t.nroRegistro })
    setEditando(true)
  }

  const guardarEdicion = async (e) => {
    e.preventDefault()
    const r = await hacer(() => api.editarTramite(t.id, edicion))
    if (r) setEditando(false)
  }

  const enviarNota = async (e) => {
    e.preventDefault()
    if (!nota.trim()) return
    const r = await hacer(() => api.agregarNota(t.id, nota))
    if (r) setNota('')
  }

  const guardarNota = async (e) => {
    e.preventDefault()
    if (!notaEditada?.texto.trim()) return
    const r = await hacer(() => api.editarNota(t.id, notaEditada.id, notaEditada.texto))
    if (r) setNotaEditada(null)
  }

  const borrarNota = async (id) => {
    const r = await hacer(() => api.borrarNota(t.id, id))
    if (r) setNotaBorrada(null)
  }

  const borrar = async () => {
    setOcupado(true)
    try {
      await api.borrarTramite(t.id)
      onBorrado(t.id)
    } catch (e) {
      setError(e.message)
      setOcupado(false)
    }
  }

  return (
    <Modal titulo={`Trámite #${t.id}`} tamano="ancho" onCerrar={onCerrar}>
      <div className="detalle">
        <header className="detalle-cabecera">
          <div>
            <strong className="patente patente--grande">{t.dominio}</strong>
            <h3>{nombreTipo(t.tipo)}{t.motivo && <span className="apagado"> · {nombreMotivo(t.motivo)}</span>}</h3>
            <p className="apagado">
              Lo pidió {t.solicitante?.nombre || '—'} el {fechaHora(t.creadoEn)}
              {t.nroRegistro && <> · Nº en el Registro: <b>{t.nroRegistro}</b></>}
            </p>
          </div>
          {usuario.esGestor
            ? <SelectorEstado tramite={t} estados={catalogo.estados} conDias deshabilitado={ocupado}
                              onElegir={abrirEstado} />
            : <EstadoChip tramite={t} conDias />}
        </header>

        {error && <p className="nota error" role="alert">{error}</p>}

        {t.estado === 'OBSERVADO' && t.observadoMotivo && (
          <p className="observado-aviso">
            <b>El Registro lo observó:</b> {t.observadoMotivo}
          </p>
        )}

        {/* ---- Vehiculo ---- */}
        <Bloque titulo="Vehículo" {...plegable('vehiculo')}
                resumen={v ? resumenVehiculo(v) || v.dominio : 'No está en la flota'}>
          {v ? (
            <div className="vehiculo-resumen">
              <p>{resumenVehiculo(v) || 'Sin datos de planilla'}{v.anio ? ` · ${v.anio}` : ''}</p>
              <p className="apagado">
                {[v.titular && `Titular: ${v.titular}`, v.nroChasis && `Chasis ${v.nroChasis}`, v.nroMotor && `Motor ${v.nroMotor}`, v.uso && `Uso ${v.uso}`].filter(Boolean).join(' · ')}
              </p>
              {v.faltan.length > 0 && (
                <p className="falta">
                  Faltan: {v.faltan.map((c) => catalogo.camposRegistrales.find((x) => x.clave === c)?.nombre).join(', ')}
                </p>
              )}
              <button type="button" className="link" onClick={() => onVehiculo(v)}>
                {usuario.esGestor ? 'Ver y completar los datos del vehículo' : 'Ver los datos del vehículo'}
              </button>
            </div>
          ) : (
            <p className="nota">
              {t.dominio} no está en la flota.{' '}
              {usuario.esGestor ? 'Si hace falta, cargalo desde Flota o completando la DDJJ.' : 'Quien gestiona completa los datos.'}
            </p>
          )}
        </Bloque>

        {t.observaciones && !editando && (
          <Bloque titulo="Observaciones" {...plegable('observaciones')} resumen={t.observaciones}>
            <p className="detalle-texto">{t.observaciones}</p>
          </Bloque>
        )}

        {/* ---- Vendedor (transferencias) ---- */}
        {def?.vendedor && (
          <Bloque titulo="Vendedor" {...plegable('vendedor')}
                  resumen={nombreParte(t.vendedor) || 'Sin cargar'}
                  acciones={puedeCargarComprador && (
                    <button type="button" className={`boton boton-chico ${t.vendedor ? 'boton-suave' : ''}`} onClick={() => setParte('vendedor')}>
                      <Icono clave="perfil" tamano={16} /> {t.vendedor ? 'Editar' : 'Cargar'}
                    </button>
                  )}>
            {t.vendedor ? (
              <div className="comprador">
                {t.vendedor.tipo === 'JURIDICA' ? (
                  <>
                    <p><b>{t.vendedor.razonSocial}</b></p>
                    <p className="apagado">{['Persona jurídica', t.vendedor.cuil && `CUIT ${t.vendedor.cuil}`].filter(Boolean).join(' · ')}</p>
                  </>
                ) : (
                  <>
                    <p>
                      <b>{[t.vendedor.apellido, t.vendedor.nombres].filter(Boolean).join(', ')}</b>
                      {t.vendedor.verificado && <span className="pastilla">DNI verificado</span>}
                    </p>
                    <p className="apagado">
                      {[
                        t.vendedor.dni && `DNI ${Number(t.vendedor.dni).toLocaleString('es-AR')}`,
                        t.vendedor.cuil && `CUIT ${t.vendedor.cuil}`,
                        t.vendedor.estadoCivil && `${t.vendedor.estadoCivil} al comprarlo`,
                      ].filter(Boolean).join(' · ')}
                    </p>
                  </>
                )}
              </div>
            ) : (
              <p className="apagado">Todavía no hay datos del vendedor{t.vehiculo?.titular ? ` (titular en la flota: ${t.vehiculo.titular})` : ''}.</p>
            )}
          </Bloque>
        )}

        {/* ---- Comprador (transferencias y denuncias de venta) ---- */}
        {def?.comprador && (
          <Bloque titulo="Comprador" {...plegable('comprador')}
                  resumen={nombreParte(t.comprador) || 'Sin cargar'}
                  acciones={puedeCargarComprador && (
                    <button type="button" className={`boton boton-chico ${t.comprador ? 'boton-suave' : ''}`} onClick={() => setParte('comprador')}>
                      <Icono clave="perfil" tamano={16} /> {t.comprador ? 'Editar' : 'Cargar desde el DNI'}
                    </button>
                  )}>
            {t.comprador ? (
              <div className="comprador">
                <p>
                  <b>{[t.comprador.apellido, t.comprador.nombres].filter(Boolean).join(', ')}</b>
                  {t.comprador.verificado && <span className="pastilla">DNI verificado</span>}
                </p>
                <p className="apagado">
                  {[
                    t.comprador.dni && `DNI ${Number(t.comprador.dni).toLocaleString('es-AR')}`,
                    t.comprador.cuil && `CUIL ${t.comprador.cuil}`,
                    t.comprador.fechaNacimiento && `nac. ${fecha(t.comprador.fechaNacimiento + 'T12:00:00Z')}`,
                    t.comprador.nacionalidad,
                    t.comprador.estadoCivil,
                    t.comprador.ocupacion,
                  ].filter(Boolean).join(' · ')}
                </p>
                {t.comprador.estadoCivil === 'Casado' && t.comprador.conyugeApellido && (
                  <p className="apagado">
                    Cónyuge: {[t.comprador.conyugeApellido, t.comprador.conyugeNombre].filter(Boolean).join(', ')}
                    {t.comprador.caracterBien && ` · bien ${t.comprador.caracterBien.toLowerCase()}`}
                  </p>
                )}
                {domicilioTexto(t.comprador) && <p className="apagado">{domicilioTexto(t.comprador)}</p>}
                {(t.comprador.telefono || t.comprador.email) && (
                  <p className="apagado">{[t.comprador.telefono, t.comprador.email].filter(Boolean).join(' · ')}</p>
                )}
              </div>
            ) : (
              <p className="apagado">Todavía no hay datos del comprador. Se cargan sacándole una foto al DNI.</p>
            )}
          </Bloque>
        )}

        {/* ---- Transferencia: voluntad de pago y Anexo 08 D ---- */}
        {def?.anexo08d && (
          <Bloque titulo="Anexo 08 D" {...plegable('anexo')}
                  resumen={t.transferencia?.anexo ? 'Impreso' : 'Sin imprimir'}
                  acciones={puedeCargarComprador && (
                    <button type="button" className="boton boton-chico" onClick={() => onAnexo08d(t)}>
                      <Icono clave="impresora" tamano={16} /> {t.transferencia?.anexo ? 'Volver a imprimir el Anexo 08 D' : 'Imprimir el Anexo 08 D'}
                    </button>
                  )}>
            {t.transferencia?.fecha && (
              <p className="apagado">
                Transferencia el <b>{fecha(t.transferencia.fecha + 'T12:00:00Z')}</b>
                {t.transferencia.hora && <> a las <b>{t.transferencia.hora}</b></>}
                {t.transferencia.hora && catalogo.avisos?.habilitado && ` · aviso por mail ${t.transferencia.avisado === `${t.transferencia.fecha} ${t.transferencia.hora}` ? 'enviado' : 'media hora antes'}`}
              </p>
            )}
            {t.transferencia?.solicitud08d && <p className="apagado">Solicitud tipo 08 D Nº <b>{t.transferencia.solicitud08d}</b></p>}
            <p className="apagado">Opta abonar (Disp. 142/2024):</p>
            <div className="voluntad voluntad--detalle">
              {VOLUNTAD_DE_PAGO.map(([k, nombre]) => (
                <SiNo key={k} etiqueta={nombre} valor={t.transferencia?.[k] || ''} deshabilitado={ocupado || !puedeCargarComprador}
                      onCambio={(v) => hacer(() => api.editarTramite(t.id, { transferencia: { [k]: v } }))} />
              ))}
            </div>
          </Bloque>
        )}

        {/* ---- Aviso de venta a administración ---- */}
        {def?.vendedor && puedeCargarComprador && (
          <Bloque titulo="Aviso de venta" {...plegable('venta')}
                  resumen={t.transferencia?.venta?.avisadoEn ? `Avisado el ${fecha(t.transferencia.venta.avisadoEn)}` : 'Sin avisar'}
                  acciones={(
                    <button type="button" className={`boton boton-chico ${t.transferencia?.venta?.avisadoEn ? 'boton-suave' : ''}`}
                            onClick={() => {
                              // Si ya se mandó, se arranca de lo último que salió.
                              if (!ventaAbierta && t.transferencia?.venta) {
                                const { avisadoEn, para, cc, ...datos } = t.transferencia.venta
                                setVenta({ ...VENTA_VACIA, ...datos })
                                if (para?.length) setElegidos({ para, cc: cc || [] })
                              }
                              // Abrir el formulario abre también la sección: si no,
                              // se despliega adentro de algo cerrado y no se ve.
                              if (!ventaAbierta) setBloques((b) => ({ ...b, venta: true }))
                              setVentaAbierta((x) => !x)
                            }}>
                      <Icono clave="enlace" tamano={16} /> {t.transferencia?.venta?.avisadoEn ? 'Volver a avisar' : 'Avisar la venta'}
                    </button>
                  )}>
            {t.transferencia?.venta?.avisadoEn ? (
              <p className="apagado">
                Avisado el {fechaHora(t.transferencia.venta.avisadoEn)} a {(t.transferencia.venta.para || []).length + (t.transferencia.venta.cc || []).length} personas
                {t.transferencia.venta.vendidoA && ` · vendido a ${t.transferencia.venta.vendidoA}`}
              </p>
            ) : (
              <p className="apagado">Le avisa a administración que se vendió la unidad, para que la facturen.</p>
            )}
            {avisoVenta && <p className={`nota ${avisoVenta.ok ? 'ok' : 'error'}`} role="status">{avisoVenta.texto}</p>}
            {ventaAbierta && (
              <form className="forma" onSubmit={async (e) => {
                e.preventDefault()
                setAvisoVenta(null)
                setMandando(true)
                try {
                  const texto = await mandarAvisoVenta(t.id, venta, elegidos)
                  setAvisoVenta({ ok: true, texto })
                  setVentaAbierta(false)
                  await cargar()
                } catch (err) {
                  setAvisoVenta({ ok: false, texto: err.message })
                } finally {
                  setMandando(false)
                }
              }}>
                <AvisoVenta catalogo={catalogo} venta={venta} onVenta={setVenta} elegidos={elegidos} onElegidos={setElegidos} />
                <div className="forma-acciones">
                  <button type="submit" className="boton boton-chico" disabled={mandando || !elegidos.para?.length}>
                    {mandando ? 'Mandando…' : 'Mandar el aviso'}
                  </button>
                  <button type="button" className="boton boton-suave boton-chico" onClick={() => setVentaAbierta(false)}>Cancelar</button>
                </div>
              </form>
            )}
          </Bloque>
        )}

        {/* ---- Transferencia Digital del DNRPA (el bot) ---- */}
        {def?.vendedor && puedeCargarComprador && (
          <Bloque titulo="Transferencia Digital" {...plegable('dnrpa')}
                  acciones={(
                    <button type="button" className="boton boton-chico" onClick={() => setDnrpaAbierto(true)}>
                      <Icono clave="descarga" tamano={16} /> Cargar en el DNRPA
                    </button>
                  )}>
            <p className="apagado">Un bot completa los campos del sitio del DNRPA con el vendedor, el comprador y el vehículo. Los botones y el captcha, vos.</p>
          </Bloque>
        )}

        {/* ---- Titulo digital: con la CAT, el servidor lo baja del DNRPA ---- */}
        {def?.cat && (
          <TituloDigital tramite={t} puede={puedeCargarComprador} {...plegable('titulo')}
                         onActualizado={(r) => {
                           setDatos((d) => ({ ...d, ...r }))
                           onCambio(r.tramite)
                         }} />
        )}

        {/* ---- DDJJ ---- */}
        {def?.ddjj && (
          <Bloque titulo="DDJJ de extravío" {...plegable('ddjj')}
                  resumen={t.motivo !== 'EXTRAVIO' ? 'No corresponde' : t.ddjj ? 'Impresa' : 'Sin imprimir'}
                  acciones={t.motivo === 'EXTRAVIO' && (
                    <button type="button" className={`boton boton-chico ${t.ddjj ? 'boton-suave' : ''}`} onClick={() => onDdjj(t)}>
                      <Icono clave="impresora" tamano={16} /> {t.ddjj ? 'Volver a imprimir la DDJJ' : 'Imprimir la DDJJ'}
                    </button>
                  )}>
            {t.motivo === 'EXTRAVIO' ? (
              <p className="apagado">Se completa con los datos del vehículo; lo que falte te lo pide.</p>
            ) : (
              <p className="apagado">
                {t.motivo ? 'Este trámite no es por extravío, así que no lleva la DDJJ.' : 'Si es por extravío, marcalo en «Editar» y se habilita la DDJJ para imprimir.'}
              </p>
            )}
          </Bloque>
        )}

        {/* ---- Gestion ---- */}
        {usuario.esGestor && (
          <Bloque titulo="Gestión" {...plegable('gestion')}
                  resumen={t.gestor ? `Lo gestiona ${esMio ? 'vos' : t.gestor.nombre}` : 'Nadie lo tomó'}>
            <div className="fila-acciones">
              {!t.gestor && (
                <button type="button" className="boton" disabled={ocupado} onClick={() => setTurnoAbierto('tomar')}>
                  Tomar el trámite
                </button>
              )}
              {t.gestor && !esMio && usuario.esAdmin && (
                <button type="button" className="boton boton-suave" disabled={ocupado} onClick={() => hacer(() => api.tomar(t.id))}>
                  Pasarlo a mi nombre
                </button>
              )}
              {t.gestor && <span className="apagado">Lo gestiona {esMio ? 'vos' : t.gestor.nombre} desde {haceCuanto(t.tomadoEn)}.</span>}
              {(esMio || usuario.esAdmin) && t.gestor && t.estado === 'SOLICITADO' && (
                <button type="button" className="boton-texto" disabled={ocupado} onClick={() => hacer(() => api.soltar(t.id))}>Soltarlo</button>
              )}
            </div>
            {t.turno && (
              <p className="apagado">
                Turno: <b>{fecha(t.turno.fecha + 'T12:00:00Z')} a las {t.turno.hora}</b>
                {catalogo.avisos?.habilitado && (t.turno.avisado ? ' · aviso por mail enviado' : ' · aviso por mail media hora antes')}
                {puedeEditar && (
                  <> · <button type="button" className="link" onClick={() => setTurnoAbierto('cambiar')}>Cambiarlo</button></>
                )}
              </p>
            )}

            <div className="pasos" role="group" aria-label="Estado del trámite">
              {catalogo.estados.map((e) => (
                <button
                  key={e.clave}
                  type="button"
                  className={`paso ${t.estado === e.clave ? 'paso--actual' : ''} ${pasarA === e.clave ? 'paso--elegido' : ''}`}
                  aria-pressed={t.estado === e.clave}
                  disabled={ocupado}
                  onClick={() => abrirEstado(e.clave)}
                >
                  {e.clave === 'SOLICITADO' ? (t.gestor ? 'En preparación' : 'Solicitado') : e.nombre}
                </button>
              ))}
            </div>

            {pasarA && (
              <form id="forma-estado" className="forma forma--caja" onSubmit={confirmarEstado}>
                <p>
                  {pasarA === t.estado
                    ? <>Ya está <b>{nombreEstado(pasarA).toLowerCase()}</b>. Podés dejar una nota o el número del Registro.</>
                    : <>Pasar a <b>{pasarA === 'SOLICITADO' ? 'en preparación' : nombreEstado(pasarA).toLowerCase()}</b>.</>}
                  {!t.gestor && ' Al moverlo, queda tomado por vos.'}
                </p>
                {pasarA !== 'SOLICITADO' && (
                  <label>
                    <span>Nº de trámite del Registro <span className="apagado">(opcional)</span></span>
                    <input type="text" value={nroRegistro} onChange={(e) => setNroRegistro(e.target.value)} />
                  </label>
                )}
                <label>
                  {observando
                    ? <span>Motivo de la observación <span className="apagado">(qué observó el Registro y qué hay que corregir)</span></span>
                    : <span>Nota <span className="apagado">(opcional: qué falta, qué pidió el Registro, cuándo retirar)</span></span>}
                  <textarea rows={2} value={notaEstado} required={observando && !t.observadoMotivo}
                            placeholder={observando ? t.observadoMotivo || '' : ''}
                            onChange={(e) => setNotaEstado(e.target.value)} />
                </label>
                <div className="forma-acciones forma-acciones--simple">
                  <button type="submit" className="boton" disabled={ocupado}>Confirmar</button>
                  <button type="button" className="boton boton-suave" onClick={() => setPasarA('')}>Cancelar</button>
                </div>
              </form>
            )}
          </Bloque>
        )}

        {/* ---- Edicion ---- */}
        {editando && (
          <section className="detalle-bloque">
            <h4 className="rv-eyebrow">Editar</h4>
            <form className="forma forma--caja" onSubmit={guardarEdicion}>
              <label>
                Trámite
                <Selector valor={edicion.tipo} opciones={catalogo.tipos} onCambio={(tipo) => setEdicion((x) => ({ ...x, tipo }))} />
              </label>
              {catalogo.tipos.find((x) => x.clave === edicion.tipo)?.motivo && (
                <label>
                  Motivo
                  <Selector valor={edicion.motivo} opciones={catalogo.motivos} placeholder="Sin indicar"
                            onCambio={(motivo) => setEdicion((x) => ({ ...x, motivo }))} />
                </label>
              )}
              {usuario.esGestor && (
                <label>
                  Nº de trámite del Registro
                  <input type="text" value={edicion.nroRegistro} onChange={(e) => setEdicion((x) => ({ ...x, nroRegistro: e.target.value }))} />
                </label>
              )}
              <label>
                Observaciones
                <textarea rows={3} value={edicion.observaciones} onChange={(e) => setEdicion((x) => ({ ...x, observaciones: e.target.value }))} />
              </label>
              <div className="forma-acciones forma-acciones--simple">
                <button type="submit" className="boton" disabled={ocupado}>Guardar</button>
                <button type="button" className="boton boton-suave" onClick={() => setEditando(false)}>Cancelar</button>
              </div>
            </form>
          </section>
        )}

        {/* ---- Documentos: los que guarda la app y los adjuntos (en cualquier
             estado, tambien terminado) ---- */}
        {/* Terminado el trámite, lo normal es mandarle la documentación a
            quien la necesite: el botón va en el encabezado de la sección. */}
        <Bloque titulo="Documentos y adjuntos" {...plegable('documentos')}
                resumen={t.documentos ? `${t.documentos} ${t.documentos === 1 ? 'archivo' : 'archivos'}` : 'Sin documentos'}
                acciones={puedeCargarComprador && t.estado === 'TERMINADO' && (
                  <button type="button" className="boton boton-chico" onClick={() => setDocsAbierto(true)}>
                    <Icono clave="enlace" tamano={16} /> Mandar la documentación
                  </button>
                )}>
          {avisoDocs && <p className="nota ok" role="status">{avisoDocs}</p>}
          <Documentos key={`${t.id}-${eventos.length}`} cargar={() => api.documentosDeTramite(t.id)}
                      tramiteId={t.id} puedeAdjuntar={puedeCargarComprador}
                      onCambio={(r) => { setDatos(r); onCambio(r.tramite) }}
                      vacio="Todavía no hay documentos. Quedan acá los adjuntos, y el título, la CAT, las DDJJ y los Anexos 08 D que genere la app." />
        </Bloque>

        {/* ---- Seguimiento ---- */}
        <Bloque titulo="Seguimiento" {...plegable('seguimiento')}
                resumen={`${eventos.length} ${eventos.length === 1 ? 'movimiento' : 'movimientos'}`}>
          <ol className="linea-tiempo">
            {eventos.map((e) => (
              <li key={e.id} className={`evento evento--${e.tipo.toLowerCase()}`}>
                <i aria-hidden="true" />
                <div>
                  <p>
                    <b>{e.usuario}</b>{' '}
                    {e.tipo === 'ESTADO'
                      ? <>pasó el trámite a <b>{e.estadoHasta === 'SOLICITADO' ? 'en preparación' : nombreEstado(e.estadoHasta).toLowerCase()}</b></>
                      : ACCIONES_EVENTO[e.tipo] || e.tipo.toLowerCase()}
                    <time className="apagado" title={fechaHora(e.creadoEn)}> · {haceCuanto(e.creadoEn)}</time>
                  </p>
                  {e.texto && notaEditada?.id !== e.id && (
                    <p className="evento-texto">
                      {e.texto}
                      {e.editadoEn && <span className="apagado" title={fechaHora(e.editadoEn)}> · editada</span>}
                    </p>
                  )}
                  {e.tipo === 'NOTA' && (e.usuarioId === usuario.id || usuario.esAdmin) && notaEditada?.id !== e.id && (
                    notaBorrada === e.id ? (
                      <p className="evento-acciones" style={{ visibility: 'visible' }}>
                        <span>¿Borrar esta nota?</span>
                        <button type="button" className="link" disabled={ocupado} onClick={() => borrarNota(e.id)}>Sí, borrarla</button>
                        <button type="button" className="link" onClick={() => setNotaBorrada(null)}>No</button>
                      </p>
                    ) : (
                      <p className="evento-acciones">
                        <button type="button" className="link" onClick={() => { setNotaBorrada(null); setNotaEditada({ id: e.id, texto: e.texto }) }}>Corregir</button>
                        <button type="button" className="link" onClick={() => setNotaBorrada(e.id)}>Borrar</button>
                      </p>
                    )
                  )}
                  {notaEditada?.id === e.id && (
                    <form className="nota-editar" onSubmit={guardarNota}>
                      <textarea rows={2} value={notaEditada.texto} aria-label="Corregir la nota"
                                onChange={(ev) => setNotaEditada((x) => ({ ...x, texto: ev.target.value }))} />
                      <div className="forma-acciones forma-acciones--simple">
                        <button type="submit" className="boton boton-chico" disabled={ocupado || !notaEditada.texto.trim()}>Guardar</button>
                        <button type="button" className="boton boton-chico boton-suave" onClick={() => setNotaEditada(null)}>Cancelar</button>
                      </div>
                    </form>
                  )}
                </div>
              </li>
            ))}
          </ol>
          <form className="nota-nueva" onSubmit={enviarNota}>
            <textarea rows={2} value={nota} placeholder="Escribí una nota: una pregunta, qué falta, una novedad…"
                      onChange={(e) => setNota(e.target.value)} aria-label="Nota nueva" />
            <button type="submit" className="boton boton-chico" disabled={ocupado || !nota.trim()}>Agregar nota</button>
          </form>
        </Bloque>

        {parte && (
          <Persona tramite={t} rol={parte} catalogo={catalogo} onCerrar={() => setParte(null)}
                   onGuardado={(r) => { setDatos(r); onCambio(r.tramite); setParte(null) }} />
        )}
        {dnrpaAbierto && <Dnrpa tramite={t} catalogo={catalogo} onCerrar={() => setDnrpaAbierto(false)} />}
        {docsAbierto && (
          <MandarDocumentacion tramite={t} catalogo={catalogo}
                               onCerrar={() => setDocsAbierto(false)}
                               onMandado={(r, texto) => {
                                 setDatos(r)
                                 onCambio(r.tramite)
                                 setAvisoDocs(texto)
                                 setDocsAbierto(false)
                               }} />
        )}
        {turnoAbierto && (
          <Turno tramite={t} catalogo={catalogo}
                 titulo={turnoAbierto === 'tomar' ? 'Tomar el trámite' : 'Cambiar el turno'}
                 aceptar={turnoAbierto === 'tomar' ? 'Tomar el trámite' : 'Guardar el turno'}
                 onCerrar={() => setTurnoAbierto(null)}
                 onConfirmar={async (turno) => {
                   const r = await (turnoAbierto === 'tomar' ? api.tomar(t.id, turno) : api.cambiarTurno(t.id, turno))
                   setDatos(r)
                   onCambio(r.tramite)
                   setTurnoAbierto(null)
                 }} />
        )}

        {(puedeEditar || puedeBorrar) && !editando && (
          <footer className="detalle-pie">
            {puedeEditar && <button type="button" className="boton boton-suave boton-chico" onClick={empezarEdicion}>Editar</button>}
            {puedeBorrar && !confirmarBorrar && (
              <button type="button" className="boton-texto peligro" onClick={() => setConfirmarBorrar(true)}>Borrar el trámite</button>
            )}
            {confirmarBorrar && (
              <span className="confirmar">
                ¿Borrarlo con todo su seguimiento? No se puede deshacer.
                <button type="button" className="boton boton-chico boton-peligro" disabled={ocupado} onClick={borrar}>Sí, borrar</button>
                <button type="button" className="boton-texto" onClick={() => setConfirmarBorrar(false)}>No</button>
              </span>
            )}
          </footer>
        )}
      </div>
    </Modal>
  )
}
