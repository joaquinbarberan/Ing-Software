// Pruebas de la API contra una base local de pruebas (la arma test/preparar-base.mjs).
// Se corren con: npm test   (requiere PostgreSQL local con los datos DB_* del .env)
// Usan los usuarios de prueba del seed (src/seed.usuarios.mjs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_DATABASE = 'diverty_test';
delete process.env.DATABASE_URL;
const { default: app } = await import('../src/app.mjs');
const { default: conexion } = await import('../src/conexion.bd.mjs');

let servidor;
let base;

before(async () => {
  servidor = app.listen(0);
  await new Promise(resolver => servidor.once('listening', resolver));
  base = `http://127.0.0.1:${servidor.address().port}/api/v1`;
});

after(async () => {
  await new Promise(resolver => servidor.close(resolver));
  await conexion.end();
});

// Cliente HTTP mínimo que guarda la cookie de sesión de cada usuario
function usuario() {
  let cookie = '';
  const pedir = async (metodo, ruta, cuerpo) => {
    const respuesta = await fetch(base + ruta, {
      method: metodo,
      headers: { ...(cuerpo ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined
    });
    const nueva = respuesta.headers.get('set-cookie');
    if (nueva) cookie = nueva.split(';')[0];
    const datos = await respuesta.json().catch(() => null);
    return { estado: respuesta.status, datos };
  };
  return {
    entrar: (nombre, contrasena) => pedir('POST', '/usuarios/login', { nombre_usuario: nombre, contrasena }),
    get: (ruta) => pedir('GET', ruta),
    post: (ruta, cuerpo = {}) => pedir('POST', ruta, cuerpo),
    put: (ruta, cuerpo = {}) => pedir('PUT', ruta, cuerpo),
    delete: (ruta) => pedir('DELETE', ruta)
  };
}

function fechaEnDias(dias) {
  const fecha = new Date(Date.now() - 3 * 3600000 + dias * 86400000); // hora de Córdoba
  return fecha.toISOString().slice(0, 10);
}

const ventas = usuario();
const encargado = usuario();
let cliente;
let paquete;

test('RNF05: login con contraseña incorrecta se rechaza; con la correcta entra', async () => {
  assert.equal((await usuario().entrar('ventas', 'incorrecta')).estado, 401);
  assert.equal((await ventas.entrar('ventas', 'ventas2026')).estado, 200);
  assert.equal((await encargado.entrar('encargado', 'salon2026')).estado, 200);
});

test('RNF05: sin sesión no se accede, y Ventas no ve los reportes financieros', async () => {
  assert.equal((await usuario().get('/agenda')).estado, 401);
  assert.equal((await ventas.get('/reportes')).estado, 403);
});

test('RF04: alta de cliente y búsqueda por DNI', async () => {
  const dni = String(40000000 + Math.floor(Math.random() * 9000000));
  const alta = await ventas.post('/clientes', { dni, nombre: 'Prueba', apellido: 'Automática', telefono: '351 555-0000', email: '' });
  assert.equal(alta.estado, 201, JSON.stringify(alta.datos));
  cliente = alta.datos;
  const busqueda = await ventas.get(`/clientes/dni/${dni}`);
  assert.equal(busqueda.estado, 200);
  assert.equal(busqueda.datos.id, cliente.id);

  const paquetes = (await ventas.get('/catalogos/paquetes?activos=true')).datos;
  paquete = paquetes.find(p => !p.es_personalizado);
  assert.ok(paquete, 'el seed tiene al menos un paquete común');
});

const fecha = fechaEnDias(200);
const franja = { fecha, hora_inicio: '15:00', hora_fin: '19:00', sala_id: 1 };
let reserva;

test('RF01 / RN02 / RN04: la reserva nace Preseñada con seña del 30 %', async () => {
  const alta = await ventas.post('/reservas', { ...franja, cliente_id: cliente.id, paquete_id: paquete.id, personas_contratadas: 20 });
  assert.equal(alta.estado, 201, JSON.stringify(alta.datos));
  reserva = alta.datos;
  assert.equal(reserva.estado, 'presenada');
  assert.equal(Number(reserva.sena_requerida), Math.round(Number(reserva.importe_estimado) * 0.3 * 100) / 100);
});

test('RF02 / RN01: no se puede reservar la misma sala en una franja superpuesta', async () => {
  const consulta = await ventas.get(`/agenda/disponibilidad?fecha=${fecha}&desde=16:00&hasta=20:00&sala_id=1`);
  assert.equal(consulta.estado, 200);
  assert.equal(consulta.datos.disponible, false);
  const segunda = await ventas.post('/reservas', { ...franja, hora_inicio: '16:00', hora_fin: '20:00', cliente_id: cliente.id, paquete_id: paquete.id, personas_contratadas: 20 });
  assert.equal(segunda.estado, 409);
});

test('Adicionales elegidos al crear la reserva suman al importe y a la seña', async () => {
  const catalogo = (await ventas.get('/catalogos/adicionales?activos=true')).datos;
  const adicional = catalogo.find(a => a.modalidad_cobro !== 'por_evento') || catalogo[0];
  assert.ok(adicional, 'el seed tiene adicionales');
  const cantidad = adicional.modalidad_cobro === 'por_evento' ? 1 : Math.max(2, Number(adicional.cantidad_minima) || 1);
  const sinAdicionales = await ventas.get(`/reservas/presupuesto?paquete_id=${paquete.id}&personas=20`);
  const alta = await ventas.post('/reservas', {
    ...franja, hora_inicio: '09:00', hora_fin: '13:00', sala_id: 2, cliente_id: cliente.id, paquete_id: paquete.id,
    personas_contratadas: 20, adicionales: [{ adicional_id: adicional.id, cantidad }]
  });
  assert.equal(alta.estado, 201, JSON.stringify(alta.datos));
  const esperado = Math.round((Number(sinAdicionales.datos.importe_estimado) + Number(adicional.precio) * cantidad) * 100) / 100;
  assert.equal(Number(alta.datos.importe_estimado), esperado);
  assert.equal(Number(alta.datos.sena_requerida), Math.round(esperado * 0.3 * 100) / 100);
  assert.equal(alta.datos.adicionales_contratados?.length ?? alta.datos.adicionales?.length, 1);

  const cantidadInvalida = await ventas.post('/reservas', {
    ...franja, hora_inicio: '09:00', hora_fin: '13:00', sala_id: 3, cliente_id: cliente.id, paquete_id: paquete.id,
    personas_contratadas: 20, adicionales: [{ adicional_id: adicional.id, cantidad: 0.5 }]
  });
  assert.equal(cantidadInvalida.estado, 400, 'una cantidad no entera se rechaza y no se crea la reserva');
});

test('CU-03: cancelar exige motivo, libera la fecha y deja la reserva en sólo lectura (RN08)', async () => {
  assert.equal((await ventas.post(`/reservas/${reserva.id}/cancelar`, { motivo: '' })).estado, 400);
  const cancelada = await ventas.post(`/reservas/${reserva.id}/cancelar`, { motivo: 'Prueba automática' });
  assert.equal(cancelada.estado, 200, JSON.stringify(cancelada.datos));
  assert.equal(cancelada.datos.estado, 'cancelada');

  const consulta = await ventas.get(`/agenda/disponibilidad?fecha=${fecha}&desde=15:00&hasta=19:00&sala_id=1`);
  assert.equal(consulta.datos.disponible, true, 'la franja quedó libre');

  const modificar = await ventas.put(`/reservas/${reserva.id}`, { personas_contratadas: 25 });
  assert.equal(modificar.estado, 409);
});

test('RN09: los pagos no se pueden borrar, sólo anular', async () => {
  assert.equal((await ventas.delete('/pagos/1')).estado, 404);
});

test('RNF04: un consumo cargado sin conexión no se duplica al reenviarse', async () => {
  const dia = await encargado.get('/eventos/dia');
  const enCurso = dia.datos.reservas.find(r => r.estado === 'en_curso');
  assert.ok(enCurso, 'el seed deja un evento en curso hoy');
  const catalogo = (await encargado.get('/catalogos/adicionales?activos=true')).datos;
  const cuerpo = {
    adicional_id: catalogo[0].id, cantidad: 1,
    id_cliente: `prueba-${Date.now()}`, cargado_en: new Date().toISOString()
  };
  const antes = enCurso.consumos.length;
  const primero = await encargado.post(`/reservas/${enCurso.id}/consumos`, cuerpo);
  assert.equal(primero.estado, 201, JSON.stringify(primero.datos));
  const reenvio = await encargado.post(`/reservas/${enCurso.id}/consumos`, cuerpo);
  assert.equal(reenvio.estado, 200);
  assert.equal(reenvio.datos.consumos.length, antes + 1, 'quedó un solo consumo');
  assert.match(reenvio.datos.historial.map(h => h.detalle).join('\n'), /cargado sin conexión/);
});
