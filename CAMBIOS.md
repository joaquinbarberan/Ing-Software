# Registro de cambios · Sistema Diverty Park

Cada entrada describe qué se agregó o modificó, por qué, qué archivos toca y cómo probarlo.
Las entradas más nuevas van arriba.

---

## 17/12/2026 · Evento sin conexión, adicionales al reservar, pruebas automáticas y prueba diaria del backup

**Módulos del informe:** M1 (CU-02), M3 Gestión de Evento (CU-08, CU-09)
**Requerimientos relacionados:** RNF04, RNF07, RF08 · RN01, RN04, RN09

### Qué se agregó

- **Evento sin conexión (RNF04):** si se corta internet en el salón, el conteo de asistentes y los consumos se guardan en el celular (`public/js/sistema/cola.js`) y se envían solos cuando vuelve la conexión, o con el botón "Enviar ahora". Lo pendiente se ve marcado "Pendiente de envío" y un aviso arriba dice cuántos cambios faltan enviar. Si el servidor rechaza uno (por ejemplo, el evento ya se cerró), se avisa para cargarlo de nuevo.
- **Sin duplicados:** cada consumo cargado sin conexión lleva un id propio (columna nueva `consumos.id_cliente`, índice único). Si se reenvía, no se carga dos veces. El historial anota "cargado sin conexión a las HH:MM".
- **Pantallas guardadas en el celular:** un service worker (`public/sw.js`) guarda el sistema para que abra sin conexión; sin conexión se entra con la última sesión del celular. Nunca guarda datos de la API.
- **Adicionales en "Nueva reserva":** se pueden elegir al crear la reserva. Suman al importe total y a la seña, con las mismas reglas que desde la ficha (mínimo, por evento y anticipación). Las reglas quedaron en una sola función (`lineaAdicional`).
- **Corrección:** al convertir una solicitud web, los adicionales que eligió el cliente ahora también suman al importe de la reserva.
- **Pruebas automáticas:** `npm test` arma una base local de pruebas y corre 17 pruebas (cálculos, permisos, superposición, seña, adicionales, cancelación, consumos sin conexión). `npm run test:unidad` corre sólo las de cálculo, sin base.
- **Backup probado todos los días:** el workflow ahora restaura cada copia en una base descartable antes de guardarla. Si no se puede restaurar, falla y GitHub avisa.

### Archivos

`public/js/sistema/cola.js` (nuevo), `public/sw.js` (nuevo), `public/js/sistema/app.js`, `public/js/sistema/vistas/componentes-evento.js`, `public/js/sistema/vistas/evento-dia.js`, `public/js/sistema/vistas/nueva-reserva.js`, `public/sistema.html`, `public/css/sistema.css`, `src/controladores/agenda.controller.mjs`, `src/controladores/eventos.controller.mjs`, `src/modelos/eventos.model.mjs`, `src/bd/esquema.mjs`, `test/` (nuevo), `package.json`, `.github/workflows/backup-diario.yml`.

### Cómo probarlo

- Sin conexión: abrir *Evento del día* con un evento en curso, cortar el wifi, cargar el conteo y un consumo, y volver a conectar.
- Adicionales: en *Nueva reserva* agregar un adicional y ver que el total y la seña lo incluyen.
- Pruebas: `npm test` (necesita el PostgreSQL local del `.env`).

---

## 14/12/2026 · Seguridad del acceso: límite de intentos y corte de sesión

**Autor:** Lucas Bossi (con asistencia de IA: Claude)
**Módulo del informe:** Seguridad y Usuarios
**Requerimientos relacionados:** RF12, RNF05 (seguridad: acceso por usuario y contraseña, permisos por perfil)

### Qué se cambió

