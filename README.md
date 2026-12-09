# Rivara — Trámites del Registro Automotor

Gestión de los trámites que se hacen en el Registro Automotor para la flota:
transferencias, reposición de placas, duplicados de título y de cédula,
denuncias de venta y cualquier otro. Cualquiera carga un trámite con el
dominio y qué hay que hacer; quien gestiona lo toma, lo presenta y lo sigue
hasta terminarlo.

Corre en el **puerto 1010**. Código en `/srv/automotor`, datos en
`/storage/automotor` (ver el [contrato de despliegue][contrato]). Molde B:
un solo contenedor con el front, la API y SQLite.

## Qué hace

| Pantalla | Para qué |
|---|---|
| **Bandeja** | Todos los trámites, con su estado, quién lo pidió y quién lo gestiona. Búsqueda general y filtros desplegables por estado, trámite y «más filtros» (los que cargué yo, los tomados por mí). |
| **Nuevo trámite** | Dominio (escrito o buscado por chofer, unidad o marca) y qué hay que hacer. Para reposición y duplicados, el motivo. |
| **Detalle** | Datos del vehículo, cambio de estado, número de trámite del Registro, notas y todo el seguimiento. Desde acá se imprime la DDJJ de extravío. Abre con todas las secciones plegadas: el encabezado de cada una dice qué hay adentro («Sin cargar», «3 archivos», «7 movimientos») y deja sus botones a la vista. Se abre sólo lo que se va a usar, y cómo se dejan se recuerda en el navegador. |
| **Flota** | Camiones, acoplados y camionetas, leídos de las planillas de la red. Acá se cargan chasis, motor y uso, que las planillas no tienen. |
| **Usuarios** | (Administradores) quién gestiona trámites, quién está activo, contraseñas de respaldo, y **Avisos por mail**: a quiénes va cada aviso y cada cuánto. |

### Estados

`Solicitado` → `Presentado` → `En espera` → `Observado` → `Terminado`.

Un trámite recién cargado está **Solicitado**; mientras nadie lo toma se ve
como **Sin tomar**, y tomado, como **En preparación**. Mover un trámite que
nadie tenía lo deja tomado por quien lo movió. Se puede volver atrás, y cada
cambio queda en el seguimiento con quién y cuándo.

**Observado** es lo que el Registro devuelve con algo para corregir. Pide
**motivo obligatorio** (qué observaron): se ve en bordo en la bandeja, arriba
de la ficha y en el mail de recordatorio, hasta que el trámite pasa a otro
estado. El trámite sigue abierto y sigue contando para los recordatorios.

El estado se cambia de dos maneras: tocando el **chip del estado** arriba de
la ficha, que despliega los estados disponibles, o con los botones de
**Gestión**. Las dos abren el mismo formulario (nota, motivo si es Observado,
y número del Registro).

### Notas

Cualquiera puede dejar notas en un trámite. Quien la escribió —o un
administrador— puede **corregirla o borrarla** desde el seguimiento; una nota
corregida queda marcada como «editada». El resto del seguimiento (estados,
adjuntos, DDJJ, mails) no se toca: es el registro de lo que pasó.

### Filtros inteligentes

En todas las listas:

- Una caja que busca en todos los campos a la vez, sin tildes ni mayúsculas.
  Los dominios se comparan compactados: `ae 622-bg`, `AE622BG` y `622bg`
  encuentran lo mismo.
- Varias palabras se suman: `volvo alberti`.
- `campo:valor` busca en un campo solo: `chofer:perez`, `estado:espera`,
  `tipo:placas`, `unidad:24`, `año:2019`, `chasis:8avz`.
- `-palabra` excluye: `-terminado`, `-vacante`.
- Cada filtro es un menú desplegable que muestra cuántos resultados quedarían
  con cada opción (contando todo lo demás que ya está filtrado); las opciones
  que dejarían la lista vacía aparecen deshabilitadas.
- Los filtros se recuerdan por pantalla en el navegador.

## La flota sale de las planillas de la red

No hay importación manual: la app lee directamente

