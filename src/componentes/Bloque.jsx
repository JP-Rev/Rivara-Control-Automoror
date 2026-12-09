/* Una sección plegable de la ficha de un trámite.
 *
 * La ficha junta vehículo, partes, documentos, gestión y todo el
 * seguimiento: abierta entera hay que hacer mucho scroll para encontrar lo
 * que se busca. Cada sección se pliega, y cómo las deja cada uno se recuerda
 * en el navegador (ver useRecordado en DetalleTramite).
 *
 * Dos detalles para que plegar no esconda cosas:
 *   · El resumen del encabezado dice qué hay adentro sin abrirlo ("Sin
 *     cargar", "3 archivos", "12 movimientos").
 *   · Los botones de acción (`acciones`) quedan en el encabezado, a la vista
 *     aunque la sección esté cerrada.
 */
export default function Bloque({ titulo, resumen, abierto, onAbrir, acciones, children }) {
  return (
    <section className={`detalle-bloque bloque ${abierto ? 'bloque--abierto' : ''}`}>
      <div className="bloque-cabeza">
        <button type="button" className="bloque-titulo" aria-expanded={abierto} onClick={() => onAbrir(!abierto)}>
          <i className="bloque-flecha" aria-hidden="true" />
          <span className="rv-eyebrow">{titulo}</span>
          {resumen && <small className="apagado">{resumen}</small>}
        </button>
        {acciones}
      </div>
      {abierto && <div className="bloque-cuerpo">{children}</div>}
    </section>
  )
}
