import { test } from 'node:test'
import assert from 'node:assert/strict'
import { armarAvisoVenta, importe } from '../src/venta.js'
import { destinatariosSugeridos, filtrarPermitidos, listaDeDestinatarios } from '../src/destinatarios.js'

test('lee la lista de destinatarios', () => {
  assert.deepEqual(listaDeDestinatarios('Regina Frascino <regina@rivara.com.ar>, suelto@rivara.com.ar'), [
    { nombre: 'Regina Frascino', mail: 'regina@rivara.com.ar' },
    { nombre: 'suelto@rivara.com.ar', mail: 'suelto@rivara.com.ar' },
  ])
  // Repetidos y basura quedan afuera.
  assert.deepEqual(listaDeDestinatarios('a@b.com, A@B.com, no-es-un-mail, <>').map((d) => d.mail), ['a@b.com'])
  assert.deepEqual(listaDeDestinatarios(''), [])
})

test('por defecto propone los ocho de siempre', () => {
  const { para, cc } = destinatariosSugeridos({})
  assert.equal(para.length, 7)
  // En copia: Claudia y quien manda el aviso, para que le quede registrado.
  assert.deepEqual(cc.map((d) => d.mail), ['claudia@rivara.com.ar', 'jreale@rivara.com.ar'])
  // Mazzini está en otro dominio.
  assert.ok(para.some((d) => d.mail === 'mauricio.mazzini@latranqueraverde.com.ar'))
})

test('una variable vacía vale lo mismo que no estar', () => {
  // El compose define VENTA_AVISO_PARA: ${VENTA_AVISO_PARA:-}, así que en el
  // contenedor la variable existe vacía: tiene que caer en la lista de siempre.
  const vacio = destinatariosSugeridos({ VENTA_AVISO_PARA: '', VENTA_AVISO_CC: '   ' })
  assert.equal(vacio.para.length, 7)
  assert.equal(vacio.cc.length, 2)
  // Y si se configura de verdad, manda lo configurado.
  const propio = destinatariosSugeridos({ VENTA_AVISO_PARA: 'Uno <uno@rivara.com.ar>', VENTA_AVISO_CC: '' })
  assert.deepEqual(propio.para.map((d) => d.mail), ['uno@rivara.com.ar'])
})

test('solo se manda a quien está en la lista configurada', () => {
  const env = { VENTA_AVISO_PARA: 'Uno <uno@rivara.com.ar>, Dos <dos@rivara.com.ar>', VENTA_AVISO_CC: 'Tres <tres@rivara.com.ar>' }
  assert.deepEqual(filtrarPermitidos(['dos@rivara.com.ar', 'TRES@rivara.com.ar'], env).map((d) => d.mail),
    ['dos@rivara.com.ar', 'tres@rivara.com.ar'])
  // Una dirección de afuera no pasa, aunque la mande la pantalla.
  assert.deepEqual(filtrarPermitidos(['ajeno@otrolado.com'], env), [])
  assert.deepEqual(filtrarPermitidos(undefined, env), [])
})

test('el importe sale con el símbolo y los puntos de miles', () => {
  assert.equal(importe('28600', 'USD'), 'US$ 28.600')
  assert.equal(importe('28600.5', 'USD'), 'US$ 28.600,50')
  assert.equal(importe('1500000', 'ARS'), '$ 1.500.000')
  // Escrito a la argentina: el punto son miles.
  assert.equal(importe('28.600', 'USD'), 'US$ 28.600')
  assert.equal(importe('1.500.000', 'ARS'), '$ 1.500.000')
  assert.equal(importe('28.600,50', 'USD'), 'US$ 28.600,50')
  assert.equal(importe('', 'USD'), '')
  // Lo que no es un número pasa tal cual.
  assert.equal(importe('a convenir', 'USD'), 'US$ a convenir')
})

const TRAMITE = {
  id: 12, dominio: 'AE550ZM', tipo: 'TRANSFERENCIA',
  vehiculo: { marca: 'EL FIERRO', modelo: 'SEMIRREMOLQUE 3E', tipoRegistral: 'SEMIRREMOLQUE', categoria: 'ACOPLADO' },
}

test('el aviso de venta, con el tono del mail que se mandaba a mano', () => {
  const m = armarAvisoVenta(TRAMITE, {
    vendidoA: 'Sosa', facturadoA: 'Ferro Delia', productor: '18811',
    moneda: 'USD', monto: '28600', tipoCambio: '1517',
    nota: 'Se mantiene al tanto de la tramitación por el tema del seguro.',
  })
  assert.equal(m.asunto, 'Venta Semirremolque AE550ZM')
  assert.match(m.texto, /Se informa la venta de la unidad AE550ZM a Sosa, para su facturación\./)
  assert.match(m.texto, /Facturar a nombre de: Ferro Delia \(Prod 18811\)/)
  assert.match(m.texto, /Importe final: US\$ 28\.600/)
  assert.match(m.texto, /Tipo de cambio: 1517/)
  assert.match(m.texto, /Se mantiene al tanto de la tramitación/)
  assert.match(m.html, /Venta Semirremolque AE550ZM/)
})

test('sin datos de venta sale igual, sin las filas vacías', () => {
  const m = armarAvisoVenta(TRAMITE, {})
  assert.equal(m.asunto, 'Venta Semirremolque AE550ZM')
  assert.match(m.texto, /Se informa la venta de la unidad AE550ZM, para su facturación\./)
  assert.doesNotMatch(m.texto, /Comprador|Importe|Tipo de cambio/)
  assert.match(m.texto, /Dominio: AE550ZM/)
})

test('sin tipo registral se usa la categoría de la flota', () => {
  const sinTipo = { ...TRAMITE, vehiculo: { categoria: 'CAMION' } }
  assert.equal(armarAvisoVenta(sinTipo, {}).asunto, 'Venta Camión AE550ZM')
  assert.equal(armarAvisoVenta({ ...TRAMITE, vehiculo: null }, {}).asunto, 'Venta Unidad AE550ZM')
})