```
\\server\Rivara Transportes y logistica\Camionetas\Camionetas.xlsx
\\server\Rivara Transportes y logistica\Camiones\Control Camiones.xlsx
```

con las **credenciales de Windows** del `.env`, usando `smbclient` desde el
contenedor. Se leen:

- **al arrancar** el contenedor (es el seed: la base nace de la red, no de
  datos de ejemplo), y
- **cada vez que alguien entra** a la app, con un mínimo de `SYNC_MINUTOS`
  (10 por defecto) entre lecturas. Si el archivo no cambió (mismo hash), no
  se procesa.
- Desde **Flota → «Leer las planillas ahora»**, cuando haga falta ya.

### Cómo se interpretan

Las planillas van a cambiar de forma, así que **no se busca nada por posición
ni por nombre exacto**:

- Se recorren todas las hojas del libro. En cada una se busca la fila de
  encabezados (entre las primeras 20) que más columnas conocidas tenga.
- Las columnas se reconocen por sinónimos: `Dominio`/`Patente`,
  `Chofer`/`Responsable`, `Camion N°`/`#`, `Marca`/`Camioneta`,
  `Estado`/`Plan`, `Año`, `Modelo`, `Tipo`, `Titular`, `Localidad`, `Sector`.
- **Un vehículo por dominio**, que es la unidad del Registro: en Control
  Camiones, el tractor, la tolva/acoplado y el dominio adicional son tres
  vehículos unidos por el número de camión. Una celda con dos dominios
  (`AD032EK-AD032EJ`) da dos vehículos.
- Si un dominio aparece en dos hojas, manda la primera hoja del libro; las
  demás solo completan datos vacíos.
- Lo que no se puede interpretar (un dominio inválido como `ADB203OZ`, un año
  «6», `#REF!`) no se importa y aparece como aviso en Flota.
- Si el nombre del archivo no coincide exacto (por ejemplo `Control Camiones.
  xlsx` con un espacio de más), se busca en la carpeta uno parecido y se avisa
  cuál se leyó.

### Qué pisa y qué no

1. **Lo cargado a mano no se pisa nunca**: chasis, motor, uso, tipo y modelo
   registral, observaciones; y cualquier dato de planilla que alguien haya
   corregido en la app (queda marcado como «corregido a mano», y se puede
   devolver a la planilla desde la ficha del vehículo).
2. Un dominio nuevo en la planilla se da de alta solo.
3. Un dato que cambió en la planilla (otro chofer, otro estado) se actualiza.
   Una celda que quedó vacía **no** borra lo que había.
4. Un vehículo que dejó de figurar no se borra (puede tener trámites): queda
   marcado como «ya no figura en la planilla».


La **marca de motor**, si está vacía, se completa con la de chasis (casi
siempre es la misma; los acoplados no tienen motor): al sincronizar, al leer
una cédula o un título que no la trae, y en la ficha al elegir la marca de
chasis. Nunca pisa una marca de motor ya cargada.

### Vendidos

En el listado de la flota, un dominio vendido lleva el cartel **Vendido**.
Se da por vendido de dos maneras: porque tiene una **transferencia** cargada
(sale solo, en cualquier estado del trámite) o porque se **marcó a mano** en
su ficha, para cuando se vendió y la transferencia todavía no se cargó. En la
ficha se ve cuál de las dos es; si hay transferencia, la casilla queda fija
porque no tiene sentido desmarcarla.

«Vendidos» es también un filtro, y se puede buscar escribiendo `vendido`. La
marca a mano no es un dato de planilla: la lectura de la red no la toca.

## DDJJ de extravío

Para reposición de placas y duplicados de título o cédula **por extravío**,
el detalle del trámite ofrece imprimir la DDJJ de la Disposición D.N. 235/03
(el mismo formulario que se usaba, dibujado igual).

- Se completa con los datos del vehículo. Lo que la flota no tiene, lo pide:
  marca, tipo, modelo y motor. Si la planilla permite sugerirlo («VW Amarok» →
  VOLKSWAGEN) se propone marcado para revisar contra el título.
- Lo que quede en blanco sale como una línea para completar a mano, igual que
  el formulario de papel.
