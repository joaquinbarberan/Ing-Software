import crypto from 'crypto';
import { recordarPorCorreo, expirarPresenadas } from './agenda.controller.mjs';
import { mercadoPagoConfigurado, crearLinkDePago, venceDeLaSena } from '../utilidades/mercadopago.mjs';

import solicitudModelo from '../modelos/solicitudes.model.mjs';
import reservaModelo from '../modelos/reservas.model.mjs';
import salaModelo from '../modelos/salas.model.mjs';
import catalogoModelo from '../modelos/catalogos.model.mjs';
import { enTransaccion } from '../conexion.bd.mjs';
import clienteModelo from '../modelos/clientes.model.mjs';

import {
  ErrorNegocio,
  manejar,
  entero,
  hoy,
  REGEX_NOMBRE,
  telefonoValido,
  REGEX_FECHA,
  REGEX_HORA
} from '../utilidades/errores.mjs';

import {
  precioPara,
  senaPara,
  aMinutos,
  aHora,
  HORA_APERTURA,
  HORA_CIERRE,
  formatoPesos
} from '../utilidades/calculos.mjs';

const REGEX_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const MAXIMO_PENDIENTES_POR_DNI = 3;

// Pago online de la seña desde la web: cuánto tiempo se guarda el horario y cuántos a la vez por DNI
const MINUTOS_PARA_PAGAR = 60;

// ===== MODO PRUEBA (TEMPORAL) — BORRAR DESPUÉS DE PROBAR EL PAGO REAL =====
// Agrega en la pantalla final de la reserva web un botón para pagar una seña de prueba de $100,
// así se prueba el circuito real de Mercado Pago sin pagar la seña completa.
// La reserva de prueba queda con seña de $100: al pagarla se confirma sola, como una real.
const MODO_PRUEBA = true;
const MONTO_PRUEBA = 100;
// ===== FIN MODO PRUEBA =====
const MAXIMO_RETENCIONES_POR_DNI = 2;
const VENTANA_MS = 10 * 60 * 1000;
const MAXIMO_POR_VENTANA = 5;

const DURACION_MINUTOS = 150;
const NINOS_INCLUIDOS = 30;
const PORCENTAJE_72_HORAS = 72;

const enviosPorIp = new Map();

function superaLimite(ip) {
  const ahora = Date.now();

  const recientes = (enviosPorIp.get(ip) || [])
    .filter(marca => ahora - marca < VENTANA_MS);

  recientes.push(ahora);
  enviosPorIp.set(ip, recientes);

  if (enviosPorIp.size > 5000) {
    enviosPorIp.clear();
  }

  return recientes.length > MAXIMO_POR_VENTANA;
}

function ipDe(peticion) {
  return String(
    peticion.headers['x-forwarded-for'] ||
    peticion.socket?.remoteAddress ||
    ''
  ).split(',')[0].trim();
}

function texto(valor, largo) {
  return String(valor ?? '').trim().slice(0, largo);
}

function redondear(valor) {
  return Math.round(valor * 100) / 100;
}

function fechaValida(fecha) {
  if (!REGEX_FECHA.test(fecha || '')) return false;

  const [anio, mes, dia] = fecha.split('-').map(Number);
  const fechaUTC = new Date(Date.UTC(anio, mes - 1, dia));

  return fechaUTC.getUTCFullYear() === anio &&
    fechaUTC.getUTCMonth() === mes - 1 &&
    fechaUTC.getUTCDate() === dia;
}

function esFinDeSemana(fecha) {
  const [anio, mes, dia] = fecha.split('-').map(Number);

  const diaSemana = new Date(
    Date.UTC(anio, mes - 1, dia)
  ).getUTCDay();

  return diaSemana === 0 || diaSemana === 5 || diaSemana === 6;
}

function obtenerPrecioSala(sala, fecha) {
  const precio = Number(
    esFinDeSemana(fecha)
      ? sala.precio_viernes_domingo
      : sala.precio_lunes_jueves
  );

  if (!Number.isFinite(precio) || precio < 0) {
    throw new ErrorNegocio(
      400,
      'La sala no tiene una tarifa válida configurada.'
    );
  }

  return precio;
}

