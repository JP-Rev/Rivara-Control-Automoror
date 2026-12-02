import { useState } from 'react'
import * as api from '../api.js'
import Selector from './Selector.jsx'
import { Icono } from '../iconos.jsx'

// Aviso de venta de una transferencia: le avisa a administración que se
// vendió la unidad, para que la facturen. Se usa en dos lados: al cargar el
// trámite (plegado, con una casilla para activarlo) y después, desde el
// trámite ya cargado.
//
// Todos los datos de la venta son opcionales: lo que no se completa no sale
// en el mail. Los destinatarios vienen propuestos del servidor y se eligen
// con casillas en cada envío.

const MONEDAS = [{ clave: 'USD', nombre: 'Dólares (US$)' }, { clave: 'ARS', nombre: 'Pesos ($)' }]

export const VENTA_VACIA = { vendidoA: '', facturadoA: '', productor: '', moneda: 'USD', monto: '', tipoCambio: '', nota: '' }

/** Los mails tildados al abrir: todos los que propone el servidor. */
export const destinatariosIniciales = (catalogo) => ({
  para: (catalogo?.ventaAviso?.para || []).map((d) => d.mail),
  cc: (catalogo?.ventaAviso?.cc || []).map((d) => d.mail),
})

export default function AvisoVenta({ catalogo, venta, onVenta, elegidos, onElegidos }) {
  const sugeridos = catalogo?.ventaAviso || { para: [], cc: [] }
  const set = (k, v) => onVenta({ ...venta, [k]: v })

  const marcar = (grupo, mail, si) => {
    const actual = elegidos[grupo] || []
    onElegidos({ ...elegidos, [grupo]: si ? [...actual, mail] : actual.filter((m) => m !== mail) })
  }

  const campo = (k, etiqueta, props = {}) => (
    <label className={props.crece ? 'crece' : ''}>
      <span>{etiqueta}{props.ayuda && <small className="ayuda-campo"> · {props.ayuda}</small>}</span>
      <input type="text" value={venta[k]} inputMode={props.inputMode} autoComplete="off" placeholder={props.placeholder}
             onChange={(e) => set(k, e.target.value)} />
    </label>
  )

  const grupo = (clave, titulo) => (
    sugeridos[clave].length > 0 && (
      <div className="venta-grupo">
        <span className="venta-grupo-titulo">{titulo}</span>
        <div className="venta-destinatarios">
          {sugeridos[clave].map((d) => (
            <label key={d.mail} className="check" title={d.mail}>
              <input type="checkbox" checked={(elegidos[clave] || []).includes(d.mail)}
                     onChange={(e) => marcar(clave, d.mail, e.target.checked)} />
              {d.nombre}
            </label>
          ))}
        </div>
      </div>
    )
  )

  return (
    <div className="aviso-venta">
      <div className="forma-fila">
        {campo('vendidoA', 'Se vendió a', { crece: true, placeholder: 'Sosa' })}
        {campo('facturadoA', 'Se factura a nombre de', { crece: true, placeholder: 'Ferro Delia' })}
        {campo('productor', 'Nº de productor', { inputMode: 'numeric', placeholder: '18811', ayuda: 'en el ERP' })}
      </div>
      <div className="forma-fila">
        <label>
          Moneda
          <Selector valor={venta.moneda} opciones={MONEDAS} onCambio={(v) => set('moneda', v)} placeholder="Elegí" />
        </label>
        {campo('monto', 'Importe final', { inputMode: 'decimal', placeholder: '28600' })}
        {campo('tipoCambio', 'Tipo de cambio', { inputMode: 'decimal', placeholder: '1517', ayuda: 'si es en dólares' })}
      </div>
      <label>
        <span>Nota <span className="apagado">(opcional, al pie del mail)</span></span>
        <textarea rows={2} maxLength={500} value={venta.nota}
                  placeholder="Se mantiene al tanto de la tramitación por el tema del seguro."
                  onChange={(e) => set('nota', e.target.value)} />
      </label>

      <fieldset className="opciones">
        <legend>A quiénes les llega</legend>
        {grupo('para', 'Para')}
        {grupo('cc', 'En copia')}
        {/* Sin lista configurada no hay casillas que tocar: hay que decir por
            qué, y no solo «elegí al menos uno». */}
        {!sugeridos.para.length && !sugeridos.cc.length ? (
          <small className="ayuda-campo falta">
            No hay destinatarios configurados: hay que cargarlos en VENTA_AVISO_PARA, en el .env del servidor.
          </small>
        ) : !elegidos.para?.length && (
          <small className="ayuda-campo falta">Elegí al menos uno.</small>
        )}
        <small className="ayuda-campo">
          <Icono clave="info" tamano={14} /> Sale de {catalogo?.avisos?.desde || 'la casilla de la app'}; si contestan, la respuesta te llega a vos.
        </small>
      </fieldset>
    </div>
  )
}

/** Manda el aviso. Devuelve el texto para mostrar, o tira el error. */
export async function mandarAvisoVenta(id, venta, elegidos) {
  const r = await api.avisoVenta(id, { ...venta, para: elegidos.para, cc: elegidos.cc })
  return `Aviso de venta enviado a ${[...r.para, ...r.cc].join(', ')}.`
}
