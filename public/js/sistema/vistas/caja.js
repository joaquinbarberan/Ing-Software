// Módulo M4 — Caja y cobros: saldos pendientes, cobros y egresos (pagos a coordinadores y compras de insumos)
import { api, query } from '../api.js';
import { ponerMigas } from '../navegacion.js';
import {
  esc, puede, pesos, hoy, sumarDias, fechaCorta, fechaHora, etiquetaEstado, MEDIOS, TIPOS_PAGO,
  confirmar, avisar, panelError, mostrarError
} from '../util.js';
import { formularioPago } from './componentes-caja.js';
import { formularioEgreso, TIPOS_EGRESO } from './componentes-egresos.js';

export default async function vistaCaja(contenedor) {
  ponerMigas('Caja y cobros');
  const administra = puede('administracion');
  contenedor.innerHTML = `
    <h1>Caja y cobros</h1>
    <section class="tarjeta">
      <h2>Reservas con saldo pendiente</h2>
      <div id="pendientes"></div>
    </section>
    ${administra ? `
    <section class="tarjeta">
      <h2>Coordinadores a pagar</h2>
      <div id="coordinadores-a-pagar"></div>
    </section>` : ''}
    <section class="tarjeta">
      <div class="barra-herramientas">
        <h2>Movimientos de caja</h2>
        <form class="formulario-linea" id="form-periodo">
          <label class="campo"><span>Desde</span><input type="date" name="desde" value="${sumarDias(hoy(), -30)}"></label>
          <label class="campo"><span>Hasta</span><input type="date" name="hasta" value="${hoy()}"></label>
          <button class="boton boton-secundario" type="submit">Ver</button>
        </form>
      </div>
      <div id="resumen-caja"></div>
      <h3>Cobros</h3>
      <div id="movimientos"></div>
      ${administra ? `
        <div class="barra-herramientas">
          <h3>Egresos</h3>
          <div class="grupo-botones">
            <button class="boton boton-secundario boton-chico" data-egreso="coordinador">+ Pago a coordinador</button>
            <button class="boton boton-secundario boton-chico" data-egreso="insumo">+ Compra de insumos</button>
            <button class="boton boton-secundario boton-chico" data-egreso="otro">+ Otro egreso</button>
          </div>
        </div>
        <div id="egresos"></div>` : ''}
    </section>`;

  const pendientes = contenedor.querySelector('#pendientes');
  const movimientos = contenedor.querySelector('#movimientos');
  const resumen = contenedor.querySelector('#resumen-caja');
  const egresos = contenedor.querySelector('#egresos');
  const aPagar = contenedor.querySelector('#coordinadores-a-pagar');
  const formPeriodo = contenedor.querySelector('#form-periodo');

  async function cargarPendientes() {
    let filas;
    try { filas = await api.get('/caja/pendientes'); } catch (error) { return panelError(pendientes, error, cargarPendientes); }
    filas = filas.filter(f => Number(f.importe_estimado) - Number(f.pagado) > 0);
    pendientes.innerHTML = filas.length === 0 ? '<p class="nota">No hay saldos pendientes.</p>' : `
      <div class="tabla-desplazable"><table class="tabla">
        <thead><tr><th>Evento</th><th>Cliente</th><th>Estado</th><th class="numero">Importe</th><th class="numero">Pagado</th><th class="numero">Pendiente</th><th></th></tr></thead>
        <tbody>${filas.map(f => {
          const senaFalta = f.estado === 'presenada';
          return `
          <tr>
            <td><a href="#/reservas/${f.id}">${fechaCorta(f.fecha)} ${f.hora_inicio}</a><br><span class="nota">${esc(f.sala_nombre)}</span></td>
            <td>${esc(f.cliente)}</td>
            <td>${etiquetaEstado(f.estado)}</td>
            <td class="numero">${pesos(f.importe_estimado)}</td>
            <td class="numero">${pesos(f.pagado)}</td>
            <td class="numero"><strong>${pesos(Number(f.importe_estimado) - Number(f.pagado))}</strong>${senaFalta ? `<br><span class="nota">seña ${pesos(f.sena_requerida)}</span>` : ''}</td>
            <td><button class="boton boton-secundario boton-chico" data-cobrar="${f.id}">${senaFalta ? 'Registrar seña' : 'Registrar pago'}</button></td>
          </tr>`;
        }).join('')}
        </tbody>
      </table></div>
      <p class="nota">El pendiente se calcula sobre el presupuesto (que ya incluye los adicionales contratados). Los excedentes y consumos del día se suman en la liquidación final.</p>`;

    pendientes.querySelectorAll('[data-cobrar]').forEach(boton => boton.addEventListener('click', async () => {
      try {
        const reserva = await api.get(`/reservas/${boton.dataset.cobrar}`);
        formularioPago(reserva, reserva.estado === 'presenada' ? 'sena' : 'parcial', () => { cargarPendientes(); cargarMovimientos(); });
      } catch (error) { mostrarError(error); }
    }));
  }

  async function cargarCoordinadoresAPagar() {
    if (!aPagar) return;
    let filas;
    try { filas = await api.get('/caja/coordinadores-a-pagar'); } catch (error) { return panelError(aPagar, error, cargarCoordinadoresAPagar); }
    aPagar.innerHTML = filas.length === 0 ? '<p class="nota">No hay coordinadores con pagos pendientes.</p>' : `
      <div class="tabla-desplazable"><table class="tabla">
        <thead><tr><th>Evento</th><th>Coordinador</th><th class="numero">Horas</th><th class="numero">Tarifa/h</th><th class="numero">A pagar</th><th></th></tr></thead>
        <tbody>${filas.map((f, i) => `
          <tr>
            <td><a href="#/reservas/${f.reserva_id}">${fechaCorta(f.fecha)} ${f.hora_inicio}</a> ${etiquetaEstado(f.estado)}<br><span class="nota">${esc(f.sala_nombre)} · ${esc(f.cliente_apellido)}</span></td>
            <td>${esc(f.coordinador)}</td>
            <td class="numero">${Number(f.horas).toLocaleString('es-AR')}</td>
            <td class="numero">${pesos(f.tarifa_hora)}</td>
            <td class="numero"><strong>${pesos(f.monto_sugerido)}</strong></td>
            <td><button class="boton boton-secundario boton-chico" data-pagar-coordinador="${i}">Pagar</button></td>
          </tr>`).join('')}
        </tbody>
        <tfoot><tr><td colspan="4"><strong>Total a pagar</strong></td><td class="numero"><strong>${pesos(filas.reduce((s, f) => s + Number(f.monto_sugerido), 0))}</strong></td><td></td></tr></tfoot>
      </table></div>
      <p class="nota">Aparecen los coordinadores asignados a eventos en curso o realizados que todavía no cobraron.</p>`;
    aPagar.querySelectorAll('[data-pagar-coordinador]').forEach(boton => boton.addEventListener('click', () => {
      formularioEgreso('coordinador', filas[Number(boton.dataset.pagarCoordinador)], recargarCaja).catch(mostrarError);
    }));
  }

  async function cargarMovimientos() {
    const periodo = Object.fromEntries(new FormData(formPeriodo));
    let cobros;
    let salidas = [];
    try {
      [cobros, salidas] = await Promise.all([
        api.get(`/caja/movimientos${query(periodo)}`),
        administra ? api.get(`/caja/egresos${query(periodo)}`) : Promise.resolve([])
      ]);
    } catch (error) { return panelError(movimientos, error, cargarMovimientos); }

    const cobrosValidos = cobros.filter(f => !f.anulado);
    const salidasValidas = salidas.filter(f => !f.anulado);
    const totalCobrado = cobrosValidos.reduce((s, f) => s + Number(f.monto), 0);
    const totalEgresos = salidasValidas.reduce((s, f) => s + Number(f.monto), 0);
    // Saldo por medio: lo que entró menos lo que salió por ese medio
    const porMedio = Object.keys(MEDIOS).map(medio => [
      medio,
      cobrosValidos.filter(f => f.medio === medio).reduce((s, f) => s + Number(f.monto), 0)
        - salidasValidas.filter(f => f.medio === medio).reduce((s, f) => s + Number(f.monto), 0)
    ]);

    resumen.innerHTML = `
      <div class="tarjetas-resumen">
        <div class="tarjeta-dato"><span>Total cobrado</span><strong class="numero">${pesos(totalCobrado)}</strong></div>
        ${administra ? `
          <div class="tarjeta-dato"><span>Total egresos</span><strong class="numero">${pesos(totalEgresos)}</strong></div>
          <div class="tarjeta-dato destacado"><span>Resultado de caja</span><strong class="numero">${pesos(totalCobrado - totalEgresos)}</strong></div>` : ''}
        ${porMedio.map(([medio, monto]) => `<div class="tarjeta-dato"><span>${MEDIOS[medio]}${administra ? ' (neto)' : ''}</span><strong class="numero">${pesos(monto)}</strong></div>`).join('')}
      </div>`;

    movimientos.innerHTML = cobros.length === 0 ? '<p class="nota">No hay cobros en el período.</p>' : `
      <div class="tabla-desplazable"><table class="tabla">
        <thead><tr><th>Fecha</th><th>Reserva</th><th>Tipo</th><th>Medio</th><th>Comprobante</th><th class="numero">Monto</th><th>Registró</th></tr></thead>
        <tbody>${cobros.map(f => `
          <tr class="${f.anulado ? 'fila-anulada' : ''}">
            <td>${fechaCorta(f.fecha_pago)}</td>
            <td><a href="#/reservas/${f.reserva_id}">N.º ${f.reserva_id}</a> · ${esc(f.cliente)}<br><span class="nota">evento ${fechaCorta(f.fecha_evento)}</span></td>
            <td>${TIPOS_PAGO[f.tipo]}${f.anulado ? ' <span class="etiqueta estado-cancelada">Anulado</span>' : ''}</td>
            <td>${MEDIOS[f.medio]}</td>
            <td>${esc(f.comprobante || '—')}${f.pdf_nombre ? ` <a href="/api/v1/pagos/${f.id}/comprobante-pdf" target="_blank" rel="noopener">Ver PDF</a>` : ''}</td>
            <td class="numero">${pesos(f.monto)}</td>
            <td>${esc(f.registrado_por_usuario || '')}<br><span class="nota">${fechaHora(f.registrado_en)}</span></td>
          </tr>`).join('')}
        </tbody>
      </table></div>`;

    if (!egresos) return;
    egresos.innerHTML = salidas.length === 0 ? '<p class="nota">No hay egresos en el período.</p>' : `
      <div class="tabla-desplazable"><table class="tabla">
        <thead><tr><th>Fecha</th><th>Tipo</th><th>Concepto</th><th>Medio</th><th>Comprobante</th><th class="numero">Monto</th><th>Registró</th><th></th></tr></thead>
        <tbody>${salidas.map(f => `
          <tr class="${f.anulado ? 'fila-anulada' : ''}">
            <td>${fechaCorta(f.fecha)}</td>
            <td>${TIPOS_EGRESO[f.tipo]}${f.anulado ? ' <span class="etiqueta estado-cancelada">Anulado</span>' : ''}</td>
            <td>${esc(f.descripcion)}${f.reserva_id ? `<br><a class="nota" href="#/reservas/${f.reserva_id}">Reserva N.º ${f.reserva_id}</a>` : ''}
              ${f.anulado ? `<br><span class="nota">Anulado por ${esc(f.anulado_por_usuario || '')}: ${esc(f.motivo_anulacion)}</span>` : ''}</td>
            <td>${MEDIOS[f.medio]}</td>
            <td>${esc(f.comprobante || '—')}</td>
            <td class="numero">${pesos(f.monto)}</td>
            <td>${esc(f.registrado_por_usuario || '')}<br><span class="nota">${fechaHora(f.registrado_en)}</span></td>
            <td>${f.anulado ? '' : `<button class="boton-texto" data-anular-egreso="${f.id}">Anular</button>`}</td>
          </tr>`).join('')}
        </tbody>
        <tfoot><tr><td colspan="5"><strong>Total egresos</strong></td><td class="numero"><strong>${pesos(totalEgresos)}</strong></td><td colspan="2"></td></tr></tfoot>
      </table></div>`;

    egresos.querySelectorAll('[data-anular-egreso]').forEach(boton => boton.addEventListener('click', async () => {
      const motivo = await confirmar({ titulo: 'Anular egreso', mensaje: 'El egreso queda registrado como anulado, con tu usuario y el motivo.', textoBoton: 'Anular', peligro: true, pedirMotivo: true });
      if (!motivo) return;
      try {
        const resultado = await api.post(`/egresos/${boton.dataset.anularEgreso}/anular`, { motivo });
        avisar(resultado.mensaje);
        recargarCaja();
      } catch (error) { mostrarError(error); }
    }));
  }

  function recargarCaja() {
    cargarMovimientos();
    cargarCoordinadoresAPagar();
  }

  contenedor.querySelectorAll('[data-egreso]').forEach(boton => boton.addEventListener('click', () => {
    formularioEgreso(boton.dataset.egreso, {}, recargarCaja).catch(mostrarError);
  }));
  formPeriodo.addEventListener('submit', (e) => { e.preventDefault(); cargarMovimientos(); });
  await Promise.all([cargarPendientes(), cargarMovimientos(), cargarCoordinadoresAPagar()]);
}