function obtenerFechaHora(fecha, hora) {
  // Córdoba utiliza UTC-3.
  return Date.parse(`${fecha}T${hora}:00-03:00`);
}


// --------------------------------------------------
// VALIDACIÓN DE ADICIONALES
// --------------------------------------------------

async function validarAdicionales(seleccionados, fecha, horaInicio) {
  if (!Array.isArray(seleccionados) || seleccionados.length > 20) {
    throw new ErrorNegocio(400, 'La selección de adicionales no es válida.');
  }

  const catalogo = await catalogoModelo.listarAdicionales({
    soloActivos: true
  });

  const usados = new Set();
  const fechaEvento = obtenerFechaHora(fecha, horaInicio);

  const resultado = [];

  for (const seleccionado of seleccionados) {
    const id = entero(seleccionado.id);

    if (!(id > 0) || usados.has(id)) {
      throw new ErrorNegocio(400, 'Hay adicionales inválidos o repetidos.');
    }

    usados.add(id);

    const adicional = catalogo.find(
      item => Number(item.id) === id
    );

    if (!adicional) {
      throw new ErrorNegocio(
        400,
        'Uno de los adicionales seleccionados ya no está disponible.'
      );
    }

    const modalidad = adicional.modalidad_cobro || 'cantidad';
    const minimo = Number(adicional.cantidad_minima) || 1;

    let cantidad;

    if (modalidad === 'por_evento') {
      cantidad = 1;
    } else {
      cantidad = Number(seleccionado.cantidad);

      if (
        !Number.isInteger(cantidad) ||
        cantidad < minimo ||
        cantidad > 1000
      ) {
        throw new ErrorNegocio(
          400,
          `${adicional.nombre}: la cantidad mínima es ${minimo}.`
        );
      }
    }

    const anticipacion = Number(adicional.anticipacion_horas) || 72;

    if (
      !Number.isFinite(fechaEvento) ||
      fechaEvento - Date.now() < anticipacion * 60 * 60 * 1000
    ) {
      throw new ErrorNegocio(
        400,
        `${adicional.nombre} debe encargarse con ${anticipacion} horas de anticipación.`
      );
    }

    const precio = Number(adicional.precio);

    if (!Number.isFinite(precio) || precio < 0) {
      throw new ErrorNegocio(
        400,
        `El precio de ${adicional.nombre} no es válido.`
      );
    }

    resultado.push({
      adicional_id: adicional.id,
      nombre: adicional.nombre,
      unidad: adicional.unidad,
      modalidad_cobro: modalidad,
      cantidad,
      precio_unitario: precio,
      subtotal: redondear(precio * cantidad),
      anticipacion_horas: anticipacion,
      anulable: adicional.anulable
    });
  }

  return resultado;
}


// --------------------------------------------------
// CONSULTA DE DISPONIBILIDAD DE SOLICITUDES
// --------------------------------------------------

async function conDisponibilidad(solicitud) {
  if (solicitud.estado !== 'pendiente') return solicitud;

  if (solicitud.fecha < hoy()) {
    return {
      ...solicitud,
      vencida: true,
      disponible: false
    };
  }

  const superpuestas = await reservaModelo.buscarSuperpuestas(
    solicitud.sala_id,
    solicitud.fecha,
    solicitud.hora_inicio,
    solicitud.hora_fin
  );

  return {
    ...solicitud,
    vencida: false,
    disponible: superpuestas.length === 0,
    ocupada_por: superpuestas.length
      ? `${superpuestas[0].hora_inicio} a ${superpuestas[0].hora_fin} (${superpuestas[0].estado})`
      : null
  };
}


// --------------------------------------------------
// CONVERSIÓN DE SOLICITUD EN RESERVA
// --------------------------------------------------

