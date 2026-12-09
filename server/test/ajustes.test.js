import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// La base vive en DATA_DIR: se apunta a un directorio temporal ANTES de
// importar db.js, que la abre al cargarse.
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'automotor-ajustes-'))
const { migrate } = await import('../src/db.js')
const { entorno, guardarAjustes, leerAjustes } = await import('../src/ajustes.js')
const { diasPlacas, destinatariosPlacas } = await import('../src/avisos.js')
migrate()

test('sin nada guardado rige el .env', () => {
  assert.deepEqual(leerAjustes(), {})
  const env = { ...process.env, PLACAS_AVISO_DIAS: '90', PLACAS_AVISO_PARA: 'delenv@rivara.com.ar' }
  assert.equal(diasPlacas(env), 90)
  assert.deepEqual(destinatariosPlacas(env), ['delenv@rivara.com.ar'])
})

test('lo guardado en la app le gana al .env', (t) => {
  t.after(() => guardarAjustes({ PLACAS_AVISO_DIAS: '', PLACAS_AVISO_PARA: '' }))
  process.env.PLACAS_AVISO_DIAS = '90'
  process.env.PLACAS_AVISO_PARA = 'delenv@rivara.com.ar'
  t.after(() => { delete process.env.PLACAS_AVISO_DIAS; delete process.env.PLACAS_AVISO_PARA })

  guardarAjustes({ PLACAS_AVISO_DIAS: '45', PLACAS_AVISO_PARA: 'Franco García <francogarcia@rivara.com.ar>' })
  assert.equal(entorno().PLACAS_AVISO_DIAS, '45')
  assert.equal(diasPlacas(), 45)
  assert.deepEqual(destinatariosPlacas(), ['francogarcia@rivara.com.ar'])
})

test('vaciar un ajuste es volver al .env, no quedarse sin nada', (t) => {
  process.env.PLACAS_AVISO_DIAS = '90'
  t.after(() => delete process.env.PLACAS_AVISO_DIAS)

  guardarAjustes({ PLACAS_AVISO_DIAS: '45' })
  assert.equal(diasPlacas(), 45)
  guardarAjustes({ PLACAS_AVISO_DIAS: '   ' })
  assert.deepEqual(leerAjustes(), {})
  assert.equal(diasPlacas(), 90)
})

test('solo se guardan las claves de la lista: el SMTP no se toca desde la app', () => {
  guardarAjustes({ SMTP_PASS: 'secreta', APP_URL: 'http://otro' })
  assert.deepEqual(leerAjustes(), {})
})