- **Límite de intentos de inicio de sesión.** Después de **5 contraseñas incorrectas seguidas**, ese usuario queda **bloqueado 15 minutos** y la pantalla de ingreso lo avisa. Mientras está bloqueado no entra ni con la contraseña correcta, así nadie puede probar contraseñas al azar.
  - El bloqueo se guarda en la base de datos, por eso funciona aunque Vercel atienda cada pedido con un servidor distinto.
  - Se desbloquea solo a los 15 minutos, o antes si Gerencia le cambia la contraseña desde *Configuración → Usuarios*.
  - El mensaje de error es el mismo para un usuario que no existe, así no se puede averiguar qué usuarios hay.
- **Corte de sesión al instante.** Antes, si Gerencia desactivaba a un empleado, su sesión seguía andando hasta 8 horas. Ahora el sistema revisa en cada pedido que el usuario siga activo:
  - **Usuario desactivado:** sus sesiones abiertas se cortan en el acto.
  - **Gerencia le cambia la contraseña:** se cortan todas sus sesiones abiertas.
  - **El usuario cambia su propia contraseña:** sigue conectado en ese dispositivo y se cierran las sesiones de los otros.
  - **Cambio de perfil** (por ejemplo, de Ventas a Administración): los permisos nuevos se aplican en el momento, sin volver a iniciar sesión.
- Las sesiones abiertas antes de este cambio siguen valiendo: al publicarlo no se le cierra la sesión a nadie.

### Archivos

| Archivo | Cambio |
| --- | --- |
| `src/middleware/autenticacion.mjs` | En cada pedido verifica en la base que el usuario siga activo y que su sesión siga vigente. Toma el perfil actualizado. |
| `src/controladores/usuarios.controller.mjs` | Bloqueo por intentos fallidos. Al desactivar o cambiar la contraseña se cortan las sesiones. |
| `src/modelos/usuarios.model.mjs` | Consultas nuevas: datos de sesión, intentos fallidos, cierre de sesiones. |
| `src/bd/esquema.mjs` | Columnas nuevas en `usuarios`: `intentos_fallidos`, `bloqueado_hasta`, `version_sesion`. Se crean solas al arrancar. |

### Pruebas realizadas

| Caso | Resultado |
| --- | --- |
| 5 contraseñas incorrectas | En el 5.º intento: "Demasiados intentos fallidos. Probá de nuevo en 15 minutos…" |
| Contraseña correcta estando bloqueado | Sigue bloqueado |
| Otro usuario mientras uno está bloqueado | Entra normal |
| Gerencia cambia la contraseña del bloqueado | Se desbloquea y entra con la nueva |
| Gerencia desactiva un usuario con la sesión abierta | Su siguiente pedido responde "Tu sesión ya no es válida" |
| Cambio de perfil Ventas → Gerencia → Ventas con la misma sesión | Reportes: 403 → 200 → 403 |
| Cambio de la propia contraseña | Este dispositivo sigue conectado; el otro queda afuera |
| Sesión iniciada antes del cambio | Sigue valiendo |
| Las 10 pantallas principales con los 4 perfiles | Sin errores |

---

## 14/12/2026 · Acceso del personal en el menú y pruebas de Mercado Pago

**Autor:** Lucas Bossi (con asistencia de IA: Claude)
**Módulos del informe:** Seguridad y Usuarios (acceso al sistema) · M4 Caja y Cobros (Mercado Pago como sistema externo)
**Requerimientos relacionados:** RF06, RF12 · RNF02 (uso desde celulares), RNF05 (seguridad)

### Qué se cambió

- **Botón "Personal" arriba, en el menú.** El acceso al sistema era un enlace chico al pie de la página, difícil de encontrar. Ahora es un botón con un candado al lado de **"Reservá tu fecha"**, en Inicio, Salas y Reservas.
  - Mantiene el mismo destino que antes: si ya hay sesión iniciada entra directo al sistema, si no, pide usuario y contraseña.
  - En celulares aparece dentro del menú ☰, debajo de "Reservá tu fecha", ocupando todo el ancho.
  - En notebooks chicas (861 a 1100 px) el menú se compacta para que todo entre en una sola línea.
  - Se sacó el enlace del pie para no tener dos accesos.
