import jwt from 'jsonwebtoken';
import usuarioModelo from '../modelos/usuarios.model.mjs';

const CLAVE_SECRETA = process.env.JWT_SECRETO;

// Middleware que verifica si el usuario tiene un token JWT válido en su cookie.
// Además del token, revisa en la base que el usuario siga activo y que su sesión siga vigente:
// si Gerencia lo desactivó o le cambió la contraseña, la sesión se corta en el acto (RNF05),
// y si le cambió el perfil, el permiso nuevo se aplica desde el pedido siguiente.
async function verificarToken(peticion, respuesta, siguiente) {
  const token = peticion.cookies.token_acceso;

  // Si no hay cookie con el token, el usuario no está autenticado
  if (!token) {
    return respuesta.status(401).json({ error: 'Acceso denegado. Debes iniciar sesión.' });
  }

  let datosDecodificados;
  try {
    // Verificamos y decodificamos el token usando la clave secreta
    datosDecodificados = jwt.verify(token, CLAVE_SECRETA);
  } catch {
    // Si el token expiró o es inválido, lo rechazamos
    return respuesta.status(401).json({ error: 'Token inválido o expirado. Volvé a iniciar sesión.' });
  }

  let usuario;
  try {
    usuario = await usuarioModelo.datosSesion(datosDecodificados.id);
  } catch (error) {
    console.error('Error al verificar la sesión:', error.message);
    return respuesta.status(500).json({ error: 'No se pudo verificar la sesión. Probá de nuevo.' });
  }

  // Los tokens anteriores a este cambio no traen versión: valen como versión 0
  const versionDelToken = datosDecodificados.v ?? 0;
  if (!usuario || !usuario.activo || versionDelToken !== usuario.version_sesion) {
    respuesta.clearCookie('token_acceso');
    return respuesta.status(401).json({ error: 'Tu sesión ya no es válida. Volvé a iniciar sesión.' });
  }

  // Guardamos los datos ACTUALES del usuario (no los del momento del login) para el controlador y los permisos
  peticion.usuario = {
    id: usuario.id,
    nombre_usuario: usuario.nombre_usuario,
    nombre: usuario.nombre,
    perfil: usuario.perfil,
    v: usuario.version_sesion
  };
  siguiente();
}

export default verificarToken;
