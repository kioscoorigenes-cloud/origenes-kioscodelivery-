import { describe, it, expect } from 'vitest';
import { evaluarDiferenciaPrecio, UMBRAL_DIFERENCIA_PRECIO } from '../src/utils/precioStarPOS';

describe('evaluarDiferenciaPrecio', () => {
  it('no avisa cuando los precios son iguales', () => {
    expect(evaluarDiferenciaPrecio(1000, 1000)).toEqual({ difiere: false, pct: 0 });
  });

  it('avisa cuando StarPOS está más de 30% por debajo', () => {
    const r = evaluarDiferenciaPrecio(1000, 600);
    expect(r.difiere).toBe(true);
    expect(r.pct).toBeCloseTo(0.4);
  });

  it('avisa también cuando StarPOS está más de 30% por encima', () => {
    const r = evaluarDiferenciaPrecio(1000, 2000);
    expect(r.difiere).toBe(true);
    expect(r.pct).toBeCloseTo(1);
  });

  it('30% exacto no dispara el aviso: el umbral es estrictamente mayor', () => {
    expect(evaluarDiferenciaPrecio(1000, 700).difiere).toBe(false);
    expect(evaluarDiferenciaPrecio(1000, 1300).difiere).toBe(false);
  });

  it('justo por encima del umbral sí avisa', () => {
    expect(evaluarDiferenciaPrecio(1000, 699).difiere).toBe(true);
  });

  it('sin precio de alguno de los dos lados no inventa una alarma', () => {
    expect(evaluarDiferenciaPrecio(null, 1000)).toEqual({ difiere: false, pct: null });
    expect(evaluarDiferenciaPrecio(1000, null)).toEqual({ difiere: false, pct: null });
    expect(evaluarDiferenciaPrecio(undefined, undefined)).toEqual({ difiere: false, pct: null });
  });

  it('un precio en 0 o negativo se trata como ausente, no como diferencia infinita', () => {
    expect(evaluarDiferenciaPrecio(0, 1000)).toEqual({ difiere: false, pct: null });
    expect(evaluarDiferenciaPrecio(1000, 0)).toEqual({ difiere: false, pct: null });
    expect(evaluarDiferenciaPrecio(-5, 1000).difiere).toBe(false);
  });

  it('el umbral es 30%', () => {
    expect(UMBRAL_DIFERENCIA_PRECIO).toBe(0.30);
  });
});