- **Simulador de Mercado Pago** (`herramientas/mercadopago-simulado.mjs`, comando `npm run mp:simulado`). Imita a Mercado Pago (crear link, pantalla de pago aprobado o rechazado, aviso automático firmado), así el cobro se puede probar sin cuenta ni internet.
- **Guía `PRUEBAS_MERCADOPAGO.md`.** Explica cómo probar con el simulador y con el Mercado Pago de prueba real (cuentas y tarjetas de prueba), cómo activar la firma de los avisos, cómo pasar a cobros reales y qué hacer si algo falla.

### Pruebas realizadas

Se probó todo el circuito de cobro con el simulador: pago aprobado y rechazado, aviso perdido, aviso repetido, aviso falso, link del saldo y pago tardío con el horario libre y ocupado. **El código de Mercado Pago funcionó bien en todos los casos y no necesitó cambios.** El detalle está en la tabla de `PRUEBAS_MERCADOPAGO.md`.

Falta la prueba con el **Mercado Pago de prueba real** en Vercel (parte B de la guía), que requiere crear la aplicación en Mercado Pago Developers.

### Archivos

| Archivo | Cambio |
| --- | --- |
| `public/index.html`, `public/salas.html`, `public/reservas.html` | Botón "Personal" en el menú; se quitó el enlace del pie. |
| `public/css/sitio.css` | Estilo del botón, menú compacto en notebooks chicas y versión celular. |
| `herramientas/mercadopago-simulado.mjs` | **Nuevo.** Simulador de Mercado Pago. |
| `package.json` | Comando `npm run mp:simulado`. |
| `PRUEBAS_MERCADOPAGO.md` | **Nuevo.** Guía y resultados de las pruebas. |
| `README.md` | Enlace a la guía de pruebas. |

---

## 25/11/2026 · Reserva online: pago de la seña desde la web con confirmación automática

**Módulos del informe:** M1 Agenda y Reservas (CU-02), M4 Caja y Cobros (CU-13, Mercado Pago como sistema externo)
**Requerimientos relacionados:** RF01, RF02, RF06 · RN02, RN03

### Qué se agregó

- **Botón "Pagar la seña con Mercado Pago"** en la pantalla final de la solicitud web, sólo si Mercado Pago está configurado.
- **Reserva tomada desde la web:** al tocar el botón se crea la reserva Preseñada con un plazo corto de 60 minutos (columna nueva `reservas.vence_en`) y se genera el link de la seña, sin pagos en efectivo. Si Mercado Pago falla, se deshace todo.
- **Confirmación automática:** el aviso de Mercado Pago confirma la reserva (RN02) y se envía el correo "¡Reserva confirmada!" al cliente con copia al salón. El mismo correo sale cuando la seña se registra en caja.
- **Vencimiento:** la regla de expiración (RN03) usa `vence_en` si existe, y si no, las 72 horas. Al vencer una reserva web, la solicitud vuelve a Pendientes para Ventas.
- **Pago tardío:** si el horario sigue libre, la reserva se reactiva y se confirma. Si no, queda como ajuste con aviso para devolverlo.
- La conversión de solicitud en reserva se unificó en una sola función (`crearReservaDesdeSolicitud`), que usan Ventas y la web.

### Archivos

`controladores/solicitudes.controller.mjs`, `controladores/caja.controller.mjs`, `controladores/agenda.controller.mjs`, `modelos/reservas.model.mjs`, `modelos/solicitudes.model.mjs`, `utilidades/mercadopago.mjs`, `utilidades/correo.mjs`, `bd/esquema.mjs`, `app.mjs`, `vercel.json`, `public/reservas.html`, `public/js/reservas.js`, `public/css/estilos.css`, `public/js/sistema/vistas/solicitudes.js`, `public/js/sistema/vistas/reserva.js`.

### Cómo probarlo

