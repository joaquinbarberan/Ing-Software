// Cola de cambios sin conexión (RNF04): si se corta internet en el salón, el conteo de asistentes
// y los consumos se guardan en el celular y se envían solos cuando vuelve la conexión.
import { api } from './api.js';
import { almacen, avisar } from './util.js';

const CLAVE = 'cola-sin-conexion';
const CLAVE_RECHAZADOS = 'cola-rechazados';
let enviando = false;

export function pendientes() {
  return almacen.leer(CLAVE) || [];
}

export function rechazados() {
  return almacen.leer(CLAVE_RECHAZADOS) || [];
}

export function pendientesDe(reservaId) {
  return pendientes().filter(op => op.reserva_id === Number(reservaId));
}

function guardar(lista) {
  almacen.guardar(CLAVE, lista);
  window.dispatchEvent(new CustomEvent('cola:cambio'));
}

function idNuevo() {
  return (crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`);
}

// Guarda un cambio para enviarlo después. El conteo de asistentes reemplaza al anterior
// (sólo importa el último); cada consumo lleva un id propio para que nunca se cargue dos veces.
export function encolar({ tipo, reserva_id: reservaId, metodo, ruta, cuerpo, descripcion, subtotal = null }) {
  const op = { id: idNuevo(), tipo, reserva_id: Number(reservaId), metodo, ruta, cuerpo: { ...cuerpo }, descripcion, subtotal, creado: new Date().toISOString() };
  if (tipo === 'consumo') op.cuerpo.id_cliente = op.id;
  op.cuerpo.cargado_en = op.creado;
  let lista = pendientes();
  if (tipo === 'asistentes') lista = lista.filter(o => !(o.tipo === 'asistentes' && o.reserva_id === op.reserva_id));
  lista.push(op);
  guardar(lista);
  return op;
}

// Envía la cola en orden. Si sigue sin conexión, se detiene y reintenta más tarde.
// Si el servidor rechaza un cambio (por ejemplo, el evento ya se cerró), se aparta y se avisa.
export async function enviarPendientes() {
  if (enviando || pendientes().length === 0) return { enviados: 0 };
  enviando = true;
  let enviados = 0;
  try {
    for (const op of pendientes()) {
      try {
        await api[op.metodo](op.ruta, op.cuerpo);
        enviados++;
        guardar(pendientes().filter(o => o.id !== op.id));
      } catch (error) {
        if (error.sinConexion) break;
        if (error.estado === 401) break; // sesión vencida: se envía después de volver a entrar
        almacen.guardar(CLAVE_RECHAZADOS, [...rechazados(), { ...op, error: error.message, rechazado: new Date().toISOString() }]);
        guardar(pendientes().filter(o => o.id !== op.id));
        avisar(`No se pudo guardar "${op.descripcion}": ${error.message}`, 'error');
      }
    }
  } finally {
    enviando = false;
  }
  if (enviados > 0) {
    avisar(enviados === 1 ? 'Volvió la conexión: se guardó 1 cambio pendiente.' : `Volvió la conexión: se guardaron ${enviados} cambios pendientes.`);
    window.dispatchEvent(new CustomEvent('cola:enviada', { detail: { enviados } }));
  }
  return { enviados };
}

export function descartarRechazados() {
  almacen.borrar(CLAVE_RECHAZADOS);
  window.dispatchEvent(new CustomEvent('cola:cambio'));
}

// Reintenta al recuperar la conexión y, por las dudas, cada 30 segundos
export function iniciarCola() {
  window.addEventListener('online', () => enviarPendientes());
  setInterval(() => enviarPendientes(), 30 * 1000);
  enviarPendientes();
}
