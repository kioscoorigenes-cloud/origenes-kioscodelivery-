/**
 * Tests de la deteccion de alcohol que usa el age-gate +18.
 *
 * El age-gate vivia solo en el nav de categorias, asi que se esquivaba
 * entrando por el buscador, Ofertas, Novedades, las sugerencias o el modal de
 * producto. Ahora el chequeo esta en addToCart, y para los combos (que no
 * tienen categoria) se decide por palabra clave: esto prueba esa parte.
 */
import { describe, it, expect } from 'vitest';
import { textoTieneAlcohol, PALABRAS_ALCOHOL } from '../src/utils/alcohol';
import { ALCOHOL_CATS, CATS } from '../src/data';

describe('textoTieneAlcohol', () => {
  it('reconoce los combos con alcohol', () => {
    expect(textoTieneAlcohol('Combo Finde: 6 cervezas + papas')).toBe(true);
    expect(textoTieneAlcohol('Fernet + Coca 2,25')).toBe(true);
    expect(textoTieneAlcohol('Previa: Vodka Smirnoff + 2 Speed')).toBe(true);
    expect(textoTieneAlcohol('Picada + vino malbec')).toBe(true);
  });

  it('no marca los combos sin alcohol', () => {
    expect(textoTieneAlcohol('Combo Mate: yerba + azúcar + bizcochos')).toBe(false);
    expect(textoTieneAlcohol('Desayuno: café + medialunas')).toBe(false);
    expect(textoTieneAlcohol('Combo Limpieza: lavandina + detergente')).toBe(false);
  });

  it('no se confunde con palabras que contienen una palabra clave', () => {
    // 'gin' dentro de otra palabra, 'ron' dentro de 'ronda' y 'corona' de
    // 'coronado'. Sin límites de palabra, todos darían falso positivo.
    expect(textoTieneAlcohol('Pan de jengibre')).toBe(false);
    expect(textoTieneAlcohol('Ronda de mates')).toBe(false);
    expect(textoTieneAlcohol('Galletitas Coronadas')).toBe(false);
  });

  it('ignora mayúsculas y acentos', () => {
    expect(textoTieneAlcohol('CERVEZA Quilmes')).toBe(true);
    expect(textoTieneAlcohol('Champán para brindar')).toBe(true);
  });

  it('tolera texto vacío, null y undefined', () => {
    expect(textoTieneAlcohol('')).toBe(false);
    expect(textoTieneAlcohol('   ')).toBe(false);
    expect(textoTieneAlcohol(null)).toBe(false);
    expect(textoTieneAlcohol(undefined)).toBe(false);
    expect(textoTieneAlcohol(42)).toBe(false);
    expect(textoTieneAlcohol({ name: 'cerveza' })).toBe(false);
  });

  it('la lista de palabras está en minúscula y sin espacios al borde', () => {
    for (const w of PALABRAS_ALCOHOL) {
      expect(w).toBe(w.trim().toLowerCase());
      expect(w.length).toBeGreaterThan(2);
    }
  });
});

describe('ALCOHOL_CATS', () => {
  it('todas las categorías de alcohol existen en CATS', () => {
    const ids = new Set(CATS.map(c => c.id));
    for (const cat of ALCOHOL_CATS) {
      expect(ids.has(cat), `la categoría "${cat}" no está en CATS`).toBe(true);
    }
  });

  it('cubre las cinco categorías con alcohol del catálogo', () => {
    expect([...ALCOHOL_CATS].sort()).toEqual(
      ['aperitivos', 'bebidas_blancas', 'cervezas', 'fernet', 'vinos'].sort()
    );
  });
});
