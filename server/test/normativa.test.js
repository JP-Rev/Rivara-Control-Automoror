import { test } from 'node:test'
import assert from 'node:assert/strict'
import { interpretarFeed } from '../src/normativa.js'

// Con la forma que publica rss.app (inventado).
const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/" version="2.0">
<channel>
  <title><![CDATA[Disposiciones y circulares - APROA]]></title>
  <item>
    <title><![CDATA[Circular Nº 12/2026 – Cambios en la inscripción inicial]]></title>
    <link>https://www.aproa.org.ar/circular-12-2026/</link>
    <guid isPermaLink="false">abc123</guid>
    <dc:creator><![CDATA[APROA]]></dc:creator>
    <pubDate>Mon, 16 Nov 2026 13:00:00 GMT</pubDate>
    <description><![CDATA[<div><img src="https://rss.app/x.jpg" style="width: 100%;" /><div>Se informa a los &amp; registros que&nbsp;desde el lunes…</div></div>]]></description>
  </item>
  <item>
    <title>Disposición DN 38/2018 &amp; modificatorias</title>
    <link>https://www.aproa.org.ar/disposicion-38/</link>
    <pubDate>Tue, 03 Nov 2026 10:00:00 GMT</pubDate>
    <description>Texto ordenado</description>
  </item>
  <item>
    <title>Sin fecha</title>
    <link>javascript:alert(1)</link>
  </item>
</channel></rss>`

test('lee los items del feed de rss.app, lo más nuevo arriba', () => {
  const items = interpretarFeed(RSS)
  assert.equal(items.length, 3)
  assert.deepEqual(items[0], {
    titulo: 'Circular Nº 12/2026 – Cambios en la inscripción inicial',
    enlace: 'https://www.aproa.org.ar/circular-12-2026/',
    fecha: '2026-11-16T13:00:00.000Z',
    resumen: 'Se informa a los & registros que desde el lunes…',
  })
  assert.equal(items[1].titulo, 'Disposición DN 38/2018 & modificatorias')
  assert.equal(items[2].fecha, '')
})

test('un enlace que no es http no se usa', () => {
  assert.equal(interpretarFeed(RSS)[2].enlace, '')
})

test('Atom también', () => {
  const atom = `<feed><entry><title>Uno</title><link href="https://x.org/1"/><updated>2026-11-01T00:00:00Z</updated><summary>Res</summary></entry></feed>`
  assert.deepEqual(interpretarFeed(atom), [{ titulo: 'Uno', enlace: 'https://x.org/1', fecha: '2026-11-01T00:00:00.000Z', resumen: 'Res' }])
})

test('saca el "<- Bajar" con que APROA cierra cada resumen', () => {
  const xml = `<rss><channel><item><title>Circular DN 30/2026</title>
    <link>https://www.aproa.org.ar/circular-dn-30-2026/</link>
    <pubDate>Tue, 24 Nov 2026 15:19:03 +0000</pubDate>
    <description><![CDATA[Tema : Circular DN 30/2026&#160;&#8211; (Fecha: 24/11/2026)Requisitos para el año modelo 2027.&#60;- Bajar]]></description>
  </item></channel></rss>`
  const [it] = interpretarFeed(xml)
  // El &#160; es un espacio duro: queda como un espacio normal.
  assert.equal(it.resumen, 'Tema : Circular DN 30/2026 – (Fecha: 24/11/2026)Requisitos para el año modelo 2027.')
  assert.equal(it.enlace, 'https://www.aproa.org.ar/circular-dn-30-2026/')
})

/* --------- aviso por mail de normativa nueva --------- */

import { armarMailNuevas, avisoDeFalla, claveDe } from '../src/normativa.js'

const UNA = { titulo: 'Circular DN 30/2026', enlace: 'https://www.aproa.org.ar/circular-dn-30-2026/', fecha: '2026-11-24T15:19:03.000Z', resumen: 'Año modelo 2027.' }

test('identifica cada disposición por su enlace, o por fecha y título', () => {
  assert.equal(claveDe(UNA), UNA.enlace)
  assert.equal(claveDe({ titulo: 'X', enlace: '', fecha: '2026-01-01' }), '2026-01-01|X')
})

test('el mail de normativa nueva', () => {
  const uno = armarMailNuevas([UNA])
  assert.equal(uno.asunto, 'Normativa nueva: Circular DN 30/2026')
  assert.match(uno.texto, /APROA publicó una disposición nueva/)
  assert.match(uno.texto, /Circular DN 30\/2026 \(24\/11\/2026\)/)
  assert.match(uno.texto, /https:\/\/www\.aproa\.org\.ar\/circular-dn-30-2026\//)

  const dos = armarMailNuevas([UNA, { ...UNA, titulo: 'Otra', enlace: 'https://x.org/2' }])
  assert.equal(dos.asunto, '2 normativas nuevas de APROA')
  assert.match(dos.texto, /APROA publicó 2 disposiciones nuevas/)
})

test('la falla se avisa recién a las horas, y después una vez por día', () => {
  const t = (h) => new Date(Date.parse('2026-11-26T12:00:00Z') - h * 3600e3).toISOString()
  const ahora = new Date('2026-11-26T12:00:00Z')
  // Recién caído: todavía no.
  assert.equal(avisoDeFalla({ fallando_desde: t(1), avisado_en: null }, ahora, 2), false)
  assert.equal(avisoDeFalla({ fallando_desde: t(3), avisado_en: null }, ahora, 2), true)
  // Ya avisado hoy: no se repite.
  assert.equal(avisoDeFalla({ fallando_desde: t(5), avisado_en: t(3) }, ahora, 2), false)
  // Sigue caído al día siguiente: se recuerda.
  assert.equal(avisoDeFalla({ fallando_desde: t(30), avisado_en: t(25) }, ahora, 2), true)
  // Anda bien: nada.
  assert.equal(avisoDeFalla({ fallando_desde: null, avisado_en: null }, ahora, 2), false)
})
