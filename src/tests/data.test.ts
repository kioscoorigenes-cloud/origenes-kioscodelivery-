import { describe, it, expect } from 'vitest';
import { CATS, HIDDEN_CATS, ALCOHOL_CATS, CAT_ABBR, CAT_BG, getFallbackStoreImage } from '../data';

describe('data.ts — constantes', () => {
  it('CATS tiene categorías definidas', () => {
    expect(CATS.length).toBeGreaterThan(0);
    for (const cat of CATS) {
      expect(cat.id).toBeTruthy();
      expect(cat.name).toBeTruthy();
    }
  });

  it('HIDDEN_CATS es un Set y contiene cigarrillos', () => {
    expect(HIDDEN_CATS).toBeInstanceOf(Set);
    expect(HIDDEN_CATS.has('cigarrillos')).toBe(true);
  });

  it('ALCOHOL_CATS es un Set y no está vacío', () => {
    expect(ALCOHOL_CATS).toBeInstanceOf(Set);
    expect(ALCOHOL_CATS.size).toBeGreaterThan(0);
  });

  it('CAT_ABBR tiene al menos una abreviatura por cada CATS', () => {
    for (const cat of CATS) {
      expect(CAT_ABBR[cat.id]).toBeTruthy();
    }
  });

  it('CAT_BG tiene al menos un color por cada CATS', () => {
    for (const cat of CATS) {
      expect(CAT_BG[cat.id]).toBeTruthy();
    }
  });
});

describe('getFallbackStoreImage', () => {
  it('devuelve un string no vacío para cualquier producto', () => {
    const result = getFallbackStoreImage('Coca-Cola 500ml', 'Coca-Cola', 'gaseosas');
    expect(result).toBeTruthy();
    expect(typeof result).toBe('string');
  });

  it('devuelve URL para productos conocidos (pepsi, fanta, cola)', () => {
    expect(getFallbackStoreImage('Pepsi', '', '')).toContain('http');
    expect(getFallbackStoreImage('Fanta', '', '')).toContain('http');
    expect(getFallbackStoreImage('Coca-Cola', '', '')).toContain('http');
  });

  it('devuelve SVG data-uri para productos sin imagen específica', () => {
    const result = getFallbackStoreImage('ProductoRaro123', '', '');
    expect(result).toContain('data:image/svg+xml');
  });
});
