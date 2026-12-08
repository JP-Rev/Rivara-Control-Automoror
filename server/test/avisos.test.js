import { test } from 'node:test'
import assert from 'node:assert/strict'
import { avisosPendientes, instanteDe } from '../src/avisos.js'

// El turno es del trámite, no del JSON de transferencia: vale para cualquier tipo.
const fila = (t) => ({ id: 1, dominio: 'AE229CF', tipo: 'REPOSICION_PLACAS', turno_fecha: t.fecha, turno_hora: t.hora, turno_avisado: t.avisado || '' })

test('la hora es la argentina, sin importar la zona del servidor', () => {
  assert.equal(instanteDe('2026-11-05', '10:30').toISOString(), '2026-11-05T13:30:00.000Z')
  assert.equal(instanteDe('2026-11-05', ''), null)
})

test('el aviso sale en la media hora anterior al turno, una vez', () => {
  const tr = { fecha: '2026-11-05', hora: '10:30' }
  const a = (iso, t = tr) => avisosPendientes([fila(t)], new Date(iso)).length
  assert.equal(a('2026-11-05T12:59:00Z'), 0) // 10:29 menos 30: todavia no
  assert.equal(a('2026-11-05T13:00:00Z'), 1) // 10:00
  assert.equal(a('2026-11-05T13:29:00Z'), 1)
  assert.equal(a('2026-11-05T13:31:00Z'), 0) // ya paso
  assert.equal(a('2026-11-05T13:10:00Z', { ...tr, avisado: '2026-11-05 10:30' }), 0) // ya avisado
  assert.equal(a('2026-11-05T13:40:00Z', { fecha: '2026-11-05', hora: '11:00', avisado: '2026-11-05 10:30' }), 1) // cambio la hora
})

/* --------- recordatorio de tramites que no se mueven --------- */

import { armarRecordatorio, fechaSqlite, horaArgentina, recordatoriosPendientes } from '../src/avisos.js'

// Las fechas de SQLite: "AAAA-MM-DD HH:MM:SS" en UTC.
const haceDias = (n, desde = new Date('2026-11-18T12:00:00Z')) =>
  new Date(desde - n * 24 * 60 * 60_000).toISOString().replace('T', ' ').slice(0, 19)

const AHORA = new Date('2026-11-18T12:00:00Z')
const tramite = (extra = {}) => ({
  id: 1, dominio: 'AE229CF', tipo: 'TRANSFERENCIA', estado: 'PRESENTADO', nro_registro: '',
  creado_en: haceDias(30), ultimo_movimiento: haceDias(8), recordado_en: null, ...extra,
})

test('la hora argentina no depende de la zona del contenedor', () => {
  assert.equal(horaArgentina(new Date('2026-11-18T11:00:00Z')), 8)
  assert.equal(horaArgentina(new Date('2026-11-18T02:00:00Z')), 23)
  assert.equal(fechaSqlite('2026-11-18 12:00:00').toISOString(), '2026-11-18T12:00:00.000Z')
  assert.equal(fechaSqlite(null), null)
})

test('recuerda a la semana sin movimiento, y no antes', () => {
  const r = (t) => recordatoriosPendientes([tramite(t)], AHORA).length
  assert.equal(r({ ultimo_movimiento: haceDias(8) }), 1)
  assert.equal(r({ ultimo_movimiento: haceDias(6) }), 0)
  // Sin eventos se cuenta desde que se cargó.
  assert.equal(r({ ultimo_movimiento: null, creado_en: haceDias(10) }), 1)
  assert.equal(r({ ultimo_movimiento: null, creado_en: haceDias(2) }), 0)
})

test('no repite el mismo recordatorio, pero vuelve a la semana', () => {
  const r = (t) => recordatoriosPendientes([tramite(t)], AHORA).length
  assert.equal(r({ ultimo_movimiento: haceDias(8), recordado_en: haceDias(1) }), 0)
  assert.equal(r({ ultimo_movimiento: haceDias(20), recordado_en: haceDias(7) }), 1)
  // Un movimiento posterior al recordatorio reinicia la cuenta.
  assert.equal(r({ ultimo_movimiento: haceDias(8), recordado_en: haceDias(9) }), 1)
})