Con credenciales de prueba de Mercado Pago: hacer una solicitud en *Reservá tu fiesta*, tocar "Pagar la seña", pagar con una tarjeta de prueba y verificar que la reserva aparece Confirmada en la agenda y que llega el correo de confirmación.

---

## 12/11/2026 · Cobro con Mercado Pago y backup diario automático

**Módulos del informe:** M4 Caja y Cobros (CU-A4 con Mercado Pago como sistema externo, CU-13)
**Requerimientos relacionados:** RF06 · RNF06, RNF07, RNF08

### Qué se agregó

- **Link de pago de Mercado Pago (Checkout Pro):** desde la ficha de la reserva, por la seña o por el saldo. El de la seña vence a las 72 horas, igual que la reserva preseñada (RN03). Si Mercado Pago está configurado, el correo de recordatorio incluye el link. Archivo nuevo: `utilidades/mercadopago.mjs`.
- **Registro automático del pago:** `POST /api/mercadopago/webhook`. No se confía en el contenido del aviso: el pago se vuelve a consultar a Mercado Pago con el token del salón. Se valida la firma `x-signature` si está `MP_WEBHOOK_SECRET`. El número de operación se guarda en `pagos.mp_pago_id`, con índice único, así un aviso repetido no duplica el pago. Si cubre la seña, la reserva pasa a Confirmada (RN02).
- **Verificar pagos:** botón en la ficha para registrar los pagos aprobados cuyo aviso no llegó.
- **Backup diario:** workflow de GitHub Actions que guarda una copia cifrada de la base de Neon (`.github/workflows/backup-diario.yml`).

### Cómo probarlo

Con credenciales de prueba de Mercado Pago, generar el link de una reserva preseñada, pagar con una tarjeta de prueba y ver que el pago aparece solo en la reserva.

---

## 02/11/2026 · Límite de personas, nombres, comprobante PDF y correo al cliente

**Módulos del informe:** M1 Agenda y Reservas, M2 Clientes, M4 Caja y Cobros
**Requerimientos relacionados:** RF01, RF02, RF04, RF06 · RNF06, RNF08

### Qué se agregó

- **Límite de personas:** en la web, niños y adultos se ajustan solos al máximo que entra en alguna sala y el máximo se muestra en pantalla. El botón para elegir el día ya no se traba. En "Nueva reserva", las personas no pueden superar la capacidad de la sala elegida.
- **Calendario por niños y adultos:** `/disponibilidad/mes` y `/disponibilidad/dia` reciben `ninos` y `adultos`. Antes filtraban sólo por el total y podían marcar libre un día en el que esos invitados no entraban en ninguna sala disponible.
- **Nombres sin símbolos:** `REGEX_NOMBRE` en `utilidades/errores.mjs` valida clientes, solicitudes web, usuarios y coordinadores (letras con acentos, espacios, apóstrofo y guion). Los formularios quitan números y símbolos mientras se escribe.
- **Comprobante en PDF:** se adjunta al registrar el pago o después, desde la tabla de pagos. Hasta 4 MB. Se verifica el contenido real del archivo. Se guarda en la tabla `pagos_comprobantes`, no en el almacenamiento público de fotos, porque tiene datos personales: sólo se ve con sesión y perfil de caja.
- **Correo de recordatorio:** se envía al cliente al registrar la reserva y al convertir una solicitud web (`utilidades/correo.mjs`, con nodemailer). Si falla o no hay correo cargado, la reserva se guarda igual. Queda constancia en el historial.

### Cómo probarlo

1. En `reservas.html`, escribir 999 niños: baja al máximo y se puede seguir al calendario.
2. En "Nueva reserva", escribir `Mar1a$` en el nombre: se quitan el número y el símbolo.
3. Registrar una seña adjuntando un PDF: en la tabla de pagos aparece "Ver PDF".
4. Configurar las variables `SMTP_*` (ver `.env.example`) y crear una reserva para un cliente con correo.

---

## 29/10/2026 · Mejora del circuito de reservas (página pública + sistema interno)