// Crea la reserva a partir de la solicitud (la usan Ventas al convertirla y la web al pagar online).
// Debe llamarse dentro de una transacción. usuarioId es null cuando la crea la web.
// venceMinutos: plazo corto para pagar la seña online (sólo reservas tomadas desde la web).
async function crearReservaDesdeSolicitud(solicitud, usuarioId, bd, { venceMinutos = null } = {}) {
  const sala = await salaModelo.obtenerPorId(solicitud.sala_id, bd);

  if (!sala) {
    throw new ErrorNegocio(400, 'La sala ya no está disponible.');
  }

  const personas = Number(solicitud.personas);
  const ninos = solicitud.ninos == null ? null : Number(solicitud.ninos);
  const adultos = solicitud.adultos == null ? null : Number(solicitud.adultos);

  // Mantener compatibilidad con solicitudes antiguas (presupuestadas por paquete).
  let importeEstimado = Number(solicitud.importe_estimado);
  let senaRequerida = Number(solicitud.sena_requerida);

  if (!Number.isFinite(importeEstimado) || !Number.isFinite(senaRequerida)) {
    if (!solicitud.paquete_id) {
      throw new ErrorNegocio(400, 'La solicitud no tiene un presupuesto válido.');
    }

    const paquete = await catalogoModelo.obtenerPaquete(solicitud.paquete_id, bd);

    if (!paquete) {
      throw new ErrorNegocio(400, 'No se pudo recuperar el presupuesto histórico.');
    }

    importeEstimado = precioPara(paquete, personas);
    senaRequerida = senaPara(importeEstimado);
  }

  const precioSala = solicitud.precio_sala_estimado == null ? null : Number(solicitud.precio_sala_estimado);

  // Bloquear sala y fecha para evitar reservas simultáneas.
  await reservaModelo.bloquearSalaFecha(sala.id, solicitud.fecha, bd);

  const ocupadas = await reservaModelo.buscarSuperpuestas(
    sala.id, solicitud.fecha, solicitud.hora_inicio, solicitud.hora_fin, null, bd
  );

  if (ocupadas.length) {
    throw new ErrorNegocio(
      409,
      usuarioId
        ? 'El horario ya está ocupado. Contactá al cliente para ofrecer otra fecha.'
        : 'Ese horario se acaba de ocupar. Nuestro equipo te va a contactar para ofrecerte otro.',
      { codigo: 'horario_ocupado' }
    );
  }

  // Buscar o registrar el cliente.
  let cliente = await clienteModelo.obtenerPorDni(solicitud.dni, bd);

  if (!cliente) {
    cliente = await clienteModelo.crear({
      nombre: solicitud.nombre,
      apellido: solicitud.apellido,
      dni: solicitud.dni,
      telefono: solicitud.telefono,
      email: solicitud.email,
      creado_por: usuarioId
    }, bd);
  }

  const id = await reservaModelo.crear({
    sala_id: sala.id,
    cliente_id: cliente.id,
    paquete_id: solicitud.paquete_id ?? null,
    fecha: solicitud.fecha,
    hora_inicio: solicitud.hora_inicio,
    hora_fin: solicitud.hora_fin,
    personas_contratadas: personas,
    ninos_contratados: ninos,
    adultos_contratados: adultos,
    precio_sala_aplicado: precioSala,
    importe_estimado: importeEstimado,
    sena_requerida: senaRequerida,
    observaciones: solicitud.comentarios,
    creado_por: usuarioId,
    vence_minutos: venceMinutos
  }, bd);

  // Marcar solicitud convertida y trasladar sus adicionales.
  const marcada = await solicitudModelo.marcarConvertida(solicitud.id, id, usuarioId, bd);

  if (!marcada) {
    throw new ErrorNegocio(409, 'La solicitud ya fue convertida por otro usuario.');
  }

  await reservaModelo.registrarHistorial(
    id,
    usuarioId,
    'solicitud_web',
    venceMinutos
      ? `Reserva tomada desde la página web (solicitud N.º ${solicitud.id}). El cliente tiene ${venceMinutos} minutos para pagar la seña online.`
      : `Reserva creada a partir de la solicitud web N.º ${solicitud.id}.`,
    bd
  );

  return reservaModelo.obtenerPorId(id, bd);
}

// El enlace "Pagar la seña" de la pantalla final sólo lo puede usar quien envió la solicitud:
// el número de solicitud es correlativo, así que se firma con la clave del servidor.
function tokenDePago(solicitudId) {
  return crypto
    .createHmac('sha256', process.env.JWT_SECRETO || 'diverty-park')
    .update(`pago-solicitud-${solicitudId}`)
    .digest('hex')
    .slice(0, 32);
}