- Quien gestiona puede guardar esos datos en la flota para no volver a
  pedirlos.
- Lo impreso queda guardado en el trámite, para reimprimirlo igual.

## Leer la cédula o el título

Desde **Flota → «Leer cédula o título»**, o desde la ficha de un vehículo
(«Completar desde la cédula o el título»), se sube el documento y se completan
los datos registrales: marca y Nº de chasis, marca y Nº de motor, modelo y tipo
como figuran en el título, uso, año, titular, Nº de título y Nº de cédula.

- **Título digital en PDF** (el que entrega el Registro): se lee el texto del
  PDF con `pdftotext`. Es exacto.
- **Foto** de la cédula o del título (también desde la cámara del celular):
  se mejora la imagen con ImageMagick y se lee con **Tesseract en castellano**.
  Corrige los errores típicos (`O`/`0` en el dominio, `I`/`O` en un VIN) y lleva
  el uso a la lista («Priv.-Tran. carga interjur.» → «PRIV. TRANSP. DE CARGA
  INTERJ.»).
- **Todo local**: el documento no sale a internet ni se guarda en el servidor
  (tiene datos personales del titular).
- **Nada se guarda sin revisar.** Cada dato leído aparece al lado del que ya
  tenía el vehículo. Se tildan solos los que completan algo vacío; los que
  pisarían un valor distinto aparecen marcados y destildados.
- Si el dominio del documento no está en la flota, al guardar se agrega.

El Nº de título y el Nº de cédula son los que pide la DDJJ de extravío: si el
vehículo los tiene, la DDJJ los precarga.

## Los mails

Todos los avisos salen con el aspecto del portal (la banda verde, la tarjeta
blanca) y también en texto plano, para quien lee sin formato
(`server/src/mail-plantilla.js`). Cada uno es una sola plantilla: no hay
imágenes externas, los estilos van escritos en cada etiqueta y el degradé
lleva un color sólido debajo, porque Outlook no lo dibuja.

Los que son de un trámite traen el botón **Abrir el trámite #N**, que lleva
derecho a ese trámite (`APP_URL` + `#tramite-N`); la app lee ese atajo al
entrar y lo saca de la dirección al cerrar. Sin `APP_URL` el mail sale igual,
sin botón.

### Por dónde salen

Los mails no van directo a Office 365: salen por el **relay interno** de la
intranet (el servicio `notificador`, en la red Docker `correo`), que es el que
guarda la credencial. Por eso el `docker-compose.yml` suma el servicio a esa
red externa y nombra también `default`: al declarar `networks`, Compose saca
el servicio de la red por defecto, y los contenedores de la app dejarían de
verse entre sí.

El relay no pide usuario ni TLS, así que `SMTP_USER` y `SMTP_PASS` van
**vacíos**. Con `SMTP_USER` vacío la app no manda `auth` en absoluto (no manda
credenciales en blanco, que harían fallar la entrega), y no verifica el
certificado, porque el relay —si ofreciera STARTTLS— usaría uno propio y la
conexión no sale de la red interna. Cuando sí hay usuario y clave (Office 365
directo, como antes), se autentica y se verifica el certificado como siempre.

Si el servidor de correo no contesta, el envío corta a los 10 segundos: antes
quedaba esperando hasta dos minutos y quien apretaba «Probar aviso por mail»
no veía ni el error. El mensaje dice **contra qué servidor y puerto** falló,
que suele ser el dato que falta cuando el `.env` quedó apuntando a otro lado.

## El turno y el aviso por mail

Cada trámite tiene su **turno** en el Registro: el día y la hora a la que hay
que estar. Se pide **al tomar el trámite** —en cualquier tipo, no solo
transferencias— porque es lo que dispara el aviso: **media hora antes** sale
un mail a `AVISO_TRANSFERENCIA_PARA` con el dominio, el trámite y el enlace
para abrirlo.

Se manda una vez por turno; si se corre el día o la hora («Cambiarlo», en
Gestión), se vuelve a avisar. Si el servidor estaba apagado y el turno ya
pasó, no se manda. La hora es la de Argentina, independiente de la zona del
contenedor.