**Autor:** Lucas Bossi (con asistencia de IA: Claude)
**Módulo del informe:** M1 Agenda y Reservas (CU-01, CU-02, CU-03) y M2 Clientes (CU-05)
**Requerimientos relacionados:** RF01, RF02, RF03, RF05 · RNF01 (carga de una reserva en menos de 2 minutos), RNF02 (uso desde celulares), RNF08 (protección de datos personales)

### Problema que resuelve

- **Página pública:** para ver si había lugar, el cliente tenía que elegir la hora con el selector del navegador (hora, después minutos, sin pasarse del horario), elegir la sala y la fecha "a ciegas" y recién al final enterarse si estaba libre. Si estaba ocupado, tenía que probar de nuevo.
- **Sistema interno:** en "Nueva reserva", "Consultar disponibilidad" y "Modificar reserva" pasaba lo mismo. Había que tipear *Desde* y *Hasta* y probar franja por franja.
- **Pedidos de la web:** los pedidos llegaban sólo por WhatsApp y Ventas tenía que volver a tipear todos los datos del cliente y del evento.

### Qué se agregó

#### 1. Página pública de reservas en 4 pasos (`public/reservas.html`)

| Paso | Qué ve el cliente |
| --- | --- |
| 1 · Paquete | Tarjetas con cada paquete (duración, qué incluye y precio). Un contador `−5  −  [30]  +  +5` para los invitados. Muestra al instante el **precio estimado** y la **seña del 30 %**, con la misma fórmula que el sistema (`Paquete.precioPara`). |
| 2 · Día | Un **calendario del mes** donde cada día aparece en verde (hay horarios), naranja (últimos horarios) o tachado (sin lugar). Los días pasados no se pueden tocar. |
| 3 · Horario | Las salas donde entran los invitados, **una abierta por vez**, con sus horarios libres como **botones** agrupados en Mañana, Tarde y Noche. Si una sala es chica para esa cantidad de invitados, se avisa y no se muestra. |
| 4 · Tus datos | Resumen de lo elegido (con enlaces "Cambiar"), nombre, apellido, DNI, teléfono y, opcionalmente, correo y comentarios. Al enviar se genera una **solicitud** y se ofrece un botón de WhatsApp con el mensaje ya escrito. |

Detalles:
- **Ya no hay que tipear horas.** Sólo aparecen horarios en los que el evento entra completo (según la duración del paquete), sin superponerse con otro (RN01) y dentro del horario de atención (09:00 a 23:00).
- En la web los horarios se ofrecen **cada una hora**, para no llenar la pantalla. También se ofrece el horario exacto en que termina otro evento (por ejemplo, 15:30), así no se pierde ningún hueco.
- Para el **mismo día**, sólo se ofrecen horarios con al menos 2 horas de anticipación.
- Si otra persona toma el horario mientras el cliente completa los datos, se le avisa y se le muestran los horarios que siguen libres.
- Funciona en celulares desde 360 px (RNF02). Se corrigió de paso el menú superior del sitio, que en celulares se salía de la pantalla.
- Leyenda de privacidad (Ley 25.326) en el formulario (RNF08).
- Protección básica contra abusos:
  - un campo "trampa" invisible contra robots,
  - un máximo de 5 envíos cada 10 minutos por conexión,
  - un máximo de 3 solicitudes pendientes por DNI,
  - si se aprieta "Enviar" dos veces, no se duplica la solicitud.

#### 2. Solicitudes web (nueva tabla `solicitudes_reserva`)

Lo que envía el cliente **es una solicitud, no una reserva**. **No ocupa la fecha.**
Esto respeta la frontera del sistema definida en el informe (sección 10.3): quien registra la reserva sigue siendo el área de Ventas.

Estados de una solicitud: `pendiente` → `convertida` (se creó la reserva) o `descartada` (con motivo obligatorio).

#### 3. Bandeja "Solicitudes web" en el sistema (`#/solicitudes`)

