import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clasificar } from '../src/clasificar.js'

const de = (...lineas) => clasificar(lineas.join('\n'))

test('reconoce el título automotor', () => {
  assert.equal(de('TÍTULO DEL AUTOMOTOR', 'Dominio: AB123CD').clase, 'TITULO')
  assert.equal(de('República Argentina', 'Título Digital', 'Dominio AB123CD').nombre, 'Título automotor')
  // La palabra sola alcanza si está arriba de todo.
  assert.equal(de('TITULO', 'AB123CD').clase, 'TITULO')
})

test('la CAT no se confunde con un título, aunque diga «título»', () => {
  const r = de('CONSTANCIA DE ASIGNACION DE TITULO', 'DIRECCIÓN NACIONAL DE LOS REGISTROS', 'Nro.Trámite: 65184')
  assert.equal(r.clase, 'CAT')
  assert.equal(r.archivo, 'CAT')
})

test('gana lo que aparece primero, que es lo que el documento dice que es', () => {
  // La frase completa «título del automotor» aparece en el renglón 3, dentro
  // del encabezado: igual manda el «BOLETO» del renglón 1.
  const r = de('BOLETO DE COMPRAVENTA', 'Entre las partes', 'el vendedor entregará el TÍTULO DEL AUTOMOTOR')
  assert.equal(r.clase, 'BOLETO')
  // Y un encabezado tapado por el membrete se encuentra más abajo.
  assert.equal(de('', 'Ministerio', '', '', '', '', 'CONSTANCIA DE ASIGNACION DE TITULO').clase, 'CAT')
})

test('la palabra en el cuerpo no alcanza', () => {
  // "título" en el renglón 10 de un boleto: no lo convierte en un título.
  const boleto = de('BOLETO DE COMPRAVENTA', ...Array(8).fill('cláusulas varias'), 'el vendedor entregará el título')
  assert.equal(boleto.clase, 'BOLETO')
  const suelto = de(...Array(10).fill('texto cualquiera'), 'se adjunta el titulo')
  assert.equal(suelto, null)
})

test('los otros documentos del trámite', () => {
  assert.equal(de('INFORME DE ESTADO DE DOMINIO').clase, 'INFORME')
  assert.equal(de('CEDULA DE IDENTIFICACION DEL AUTOMOTOR').clase, 'CEDULA')
  assert.equal(de('SOLICITUD TIPO 08').clase, 'SOLICITUD')
  assert.equal(de('CERTIFICADO DE VERIFICACION TECNICA').clase, 'VERIFICACION')
  assert.equal(de('LIBRE DE DEUDA DE PATENTES').clase, 'LIBRE_DEUDA')
  assert.equal(de('DECLARACION JURADA').clase, 'DDJJ')
  assert.equal(de('FACTURA A', 'Rivara SA').clase, 'FACTURA')
})

test('sin texto, o sin nada reconocible, no inventa', () => {
  assert.equal(clasificar(''), null)
  assert.equal(clasificar(null), null)
  assert.equal(de('hola', 'que tal'), null)
})
