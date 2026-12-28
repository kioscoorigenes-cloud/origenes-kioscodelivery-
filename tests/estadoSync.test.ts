import { describe, it, expect } from 'vitest';
import { estadoPaso } from '../src/services/starpos';
import {
  evaluarAlertaSync,
  textoAlertaSync,
  HORAS_ALERTA_SYNC,
  type EstadoSyncPasos,
} from '../src/utils/estadoSync';

const AHORA = new Date('2026-12-28T12:00:00.000Z');
const ms = (h: number) => AHORA.getTime() - h * 60 * 60 * 1000;
const iso = (h: number) => new Date(ms(h)).toISOString();

describe('estadoPaso', () => {
  it('en un paso OK guarda timestamp, error null y duracion', () => {
    const c = estadoPaso('Stock', { ok: true, error: null, durationMs: 88900 }, AHORA);
    expect(c).toEqual({
      lastStockOk: '2026-12-28T12:00:00.000Z',
      lastStockError: null,
      lastStockDurationMs: 88900,
    });
  });

  it('en un paso fallido NO escribe lastXOk, para no tapar la ultima corrida buena', () => {
    const c = estadoPaso('Stock', { ok: false, error: 'timeout', durationMs: 1200 }, AHORA);
    expect(c).toEqual({ lastStockError: 'timeout', lastStockDurationMs: 1200 });
    expect('lastStockOk' in c).toBe(false);
  });

  it('usa el nombre del paso en los tres campos', () => {
    expect(Object.keys(estadoPaso('Sales', { ok: true, error: null, durationMs: 1 }, AHORA)).sort())
      .toEqual(['lastSalesDurationMs', 'lastSalesError', 'lastSalesOk']);
    expect(Object.keys(estadoPaso('Prices', { ok: true, error: null, durationMs: 1 }, AHORA)).sort())
      .toEqual(['lastPricesDurationMs', 'lastPricesError', 'lastPricesOk']);
  });

  it('si fallo sin mensaje igual guarda algo legible', () => {
    const c = estadoPaso('Prices', { ok: false, error: null, durationMs: 5 }, AHORA);
    expect(c.lastPricesError).toBe('Error sin detalle');
  });

  it('redondea la duracion y nunca la deja negativa', () => {
    expect(estadoPaso('Stock', { ok: true, error: null, durationMs: 12.6 }, AHORA).lastStockDurationMs).toBe(13);
    expect(estadoPaso('Stock', { ok: true, error: null, durationMs: -5 }, AHORA).lastStockDurationMs).toBe(0);
  });
});

describe('evaluarAlertaSync', () => {
  it('no avisa si el stock se actualizo recien', () => {
    expect(evaluarAlertaSync({ lastStockOk: iso(0.5) }, AHORA.getTime())).toBeNull();
  });

  it('avisa cuando el stock lleva mas de 2h sin actualizarse', () => {
    const a = evaluarAlertaSync({ lastStockOk: iso(26) }, AHORA.getTime());
    expect(a).not.toBeNull();
    expect(Math.floor(a!.horas!)).toBe(26);
    expect(a!.pasosConError).toEqual([]);
  });

  it('el caso real: precios y ventas al dia pero el stock congelado', () => {
    const estado: EstadoSyncPasos = {
      lastSalesOk: iso(0.2),
      lastPricesOk: iso(0.2),
      lastSyncSuccess: iso(0.2),
      lastStockOk: iso(25),
      lastStockError: 'timeout al traer CurrentStock',
    };
    const a = evaluarAlertaSync(estado, AHORA.getTime())!;
    expect(a.pasosConError).toEqual(['stock']);
    expect(Math.floor(a.horas!)).toBe(25);
    expect(textoAlertaSync(a)).toContain('Falló el paso de stock');
  });

  it('antes, con el campo viejo, ese mismo caso no avisaba nada', () => {
    // lastSyncSuccess lo escribia el paso de PRECIOS: por eso el cartel nunca salio.
    const hs = (AHORA.getTime() - new Date(iso(0.2)).getTime()) / (1000 * 60 * 60);
    expect(hs < HORAS_ALERTA_SYNC).toBe(true);
  });

  it('avisa por un error de un paso aunque el stock este fresco', () => {
    const a = evaluarAlertaSync({ lastStockOk: iso(0.1), lastPricesError: 'INVALID_CREDENTIALS' }, AHORA.getTime())!;
    expect(a.pasosConError).toEqual(['precios']);
    expect(textoAlertaSync(a)).toContain('Falló el paso de precios');
  });

  it('lista los pasos fallidos en orden ventas, precios, stock', () => {
    const a = evaluarAlertaSync(
      { lastStockOk: iso(0.1), lastStockError: 'x', lastSalesError: 'y', lastPricesError: 'z' },
      AHORA.getTime()
    )!;
    expect(a.pasosConError).toEqual(['ventas', 'precios', 'stock']);
    expect(textoAlertaSync(a)).toContain('ventas y precios y stock');
  });

  it('usa lastSyncSuccess como fallback mientras no haya lastStockOk', () => {
    const a = evaluarAlertaSync({ lastSyncSuccess: iso(10) }, AHORA.getTime())!;
    expect(Math.floor(a.horas!)).toBe(10);
  });

  it('prefiere lastStockOk antes que lastSyncSuccess', () => {
    const a = evaluarAlertaSync({ lastStockOk: iso(5), lastSyncSuccess: iso(0.1) }, AHORA.getTime())!;
    expect(Math.floor(a.horas!)).toBe(5);
  });

  it('sin ningun dato no avisa', () => {
    expect(evaluarAlertaSync(null, AHORA.getTime())).toBeNull();
    expect(evaluarAlertaSync({}, AHORA.getTime())).toBeNull();
  });

  it('sin timestamps pero con error, avisa y dice que no hay registro', () => {
    const a = evaluarAlertaSync({ lastStockError: 'boom' }, AHORA.getTime())!;
    expect(a.horas).toBeNull();
    expect(textoAlertaSync(a)).toContain('Todavía no hay ninguna sincronización de stock registrada');
  });

  it('ignora valores que no son fechas o estan vacios', () => {
    expect(evaluarAlertaSync({ lastStockOk: 'cualquier cosa' }, AHORA.getTime())).toBeNull();
    expect(evaluarAlertaSync({ lastStockOk: 123 as unknown as string }, AHORA.getTime())).toBeNull();
    expect(evaluarAlertaSync({ lastStockError: '   ' }, AHORA.getTime())).toBeNull();
  });

  it('un error en null (paso que salio bien) no cuenta como falla', () => {
    expect(evaluarAlertaSync({ lastStockOk: iso(0.1), lastStockError: null }, AHORA.getTime())).toBeNull();
  });

  it('el umbral es 2 horas y dispara justo en el limite', () => {
    expect(HORAS_ALERTA_SYNC).toBe(2);
    expect(evaluarAlertaSync({ lastStockOk: iso(1.99) }, AHORA.getTime())).toBeNull();
    expect(evaluarAlertaSync({ lastStockOk: iso(2) }, AHORA.getTime())).not.toBeNull();
  });

  it('el texto siempre cierra con que revisen la PC y Tailscale', () => {
    const a = evaluarAlertaSync({ lastStockOk: iso(9) }, AHORA.getTime())!;
    expect(textoAlertaSync(a)).toContain('Tailscale');
    expect(textoAlertaSync(a)).toContain('9h');
  });
});