- Nuevo ítem del menú en *Agenda y reservas*, para Ventas, Administración y Gerencia. Tiene un **contador rojo** con las pendientes, que se actualiza cada 2 minutos y al cambiar de pantalla.
- Cada solicitud muestra:
  - fecha, horario, sala, paquete e invitados,
  - DNI, teléfono, correo y comentarios,
  - si el DNI **ya es cliente** (con enlace al historial),
  - si el **horario sigue libre** o ya se ocupó (se verifica en el momento).
- Botones:
  - **WhatsApp:** mensaje al cliente ya redactado.
  - **Descartar:** pide un motivo.
  - **Crear reserva:** abre "Nueva reserva" con **todo precargado** (cliente, fecha, sala, horario, paquete, invitados y comentarios).
- Al guardar esa reserva, la solicitud queda `convertida` **en la misma transacción** y en el historial de la reserva queda: *"Reserva generada a partir de la solicitud web N.º X"*. Si otro usuario ya la había atendido, no se crea una reserva duplicada.
- Filtros: Pendientes, Convertidas en reserva y Descartadas, con quién la atendió y cuándo.

#### 4. Horarios libres como botones en el sistema interno

Nuevo componente reutilizable `public/js/sistema/vistas/componentes-horarios.js`:

- **Nueva reserva (CU-02):**
  - Se elige fecha, sala y paquete y aparecen los horarios libres con la duración del paquete.
  - Un clic completa *Desde* y *Hasta* y se verifica la franja.
  - Las horas a mano siguen disponibles en "Otro horario (cargar a mano)", para casos especiales.
- **Modificar reserva (CU-03):** los botones mantienen la duración actual del evento. La propia reserva no cuenta como ocupada, así se puede correr de horario sin conflicto consigo misma.
- **Consultar disponibilidad (CU-01):** además del resultado, se listan todos los horarios libres de la sala ese día. Un clic los consulta y lleva a registrar la reserva.
- **Cliente nuevo en un paso:** si el DNI no existe y los datos del cliente están completos, "Guardar reserva" lo registra automáticamente (CU-05 extiende a CU-02). Ya no hace falta tocar "Registrar cliente" antes.

### Archivos

| Archivo | Cambio |
| --- | --- |
| `src/utilidades/calculos.mjs` | Nueva función `horariosLibres()`, que calcula los inicios posibles sin superposición. |
| `src/modelos/reservas.model.mjs` | Nueva consulta `obtenerFranjasOcupadas()`: una sola consulta por período, sin datos de clientes. |
| `src/modelos/solicitudes.model.mjs` | **Nuevo.** Acceso a datos de las solicitudes. |
| `src/controladores/agenda.controller.mjs` | Endpoints de horarios, calendario y paquetes públicos. `registrarReserva` acepta `solicitud_id`. |
| `src/controladores/solicitudes.controller.mjs` | **Nuevo.** Alta pública de solicitudes, y listar o descartar desde el sistema. |
| `src/routers/solicitudes.routers.mjs` | **Nuevo.** Rutas internas de la bandeja. |
| `src/routers/agenda.routers.mjs` | Ruta `GET /agenda/horarios`. |
| `src/app.mjs` | Montaje de las rutas nuevas. |
| `src/bd/esquema.mjs` | Tabla `solicitudes_reserva` (se crea sola al arrancar el servidor). |
| `vercel.json` | Redirecciones de las rutas públicas nuevas hacia la función. |
| `public/reservas.html`, `public/js/reservas.js` | Página pública rehecha en pasos. |
| `public/css/estilos.css` | Estilos de la reserva en pasos y arreglo del menú en celulares. |
| `public/js/sistema/vistas/componentes-horarios.js` | **Nuevo.** Selector de horarios libres. |
| `public/js/sistema/vistas/solicitudes.js` | **Nuevo.** Bandeja de solicitudes web. |
| `public/js/sistema/vistas/nueva-reserva.js` | Botones de horario, precarga desde solicitud y alta automática del cliente. |
| `public/js/sistema/vistas/reserva.js` | Botones de horario al modificar. |
| `public/js/sistema/vistas/disponibilidad.js` | Lista de horarios libres del día. |
| `public/js/sistema/app.js` | Ítem de menú "Solicitudes web" y contador. |
| `public/css/sistema.css` | Estilos de botones de horario y de la bandeja. |
| `public/js/validacion.js` | **Eliminado.** Sólo lo usaba el formulario viejo de reservas. |

