// Pruebas de las reglas de cálculo (no necesitan base de datos).
// Se corren con: npm run test:unidad
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  redondear, formatoPesos, precioPara, senaPara, calcularLiquidacion, horarioLibreMasCercano, horariosLibres
} from '../src/utilidades/calculos.mjs';
import { entero, importe, telefonoValido, REGEX_NOMBRE } from '../src/utilidades/errores.mjs';

const paquete = { precio_base: 300000, personas_incluidas: 30, tarifa_excedente: 5500 };

test('RN05: el importe es el precio base más el excedente por persona', () => {
  assert.equal(precioPara(paquete, 25), 300000);
  assert.equal(precioPara(paquete, 30), 300000);
  assert.equal(precioPara(paquete, 34), 300000 + 4 * 5500);
});

test('RN04: la seña es el 30 % del importe, con centavos', () => {
  assert.equal(senaPara(322000), 96600);
  assert.equal(senaPara(100000.55), 30000.17);
});

test('redondeo a centavos y formato en pesos con dos decimales', () => {
  assert.equal(redondear(0.1 + 0.2), 0.3);
  assert.equal(redondear(10.005), 10.01);
  const texto = formatoPesos(1234567.5).replace(/\s/g, ' ');
  assert.equal(texto, '$ 1.234.567,50');
  assert.equal(formatoPesos(null).replace(/\s/g, ' '), '$ 0,00');
});

test('RF09: liquidación = presupuesto + excedente + adicionales − pagos', () => {
  const reserva = { importe_estimado: 300000, personas_contratadas: 30, tarifa_excedente: 5500 };
  const liquidacion = calcularLiquidacion({
    reserva, evento: { ninos_reales: 28, adultos_reales: 6 }, totalAdicionales: 12000, totalPagado: 90000
  });
  assert.equal(liquidacion.excedente_personas, 4);
  assert.equal(liquidacion.monto_excedente, 22000);
  assert.equal(liquidacion.total, 334000);
  assert.equal(liquidacion.saldo, 244000);
});

test('RN07: sin conteo de asistentes no hay excedente', () => {
  const reserva = { importe_estimado: 300000, personas_contratadas: 30, tarifa_excedente: 5500 };
  const liquidacion = calcularLiquidacion({ reserva, evento: null, totalAdicionales: 0, totalPagado: 0 });
  assert.equal(liquidacion.excedente_personas, 0);
  assert.equal(liquidacion.saldo, 300000);
});

test('RN01: los horarios libres no se pisan con las reservas vigentes', () => {
  const ocupadas = [{ hora_inicio: '11:00', hora_fin: '15:00' }];
  const libres = horariosLibres(ocupadas, 240);
  assert.ok(libres.length > 0);
  for (const { hora_inicio: inicio, hora_fin: fin } of libres) {
    assert.ok(fin <= '11:00' || inicio >= '15:00', `${inicio}-${fin} se superpone con 11:00-15:00`);
    assert.ok(inicio >= '09:00' && fin <= '23:00', `${inicio}-${fin} sale del horario de atención`);
  }
  // Justo al terminar otro evento también se ofrece
  assert.ok(libres.some(l => l.hora_inicio === '15:00'));
});

test('CU-01 A2: sugiere el horario libre más cercano', () => {
  const ocupadas = [{ hora_inicio: '14:00', hora_fin: '18:00' }];
  assert.deepEqual(horarioLibreMasCercano(ocupadas, '15:00', '19:00'), { hora_inicio: '18:00', hora_fin: '22:00' });
  const todoOcupado = [{ hora_inicio: '09:00', hora_fin: '23:00' }];
  assert.equal(horarioLibreMasCercano(todoOcupado, '15:00', '19:00'), null);
});

test('validaciones de datos: enteros, importes, teléfonos y nombres', () => {
  assert.equal(entero('12'), 12);
  assert.ok(Number.isNaN(entero('1.5')));
  assert.equal(importe('1500.456'), 1500.46);
  assert.ok(Number.isNaN(importe('abc')));
  assert.equal(telefonoValido('351 555-1234'), true);
  assert.equal(telefonoValido('35a5551234'), false);
  assert.equal(REGEX_NOMBRE.test('María José'), true);
  assert.equal(REGEX_NOMBRE.test('Juan2'), false);
});
