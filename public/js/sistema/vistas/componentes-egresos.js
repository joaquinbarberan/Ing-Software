// Egresos de caja (M4): pagos a coordinadores y compras de insumos o de adicionales a proveedores.
import { api } from '../api.js';
import { esc, pesos, hoy, MEDIOS, abrirModal, avisar, conBoton } from '../util.js';

export const TIPOS_EGRESO = { coordinador: 'Pago a coordinador', insumo: 'Compra de insumos', otro: 'Otro egreso' };

// Catálogos que usan los formularios (se piden una sola vez por pantalla)
let catalogos = null;
export async function cargarCatalogosEgresos() {
  if (!catalogos) {
    const [coordinadores, insumos, adicionales] = await Promise.all([
      api.get('/catalogos/coordinadores?activos=true'),
      api.get('/catalogos/insumos?activos=true'),
      api.get('/catalogos/adicionales?activos=true')
    ]);
    catalogos = { coordinadores, insumos, adicionales };
  }
  return catalogos;
}

const campoMedio = () => `
  <label class="campo"><span>Medio de pago</span>
    <select name="medio">${Object.entries(MEDIOS).map(([valor, texto]) => `<option value="${valor}">${texto}</option>`).join('')}</select>
  </label>`;

// tipo: coordinador | insumo | otro. sugerido: datos para precargar (por ejemplo, un coordinador pendiente de pago)
export async function formularioEgreso(tipo, sugerido = {}, alTerminar = () => {}) {
  const { coordinadores, insumos, adicionales } = await cargarCatalogosEgresos();

  let campos = '';
  if (tipo === 'coordinador') {
    campos = `
      <div class="columnas-2 compacta">
        <label class="campo"><span>Coordinador</span>
          <select name="coordinador_id">${coordinadores.map(c => `<option value="${c.id}" data-tarifa="${c.tarifa_hora}" ${c.id === sugerido.coordinador_id ? 'selected' : ''}>${esc(c.nombre)} — ${pesos(c.tarifa_hora)}/h</option>`).join('')}</select>
        </label>
        <label class="campo"><span>N.º de reserva <em>(opcional)</em></span><input type="number" name="reserva_id" min="1" step="1" value="${sugerido.reserva_id || ''}"></label>
        <label class="campo"><span>Horas trabajadas</span><input type="number" name="horas" min="0.5" max="24" step="0.5" value="${sugerido.horas ? Number(sugerido.horas) : ''}"></label>
        <label class="campo"><span>Monto</span><input type="number" class="importe" name="monto" min="0.01" step="0.01" value="${sugerido.monto_sugerido != null ? Number(sugerido.monto_sugerido).toFixed(2) : ''}" required></label>
      </div>
      <p class="nota">El monto se calcula con las horas × la tarifa del coordinador. Se puede corregir a mano.</p>`;
  } else if (tipo === 'insumo') {
    campos = `
      <label class="campo"><span>Qué se compró</span>
        <select name="item">
          <optgroup label="Insumos">${insumos.map(i => `<option value="insumo:${i.id}" data-costo="${i.costo_unitario}">${esc(i.nombre)} (${esc(i.unidad)})</option>`).join('')}</optgroup>
          <optgroup label="Adicionales encargados a un proveedor">${adicionales.map(a => `<option value="adicional:${a.id}">${esc(a.nombre)}</option>`).join('')}</optgroup>
          <option value="">Otra cosa (escribir)</option>
        </select>
      </label>
      <div class="columnas-2 compacta">
        <label class="campo"><span>Cantidad <em>(opcional)</em></span><input type="number" name="cantidad" min="0.01" step="0.01"></label>
        <label class="campo"><span>Monto total</span><input type="number" class="importe" name="monto" min="0.01" step="0.01" required></label>
        <label class="campo"><span>N.º de reserva <em>(opcional)</em></span><input type="number" name="reserva_id" min="1" step="1" value="${sugerido.reserva_id || ''}"></label>
      </div>
      <label class="campo" id="campo-descripcion" hidden><span>Descripción</span><input name="descripcion" maxlength="200"></label>
      <p class="nota">Si indicás la reserva y el insumo está en su pedido, queda marcado como recibido con este costo.</p>`;
  } else {
    campos = `
      <div class="columnas-2 compacta">
        <label class="campo"><span>Concepto</span><input name="descripcion" maxlength="200" required></label>
        <label class="campo"><span>Monto</span><input type="number" class="importe" name="monto" min="0.01" step="0.01" required></label>
      </div>`;
  }

  const { cuerpo, cerrar } = abrirModal({
    titulo: TIPOS_EGRESO[tipo],
    contenido: `
      <form class="formulario" novalidate>
        ${campos}
        <div class="columnas-2 compacta">
          ${campoMedio()}
          <label class="campo"><span>Fecha</span><input type="date" name="fecha" value="${hoy()}" max="${hoy()}"></label>
        </div>
        <label class="campo"><span>Comprobante / N.º de operación <em>(opcional)</em></span><input name="comprobante" maxlength="200"></label>
        <div class="caja-mensaje caja-error" hidden></div>
        <div class="acciones">
          <button type="button" class="boton boton-secundario" data-cerrar>Cancelar</button>
          <button type="submit" class="boton boton-primario">Registrar egreso</button>
        </div>
      </form>`
  });
  const formulario = cuerpo.querySelector('form');
  cuerpo.querySelector('[data-cerrar]').addEventListener('click', cerrar);

  if (tipo === 'coordinador') {
    // Al cambiar el coordinador o las horas se recalcula el monto sugerido
    const recalcular = () => {
      const tarifa = Number(formulario.coordinador_id.selectedOptions[0]?.dataset.tarifa || 0);
      const horas = Number(formulario.horas.value || 0);
      if (tarifa && horas) formulario.monto.value = (Math.round(tarifa * horas * 100) / 100).toFixed(2);
    };
    formulario.coordinador_id.addEventListener('change', recalcular);
    formulario.horas.addEventListener('input', recalcular);
  }
  if (tipo === 'insumo') {
    const campoDescripcion = cuerpo.querySelector('#campo-descripcion');
    const recalcular = () => {
      const opcion = formulario.item.selectedOptions[0];
      campoDescripcion.hidden = formulario.item.value !== '';
      const costo = Number(opcion?.dataset.costo || 0);
      const cantidad = Number(formulario.cantidad.value || 0);
      if (costo && cantidad) formulario.monto.value = (Math.round(costo * cantidad * 100) / 100).toFixed(2);
    };
    formulario.item.addEventListener('change', recalcular);
    formulario.cantidad.addEventListener('input', recalcular);
    recalcular();
  }

  formulario.addEventListener('submit', async (evento) => {
    evento.preventDefault();
    const error = cuerpo.querySelector('.caja-error');
    error.hidden = true;
    const datos = { ...Object.fromEntries(new FormData(formulario)), tipo };
    if (tipo === 'insumo') {
      const [clase, id] = (datos.item || '').split(':');
      if (clase === 'insumo') datos.insumo_id = id;
      if (clase === 'adicional') datos.adicional_id = id;
      delete datos.item;
    }
    try {
      const resultado = await conBoton(formulario.querySelector('[type=submit]'), () => api.post('/caja/egresos', datos));
      cerrar();
      avisar(resultado.mensaje);
      alTerminar(resultado);
    } catch (e) {
      error.textContent = e.message;
      error.hidden = false;
    }
  });
}
