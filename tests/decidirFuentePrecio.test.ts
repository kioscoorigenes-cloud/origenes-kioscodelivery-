import { describe, it, expect } from 'vitest';
import { decidirFuentePrecio } from '../src/services/starpos';

/** StarPOS conoce estos dos códigos y ningún otro. */
const conocidos = new Set(['7790580150433', '77972897']);
const starposConoce = (b: string) => conocidos.has(b);

describe('decidirFuentePrecio (barcode estricto)', () => {
  it('usa el barcode cuando StarPOS lo conoce', () => {
    expect(decidirFuentePrecio('7790580150433', starposConoce)).toBe('barcode');
  });

  it('NO cae al fuzzy cuando el barcode es válido pero StarPOS no lo conoce', () => {
    expect(decidirFuentePrecio('7790000000001', starposConoce)).toBe('barcode-no-encontrado');
  });

  it('usa fuzzy solo cuando el producto no tiene barcode', () => {
    expect(decidirFuentePrecio(undefined, starposConoce)).toBe('fuzzy');
    expect(decidirFuentePrecio('', starposConoce)).toBe('fuzzy');
    expect(decidirFuentePrecio('   ', starposConoce)).toBe('fuzzy');
  });

  it('trata un código con forma inválida como "sin barcode" y permite fuzzy', () => {
    expect(decidirFuentePrecio('123', starposConoce)).toBe('fuzzy');          // muy corto
    expect(decidirFuentePrecio('123456789012345', starposConoce)).toBe('fuzzy'); // muy largo
    expect(decidirFuentePrecio('ABC12345', starposConoce)).toBe('fuzzy');     // no numérico
    expect(decidirFuentePrecio('7790-580-150', starposConoce)).toBe('fuzzy'); // con guiones
  });

  it('ignora espacios alrededor del código', () => {
    expect(decidirFuentePrecio('  77972897  ', starposConoce)).toBe('barcode');
  });

  it('acepta los largos válidos de EAN/UPC (8 a 14 dígitos)', () => {
    const todos = new Set(['12345678', '12345678901234']);
    expect(decidirFuentePrecio('12345678', b => todos.has(b))).toBe('barcode');
    expect(decidirFuentePrecio('12345678901234', b => todos.has(b))).toBe('barcode');
  });
});