### Endpoints nuevos

| Método | Ruta | Acceso | Para qué |
| --- | --- | --- | --- |
| GET | `/paquetes` | Público | Paquetes vigentes, sin el personalizado. |
| GET | `/disponibilidad/mes?mes=AAAA-MM&paquete_id=&personas=` | Público | Estado de cada día del mes: `libre`, `pocos`, `completo` o `pasado`. |
| GET | `/disponibilidad/dia?fecha=&paquete_id=&personas=` | Público | Horarios libres de cada sala ese día, sin datos de clientes. |
| POST | `/solicitudes` | Público | El cliente deja una solicitud (no ocupa la fecha). |
| GET | `/api/v1/agenda/horarios?fecha=&sala_id=&duracion=&excluir_id=` | Con sesión | Horarios libres de una sala (cada 30 minutos). |
| GET | `/api/v1/solicitudes?estado=` | Ventas, Administración | Bandeja de solicitudes (`pendiente` por defecto). |
| GET | `/api/v1/solicitudes/cantidad` | Ventas, Administración | Contador del menú. |
| GET | `/api/v1/solicitudes/:id` | Ventas, Administración | Detalle, para precargar "Nueva reserva". |
| POST | `/api/v1/solicitudes/:id/descartar` | Ventas, Administración | Descarta con motivo obligatorio. |

`POST /api/v1/reservas` ahora acepta además `solicitud_id` (opcional).

### Base de datos

No hace falta hacer nada a mano. Al arrancar el servidor (`npm run dev`) se crea la tabla `solicitudes_reserva` si no existe, **sin tocar los datos que ya hay**. Lo mismo pasa en Vercel con la base de Neon en el primer pedido después del deploy.

### Cómo probarlo

1. `npm run dev` y abrir `http://localhost:3000/reservas.html` (o el puerto que tengas en `PORT`).
2. Elegir un paquete, un día verde y un horario; completar los datos y enviar.
3. Entrar al sistema con `ventas` / `ventas2026`: el menú muestra **Solicitudes web** con el contador.
4. Tocar **Crear reserva** → revisar los datos precargados → **Guardar reserva**.
5. Volver a la bandeja: la solicitud está en "Convertidas en reserva" con el enlace a la reserva.

Pruebas realizadas (base local con los datos del seed):
- 5 reservas guardadas al mismo tiempo para la misma franja: sólo se acepta 1. RN01 sigue funcionando.
- Convertir dos veces la misma solicitud: la segunda se rechaza y no queda una reserva duplicada.
- Solicitud a un horario ocupado: se rechaza y se ofrecen los horarios libres. Doble envío: no se duplica.
- Perfil Encargado de Salón: no ve la bandeja (403).
- Página pública y pantallas internas recorridas en computadora (1366 px) y celular (360 px) sin errores en la consola ni desplazamiento horizontal.

### Qué conviene actualizar en el informe

- **Sección 10.3 / 8.4:** aclarar que la web permite dejar una *solicitud* que no reserva la fecha. El cliente sigue fuera de la frontera del sistema: la reserva la registra Ventas. El "portal de autogestión" completo sigue fuera de alcance.
- **Sección 13 y 14:** agregar el caso de uso **"Atender solicitud web"** (actor: Encargado de Ventas). Extiende a CU-02 cuando la solicitud se convierte en reserva.
- **Diagrama de clases (13.3):** nueva entidad `SolicitudReserva` (0..1 → Reserva).
- **Prototipos (14.x c):** reemplazar los campos Desde/Hasta por la selección de horarios libres.
