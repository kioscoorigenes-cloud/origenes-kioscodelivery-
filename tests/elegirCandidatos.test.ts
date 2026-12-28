import { describe, it, expect } from 'vitest';
import { elegirCandidatos, type ArticuloCatalogo } from '../src/services/starpos';

const a = (name: string, price: number, barcode: string): ArticuloCatalogo => ({ name, price, barcode });

describe('elegirCandidatos', () => {
  it('pone primero los que coinciden por precio Y por nombre', () => {
    const catalogo = [
      a('GALLETITAS OREO', 4200, '7790001000011'),          // solo precio
      a('CERVEZA QUILMES 1L', 9999, '7790001000022'),       // solo nombre
      a('CERVEZA BRAHMA 1L', 4200, '7790001000033'),        // las dos
    ];
    const r = elegirCandidatos({ name: 'CERVEZA', price: 4200 }, catalogo);
    expect(r[0].name).toBe('CERVEZA BRAHMA 1L');
    expect(r[0].mismoPrecio).toBe(true);
    expect(r[0].mismoNombre).toBe(true);
  });

  it('encuentra el nombre genérico adentro del nombre completo de StarPOS', () => {
    const catalogo = [a('CERVEZA QUILMES CLASICA 1L', 8000, '7790001000011')];
    const r = elegirCandidatos({ name: 'CERVEZA', price: 4200 }, catalogo);
    expect(r).toHaveLength(1);
    expect(r[0].mismoNombre).toBe(true);
    expect(r[0].mismoPrecio).toBe(false);
  });

  it('ignora acentos y mayúsculas', () => {
    const catalogo = [a('JAMON COCIDO LARIO', 7000, '7790001000011')];
    const r = elegirCandidatos({ name: 'Jamón', price: 1 }, catalogo);
    expect(r).toHaveLength(1);
  });

  it('matchea por precio exacto aunque el nombre no tenga nada que ver', () => {
    const catalogo = [a('PAPEL HIGIENICO ELEGANTE X4', 2500, '7790001000011')];
    const r = elegirCandidatos({ name: 'VINO', price: 2500 }, catalogo);
    expect(r).toHaveLength(1);
    expect(r[0].mismoPrecio).toBe(true);
    expect(r[0].mismoNombre).toBe(false);
  });

  it('descarta los que no coinciden en nada', () => {
    const catalogo = [a('PAPEL HIGIENICO', 999, '7790001000011')];
    expect(elegirCandidatos({ name: 'VINO', price: 2500 }, catalogo)).toEqual([]);
  });

  it('descarta códigos que no tienen forma de código de barras', () => {
    const catalogo = [
      a('CERVEZA IMPERIAL', 4200, 'ABC123'),
      a('CERVEZA STELLA', 4200, '123'),
      a('CERVEZA CORONA', 4200, '7790001000011'),
    ];
    const r = elegirCandidatos({ name: 'CERVEZA', price: 4200 }, catalogo);
    expect(r.map(c => c.name)).toEqual(['CERVEZA CORONA']);
  });

  it('no repite el mismo código dos veces', () => {
    const catalogo = [
      a('CERVEZA QUILMES', 4200, '7790001000011'),
      a('CERVEZA QUILMES 1L', 4200, '7790001000011'),
    ];
    const r = elegirCandidatos({ name: 'CERVEZA', price: 4200 }, catalogo);
    expect(r).toHaveLength(1);
  });

  it('corta en 8 candidatos', () => {
    const catalogo = Array.from({ length: 30 }, (_, i) =>
      a(`CERVEZA MARCA ${i}`, 4200, `779000100${String(i).padStart(4, '0')}`)
    );
    expect(elegirCandidatos({ name: 'CERVEZA', price: 4200 }, catalogo)).toHaveLength(8);
  });

  it('respeta un tope distinto si se lo piden', () => {
    const catalogo = Array.from({ length: 10 }, (_, i) =>
      a(`CERVEZA ${i}`, 4200, `779000100${String(i).padStart(4, '0')}`)
    );
    expect(elegirCandidatos({ name: 'CERVEZA', price: 4200 }, catalogo, 3)).toHaveLength(3);
  });

  it('ordena alfabéticamente dentro del mismo puntaje, para que la lista sea estable', () => {
    const catalogo = [
      a('CERVEZA ZZZ', 4200, '7790001000011'),
      a('CERVEZA AAA', 4200, '7790001000022'),
    ];
    const r = elegirCandidatos({ name: 'CERVEZA', price: 4200 }, catalogo);
    expect(r.map(c => c.name)).toEqual(['CERVEZA AAA', 'CERVEZA ZZZ']);
  });

  it('no usa palabras cortas ni genéricas para matchear', () => {
    // "x" y "de" matchearían con medio catálogo.
    const catalogo = [a('PAPEL HIGIENICO X 4', 999, '7790001000011')];
    const r = elegirCandidatos({ name: 'X DE', price: 2500 }, catalogo);
    expect(r).toEqual([]);
  });

  it('con precio 0 en la app solo matchea por nombre', () => {
    const catalogo = [a('OTRA COSA', 0, '7790001000011')];
    expect(elegirCandidatos({ name: 'VINO', price: 0 }, catalogo)).toEqual([]);
  });

  it('un nombre de varios términos matchea si cualquiera de ellos aparece', () => {
    const catalogo = [a('GASEOSA COCA COLA 2.25L', 8000, '7790001000011')];
    const r = elegirCandidatos({ name: 'COCA', price: 1 }, catalogo);
    expect(r).toHaveLength(1);
  });

  it('sobrevive a un catálogo vacío y a nombres vacíos', () => {
    expect(elegirCandidatos({ name: 'VINO', price: 2500 }, [])).toEqual([]);
    expect(elegirCandidatos({ name: '', price: 0 }, [a('X', 100, '7790001000011')])).toEqual([]);
  });
});
