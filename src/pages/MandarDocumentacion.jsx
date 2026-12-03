import { useEffect, useState } from 'react'
import * as api from '../api.js'
import Modal from '../componentes/Modal.jsx'
import { fechaHora } from '../formato.js'
import { Icono } from '../iconos.jsx'

// Mandar por mail la documentación de un trámite terminado.
//
// Los archivos van adjuntos: quien los recibe no siempre entra a la app, y
// un enlace a la red interna no le sirve desde afuera. Los documentos siguen
// guardados en el trámite y en la ficha del dominio: el mail es una copia.

const tamano = (b) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`)
const MAXIMO_MB = 20

export default function MandarDocumentacion({ tramite, catalogo, onMandado, onCerrar }) {
  const sugeridos = catalogo?.ventaAviso || { para: [], cc: [] }
  const [docs, setDocs] = useState(null)
  const [elegidos, setElegidos] = useState([])      // ids de documentos
  const [para, setPara] = useState(() => sugeridos.para.map((d) => d.mail))
  const [cc, setCc] = useState(() => sugeridos.cc.map((d) => d.mail))
  const [nota, setNota] = useState('')
  const [error, setError] = useState('')
  const [enviando, setEnviando] = useState(false)

  useEffect(() => {
    let vivo = true
    api.documentosDeTramite(tramite.id)
      .then((r) => {
        if (!vivo) return
        setDocs(r.documentos)
        // Vienen todos tildados: lo normal es mandar la documentación entera.
        setElegidos(r.documentos.map((d) => d.id))
      })
      .catch((e) => vivo && setError(e.message))
    return () => { vivo = false }
  }, [tramite.id])

  const marcados = (docs || []).filter((d) => elegidos.includes(d.id))
  const peso = marcados.reduce((n, d) => n + d.bytes, 0)
  const pesaDemasiado = peso > MAXIMO_MB * 1024 * 1024

  const alternar = (lista, poner, valor, si) => poner(si ? [...lista, valor] : lista.filter((x) => x !== valor))

  async function enviar(e) {
    e.preventDefault()
    setError('')
    setEnviando(true)
    try {
      const r = await api.mandarDocumentacion(tramite.id, { documentos: elegidos, para, cc, nota })
      onMandado(r, `Documentación enviada a ${[...r.para, ...r.cc].join(', ')}.`)
    } catch (err) {
      setError(err.message)
      setEnviando(false)
    }
  }

  const grupo = (titulo, lista, elegidosGrupo, poner) => lista.length > 0 && (
    <div className="venta-grupo">
      <span className="venta-grupo-titulo">{titulo}</span>
      <div className="venta-destinatarios">
        {lista.map((d) => (
          <label key={d.mail} className="check" title={d.mail}>
            <input type="checkbox" checked={elegidosGrupo.includes(d.mail)}
                   onChange={(e) => alternar(elegidosGrupo, poner, d.mail, e.target.checked)} />
            {d.nombre}
          </label>
        ))}
      </div>
    </div>
  )

  return (
    <Modal titulo={`Mandar la documentación · ${tramite.dominio}`} tamano="ancho" onCerrar={onCerrar}>
      <form className="forma" onSubmit={enviar}>
        <p className="nota">
          Los archivos van <b>adjuntos</b> al mail. Quedan igual guardados en el trámite y en la ficha del dominio.
        </p>

        {!docs ? <p className="apagado">Cargando los documentos…</p> : docs.length === 0 ? (
          <p className="nota nota--aviso">Este trámite no tiene documentos todavía.</p>
        ) : (
          <fieldset className="opciones">
            <legend>Qué se manda <span className="apagado">({marcados.length} de {docs.length} · {tamano(peso)})</span></legend>
            <ul className="documentos">
              {docs.map((d) => (
                <li key={d.id}>
                  <label className="check documento-elegir">
                    <input type="checkbox" checked={elegidos.includes(d.id)}
                           onChange={(e) => alternar(elegidos, setElegidos, d.id, e.target.checked)} />
                    <span className="documento-tipo">{d.tipoNombre}</span>
                    <span className="documento-dato">
                      <span className="documento-nombre" title={d.nombre}>{d.nombre}</span>
                      <small> · {fechaHora(d.creadoEn)} · {tamano(d.bytes)}</small>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            {pesaDemasiado && (
              <small className="ayuda-campo falta">
                Pesan {tamano(peso)} y el máximo es {MAXIMO_MB} MB: destildá alguno.
              </small>
            )}
          </fieldset>
        )}

        <label>
          <span>Nota <span className="apagado">(opcional, al pie del mail)</span></span>
          <textarea rows={2} maxLength={500} value={nota} onChange={(e) => setNota(e.target.value)}
                    placeholder="Queda a disposición por cualquier consulta." />
        </label>

        <fieldset className="opciones">
          <legend>A quiénes les llega</legend>
          {grupo('Para', sugeridos.para, para, setPara)}
          {grupo('En copia', sugeridos.cc, cc, setCc)}
          {!para.length && <small className="ayuda-campo falta">Elegí al menos uno.</small>}
          <small className="ayuda-campo">
            <Icono clave="info" tamano={14} /> Sale de {catalogo?.avisos?.desde || 'la casilla de la app'}; si contestan, la respuesta te llega a vos.
          </small>
        </fieldset>

        {error && <p className="error" role="alert">{error}</p>}

        <div className="forma-acciones">
          <button type="submit" className="boton" disabled={enviando || !para.length || !elegidos.length || pesaDemasiado}>
            {enviando ? 'Mandando…' : 'Mandar la documentación'}
          </button>
          <button type="button" className="boton boton-suave" onClick={onCerrar}>Cancelar</button>
        </div>
      </form>
    </Modal>
  )
}
