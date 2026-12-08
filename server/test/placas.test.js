import { test } from 'node:test'
import assert from 'node:assert/strict'
import { armarAvisoPlacas, avisosDePlacas, destinatariosPlacas, diasPlacas } from '../src/avisos.js'

const AHORA = new Date('2026-12-08T12:00:00Z')
const haceDias = (n) => new Date(AHORA - n * 24 * 60 * 60_000).toISOString().replace('T', ' ').slice(0, 19)

const tramite = (extra = {}) => ({
  id: 3, dominio: 'AD376JT', tipo: 'REPOSICION_PLACAS', nro_registro: '65184', gestor: 'Juan Pablo Reale',
  marca: 'TOYOTA', modelo: 'HILUX', presentado_en: haceDias(65), placas_avisado_en: null, ...extra,
})

test('avisa a los 60 días de presentado, no antes', () => {
  const n = (t) => avisosDePlacas([tramite(t)], AHORA, 60).length
  assert.equal(n({ presentado_en: haceDias(65) }), 1)
  assert.equal(n({ presentado_en: haceDias(59) }), 0)
  // Sin presentar todavía no corre el plazo.
  assert.equal(n({ presentado_en: null }), 0)
})

test('es solo para la reposición de placas', () => {
  for (const tipo of ['TRANSFERENCIA', 'DUPLICADO_TITULO', 'DUPLICADO_CEDULA', 'DENUNCIA_VENTA', 'OTRO']) {
    assert.equal(avisosDePlacas([tramite({ tipo })], AHORA, 60).length, 0, tipo)
  }
})

test('no repite el aviso hasta los otros 60 días', () => {
  const n = (t) => avisosDePlacas([tramite(t)], AHORA, 60).length
  assert.equal(n({ placas_avisado_en: haceDias(10) }), 0)
  // Las provisorias se renuevan cada tanto: a los 60 días vuelve a avisar.
  assert.equal(n({ presentado_en: haceDias(130), placas_avisado_en: haceDias(61) }), 1)
})

test('el plazo se puede cambiar', () => {
  assert.equal(avisosDePlacas([tramite({ presentado_en: haceDias(35) })], AHORA, 30).length, 1)
  assert.equal(diasPlacas({ PLACAS_AVISO_DIAS: '45' }), 45)
  assert.equal(diasPlacas({}), 60)
})

test('los destinatarios son propios, o los de siempre si no se configuraron', () => {
  assert.deepEqual(destinatariosPlacas({ PLACAS_AVISO_PARA: 'Franco García <francogarcia@rivara.com.ar>, otro@rivara.com.ar' }),
    ['francogarcia@rivara.com.ar', 'otro@rivara.com.ar'])
  assert.deepEqual(destinatariosPlacas({ AVISO_TRANSFERENCIA_PARA: 'jreale@rivara.com.ar' }), ['jreale@rivara.com.ar'])
})

test('el mail dice qué hay que llevar al Registro', () => {
  const m = armarAvisoPlacas(tramite(), AHORA, 60)
  assert.equal(m.asunto, 'Placas provisorias de AD376JT: hay que renovarlas')
  assert.match(m.texto, /Hace 65 días que se presentó la reposición de placas de AD376JT/)
  assert.match(m.texto, /retirar las placas definitivas o renovar las provisorias/)
  assert.match(m.texto, /cédula de identificación y las placas provisorias/)
  assert.match(m.texto, /Unidad: TOYOTA HILUX/)
  assert.match(m.texto, /Nº del Registro: 65184/)
  assert.match(m.texto, /se repite cada 60 días/)
})
