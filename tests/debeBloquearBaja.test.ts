import { describe, it, expect } from 'vitest';
import { debeBloquearBaja } from '../src/services/starpos';

describe('debeBloquearBaja', () => {
  it('NO bloquea una baja grande si el match es por barcode', () => {
    // El caso de LUCHETTINI: $8200 -> $3600, 56% abajo, pero es el mismo
    // artículo porque el código de barras coincide.
    expect(debeBloquearBaja('barcode', 8200, 3600)).toBe(false);
  });

  it('bloquea la misma baja si el match es por nombre', () => {
    // El caso de POETT: mismo porcentaje, pero el match se adivinó.
    expect(debeBloquearBaja('fuzzy', 4600, 2300)).toBe(true);
  });

  it('no bloquea una baja de 30% o menos por nombre', () => {
    expect(debeBloquearBaja('fuzzy', 1000, 700)).toBe(false);
  });

  it('bloquea apenas se pasa del 30% por nombre', () => {
    expect(debeBloquearBaja('fuzzy', 1000, 699)).toBe(true);
  });

  it('nunca bloquea una suba de precio', () => {
    expect(debeBloquearBaja('fuzzy', 1000, 5000)).toBe(false);
    expect(debeBloquearBaja('barcode', 1000, 5000)).toBe(false);
  });

  it('no bloquea si el precio de la app es 0 o inválido', () => {
    // Sin precio previo no hay baja que medir.
    expect(debeBloquearBaja('fuzzy', 0, 500)).toBe(false);
    expect(debeBloquearBaja('fuzzy', -100, 10)).toBe(false);
  });

  it('no bloquea cuando el admin fijó el precio a mano', () => {
    // El sync lo saltea más abajo sin escribir: flaggearlo ensucia la cola.
    expect(debeBloquearBaja('fuzzy', 8200, 3600, true)).toBe(false);
  });

  it('bloquea si manualPriceOverride es false o no está', () => {
    expect(debeBloquearBaja('fuzzy', 8200, 3600, false)).toBe(true);
    expect(debeBloquearBaja('fuzzy', 8200, 3600, undefined)).toBe(true);
  });

  it('no bloquea un precio igual', () => {
    expect(debeBloquearBaja('fuzzy', 1000, 1000)).toBe(false);
  });

  it('cubre los 6 bloqueados reales con barcode: ninguno se frena', () => {
    const conBarcode: [number, number][] = [
      [8200, 3600],  // LUCHETTINI JAMON Y QUESO
      [2300, 1240],  // PRESTO PRONTA-POLENTA X 500G.
      [4000, 2500],  // PILA ENERGIZER 2032
      [3100, 2000],  // LUCCHETTI TALLARIN
      [1200, 800],   // TITA
      [3100, 2100],  // PALITO MINI BOMBON
    ];
    for (const [app, sp] of conBarcode) {
      expect(debeBloquearBaja('barcode', app, sp)).toBe(false);
    }
  });

  it('cubre los 3 bloqueados reales por nombre: los tres se frenan', () => {
    const porNombre: [number, number][] = [
      [4600, 2300],  // POETT
      [2800, 1700],  // MAIZENA
      [3400, 2200],  // TULIPAN
    ];
    for (const [app, sp] of porNombre) {
      expect(debeBloquearBaja('fuzzy', app, sp)).toBe(true);
    }
  });
});
