import conexion from '../conexion.bd.mjs';

// Modelo de Usuarios: contiene las consultas SQL para la tabla "usuarios"
// Nunca devolvemos el hash de la contraseña salvo en buscarPorNombre, que lo necesita el login.
const COLUMNAS_PUBLICAS = 'id, nombre_usuario, nombre, perfil, activo, creado_en';

const usuarioModelo = {

  // Busca un usuario por su nombre de usuario (para el login)
  // minutos_bloqueo: cuántos minutos le quedan de bloqueo por intentos fallidos (0 si no está bloqueado)
  async buscarPorNombre(nombreUsuario) {
    const consulta = `
      SELECT *,
             CASE WHEN bloqueado_hasta > NOW()
                  THEN CEIL(EXTRACT(EPOCH FROM (bloqueado_hasta - NOW())) / 60)::int
                  ELSE 0 END AS minutos_bloqueo
      FROM usuarios WHERE nombre_usuario = $1`;
    const resultado = await conexion.query(consulta, [nombreUsuario]);
    return resultado.rows[0]; // Devuelve el primer resultado o undefined
  },

  async obtenerPorId(id) {
    const resultado = await conexion.query(`SELECT ${COLUMNAS_PUBLICAS} FROM usuarios WHERE id = $1`, [id]);
    return resultado.rows[0];
  },

  async listar() {
    const resultado = await conexion.query(`SELECT ${COLUMNAS_PUBLICAS} FROM usuarios ORDER BY perfil, nombre_usuario`);
    return resultado.rows;
  },

  // Crea un nuevo usuario en la base de datos
  async crear(datos) {
    const consulta = `
      INSERT INTO usuarios (nombre_usuario, contrasena_hash, nombre, perfil, activo)
      VALUES ($1, $2, $3, $4, TRUE)
      RETURNING ${COLUMNAS_PUBLICAS}
    `;
    const resultado = await conexion.query(consulta, [datos.nombre_usuario, datos.contrasena_hash, datos.nombre, datos.perfil]);
    return resultado.rows[0];
  },

  async actualizar(id, datos) {
    const resultado = await conexion.query(`
      UPDATE usuarios SET nombre = $1, perfil = $2, activo = $3 WHERE id = $4
      RETURNING ${COLUMNAS_PUBLICAS}
    `, [datos.nombre, datos.perfil, datos.activo, id]);
    return resultado.rows[0];
  },

  async cambiarContrasena(id, contrasenaHash) {
    await conexion.query('UPDATE usuarios SET contrasena_hash = $1 WHERE id = $2', [contrasenaHash, id]);
  },

  // Datos que revisa el middleware en cada pedido: si el usuario sigue activo y su sesión sigue vigente
  async datosSesion(id) {
    const resultado = await conexion.query(
      'SELECT id, nombre_usuario, nombre, perfil, activo, version_sesion FROM usuarios WHERE id = $1', [id]);
    return resultado.rows[0];
  },

  // Suma un intento fallido. Al llegar al máximo, bloquea el usuario unos minutos y reinicia la cuenta.
  // Devuelve los minutos de bloqueo (0 si todavía no se bloqueó).
  async registrarIntentoFallido(id, maximo, minutos) {
    const resultado = await conexion.query(`
      UPDATE usuarios SET
        bloqueado_hasta = CASE WHEN intentos_fallidos + 1 >= $2 THEN NOW() + make_interval(mins => $3) ELSE bloqueado_hasta END,
        intentos_fallidos = CASE WHEN intentos_fallidos + 1 >= $2 THEN 0 ELSE intentos_fallidos + 1 END
      WHERE id = $1
      RETURNING CASE WHEN bloqueado_hasta > NOW() THEN $3 ELSE 0 END AS minutos_bloqueo
    `, [id, maximo, minutos]);
    return resultado.rows[0]?.minutos_bloqueo || 0;
  },

  async limpiarIntentos(id) {
    await conexion.query('UPDATE usuarios SET intentos_fallidos = 0, bloqueado_hasta = NULL WHERE id = $1', [id]);
  },

  // Invalida todas las sesiones abiertas del usuario. Devuelve la nueva versión.
  async cerrarSesiones(id) {
    const resultado = await conexion.query(
      'UPDATE usuarios SET version_sesion = version_sesion + 1 WHERE id = $1 RETURNING version_sesion', [id]);
    return resultado.rows[0]?.version_sesion;
  },

  async contarGerentesActivos() {
    const resultado = await conexion.query("SELECT COUNT(*)::int AS cantidad FROM usuarios WHERE perfil = 'gerencia' AND activo");
    return resultado.rows[0].cantidad;
  }

};

export default usuarioModelo;
