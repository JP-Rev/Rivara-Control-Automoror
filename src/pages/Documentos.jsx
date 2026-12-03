import { useCallback, useEffect, useMemo, useState } from 'react'
import * as api from '../api.js'
import { Buscador, FiltroOpciones, FiltroOrden, Resumen } from '../componentes/Filtros.jsx'
import { ordenar, useFiltrado, useRecordado } from '../filtros.js'
import { fechaHora } from '../formato.js'
import { Icono } from '../iconos.jsx'

// Todos los documentos de todos los trámites en un solo lugar: los que
// genera la app (título, CAT, DDJJ, Anexo 08 D) y los adjuntos que sube la
// gente. Se busca por dominio, nombre o tipo de trámite, y se filtra por tipo
// de documento.
//
// Los adjuntos se pueden renombrar desde acá: los que se subieron antes de
// que la app les pusiera un nombre con sentido quedaron con el del celular o
// el escáner ("404e19ff-….pdf").

const INICIAL = { q: '', tipo: '' }
const ORDENES = [['fecha', 'Más nuevo'], ['dominio', 'Dominio'], ['tipo', 'Tipo'], ['nombre', 'Nombre']]
const ACCESORES = {
  fecha: (d) => d.creadoEn,
  dominio: (d) => d.dominio,
  tipo: (d) => d.tipoNombre,
  nombre: (d) => d.nombre.toLowerCase(),
}

