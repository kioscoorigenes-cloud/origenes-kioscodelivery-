import { describe, it, expect } from 'vitest';
import { ordenarCola, type ItemEscaneo } from '../src/components/EscaneoRapido';

const p = (id: string, name: string, inStock?: boolean): ItemEscaneo => ({ id, name, price: 1000, inStock });

describe('ordenarCola', () => {
  it('pone primero los bloqueados por precio, después los visibles, al final los ocultos', () => {
    const items = [
      p('1', 'OCULTO', false),
      p('2', 'VISIBLE', true),
      p('3', 'POETT', false),
    ];
    const orden = ordenarCola(items, new Set(['3']));
    expect(orden.map(x => x.name)).toEqual(['POETT', 'VISIBLE', 'OCULTO']);
  });

  it('prioriza al bloqueado aunque esté oculto', () => {
    // POETT/MAIZENA/TULIPAN están ocultos pero son los que más urge codificar.
    const items = [p('1', 'AAA VISIBLE', true), p('2', 'ZZZ BLOQUEADO', false)];
    const orden = ordenarCola(items, new Set(['2']));
    expect(orden[0].name).toBe('ZZZ BLOQUEADO');
  });

  it('ordena alfabéticamente dentro de cada grupo', () => {
    const items = [p('1', 'PEPSI', true), p('2', 'ARROZ', true), p('3', 'CERVEZA', true)];
    const orden = ordenarCola(items, new Set());
    expect(orden.map(x => x.name)).toEqual(['ARROZ', 'CERVEZA', 'PEPSI']);
  });

  it('trata inStock ausente como oculto', () => {
    // Los registros escritos antes de que el sync guardara inStock no traen el campo.
    const items = [p('1', 'SIN DATO'), p('2', 'VISIBLE', true)];
    const orden = ordenarCola(items, new Set());
    expect(orden.map(x => x.name)).toEqual(['VISIBLE', 'SIN DATO']);
  });

  it('no pierde ni duplica productos', () => {
    const items = [p('1', 'A', true), p('2', 'B', false), p('3', 'C', true), p('4', 'D')];
    const orden = ordenarCola(items, new Set(['2']));
    expect(orden).toHaveLength(4);
    expect(new Set(orden.map(x => x.id))).toEqual(new Set(['1', '2', '3', '4']));
  });

  it('no muta el array original', () => {
    const items = [p('1', 'ZZZ', true), p('2', 'AAA', true)];
    ordenarCola(items, new Set());
    expect(items.map(x => x.name)).toEqual(['ZZZ', 'AAA']);
  });

  it('aguanta nombres vacíos sin romper', () => {
    const items = [p('1', '', true), p('2', 'ARROZ', true)];
    const orden = ordenarCola(items, new Set());
    expect(orden).toHaveLength(2);
    expect(orden[0].name).toBe('');
  });

  it('mantiene los tres grupos con varios en cada uno', () => {
    const items = [
      p('1', 'VIS-B', true), p('2', 'OCU-B', false), p('3', 'BLO-B', false),
      p('4', 'VIS-A', true), p('5', 'OCU-A', false), p('6', 'BLO-A', true),
    ];
    const orden = ordenarCola(items, new Set(['3', '6']));
    expect(orden.map(x => x.name)).toEqual(['BLO-A', 'BLO-B', 'VIS-A', 'VIS-B', 'OCU-A', 'OCU-B']);
  });
});
