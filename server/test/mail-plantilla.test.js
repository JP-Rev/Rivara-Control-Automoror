import { test } from 'node:test'
import assert from 'node:assert/strict'
import { armarMensaje, urlTramite } from '../src/mail-plantilla.js'

test('el mail sale en texto y en HTML, con los mismos datos', () => {
  const m = armarMensaje({
    asunto: 'Asunto', titulo: 'Título', intro: 'Una línea.',
    datos: [['Dominio', 'AE229CF'], ['Vacío', ''], ['Otro', 'sí']],
    boton: { texto: 'Abrir', url: 'https://x.org/a' },
    nota: 'Al pie.',
  })
  assert.equal(m.asunto, 'Asunto')
  assert.equal(m.texto, 'Una línea.\n\nDominio: AE229CF\nOtro: sí\n\nAbrir: https://x.org/a\n\nAl pie.')
  // Lo vacío no ocupa una fila.
  assert.doesNotMatch(m.html, /Vacío/)
  assert.match(m.html, /AE229CF/)
  assert.match(m.html, /<a href="https:\/\/x\.org\/a"/)
  assert.match(m.html, /#3c5a32/) // el verde del portal
})

test('el texto que viene de afuera no se cuela como HTML', () => {
  const m = armarMensaje({
    asunto: 'x', titulo: 'y',
    items: [{ titulo: '<script>alert(1)</script>', detalle: 'a & b', enlace: 'javascript:alert(1)' }],
  })
  assert.doesNotMatch(m.html, /<script>/)
  assert.match(m.html, /&lt;script&gt;/)
  assert.match(m.html, /a &amp; b/)
  // Un enlace que no es http no se usa.
  assert.doesNotMatch(m.html, /javascript:/)
})

test('el enlace a un trámite necesita APP_URL', () => {
  assert.equal(urlTramite(7, { APP_URL: 'http://192.168.0.200:1010/' }), 'http://192.168.0.200:1010/#tramite-7')
  assert.equal(urlTramite(7, { APP_URL: 'http://192.168.0.200:1010' }), 'http://192.168.0.200:1010/#tramite-7')
  assert.equal(urlTramite(7, {}), '')
  assert.equal(urlTramite(7, { APP_URL: 'javascript:alert(1)' }), '')
})
