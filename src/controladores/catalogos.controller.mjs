import { enTransaccion } from '../conexion.bd.mjs';
import catalogoModelo from '../modelos/catalogos.model.mjs';
import { ErrorNegocio, manejar, entero, importe, REGEX_NOMBRE, telefonoValido } from '../utilidades/errores.mjs';

// Controlador de los catálogos que configura Administración:
// paquetes, servicios adicionales, insumos y coordinadores.

function texto(valor, campo) {
  const limpio = (valor || '').trim();
  if (!limpio) throw new ErrorNegocio(400, `El campo ${campo} es obligatorio.`);
  return limpio;
}

function montoValido(valor, campo) {
  const monto = importe(valor);
  if (!(monto >= 0)) throw new ErrorNegocio(400, `Ingresá un valor válido para ${campo}.`);
  return monto;
}

function activo(valor) {
  return valor === undefined ? true : valor === true || valor === 'true';
}

// Cómo se cobra un adicional: por cantidad (con un mínimo) o un precio fijo por evento,
// con cuántas horas de anticipación hay que encargarlo y si se puede quitar una vez contratado.
function reglasAdicional(cuerpo) {
  const modalidad = cuerpo.modalidad_cobro === 'por_evento' ? 'por_evento' : 'cantidad';
  const vacio = (valor) => valor === undefined || valor === null || valor === '';
  const minimo = modalidad === 'por_evento' ? 1 : (vacio(cuerpo.cantidad_minima) ? 1 : Number(cuerpo.cantidad_minima));
  if (!Number.isInteger(minimo) || minimo < 1 || minimo > 1000) {
    throw new ErrorNegocio(400, 'La cantidad mínima tiene que ser un número entero entre 1 y 1000.');
  }
  const anticipacion = vacio(cuerpo.anticipacion_horas) ? 72 : Number(cuerpo.anticipacion_horas);
  if (!Number.isInteger(anticipacion) || anticipacion < 0 || anticipacion > 720) {
    throw new ErrorNegocio(400, 'La anticipación tiene que ser un número entero de horas entre 0 y 720.');
  }
  return { modalidad_cobro: modalidad, cantidad_minima: minimo, anticipacion_horas: anticipacion, anulable: cuerpo.anulable === true || cuerpo.anulable === 'true' };
}

const catalogoControlador = {

  // --- PAQUETES ---
  // GET /api/v1/catalogos/paquetes?activos=true
  listarPaquetes: manejar(async (peticion, respuesta) => {
    respuesta.json(await catalogoModelo.listarPaquetes({ soloActivos: peticion.query.activos === 'true' }));
  }),

  // POST /api/v1/catalogos/paquetes  |  PUT /api/v1/catalogos/paquetes/:id
  guardarPaquete: manejar(async (peticion, respuesta) => {
    const id = peticion.params.id ? entero(peticion.params.id) : null;
    const cuerpo = peticion.body;
    const datos = {
      nombre: texto(cuerpo.nombre, 'nombre'),
      descripcion: (cuerpo.descripcion || '').trim(),
      precio_base: montoValido(cuerpo.precio_base, 'el precio base'),
      personas_incluidas: entero(cuerpo.personas_incluidas),
      duracion_horas: entero(cuerpo.duracion_horas),
      tarifa_excedente: montoValido(cuerpo.tarifa_excedente, 'la tarifa por excedente'),
      es_personalizado: cuerpo.es_personalizado === true || cuerpo.es_personalizado === 'true',
      activo: activo(cuerpo.activo)
    };
    if (!(datos.personas_incluidas >= 0)) throw new ErrorNegocio(400, 'Ingresá las personas incluidas.');
    if (!(datos.duracion_horas > 0)) throw new ErrorNegocio(400, 'Ingresá la duración en horas.');

    const insumos = Array.isArray(cuerpo.insumos) ? cuerpo.insumos
      .map(item => ({ insumo_id: entero(item.insumo_id), cantidad_por_persona: Number(item.cantidad_por_persona) }))
      .filter(item => item.insumo_id > 0 && item.cantidad_por_persona > 0) : null;

    const paquete = await enTransaccion(async (bd) => {
      const guardado = await catalogoModelo.guardarPaquete(id, datos, bd);
      if (!guardado) throw new ErrorNegocio(404, 'El paquete no existe.');
      if (insumos) await catalogoModelo.guardarInsumosDePaquete(guardado.id, insumos, bd);
      return guardado;
    });
    respuesta.status(id ? 200 : 201).json(paquete);
  }),

  // --- SERVICIOS ADICIONALES ---
  listarAdicionales: manejar(async (peticion, respuesta) => {
    respuesta.json(await catalogoModelo.listarAdicionales({ soloActivos: peticion.query.activos === 'true' }));
  }),

  guardarAdicional: manejar(async (peticion, respuesta) => {
    const id = peticion.params.id ? entero(peticion.params.id) : null;
    const adicional = await catalogoModelo.guardarAdicional(id, {
      nombre: texto(peticion.body.nombre, 'nombre'),
      precio: montoValido(peticion.body.precio, 'el precio'),
      unidad: (peticion.body.unidad || 'unidad').trim(),
      activo: activo(peticion.body.activo),
      ...reglasAdicional(peticion.body)
    });
    if (!adicional) throw new ErrorNegocio(404, 'El adicional no existe.');
    respuesta.status(id ? 200 : 201).json(adicional);
  }),

  // --- INSUMOS ---
  listarInsumos: manejar(async (peticion, respuesta) => {
    respuesta.json(await catalogoModelo.listarInsumos({ soloActivos: peticion.query.activos === 'true' }));
  }),

  guardarInsumo: manejar(async (peticion, respuesta) => {
    const id = peticion.params.id ? entero(peticion.params.id) : null;
    const insumo = await catalogoModelo.guardarInsumo(id, {
      nombre: texto(peticion.body.nombre, 'nombre'),
      unidad: (peticion.body.unidad || 'unidad').trim(),
      costo_unitario: montoValido(peticion.body.costo_unitario, 'el costo unitario'),
      activo: activo(peticion.body.activo)
    });
    if (!insumo) throw new ErrorNegocio(404, 'El insumo no existe.');
    respuesta.status(id ? 200 : 201).json(insumo);
  }),

  // --- COORDINADORES ---
  listarCoordinadores: manejar(async (peticion, respuesta) => {
    respuesta.json(await catalogoModelo.listarCoordinadores({ soloActivos: peticion.query.activos === 'true' }));
  }),

  guardarCoordinador: manejar(async (peticion, respuesta) => {
    const id = peticion.params.id ? entero(peticion.params.id) : null;
    const nombre = texto(peticion.body.nombre, 'nombre');
    if (!REGEX_NOMBRE.test(nombre)) throw new ErrorNegocio(400, 'El nombre del coordinador sólo puede tener letras, sin números ni símbolos.');
    if (peticion.body.telefono && !telefonoValido(peticion.body.telefono)) {
      throw new ErrorNegocio(400, 'El teléfono sólo puede tener números (al menos 8), espacios, guiones o un + al principio.');
    }
    const coordinador = await catalogoModelo.guardarCoordinador(id, {
      nombre,
      telefono: (peticion.body.telefono || '').trim(),
      tarifa_hora: montoValido(peticion.body.tarifa_hora, 'la tarifa por hora'),
      activo: activo(peticion.body.activo)
    });
    if (!coordinador) throw new ErrorNegocio(404, 'El coordinador no existe.');
    respuesta.status(id ? 200 : 201).json(coordinador);
  })
};

export default catalogoControlador;