En las transferencias, el día del turno es también el que lleva la DDJJ del
Anexo 08 D: si se corrige ahí, se corrige el turno.

### Recordatorio de los trámites que no se mueven

Un trámite que no está **Terminado** y lleva **7 días sin ningún movimiento**
(cambio de estado, nota o edición) genera un mail por trámite, con el
dominio, el trámite, el estado, cuánto lleva y quién lo pidió o lo gestiona.
Si sigue quieto, se repite cada 7 días. El mail no cuenta como movimiento: se
anota aparte (`tramites.recordado_en`), no en el seguimiento, así cualquier
movimiento real reinicia la cuenta. Sale entre las 8 y las 20 (hora de
Argentina), al mismo destinatario que el aviso de transferencias.
`RECORDATORIO_DIAS` cambia el plazo y `APP_URL` agrega el enlace a la app.

### Avisos Placas

En una **reposición de placas**, el Registro entrega placas **provisorias**,
que vencen. A los **60 días de presentado** el trámite sale un mail para ir a
retirar las definitivas o renovar las provisorias, recordando que hay que
presentarse en el Registro **con la cédula de identificación y las placas
provisorias**. Si no se resuelve, se repite cada 60 días mientras el trámite
siga abierto; cuando pasa a Terminado, deja de salir.

Se configura aparte de los otros avisos, en **Usuarios → «Avisos por mail»**:
el plazo (60 días) y su propia lista de destinatarios, que si queda vacía va a
los mismos de los avisos de trámites.

## Transferencia Digital del DNRPA (bot)

