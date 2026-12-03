import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAXIMO_ADJUNTOS, armarMailDocumentacion, pesoDe, revisarPeso } from '../src/documentacion.js'

const TRAMITE = {
  id: 7, dominio: 'AE229CF', tipo: 'TRANSFERENCIA', nroRegistro: '65184',
  vehiculo: { marca: 'TOYOTA', modelo: 'HILUX' },
}
const DOCS = [
  { nombre: 'Titulo-AE229CF.pdf', tipoNombre: 'Título automotor', bytes: 120 * 1024 },
  { nombre: 'CAT-AE229CF.pdf', tipoNombre: 'Constancia de título', bytes: 80 * 1024 },
]

test('el mail dice qué trámite es y qué va adjunto', () => {
  const m = armarMailDocumentacion(TRAMITE, DOCS, 'Queda a disposición.')
  assert.equal(m.asunto, 'Transferencia AE229CF · documentación')
  assert.match(m.texto, /Terminó el trámite de transferencia de AE229CF/)
  assert.match(m.texto, /Nº del Registro: 65184/)
  assert.match(m.texto, /Adjuntos: 2 archivos \(200 KB\)/)
  // Los nombres, por si el celular no muestra los adjuntos.
  assert.match(m.texto, /Titulo-AE229CF\.pdf/)
  assert.match(m.texto, /CAT-AE229CF\.pdf/)
  assert.match(m.texto, /Queda a disposición\./)
  assert.match(m.html, /Titulo-AE229CF\.pdf/)
})

test('sin nota, el pie recuerda dónde quedan guardados', () => {
  assert.match(armarMailDocumentacion(TRAMITE, DOCS).texto, /ficha del dominio/)
})

test('un solo archivo se dice en singular', () => {
  assert.match(armarMailDocumentacion(TRAMITE, [DOCS[0]]).texto, /Adjuntos: 1 archivo \(/)
})

test('no deja mandar más de lo que entra en un mail', () => {
  assert.equal(revisarPeso(DOCS), null)
  const pesados = [{ nombre: 'x.pdf', bytes: MAXIMO_ADJUNTOS + 1 }]
  assert.match(revisarPeso(pesados), /pesan .* y el máximo es .*Mandá menos archivos/)
  // El peso se calcula igual si viene el archivo o solo su tamaño.
  assert.equal(pesoDe([{ datos: Buffer.alloc(10) }, { bytes: 5 }]), 15)
})
