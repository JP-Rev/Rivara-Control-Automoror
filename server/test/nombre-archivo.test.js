import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { extensionDe, nombrarAdjunto, nombreSinSentido } from '../src/nombre-archivo.js'

test('reconoce los nombres que no dicen nada', () => {
  for (const n of [
    '404e19ff-8e8f-4be9-b5cb-249b4068ad26.pdf',
    'IMG_20261130.jpg', 'IMG_20261130_101530.jpg', 'IMG-1234.jpg', 'scan0001.pdf', 'documento (1).pdf',
    'WhatsApp Image 2026-11-30 at 10.15.30.jpeg', 'Imagen de WhatsApp.jpg',
    '20261130_101530.pdf', 'captura.png', '', 'a'.repeat(70) + '.pdf',
  ]) assert.equal(nombreSinSentido(n), true, n)
})

test('respeta los nombres que dicen algo', () => {
  for (const n of [
    'Boleto de compraventa firmado.pdf', 'Titulo AE229CF.pdf', 'Cedula verde.jpg',
    'Informe de dominio.pdf', '08D Sosa.pdf',
  ]) assert.equal(nombreSinSentido(n), false, n)
})

test('la extensión sale del nombre o del tipo de archivo', () => {
  assert.equal(extensionDe('cosa.PDF', 'image/png'), 'pdf')
  assert.equal(extensionDe('sin-extension', 'image/jpeg'), 'jpg')
  assert.equal(extensionDe('sin-extension', 'application/octet-stream'), '')
})

// Un título inventado, con las frases por las que se lo reconoce.
async function tituloPdf() {
  const d = await PDFDocument.create()
  const p = d.addPage()
  const f = await d.embedFont(StandardFonts.Helvetica)
  const lineas = [
    'TITULO DEL AUTOMOTOR', 'DECRETO LEY 6582/58',
    'Dominio: AB123CD', 'Marca: TOYOTA', 'Numero de Titulo: 012345678',
  ]
  lineas.forEach((l, i) => p.drawText(l, { x: 40, y: 760 - i * 22, size: 11, font: f }))
  return Buffer.from(await d.save())
}

test('un título con nombre de UUID se guarda como Titulo-DOMINIO.pdf', async () => {
  const r = await nombrarAdjunto(await tituloPdf(), {
    nombre: '404e19ff-8e8f-4be9-b5cb-249b4068ad26.pdf', mime: 'application/pdf', dominio: 'AB123CD',
  })
  assert.equal(r.nombre, 'Titulo-AB123CD.pdf')
  assert.equal(r.renombrado, true)
  assert.equal(r.clase.clase, 'TITULO')
  assert.equal(r.clase.nombre, 'Título automotor')
})

test('si el nombre ya dice algo, no se toca (pero igual se reconoce qué es)', async () => {
  const r = await nombrarAdjunto(await tituloPdf(), {
    nombre: 'Titulo viejo de la unidad 12.pdf', mime: 'application/pdf', dominio: 'AB123CD',
  })
  assert.equal(r.nombre, 'Titulo viejo de la unidad 12.pdf')
  assert.equal(r.renombrado, false)
  assert.equal(r.clase.clase, 'TITULO')
})

test('lo que no se reconoce queda con el dominio y la fecha', async () => {
  const r = await nombrarAdjunto(Buffer.from('cualquier cosa'), {
    nombre: 'IMG_0042.jpg', mime: 'image/jpeg', dominio: 'AE229CF', fecha: new Date('2026-11-30T12:00:00Z'),
  })
  assert.equal(r.nombre, 'Adjunto-AE229CF-2026-11-30.jpg')
  assert.equal(r.renombrado, true)
})