En una transferencia, después de cargar **vendedor** y **comprador** (a mano o
leyendo el DNI), «**Cargar en el DNRPA**» → «**Abrir el bot**» abre un bot
que completa el sitio de la Transferencia Digital
(<https://www2.jus.gov.ar/dnrpa-site/>) con los datos ya cargados en el
trámite. No se baja ningún archivo.

- **Corre en la PC, no en el servidor:** abre el Edge de Windows, porque los
  botones y el captcha los aprieta una persona. Es Node + `playwright-core`
  (`bot-dnrpa/`); la app lo entrega como `.zip` (`GET /api/dnrpa/bot.zip`) con
  un `Cargar DNRPA.cmd`. La primera vez se abre con doble clic: registra el
  enlace `rivara-dnrpa:` para el usuario de Windows (HKCU, sin
  administrador). Desde ahí lo abre la app. Ver `bot-dnrpa/LEEME.txt`.
- **Toma los datos del servidor:** «Abrir el bot» pide un enlace de **un solo
  uso que vence a los 10 minutos** (`POST /api/tramites/:id/dnrpa/enlace`); el
  bot lo canjea en `GET /api/dnrpa/datos/:clave`, sin sesión. Las claves viven
  en memoria: un reinicio las anula.
- **Entra solo hasta el dominio y después solo completa campos.** Aprieta
  únicamente el camino desde el inicio: tarjeta «Transferencia digital» →
  SIGUIENTE → INICIAR O CONTINUAR → INICIAR de «Completar datos de ambas
  partes». Desde «Datos del Auto/Moto» nunca aprieta CONFIRMAR, SIGUIENTE,
  GUARDAR, los SÍ/NO de los carteles ni el captcha. Mira la página y, cada vez que cambia
  de pantalla, completa la nueva: dominio y últimos 7 del chasis; vendedor
  (documento, CUIT, nombre, estado civil al adquirir); comprador (documento,
  sexo, estado civil, nacionalidad, nacimiento, CUIL, ocupación, cónyuge,
  domicilio legal y real); contacto siempre `DNRPA_EMAIL` / `DNRPA_TELEFONO`.
- Busca cada campo **por la etiqueta que se ve y la sección** en la que está
  («Datos de Cónyuge», «Domicilio Legal»), no por ids internos del sitio.
  Completa cada campo una vez por pantalla: lo que se corrige a mano no lo
  vuelve a pisar.
- Antes de abrir el bot la app avisa lo que falta (p. ej. el código postal,
  que el DNI no trae).

## Normativa

Sección **Normativa** del menú: las disposiciones y circulares de APROA
(<https://www.aproa.org.ar/disposiciones-y-circulares/>), por el feed RSS
que publica el propio sitio: <https://www.aproa.org.ar/feed/>
(`NORMATIVA_FEED_URL`). Antes se usaba uno armado en rss.app, que dejó de
andar cuando venció la prueba gratis («402 Trial expired»); el del sitio es
oficial, gratis y no caduca. El feed lo lee el **servidor**
(`server/src/normativa.js`) y lo guarda en memoria media hora; «Actualizar»
lo lee en el momento. Si falla, se sigue mostrando lo último que se leyó.
Cada disposición se abre en la web de APROA; se puede buscar por número o
palabra. El menú cuenta las publicadas desde la última vez que se abrió la
sección en ese navegador, y esas se marcan como «Nueva».

### Aviso por mail de normativa nueva

El servidor mira el feed por su cuenta cada `NORMATIVA_CHEQUEO_MINUTOS` (60) y
manda un mail al mismo destinatario que los otros avisos cuando APROA publica
algo que no estaba. Lo ya conocido queda en la tabla `normativa_vista`, así que
no se repite; la primera vez se anota todo sin avisar, para no mandar diez
mails de normativa vieja al instalar.

Si el feed no se puede leer, avisa **una vez** cuando ya lleva
`NORMATIVA_FALLA_HORAS` (2) caído, y después un recordatorio por día mientras
siga así. Cuando vuelve a andar, avisa que se recuperó. Una falla corta no
genera ningún mail.

## Mandar la documentación

Cuando un trámite queda **Terminado**, en «Documentos y adjuntos» aparece
**«Mandar la documentación»**: manda por mail los documentos del trámite
—el título, la CAT, la DDJJ, el Anexo 08 D y lo adjuntado— **adjuntos al
mail**, no como enlaces: quien los recibe no siempre entra a la app, y un
enlace a la red interna no le sirve desde afuera.

Vienen todos tildados y se destilda lo que no vaya; los destinatarios se
eligen igual que en el aviso de venta, de la misma lista. El máximo es 20 MB
en total, porque Office 365 corta los mails grandes.

La documentación **no se va con el mail**: queda guardada en el trámite y en
la ficha del dominio («Documentos de este dominio»), que es el historial de
esa unidad. En el seguimiento del trámite queda anotado qué se mandó y a
quién.

## Aviso de venta

Cuando se vende una unidad, la transferencia viene con un mail a
administración para que la facturen. Sale al cargar el trámite (una casilla
en el alta) y también después, desde el trámite, con «Avisar la venta» —
sirve para reenviarlo o para cuando el precio todavía no estaba.

Todos los datos son opcionales: a quién se vendió, a nombre de quién se
factura, el Nº de productor del ERP, el importe final en dólares o pesos, el
tipo de cambio y una nota al pie. Lo que no se completa no sale en el mail.

Los destinatarios se eligen con casillas en cada envío, ya tildados con los
de siempre (`VENTA_AVISO_PARA` / `VENTA_AVISO_CC`). El servidor **solo acepta
direcciones de esa lista**: la app no sirve para mandar mail a cualquier
lado. Sale del remitente de siempre (`SMTP_FROM`) y lleva `Reply-To` de quien
lo manda, así las respuestas no caen en el buzón del relay.

## Documentos guardados

Quedan en la base (tabla `documentos`, entran en el backup), con fecha y
quién los generó o subió:

- el **título digital** bajado del DNRPA y la **CAT** de la que salieron los
  datos;
- cada **DDJJ de extravío** y cada **Anexo 08 D**, tal como se imprimieron;
- los **adjuntos** que sube la gente (PDF, fotos, planillas… hasta 15 MB cada
  uno), en **cualquier estado del trámite, también terminado**. Adjunta quien
  gestiona o quien pidió el trámite; un adjunto lo borra quien lo subió o
  quien gestiona. Lo que genera la app no se borra. PDF e imágenes se ven en
  el navegador; cualquier otro tipo solo se baja (por seguridad, nunca se
  abre dentro de la app).

Se ven en el trámite («Documentos») y en la **ficha del vehículo**
(«Documentos de este dominio»: los de todos sus trámites, con el último título
destacado arriba). La CAT trae el Nº de control web, que da acceso al título:
la ve quien gestiona o quien pidió el trámite. Las fotos y PDF de DNI,
cédula o título que solo se leen no se guardan.

Se ven todos juntos en la sección **Documentos** del menú, con buscador (por
dominio, nombre de archivo o tipo), filtro por tipo y orden. Desde ahí se
abren, se bajan o se salta al trámite del que salieron.

### De qué se trata cada adjunto, y cómo se llama

Los archivos llegan con el nombre que les puso el celular o el escáner
(`404e19ff-….pdf`, `IMG_20261130_101530.jpg`, `scan0001.pdf`): esos no dicen
nada en una lista.

La app **lee los primeros renglones** del documento y reconoce qué es
(`server/src/clasificar.js`): título automotor, cédula, CAT, informe de
dominio, solicitud 08, verificación, boleto de compraventa, libre deuda,
DDJJ, baja, seguro, factura o DNI. Con eso le pone el nombre
(`Titulo-AE229CF.pdf`, `CAT-AE229CF.pdf`) y lo muestra con su tipo en vez de
«Adjunto», que es también por lo que se filtra.

Gana **lo que aparece primero**, no la primera regla de la lista: un boleto
que en una cláusula nombra «el título del automotor» sigue siendo un boleto,
y una CAT no se confunde con un título aunque su encabezado diga «TÍTULO».
Las palabras sueltas («título», «cédula», «DNI») solo valen en los primeros
renglones. Lo que no se reconoce queda `Adjunto-AE229CF-2026-12-03.pdf`.

Un nombre que sí dice algo («Boleto de compraventa.pdf») se respeta, pero el
documento igual se lee para saber qué es. Los PDF se leen siempre, porque es
rápido; las fotos solo cuando hay que ponerles nombre, porque pasan por OCR
y tardan unos segundos.

Para los que ya estaban guardados está **«Revisar nombres»**, en Documentos:
los lee, los renombra y los etiqueta. Va por tandas de 45 segundos y dice
cuántos quedan; lo que mira una vez no lo vuelve a leer. También se puede
renombrar a mano cualquier adjunto.

## Título digital desde la CAT

Cuando una transferencia o un duplicado de título queda inscripto, el
Registro manda la **CAT** (Constancia de Asignación de Título). En el trámite,
«**Subir la CAT**»: la app lee del PDF el Registro Seccional, el Nº de trámite
y el Nº de control web, y el **servidor** entra al DNRPA con un Chromium sin
ventana (`#!/consultarTramite`, «Título Digital»), carga los tres datos,
aprieta BUSCAR y baja el PDF del título (`server/src/titulo.js`).

- El título queda guardado **en la base** (tabla `documentos`, entra en el
  backup) y se ve o se baja desde el trámite.
- El Nº del título nuevo (el «elemento Nro. de control» de la CAT) se anota en
  la flota: es el que vale para ese dominio.
- Sin el PDF se pueden escribir los tres datos a mano. Si la CAT es de otro
  dominio, se rechaza.
- El Nº de control web da acceso al título: en pantalla se muestra tapado.
- Si falla, se guarda el motivo, se puede **reintentar** y hay una captura de
  la pantalla donde quedó el sitio (solo en memoria, una hora).
- El sitio tiene un reCAPTCHA invisible: si alguna vez pide el desafío de
  imágenes, sin ventana no se puede resolver y la app lo avisa.

## Usuarios y permisos

Igual que el resto de las apps de la intranet:

- **Entrar por el portal alcanza.** La app acepta la cookie `rivara_he` del
  portal (mismo `JWT_SECRET`) y crea el usuario la primera vez que entra, con
  el rol que le da el portal.
- **Contraseña de respaldo**, para cuando el portal está caído: cada uno la
  define desde adentro, o se la da un administrador desde Usuarios. Es solo de
  esta app (cookie `rivara_automotor`, firmada con una clave derivada).
- **Usuario de emergencia** opcional en el `.env`.

| Rol | Puede |
|---|---|
| Cualquiera | Cargar trámites, verlos todos, dejar notas, imprimir la DDJJ. Editar o borrar los suyos mientras nadie los tomó. |
| Gestiona | Además: tomar trámites, cambiarles el estado, editar cualquiera, completar la flota. Se marca en Usuarios. |
| Administrador del portal | Gestiona siempre, y además administra usuarios y puede borrar cualquier trámite. |

## Variables de entorno

Todas en el `.env` al lado del compose. Ver `.env.example`.

Las cinco marcadas como **valor inicial** se configuran desde la app
(Usuarios → «Avisos por mail») y lo guardado ahí le gana al `.env`: la
variable solo vale la primera vez, o si el ajuste se deja vacío. Las del SMTP
no: son del servidor y no se pueden leer ni cambiar desde ninguna pantalla.

| Variable | Obligatoria | Para qué |
|---|---|---|
| `JWT_SECRET` | sí | El mismo valor que en el `.env` del portal |
| `SMB_USUARIO`, `SMB_PASSWORD` | sí | Credenciales de Windows con lectura sobre el recurso |
| `SMB_DOMINIO` | según la red | Dominio de Windows, o grupo de trabajo |
| `SMB_IP` | casi siempre | IP de `\\server`: el contenedor no resuelve nombres NetBIOS |
| `SMB_PROTOCOLO_MINIMO` | no | `NT1` solo si el servidor es un Windows muy viejo |
| `PLANILLA_CAMIONETAS`, `PLANILLA_CAMIONES` | no | Rutas UNC; por defecto las de arriba. También aceptan una ruta local si el recurso se monta en el host |
| `SYNC_MINUTOS` | no | Mínimo entre lecturas automáticas (10) |
| `DDJJ_LUGAR`, `DDJJ_SECCIONAL` | no | Lo que sale en la DDJJ (editable en cada una) |
| `DNRPA_EMAIL`, `DNRPA_TELEFONO` | no | Contacto que el bot carga en la Transferencia Digital (por defecto jreale@rivara.com.ar · 2346472000) |
| `SMTP_HABILITADO`, `SMTP_SERVER`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | no | Correo de los avisos. Por defecto el relay interno (`notificador:25`), sin usuario ni clave. Se prueba desde Usuarios → «Probar aviso por mail» |
| `AVISO_TRANSFERENCIA_PARA` | no | **Valor inicial**: a quién va el aviso (por defecto jreale@rivara.com.ar) |
| `VENTA_AVISO_PARA`, `VENTA_AVISO_CC` | no | **Valor inicial**: a quiénes les puede mandar mail la app (el aviso de venta y la documentación de un trámite), en formato `Nombre <mail>` separados por coma. Es la única lista a la que se puede mandar |
| `RECORDATORIO_DIAS` | no | **Valor inicial**: días sin movimiento antes de recordar un trámite abierto, y entre un recordatorio y el siguiente (7) |
| `PLACAS_AVISO_DIAS`, `PLACAS_AVISO_PARA` | no | **Valor inicial** de Avisos Placas: días desde que se presentó la reposición antes de avisar que hay que renovar las provisorias (60), y a quiénes (vacío: los de los avisos de trámites) |
| `APP_URL` | no | Dirección de la app, para el enlace de los mails |
| `CHROMIUM_PATH` | no | Chromium para bajar el título digital (la imagen ya lo trae en `/usr/bin/chromium`) |
| `NORMATIVA_FEED_URL`, `NORMATIVA_MINUTOS` | no | Feed RSS de la sección Normativa (por defecto el de APROA en rss.app) y cada cuántos minutos se relee (30) |
| `NORMATIVA_CHEQUEO_MINUTOS`, `NORMATIVA_FALLA_HORAS` | no | Cada cuánto el servidor revisa el feed para avisar por mail (60) y cuántas horas caído antes de avisar la falla (2) |
| `AUTOMOTOR_ADMIN_EMAIL`, `AUTOMOTOR_ADMIN_PASSWORD` | no | Usuario de emergencia |

> **Seguridad:** la contraseña de Windows queda escrita en el `.env` del
> servidor. Usá una **cuenta de servicio con permiso de solo lectura** sobre
> `Rivara Transportes y logistica`, no tu usuario personal. El `.env` no se
> commitea (está en `.gitignore`). Dentro del contenedor la contraseña nunca
> va en la línea de comandos: se escribe en un archivo temporal con permisos
> 600 que se borra al terminar cada lectura.

## Desarrollo

Dos procesos: la API en :3010 y Vite en :5173, que redirige `/api`.

```bash
# API (necesita smbclient instalado para leer la red: apt install smbclient)
cd server
npm install
DATA_DIR=./data PORT=3010 JWT_SECRET=dev \
  SMB_USUARIO=... SMB_PASSWORD=... SMB_IP=... \
  AUTOMOTOR_ADMIN_EMAIL=admin@rivara.local AUTOMOTOR_ADMIN_PASSWORD=cambiar123 \
  npm run dev

# Front, en otra terminal
npm install
npm run dev        # http://localhost:5173

# Tests del lector de planillas
cd server && npm test
```

## Despliegue

1. Verificá que el puerto esté libre en el host (el contrato ya se
   desactualizó una vez):

   ```bash
   docker ps --format 'table {{.Names}}\t{{.Ports}}' | grep 1010
   ```

   No tiene que mostrar nada.

2. Probá desde el host que se llega a `\\server` con la cuenta de servicio
   (antes de tocar la app; si esto falla, la app va a fallar igual):

   ```bash
   sudo apt install -y smbclient
   smbclient '//IP_DEL_SERVER/Rivara Transportes y logistica' -U 'DOMINIO\usuario' -c 'ls Camiones\*'
   ```

   Tiene que listar `Control Camiones.xlsx`.

3. Clonar, crear el `.env` y el directorio de datos:

   ```bash
   /srv/deploy-app.sh automotor https://github.com/JP-Rev/Rivara-Control-Automoror.git
   # la primera vez falla por falta de .env: es esperado
   cd /srv/automotor
   cp .env.example .env
   chmod 600 .env
   nano .env          # JWT_SECRET del portal, SMB_*, SMB_IP
   sudo mkdir -p /storage/automotor
   docker compose up -d --build
   ```

4. Verificar:

   ```bash
   docker compose ps                    # automotor -> healthy
   docker logs automotor | tail -20     # "Planilla Camionetas: N dominios, N nuevos..."
   ```

   Si en el log aparece `NT_STATUS_LOGON_FAILURE`, `NT_STATUS_BAD_NETWORK_NAME`
   o «No se puede resolver el nombre», el mensaje dice qué variable revisar.
   El mismo error se ve en la pantalla Flota.

5. Para que aparezca en el portal: desde la pantalla de administración del
   portal, agregar la app con puerto **1010** y asignarla a quien corresponda.

Para actualizar, el mismo `deploy-app.sh`. La base no se toca: el esquema se
crea con `CREATE TABLE IF NOT EXISTS`.

### Backup

La base es `/storage/automotor/automotor.db`. **Nunca copiarla con `cp`
estando la app arriba** (WAL). Backup en caliente:

```bash
docker exec automotor sqlite3 /data/automotor.db ".backup '/data/backup-$(date +%F).db'"
```

## Stack

React 19 + Vite en el front, Express 4 + better-sqlite3 en el servidor, como
Finanzas Axion. Además: `xlsx` para leer las planillas, `pdf-lib` para la
DDJJ (Helvetica estándar, sin fuentes embebidas), y en la imagen `smbclient`
para la red Windows y `poppler-utils`, `tesseract-ocr-spa` e `imagemagick`
para leer cédulas y títulos. Sin router: la vista vive en `App.jsx`.

`src/rivara-ui.css` es una copia de la base del portal y **no se edita acá**.

[contrato]: https://github.com/JP-Rev/Rivara-Infraestructura/blob/main/docs/contrato-despliegue-apps.md