const tamano = (b) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`)

export default function Documentos({ catalogo, usuario, onAbrirTramite }) {
  const [docs, setDocs] = useState(null)
  const [error, setError] = useState('')
  const [filtro, setFiltro] = useRecordado('automotor.filtroDocumentos', INICIAL)
  const [orden, setOrden] = useState({ campo: 'fecha', desc: true })
  const [renombrando, setRenombrando] = useState(null) // id
  const [nombreNuevo, setNombreNuevo] = useState('')
  const [revisando, setRevisando] = useState(false)
  const [revision, setRevision] = useState(null) // { ok, texto }

  const cargar = useCallback(async () => {
    try {
      setDocs((await api.documentos()).documentos)
    } catch (e) {
      setError(e.message)
    }
  }, [])

  useEffect(() => { cargar() }, [cargar])

  const config = useMemo(() => ({
    texto: {
      campos: {
        dominio: (d) => d.dominio,
        patente: (d) => d.dominio,
        nombre: (d) => d.nombre,
        archivo: (d) => d.nombre,
        tipo: (d) => d.tipoNombre,
        tramite: (d) => `#${d.tramite} ${catalogo.tipos.find((x) => x.clave === d.tramiteTipo)?.nombre || ''}`,
        quien: (d) => d.usuario,
      },
      compactos: ['dominio', 'patente'],
    },
    // Se filtra por lo que el documento ES: un adjunto reconocido como
    // título va con los títulos, no con «Adjunto».
    facetas: { tipo: (d) => d.clase || d.tipo },
  }), [catalogo])

  const { resultado, conteos, hayFiltros } = useFiltrado(docs || [], config, filtro)
  const lista = ordenar(resultado, orden, ACCESORES)
  const set = (cambio) => setFiltro((f) => ({ ...f, ...cambio }))

  // Las opciones del filtro salen de lo que hay, con su nombre lindo.
  const tipos = useMemo(() => {
    const vistos = new Map()
    for (const d of docs || []) {
      const clave = d.clase || d.tipo
      if (!vistos.has(clave)) vistos.set(clave, d.tipoNombre)
    }
    return [...vistos].map(([clave, nombre]) => ({ clave, nombre }))
  }, [docs])

  // Lee los adjuntos que todavía no se miraron y los renombra según de qué
  // sean. Va por tandas: si quedan, se vuelve a tocar el botón.
  async function revisar() {
    setRevision(null)
    setRevisando(true)
    try {
      const r = await api.revisarDocumentos()
      await cargar()
      const n = r.cambiados.length
      setRevision({
        ok: true,
        texto: [
          n ? `Se reconocieron ${n} de ${r.revisados}: ${r.cambiados.map((c) => `${c.ahora}${c.que ? ` (${c.que})` : ''}`).join(', ')}.`
            : `Se revisaron ${r.revisados} y no se reconoció ninguno.`,
          r.quedan ? `Quedan ${r.quedan} por revisar: tocá de nuevo.` : '',
        ].filter(Boolean).join(' '),
      })
    } catch (e) {
      setRevision({ ok: false, texto: e.message })
    } finally {
      setRevisando(false)
    }
  }

  async function renombrar(e, d) {
    e.preventDefault()
    setError('')
    try {
      const r = await api.renombrarDocumento(d.id, nombreNuevo)
      setDocs((l) => l.map((x) => (x.id === d.id ? { ...x, nombre: r.documento.nombre } : x)))
      setRenombrando(null)
    } catch (err) {
      setError(err.message)
    }
  }

  if (!docs) return error ? <p className="nota error">{error}</p> : <p className="aviso">Cargando…</p>

  if (!docs.length) {
    return (
      <div className="vacio">
        <h2>Todavía no hay documentos</h2>
        <p>
          Acá se juntan los títulos, las CAT, las DDJJ y los Anexos 08 D que genera la app, y los archivos que se
          adjuntan en cada trámite.
        </p>
      </div>
    )
  }

  return (
    <section className="rv-card panel">
      <div className="seccion-titulo">
        <div>
          <h2>Documentos</h2>
          <p>Todo lo que se generó o se adjuntó en los trámites, de toda la flota. Cada uno se abre o se baja.</p>
        </div>
        {usuario?.esGestor && (
          <button type="button" className="boton boton-suave boton-chico" disabled={revisando} onClick={revisar}
                  title="Lee los adjuntos que todavía no se miraron y los renombra según de qué sean">
            <Icono clave="refrescar" tamano={16} /> {revisando ? 'Revisando…' : 'Revisar nombres'}
          </button>
        )}
      </div>

      {revision && <p className={`nota ${revision.ok ? 'ok' : 'error'}`} role="status">{revision.texto}</p>}

      <div className="filtros">
        <Buscador valor={filtro.q} onCambio={(q) => set({ q })} placeholder="Buscá por dominio, nombre del archivo, tipo…" />
        <div className="barra-filtros">
          <FiltroOpciones titulo="Tipo" opciones={tipos} valor={filtro.tipo} conteos={conteos.tipo}
                          onCambio={(tipo) => set({ tipo })} />
          <FiltroOrden opciones={ORDENES} orden={orden} onCambio={(campo) => setOrden((o) => ({ campo, desc: o.campo === campo ? !o.desc : campo === 'fecha' }))}
                       onSentido={(desc) => setOrden((o) => ({ ...o, desc }))} />
        </div>
        <Resumen mostrados={lista.length} total={docs.length} nombre="documentos" hayFiltros={hayFiltros}
                 onLimpiar={() => setFiltro(INICIAL)} />
      </div>

      {error && <p className="nota error" role="alert">{error}</p>}

      {lista.length === 0 ? (
        <div className="vacio vacio--chico">
          <h2>Ningún documento coincide</h2>
          <p>Probá con menos palabras o tocá «Quitar filtros».</p>
        </div>
      ) : (
        <ul className="documentos">
          {lista.map((d) => (
            <li key={d.id}>
              {renombrando === d.id ? (
                <form className="documento-renombrar" onSubmit={(e) => renombrar(e, d)}>
                  <input value={nombreNuevo} autoFocus aria-label="Nombre del archivo"
                         onChange={(e) => setNombreNuevo(e.target.value)} />
                  <button type="submit" className="boton boton-chico">Guardar</button>
                  <button type="button" className="boton boton-suave boton-chico" onClick={() => setRenombrando(null)}>Cancelar</button>
                </form>
              ) : (
                <>
                  <span className={`documento-tipo documento-tipo--${(d.clase || d.tipo).toLowerCase()}`}>{d.tipoNombre}</span>
                  <span className="documento-dato">
                    <b className="patente">{d.dominio}</b>
                    <span className="documento-nombre" title={d.nombre}> · {d.nombre}</span>
                    <small> · {fechaHora(d.creadoEn)}{d.usuario && ` · ${d.usuario}`} · {tamano(d.bytes)}</small>
                  </span>
                  <span className="fila-acciones">
                    <button type="button" className="boton boton-suave boton-chico" onClick={() => onAbrirTramite(d.tramite)}>
                      Trámite #{d.tramite}
                    </button>
                    {d.enPantalla && (
                      <a className="boton boton-suave boton-chico" href={api.urlDocumento(d.id)} target="_blank" rel="noreferrer">Ver</a>
                    )}
                    <a className="boton boton-suave boton-chico" href={api.urlDocumento(d.id, true)} download title="Bajar" aria-label={`Bajar ${d.nombre}`}>
                      <Icono clave="descarga" tamano={16} />
                    </a>
                    {d.puedeBorrar && (
                      <button type="button" className="boton boton-suave boton-chico" title="Renombrar" aria-label={`Renombrar ${d.nombre}`}
                              onClick={() => { setRenombrando(d.id); setNombreNuevo(d.nombre) }}>
                        <Icono clave="documento" tamano={16} />
                      </button>
                    )}
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
