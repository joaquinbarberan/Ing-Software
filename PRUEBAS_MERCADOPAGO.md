# Cómo probar el cobro con Mercado Pago

Hay dos formas de probarlo. Conviene hacer las dos, en este orden:

| | Qué prueba | Necesita |
| --- | --- | --- |
| **A. Simulador local** | Que el sistema haga todo bien: link, aviso automático, confirmación, casos raros | Nada: corre en la compu, sin internet ni cuenta |
| **B. Mercado Pago de prueba** | Que la conexión con el Mercado Pago real funcione | Una cuenta de Mercado Pago (de cualquiera del grupo) y el sitio en Vercel |

Ninguna de las dos cobra dinero real.

---

## A. Simulador local (`npm run mp:simulado`)

`herramientas/mercadopago-simulado.mjs` imita a Mercado Pago: crea los links, muestra una pantalla de pago con los botones **"Pagar (aprobado)"** y **"Pagar (rechazado)"**, y manda al sistema el mismo aviso firmado que manda Mercado Pago.

1. En el `.env` agregá:
   ```
   MP_ACCESS_TOKEN=TEST-prueba-local
   MP_WEBHOOK_SECRET=clave_de_prueba
   MP_API_URL=http://localhost:4500
   FRONTEND_URL=http://localhost:3000
   ```
   En `FRONTEND_URL` va el puerto donde corre **tu** sistema (si usás `PORT=3001`, poné `http://localhost:3001`).
2. En una terminal: `npm run mp:simulado`. En otra: `npm run dev`.
3. Entrá a `reservas.html`, completá la reserva y tocá **"Pagar la seña con Mercado Pago"**.
4. En la pantalla simulada tocá **"Pagar (aprobado)"**. Volvés al sitio con el aviso de pago aprobado.
5. Entrá al sistema (botón **Personal**, arriba a la derecha): la reserva está **Confirmada**, con el pago "Mercado Pago · MP …" registrado solo.

**Importante:** cuando termines, sacá `MP_API_URL` del `.env`. Si queda puesta, el sistema le habla al simulador y no al Mercado Pago real.

### Resultados de las pruebas con el simulador (14/12/2026)

| Caso | Resultado esperado | ✔ |
| --- | --- | --- |
| Reserva web → pagar seña → aprobado | Link de 60 minutos, sin Rapipago ni Pago Fácil. Pago registrado y reserva **Confirmada** sola. El cliente vuelve al sitio con el aviso. | ✔ |
| Pago rechazado | No se registra nada. La reserva sigue Preseñada y el cliente ve "El pago no se completó". | ✔ |
| El aviso de Mercado Pago no llega | El botón **"Verificar pagos de Mercado Pago"** encuentra el pago, lo registra y confirma la reserva. | ✔ |
| Mercado Pago repite el aviso | No se duplica el pago. | ✔ |
| Aviso falso (firma inválida o sin firma) | Se rechaza (401) y no se registra nada. | ✔ |
| Aviso con un número de pago inventado | Se ignora. | ✔ |
| Link del **saldo** desde la ficha de una reserva confirmada | Se cobra el saldo y queda como pago parcial. Un segundo link responde "no tiene saldo pendiente". | ✔ |
| Pago después de que venció la reserva, horario libre | La reserva se **reactiva** y se confirma. | ✔ |
| Pago después de que venció la reserva, horario ya tomado por otro | El pago se registra como **ajuste** con aviso "Revisar si corresponde devolverlo". | ✔ |
| Muchas solicitudes seguidas desde la misma conexión | "Enviaste muchas solicitudes seguidas" (protección contra abusos). | ✔ |

---

## B. Mercado Pago de prueba (cuentas de prueba)

Se usa el Mercado Pago real en **modo prueba**: las tarjetas son de prueba y no se mueve dinero.

### 1. Crear la aplicación y las credenciales
1. Entrá a **mercadopago.com.ar/developers** con una cuenta de Mercado Pago y andá a **Tus integraciones → Crear aplicación**. Elegí **Pagos online → Checkout Pro**.
2. Al crearla, Mercado Pago arma solo una **cuenta de prueba vendedor**. Sus credenciales son las **credenciales de prueba** (el *Access Token* empieza con `APP_USR-`).
3. En la aplicación, sección **Cuentas de prueba**, creá también una cuenta **Comprador** (país: Argentina). Anotá su usuario y contraseña.

### 2. Configurar el sistema en Vercel
En Vercel → el proyecto → **Settings → Environment Variables**:
- `MP_ACCESS_TOKEN` = el Access Token **de prueba**.
- `FRONTEND_URL` = `https://diverty-park.vercel.app`. Mercado Pago necesita una dirección pública para avisar al sistema: con `localhost` el aviso no llega.
- **No** pongas `MP_API_URL`.
- `MP_WEBHOOK_SECRET`: dejalo **vacío** para la primera prueba. El sistema igual es seguro, porque cada aviso se vuelve a consultar a Mercado Pago con el token.

Después, **Redeploy** para que tome las variables.

### 3. Pagar
1. Abrí el sitio en una **ventana de incógnito** e iniciá sesión en Mercado Pago con la **cuenta compradora de prueba**. Con una cuenta real da error. Si pide un código por correo, está en *Tus integraciones → tu aplicación → Cuentas de prueba*.
2. Hacé una reserva en *Reservá tu fecha* y tocá **"Pagar la seña con Mercado Pago"**.
3. Pagá con una **tarjeta de prueba**: los números están en la documentación de Mercado Pago, en *Checkout Pro → Tarjetas de prueba*. Como titular poné:
   - **APRO**, DNI 12345678 → pago **aprobado**
   - **OTHE**, DNI 12345678 → pago **rechazado**
4. Con **APRO**, en unos segundos la reserva aparece **Confirmada** en el sistema, con el pago de Mercado Pago registrado.

### 4. Activar la firma de los avisos (recomendado)
1. En la aplicación de Mercado Pago → **Webhooks → Configurar notificaciones**: URL `https://diverty-park.vercel.app/api/mercadopago/webhook`, evento **Pagos**. Guardar.
2. Copiá la **clave secreta** que muestra y ponela en Vercel como `MP_WEBHOOK_SECRET`. Después, Redeploy.
3. Repetí una prueba con APRO. Si la reserva se confirma sola, la firma funciona.
4. Si no se confirma pero **"Verificar pagos"** sí encuentra el pago, el aviso está llegando con otra firma. Sacá `MP_WEBHOOK_SECRET` y avisá al equipo.

### 5. Pasar a cobros reales
Reemplazá `MP_ACCESS_TOKEN` por el **Access Token de producción de la cuenta del salón**, volvé a configurar el webhook en esa cuenta y hacé un pago real chico para confirmar.

### Si algo no anda
| Síntoma | Causa probable |
| --- | --- |
| No aparece el botón "Pagar la seña" | Falta `MP_ACCESS_TOKEN` en Vercel, o no se hizo Redeploy. |
| "No pudimos conectar con Mercado Pago" | Token mal copiado, o quedó puesto `MP_API_URL`. |
| El pago se aprueba pero la reserva sigue Preseñada | El aviso no llega: revisá `FRONTEND_URL`. Mientras tanto, "Verificar pagos" en la ficha de la reserva lo registra. |
| Error al pagar con la cuenta de prueba | Estás logueado con una cuenta real: usá incógnito y la cuenta compradora de prueba. |