test('el mail dice qué trámite es y cuánto lleva', () => {
  const m = armarRecordatorio(tramite({ solicitante: 'Juan Pablo', gestor: '', nro_registro: '65184' }), AHORA)
  assert.equal(m.asunto, 'Pendiente hace 8 días: Transferencia de AE229CF')
  assert.match(m.texto, /sigue abierto y hace 8 días que no se mueve/)
  assert.match(m.texto, /Estado: Presentado, sin tomar/)
  assert.match(m.texto, /Nº del Registro: 65184/)
  assert.match(m.texto, /Lo pidió: Juan Pablo/)
  assert.doesNotMatch(m.texto, /Lo gestiona/)
})

test('si el Registro lo observó, el recordatorio dice qué observó', () => {
  const m = armarRecordatorio(tramite({
    estado: 'OBSERVADO', gestor: 'Juan Pablo',
    observado_motivo: 'Falta la firma certificada del titular',
  }), AHORA)
  assert.match(m.texto, /Estado: Observado/)
  assert.match(m.texto, /Qué observó el Registro: Falta la firma certificada del titular/)
})

test('fuera de Observado no se arrastra el motivo viejo', () => {
  const m = armarRecordatorio(tramite({ gestor: 'Juan Pablo', observado_motivo: 'Falta la firma' }), AHORA)
  assert.doesNotMatch(m.texto, /observó el Registro/)
})

test('el recordatorio trae el atajo a ese trámite', (t) => {
  const antes = process.env.APP_URL
  t.after(() => { if (antes === undefined) delete process.env.APP_URL; else process.env.APP_URL = antes })

  process.env.APP_URL = 'http://192.168.0.200:1010/'
  const m = armarRecordatorio(tramite({ id: 7 }), AHORA)
  assert.match(m.texto, /Abrir el trámite #7: http:\/\/192\.168\.0\.200:1010\/#tramite-7/)
  assert.match(m.html, /href="http:\/\/192\.168\.0\.200:1010\/#tramite-7"/)

  // Sin APP_URL el mail sale igual, sin botón.
  delete process.env.APP_URL
  const sin = armarRecordatorio(tramite({ id: 7 }), AHORA)
  assert.doesNotMatch(sin.texto, /Abrir el trámite/)
  assert.doesNotMatch(sin.html, /<a href/)
})

/* --------- como se conecta al servidor de correo --------- */

import { configMail, opcionesTransporte } from '../src/avisos.js'

test('al relay interno se va sin usuario, sin clave y sin verificar el certificado', () => {
  const c = configMail({ SMTP_HABILITADO: 'true', SMTP_SERVER: 'notificador', SMTP_PORT: '25', SMTP_USER: '', SMTP_PASS: '', SMTP_FROM: 'avisos@rivara.com.ar' })
  const o = opcionesTransporte(c)
  assert.equal(o.host, 'notificador')
  assert.equal(o.port, 25)
  assert.equal(o.secure, false)
  // Ni siquiera la clave "auth": con credenciales vacías el relay falla.
  assert.equal('auth' in o, false)
  assert.equal(o.tls.rejectUnauthorized, false)
})

test('con usuario y clave (Office 365 directo) se autentica y se verifica el certificado', () => {
  const c = configMail({ SMTP_SERVER: 'smtp.office365.com', SMTP_PORT: '587', SMTP_USER: 'cuenta@rivara.com.ar', SMTP_PASS: 'x' })
  const o = opcionesTransporte(c)
  assert.deepEqual(o.auth, { user: 'cuenta@rivara.com.ar', pass: 'x' })
  assert.equal('tls' in o, false)
  assert.equal(o.secure, false)
  assert.equal(opcionesTransporte(configMail({ SMTP_PORT: '465', SMTP_USER: 'a', SMTP_PASS: 'b' })).secure, true)
})

test('sin SMTP_SERVER ni SMTP_PORT se usa el relay interno', () => {
  const c = configMail({})
  assert.equal(c.servidor, 'notificador')
  assert.equal(c.puerto, 25)
})
