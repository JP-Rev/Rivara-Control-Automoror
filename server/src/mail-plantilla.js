// Los mails que manda la app, con el aspecto del portal: la banda verde del
// encabezado, el fondo claro y la tarjeta blanca de rivara-ui.css.
//
// Cada mail se arma UNA vez y sale en dos versiones: texto plano (para quien
// lee sin formato o filtra por texto) y HTML. Las dos salen de los mismos
// datos, asi no se desfasan.
//
// Reglas del correo, que no es una pagina web: todo va en tablas y con los
// estilos escritos en cada etiqueta (no hay <style> ni clases que sobrevivan
// a Gmail y Outlook), el degrade lleva un color solido debajo porque Outlook
// de escritorio no lo dibuja, y no se usan imagenes externas para que no
// queden bloqueadas.

const COLORES = {
  verde: '#3c5a32',
  verdeHondo: '#33502E',
  lima: '#8FB43C',
  bordo: '#7f2a24',
  fondo: '#F4F3EC',
  tarjeta: '#FFFFFF',
  tinte: '#EDF1E5',
  borde: '#D3DCC6',
  texto: '#23301F',
  texto2: '#4A5540',
  texto3: '#6E6957',
}
const FUENTE = "'Archivo', 'Segoe UI', system-ui, -apple-system, Helvetica, Arial, sans-serif"

export const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// Solo http(s): un href con javascript: o data: no entra.
const enlaceSeguro = (u) => (/^https?:\/\//i.test(String(u || '').trim()) ? String(u).trim() : '')

const filaDato = ([etiqueta, valor]) => `
            <tr>
              <td style="padding:4px 0;font-size:13px;color:${COLORES.texto3};white-space:nowrap;vertical-align:top">${esc(etiqueta)}</td>
              <td style="padding:4px 0 4px 14px;font-size:14px;color:${COLORES.texto};font-weight:600">${esc(valor)}</td>
            </tr>`

const bloqueItem = (it) => {
  const url = enlaceSeguro(it.enlace)
  const titulo = url
    ? `<a href="${esc(url)}" style="color:${COLORES.verde};text-decoration:none">${esc(it.titulo)}</a>`
    : esc(it.titulo)
  return `
          <tr><td style="padding:0 0 10px">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:${COLORES.fondo};border-radius:10px">
              <tr><td style="padding:12px 14px">
                <div style="font-size:15px;font-weight:700;color:${COLORES.texto};line-height:1.35">${titulo}</div>
                ${it.detalle ? `<div style="font-size:13px;color:${COLORES.texto2};line-height:1.45;padding-top:4px">${esc(it.detalle)}</div>` : ''}
                ${it.pie ? `<div style="font-size:12px;color:${COLORES.texto3};padding-top:6px">${esc(it.pie)}</div>` : ''}
              </td></tr>
            </table>
          </td></tr>`
}

// Boton que se ve igual en todos lados: una tabla con fondo, no un <a> suelto.
const boton = (b) => {
  const url = enlaceSeguro(b?.url)
  if (!url) return ''
  return `
          <tr><td style="padding:6px 0 2px">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0">
              <tr><td bgcolor="${COLORES.verde}" style="border-radius:10px">
                <a href="${esc(url)}" style="display:inline-block;padding:11px 22px;font-family:${FUENTE};font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:10px">${esc(b.texto)}</a>
              </td></tr>
            </table>
          </td></tr>`
}

/**
 * Arma un mail en texto y HTML.
 * @param {object} m
 *   asunto, titulo (banda verde), intro (parrafo),
 *   datos  [[etiqueta, valor]]      — la ficha de arriba
 *   items  [{ titulo, detalle, pie, enlace }] — una lista (normativa nueva)
 *   boton  { texto, url }
 *   nota   texto chico del final
 *   aviso  true para la banda bordo (algo que no anda)
 */
export function armarMensaje(m) {
  const datos = (m.datos || []).filter(([, v]) => v)
  const items = m.items || []
  const url = enlaceSeguro(m.boton?.url)

  const texto = [
    m.intro,
    '',
    ...datos.map(([e, v]) => `${e}: ${v}`),
    ...(datos.length ? [''] : []),
    ...items.flatMap((it) => [it.titulo, it.detalle, it.enlace, ''].filter(Boolean)),
    ...(url ? [`${m.boton.texto}: ${url}`, ''] : []),
    m.nota,
  ].filter((l) => l !== undefined && l !== null).join('\n').replace(/\n{3,}/g, '\n\n').trim()

  const banda = m.aviso
    ? `background-color:${COLORES.bordo};background-image:linear-gradient(120deg, ${COLORES.verdeHondo}, ${COLORES.bordo})`
    : `background-color:${COLORES.verde};background-image:linear-gradient(100deg, ${COLORES.verdeHondo} 0%, ${COLORES.verde} 58%, ${COLORES.lima} 100%)`

  const html = `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(m.asunto)}</title></head>
<body style="margin:0;padding:0;background:${COLORES.fondo}">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(m.intro || '')}</div>
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:${COLORES.fondo}">
    <tr><td align="center" style="padding:24px 12px">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="width:100%;max-width:600px">

        <tr><td style="${banda};border-radius:16px;padding:20px 24px">
          <div style="font-family:${FUENTE};font-size:18px;font-weight:700;color:#ffffff;line-height:1.3">${esc(m.titulo)}</div>
          <div style="font-family:${FUENTE};font-size:12.5px;color:#E8EFDC;padding-top:3px">Trámites del Registro Automotor</div>
        </td></tr>

        <tr><td style="height:14px;line-height:14px">&nbsp;</td></tr>

        <tr><td style="background:${COLORES.tarjeta};border:1px solid ${COLORES.borde};border-radius:16px;padding:22px 24px;font-family:${FUENTE}">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
            ${m.intro ? `<tr><td style="font-size:15px;color:${COLORES.texto};line-height:1.5;padding-bottom:${datos.length || items.length || url ? '16px' : '0'}">${esc(m.intro)}</td></tr>` : ''}
            ${datos.length ? `<tr><td style="padding-bottom:${items.length || url ? '16px' : '0'}">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:${COLORES.tinte};border-radius:12px">
                <tr><td style="padding:12px 16px"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">${datos.map(filaDato).join('')}
                </table></td></tr>
              </table>
            </td></tr>` : ''}
            ${items.map(bloqueItem).join('')}
            ${boton(m.boton)}
          </table>
        </td></tr>

        ${m.nota ? `<tr><td style="padding:14px 24px 0;font-family:${FUENTE};font-size:12px;color:${COLORES.texto3};line-height:1.5">${esc(m.nota)}</td></tr>` : ''}
      </table>
    </td></tr>
  </table>
</body></html>`

  return { asunto: m.asunto, texto, html }
}

/** Enlace a un tramite dentro de la app. Vacio si no se configuro APP_URL. */
export function urlTramite(id, env = process.env) {
  const base = (env.APP_URL || '').trim()
  if (!/^https?:\/\//i.test(base)) return ''
  return `${base.replace(/\/+$/, '')}/#tramite-${id}`
}