function tokenValido(solicitudId, token) {
  const esperado = tokenDePago(solicitudId);
  return typeof token === 'string' && token.length === esperado.length &&
    crypto.timingSafeEqual(Buffer.from(token), Buffer.from(esperado));
}


// --------------------------------------------------
// CONTROLADOR
// --------------------------------------------------

const solicitudControlador = {

  // POST /solicitudes
  crear: manejar(async (peticion, respuesta) => {
    const cuerpo = peticion.body || {};

    // Protección contra robots.
    if (cuerpo.sitio_web) {
      return respuesta.status(201).json({
        id: 0,
        mensaje: 'Solicitud enviada.'
      });
    }

    if (superaLimite(ipDe(peticion))) {
      throw new ErrorNegocio(
        429,
        'Enviaste muchas solicitudes seguidas. Esperá unos minutos o escribinos por WhatsApp.'
      );
    }

    // 1. Validar datos personales.

    const datos = {
      nombre: texto(cuerpo.nombre, 100),
      apellido: texto(cuerpo.apellido, 100),
      dni: String(cuerpo.dni || '').replace(/\D/g, ''),
      telefono: texto(cuerpo.telefono, 40),
      email: texto(cuerpo.email, 150).toLowerCase(),
      comentarios: texto(cuerpo.comentarios, 500)
    };

    if (!REGEX_NOMBRE.test(datos.nombre)) {
      throw new ErrorNegocio(400, 'El nombre sólo puede tener letras, sin números ni símbolos.', {
        campo: 'nombre'
      });
    }

    if (!REGEX_NOMBRE.test(datos.apellido)) {
      throw new ErrorNegocio(400, 'Ingresá tu apellido correctamente.', {
        campo: 'apellido'
      });
    }

    if (datos.dni.length < 7 || datos.dni.length > 8) {
      throw new ErrorNegocio(400, 'Ingresá un DNI válido.', {
        campo: 'dni'
      });
    }

    if (!telefonoValido(datos.telefono)) {
      throw new ErrorNegocio(400, 'Ingresá un teléfono válido.', {
        campo: 'telefono'
      });
    }

    if (datos.email && !REGEX_EMAIL.test(datos.email)) {
      throw new ErrorNegocio(400, 'El correo electrónico no es válido.', {
        campo: 'email'
      });
    }

    // 2. Validar niños y adultos.

    const ninos = entero(cuerpo.ninos);
    const adultos = entero(cuerpo.adultos);

    if (
      !Number.isInteger(ninos) ||
      !Number.isInteger(adultos) ||
      ninos < 0 ||
      adultos < 0 ||
      ninos + adultos < 1 ||
      ninos + adultos > 200
    ) {
      throw new ErrorNegocio(
        400,
        'Ingresá una cantidad válida de niños y adultos.'
      );
    }

    const personas = ninos + adultos;

    // 3. Obtener sala.

    const sala = await salaModelo.obtenerPorId(
      entero(cuerpo.sala_id)
    );

    if (!sala) {
      throw new ErrorNegocio(400, 'Seleccioná una sala válida.');
    }

    if (
      sala.capacidad_ninos > 0 &&
      ninos > sala.capacidad_ninos
    ) {
      throw new ErrorNegocio(
        400,
        `La ${sala.nombre} admite hasta ${sala.capacidad_ninos} niños.`
      );
    }

    if (
      sala.capacidad_adultos > 0 &&
      adultos > sala.capacidad_adultos
    ) {
      throw new ErrorNegocio(
        400,
        `La ${sala.nombre} admite hasta ${sala.capacidad_adultos} adultos.`
      );
    }

    // 4. Validar fecha y horario.

    const fecha = cuerpo.fecha;

    if (
      !fechaValida(fecha) ||
      !REGEX_HORA.test(cuerpo.hora_inicio || '')
    ) {
      throw new ErrorNegocio(
        400,
        'Elegí una fecha y un horario válidos.'
      );
    }

    if (fecha < hoy()) {
      throw new ErrorNegocio(400, 'La fecha ya pasó.');
    }

    const horaInicio = cuerpo.hora_inicio.slice(0, 5);

    const finMinutos =
      aMinutos(horaInicio) + DURACION_MINUTOS;

    const horaFin = aHora(finMinutos);

    if (
      horaInicio < HORA_APERTURA ||
      finMinutos > aMinutos(HORA_CIERRE)
    ) {
      throw new ErrorNegocio(
        400,
        `La fiesta debe entrar dentro del horario de atención (${HORA_APERTURA} a ${HORA_CIERRE} hs).`
      );
    }

    const fechaHoraEvento = obtenerFechaHora(fecha, horaInicio);

    // En el mismo día se requieren al menos 2 horas para solicitar.
    if (fechaHoraEvento - Date.now() < 120 * 60 * 1000) {
      throw new ErrorNegocio(
        400,
        'Para reservar en el día necesitás hacerlo con al menos 2 horas de anticipación.'
      );
    }

    // 5. Consultar el precio real de la sala.

    const precioSala = obtenerPrecioSala(sala, fecha);

    // 6. Validar adicionales usando los precios actuales del catálogo.

    const adicionales = await validarAdicionales(
      cuerpo.adicionales || [],
      fecha,
      horaInicio
    );

    const totalAdicionales = redondear(
      adicionales.reduce((total, item) => total + item.subtotal, 0)
    );

    // 7. Calcular niños excedentes.

    const ninosExcedentes = Math.max(
      0,
      ninos - NINOS_INCLUIDOS
    );

    const coordinadorExtra = adicionales.some(
      item => item.nombre.trim().toLowerCase() === 'coordinador extra'
    );

    const precioPorNino = coordinadorExtra ? 4000 : 5500;

    const cargoNinos = redondear(
      ninosExcedentes * precioPorNino
    );

    // 8. Calcular presupuesto y seña.

    const importeEstimado = redondear(
      precioSala + totalAdicionales + cargoNinos
    );

    const senaRequerida = senaPara(importeEstimado);

    // 9. Verificar nuevamente que la franja esté libre
    // (antes se liberan las reservas vencidas, incluidas las web que no se pagaron a tiempo).

    await expirarPresenadas();

    const superpuestas = await reservaModelo.buscarSuperpuestas(
      sala.id,
      fecha,
      horaInicio,
      horaFin
    );

    if (superpuestas.length > 0) {
      throw new ErrorNegocio(
        409,
        'Ese horario se acaba de ocupar. Elegí otro, por favor.',
        { codigo: 'horario_ocupado' }
      );
    }

    // 10. Crear solicitud y sus adicionales en una sola transacción.

    const solicitud = {
      ...datos,
      sala_id: sala.id,
      paquete_id: null,
      fecha,
      hora_inicio: horaInicio,
      hora_fin: horaFin,
      personas,
      ninos,
      adultos,
      precio_sala_estimado: precioSala,
      importe_estimado: importeEstimado,
      sena_requerida: senaRequerida
    };

    let id = await solicitudModelo.buscarPendienteIgual(
      solicitud,
      adicionales
    );

    if (!id) {
      const pendientes =
        await solicitudModelo.contarPendientesDeDni(datos.dni);

      if (pendientes >= MAXIMO_PENDIENTES_POR_DNI) {
        throw new ErrorNegocio(
          429,
          'Ya tenés varias solicitudes pendientes. Nuestro equipo te va a contactar.'
        );
      }

      id = await enTransaccion(async bd => {
        const nuevoId = await solicitudModelo.crear(
          solicitud,
          bd
        );

        await solicitudModelo.guardarAdicionales(
          nuevoId,
          adicionales,
          bd
        );

        return nuevoId;
      });
    }

    // 11. Respuesta al frontend.

    respuesta.status(201).json({
      id,
      mensaje: 'Solicitud enviada correctamente.',
      // Si Mercado Pago está configurado, la pantalla final ofrece pagar la seña y confirmar al instante
      pago_online: mercadoPagoConfigurado()
        ? { token: tokenDePago(id), minutos: MINUTOS_PARA_PAGAR, sena_requerida: senaRequerida, prueba: MODO_PRUEBA ? MONTO_PRUEBA : null } // MODO PRUEBA: quitar "prueba" 
        : null,
      resumen: {
        sala: sala.nombre,
        fecha,
        hora_inicio: horaInicio,
        hora_fin: horaFin,
        ninos,
        adultos,
        precio_sala: precioSala,
        ninos_excedentes: ninosExcedentes,
        cargo_ninos: cargoNinos,
        adicionales,
        total_adicionales: totalAdicionales,
        importe_estimado: importeEstimado,
        sena_requerida: senaRequerida
      }
    });
  }),

  // Pago de la seña online desde la pantalla final de la solicitud (flujo automático).
  // Toma el horario por MINUTOS_PARA_PAGAR, crea la reserva Preseñada y devuelve el link de Mercado Pago.
  // Cuando Mercado Pago aprueba el pago, el aviso automático la pasa a Confirmada (RN02).
  // POST /solicitudes/:id/pago   { token }
  pagarOnline: manejar(async (peticion, respuesta) => {
    if (!mercadoPagoConfigurado()) {
      throw new ErrorNegocio(503, 'El pago online no está disponible en este momento. Escribinos por WhatsApp.');
    }

    const solicitudId = entero(peticion.params.id);

    if (!(solicitudId > 0) || !tokenValido(solicitudId, peticion.body?.token)) {
      throw new ErrorNegocio(404, 'La solicitud no existe.');
    }

    await expirarPresenadas();

    const { reserva, link, nueva } = await enTransaccion(async bd => {
      await solicitudModelo.bloquear(solicitudId, bd);
      const solicitud = await solicitudModelo.obtenerPorId(solicitudId, bd);

      if (!solicitud) {
        throw new ErrorNegocio(404, 'La solicitud no existe.');
      }

      let reserva = null;
      let nueva = false;

      if (solicitud.estado === 'convertida') {
        const existente = solicitud.reserva_id
          ? await reservaModelo.obtenerPorId(solicitud.reserva_id, bd)
          : null;

        if (existente?.estado === 'presenada' && existente.vence_en) {
          // Volvió a tocar "Pagar": se reusa el mismo horario tomado
          reserva = existente;
        } else if (['confirmada', 'en_curso', 'realizada'].includes(existente?.estado)) {
          throw new ErrorNegocio(409, 'Tu reserva ya está confirmada. ¡Te esperamos!');
        } else {
          throw new ErrorNegocio(409, 'Nuestro equipo ya está gestionando tu solicitud y te va a contactar.');
        }
      } else if (solicitud.estado !== 'pendiente') {
        throw new ErrorNegocio(409, 'La solicitud ya no está vigente. Escribinos por WhatsApp.');
      } else {
        if (solicitud.fecha < hoy()) {
          throw new ErrorNegocio(400, 'La fecha solicitada ya pasó.');
        }

        if (obtenerFechaHora(solicitud.fecha, solicitud.hora_inicio) - Date.now() < 120 * 60 * 1000) {
          throw new ErrorNegocio(400, 'Falta muy poco para la fiesta: escribinos por WhatsApp para coordinarla.');
        }

        if (await reservaModelo.contarRetencionesWeb(solicitud.dni, bd) >= MAXIMO_RETENCIONES_POR_DNI) {
          throw new ErrorNegocio(429, 'Ya tenés horarios guardados esperando el pago. Terminá ese pago o escribinos por WhatsApp.');
        }

        reserva = await crearReservaDesdeSolicitud(solicitud, null, bd, { venceMinutos: MINUTOS_PARA_PAGAR });
        nueva = true;
      }

      // ===== MODO PRUEBA (TEMPORAL): la reserva de prueba pasa a tener seña de $100 =====
      const esPrueba = MODO_PRUEBA && peticion.body?.prueba === true;
      if (esPrueba && reserva.estado === 'presenada') {
        await bd.query('UPDATE reservas SET sena_requerida = $2 WHERE id = $1', [reserva.id, MONTO_PRUEBA]);
        reserva.sena_requerida = MONTO_PRUEBA;
        await reservaModelo.registrarHistorial(reserva.id, null, 'aviso',
          `RESERVA DE PRUEBA: seña de ${formatoPesos(MONTO_PRUEBA)} para probar Mercado Pago. Cancelarla después de la prueba.`, bd);
      }
      // ===== FIN MODO PRUEBA =====

      const monto = Number(reserva.sena_requerida);
      let link;

      try {
        // Si Mercado Pago no responde, se deshace todo: el horario no queda tomado sin link
        link = await crearLinkDePago({
          reservaId: reserva.id,
          monto,
          vence: venceDeLaSena(reserva),
          soloPagoInmediato: true,
          concepto: `${esPrueba ? '[PRUEBA] ' : ''}Seña reserva N.º ${reserva.id} · Diverty Park · ${reserva.fecha}` // MODO PRUEBA: quitar el prefijo
        });
      } catch (error) {
        console.error('No se pudo crear el link de pago online:', error.message);
        throw new ErrorNegocio(502, 'No pudimos conectar con Mercado Pago. Probá de nuevo en unos minutos o escribinos por WhatsApp.');
      }

      await reservaModelo.registrarHistorial(
        reserva.id, null, 'link_mercadopago',
        `Link de Mercado Pago generado desde la página web por ${formatoPesos(monto)} (seña).`, bd
      );

      return { reserva, link, nueva };
    });

    // Recordatorio por correo con el mismo link (y copia al salón: así se entera de la reserva web)
    if (nueva) {
      await recordarPorCorreo(reserva, null, link.url);
    }

    respuesta.status(201).json({
      url: link.url,
      reserva_id: reserva.id,
      sena_requerida: Number(reserva.sena_requerida),
      vence_en: venceDeLaSena(reserva).toISOString()
    });
  }),

  // GET /api/v1/solicitudes
  listar: manejar(async (peticion, respuesta) => {
    const estado = [
      'pendiente',
      'convertida',
      'descartada'
    ].includes(peticion.query.estado)
      ? peticion.query.estado
      : (peticion.query.estado === 'todas' ? null : 'pendiente');

    const lista = await solicitudModelo.listar(estado);

    respuesta.json(
      await Promise.all(lista.map(conDisponibilidad))
    );
  }),

  // GET /api/v1/solicitudes/cantidad
  cantidad: manejar(async (peticion, respuesta) => {
    respuesta.json({
      pendientes: await solicitudModelo.contarPendientes()
    });
  }),

  // GET /api/v1/solicitudes/:id
  obtener: manejar(async (peticion, respuesta) => {
    const solicitud = await solicitudModelo.obtenerPorId(
      entero(peticion.params.id)
    );

    if (!solicitud) {
      throw new ErrorNegocio(404, 'La solicitud no existe.');
    }

    respuesta.json(await conDisponibilidad(solicitud));
  }),

  // Convierte una solicitud web en una reserva real.
  convertir: manejar(async (peticion, respuesta) => {
    const solicitudId = entero(peticion.params.id);
    const usuarioId = peticion.usuario.id;

    const reservaId = await enTransaccion(async bd => {
      const solicitud = await solicitudModelo.obtenerPorId(
        solicitudId, bd
      );

      if (!solicitud) {
        throw new ErrorNegocio(404, 'La solicitud no existe.');
      }

      if (solicitud.estado !== 'pendiente') {
        throw new ErrorNegocio(409, 'La solicitud ya fue atendida.');
      }

      if (solicitud.fecha < hoy()) {
        throw new ErrorNegocio(400, 'La fecha solicitada ya pasó.');
      }

      return (await crearReservaDesdeSolicitud(solicitud, usuarioId, bd)).id;
    });

    const correo = await recordarPorCorreo(
      await reservaModelo.obtenerPorId(reservaId),
      usuarioId
    );

    respuesta.status(201).json({
      mensaje: 'Solicitud convertida en reserva correctamente.',
      reserva_id: reservaId,
      correo
    });
  }),

  // POST /api/v1/solicitudes/:id/descartar
  descartar: manejar(async (peticion, respuesta) => {
    const motivo = texto(peticion.body.motivo, 300);

    if (!motivo) {
      throw new ErrorNegocio(
        400,
        'Indicá el motivo del descarte.'
      );
    }

    const ok = await solicitudModelo.descartar(
      entero(peticion.params.id),
      motivo,
      peticion.usuario.id
    );

    if (!ok) {
      throw new ErrorNegocio(
        409,
        'La solicitud ya fue atendida o no existe.'
      );
    }

    respuesta.json({
      mensaje: 'Solicitud descartada.'
    });
  })
};

export default solicitudControlador;
