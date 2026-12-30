import { describe, it, expect } from 'vitest';
import {
  esPagoEfectivo,
  formaPagoDe,
  etiquetaGuardada,
  textoPagoAdmin,
  PAGO_EFECTIVO,
  PAGO_POSNET,
} from '../src/utils/pago';

const txt = (s: string) => s.replace(/\u00a0/g, ' ');

describe('esPagoEfectivo', () => {
  it('reconoce las etiquetas nuevas', () => {
    expect(esPagoEfectivo(PAGO_EFECTIVO)).toBe(true);
    expect(esPagoEfectivo(PAGO_POSNET)).toBe(false);
  });

  it('reconoce las etiquetas de los pedidos viejos', () => {
    expect(esPagoEfectivo('Efectivo (Abonás al recibir)')).toBe(true);
    expect(esPagoEfectivo('Tarjeta (posnet al recibir)')).toBe(false);
    expect(esPagoEfectivo('QR')).toBe(false);
  });

  it('un pedido sin forma de pago se asume en efectivo', () => {
    // Los primeros pedidos se cargaron cuando efectivo era el unico metodo.
    expect(esPagoEfectivo(undefined)).toBe(true);
    expect(esPagoEfectivo(null)).toBe(true);
    expect(esPagoEfectivo('   ')).toBe(true);
  });
});

describe('formaPagoDe y etiquetaGuardada', () => {
  it('van y vuelven sin perder nada', () => {
    expect(formaPagoDe(PAGO_EFECTIVO)).toBe('efectivo');
    expect(formaPagoDe(PAGO_POSNET)).toBe('tarjeta_posnet');
    expect(etiquetaGuardada('efectivo')).toBe(PAGO_EFECTIVO);
    expect(etiquetaGuardada('tarjeta_posnet')).toBe(PAGO_POSNET);
    expect(etiquetaGuardada(formaPagoDe('Tarjeta (posnet al recibir)'))).toBe(PAGO_POSNET);
  });
});

describe('textoPagoAdmin', () => {
  it('efectivo con vuelto', () => {
    expect(txt(textoPagoAdmin(PAGO_EFECTIVO, 5300, 10000)))
      .toBe('💵 Efectivo — abona con $ 10.000, vuelto $ 4.700');
  });

  it('efectivo justo', () => {
    expect(txt(textoPagoAdmin(PAGO_EFECTIVO, 5300, 5300)))
      .toBe('💵 Efectivo — abona con $ 5.300, pago justo');
  });

  it('efectivo sin aviso de con cuánto abona', () => {
    expect(textoPagoAdmin(PAGO_EFECTIVO, 5300, undefined))
      .toBe('💵 Efectivo — no avisó con cuánto abona');
    expect(textoPagoAdmin(PAGO_EFECTIVO, 5300, 0))
      .toBe('💵 Efectivo — no avisó con cuánto abona');
  });

  it('si el pedido se editó y ahora no alcanza, lo dice', () => {
    // Pasa cuando el admin agrega un producto despues de que el cliente avisó.
    expect(txt(textoPagoAdmin(PAGO_EFECTIVO, 12000, 10000)))
      .toBe('💵 Efectivo — abona con $ 10.000 (falta $ 2.000)');
  });

  it('posnet no habla de vuelto', () => {
    expect(textoPagoAdmin(PAGO_POSNET, 5300, 10000)).toBe('💳 Llevar posnet');
    expect(textoPagoAdmin('Tarjeta (posnet al recibir)', 5300)).toBe('💳 Llevar posnet');
  });
});
