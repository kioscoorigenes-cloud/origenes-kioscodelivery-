import { describe, it, expect } from 'vitest';
import { buscarDuplicadosStock, descartesDe, type StarPOSStockRow } from '../src/services/starpos';

const row = (name: string, code: string, units: number, location = 'depo'): StarPOSStockRow => ({
  units,
  location: { id: location, name: location },
  product: { id: code, code, name: name },
});

describe('buscarDuplicadosStock', () => {
  it('resuelve el caso real: ANDES IPA 473CM encuentra ANDES ORIGEN IPA', () => {
    // El negativo sale porque la cerveza se vende por un código y se repone
    // por el otro. "ipa" pasa de segunda a tercera palabra, así que la
    // comparación no puede ser por posición.
    const rows = [
      row('ANDES IPA 473CM', '7792798013944', -24),
      row('ANDES ORIGEN IPA', '7792798002726', 9),
      row('QUILMES CLASICA 1L', '7792798000001', 30),
    ];
    const r = buscarDuplicadosStock('ANDES IPA 473CM', rows, '7792798013944');
    expect(r).toEqual([{ name: 'ANDES ORIGEN IPA', barcode: '7792798002726', units: 9 }]);
  });

  it('nunca se propone a sí mismo', () => {
    const rows = [row('ANDES IPA 473CM', '7792798013944', -24)];
    expect(buscarDuplicadosStock('ANDES IPA 473CM', rows, '7792798013944')).toEqual([]);
  });

  it('descarta los que también están en cero o en negativo', () => {
    const rows = [
      row('ANDES IPA LATA', '111111111', 0),
      row('ANDES IPA BOTELLA', '222222222', -5),
      row('ANDES IPA PORRON', '333333333', 4),
    ];
    const r = buscarDuplicadosStock('ANDES IPA 473CM', rows, '7792798013944');
    expect(r.map(d => d.barcode)).toEqual(['333333333']);
  });

  it('exige las DOS primeras palabras, no una sola', () => {
    const rows = [
      row('ANDES RUBIA 1L', '111111111', 10),   // comparte solo "andes"
      row('CORONA IPA 710', '222222222', 10),   // comparte solo "ipa"
      row('ANDES ORIGEN IPA', '333333333', 10), // comparte las dos
    ];
    const r = buscarDuplicadosStock('ANDES IPA 473CM', rows, 'x');
    expect(r.map(d => d.barcode)).toEqual(['333333333']);
  });

  it('no compara nombres de una sola palabra útil: traería medio catálogo', () => {
    const rows = [row('CERVEZA QUILMES 1L', '111111111', 10)];
    expect(buscarDuplicadosStock('CERVEZA', rows, 'x')).toEqual([]);
  });

  it('ignora acentos y mayúsculas', () => {
    const rows = [row('JAMON COCIDO LARIO', '111111111', 6)];
    const r = buscarDuplicadosStock('Jamón Cocido', rows, 'x');
    expect(r.map(d => d.barcode)).toEqual(['111111111']);
  });

  it('suma las unidades del mismo código repartidas en varias ubicaciones', () => {
    const rows = [
      row('ANDES ORIGEN IPA', '7792798002726', 4, 'deposito'),
      row('ANDES ORIGEN IPA', '7792798002726', 5, 'salon'),
    ];
    const r = buscarDuplicadosStock('ANDES IPA 473CM', rows, 'x');
    expect(r).toEqual([{ name: 'ANDES ORIGEN IPA', barcode: '7792798002726', units: 9 }]);
  });

  it('un código queda afuera si entre todas sus ubicaciones no suma positivo', () => {
    const rows = [
      row('ANDES IPA LATA', '111111111', 5, 'deposito'),
      row('ANDES IPA LATA', '111111111', -5, 'salon'),
    ];
    expect(buscarDuplicadosStock('ANDES IPA 473CM', rows, 'x')).toEqual([]);
  });

  it('ordena por stock descendente: primero el que recibió la mercadería', () => {
    const rows = [
      row('ANDES IPA LATA', '111111111', 3),
      row('ANDES IPA PORRON', '222222222', 20),
      row('ANDES IPA BOTELLA', '333333333', 7),
    ];
    const r = buscarDuplicadosStock('ANDES IPA 473CM', rows, 'x');
    expect(r.map(d => d.units)).toEqual([20, 7, 3]);
  });

  it('desempata alfabéticamente para que la lista no cambie entre corridas', () => {
    const rows = [
      row('ANDES IPA ZZZ', '111111111', 5),
      row('ANDES IPA AAA', '222222222', 5),
    ];
    const r = buscarDuplicadosStock('ANDES IPA 473CM', rows, 'x');
    expect(r.map(d => d.name)).toEqual(['ANDES IPA AAA', 'ANDES IPA ZZZ']);
  });

  it('corta en 5 por defecto y respeta un tope distinto', () => {
    const rows = Array.from({ length: 12 }, (_, i) =>
      row(`ANDES IPA VARIANTE ${i}`, `77927980000${String(i).padStart(2, '0')}`, i + 1)
    );
    expect(buscarDuplicadosStock('ANDES IPA 473CM', rows, 'x')).toHaveLength(5);
    expect(buscarDuplicadosStock('ANDES IPA 473CM', rows, 'x', 2)).toHaveLength(2);
  });

  it('ignora filas sin código, sin nombre o sin unidades numéricas', () => {
    const rows: StarPOSStockRow[] = [
      { units: 10, product: { code: '', name: 'ANDES IPA SIN CODIGO' } },
      { units: 10, product: { code: '111111111', name: '' } },
      { units: undefined, product: { code: '222222222', name: 'ANDES IPA SIN UNIDADES' } },
      { units: 10, product: null },
      row('ANDES IPA BUENA', '333333333', 8),
    ];
    const r = buscarDuplicadosStock('ANDES IPA 473CM', rows, 'x');
    expect(r.map(d => d.barcode)).toEqual(['333333333']);
  });

  it('sobrevive a un nombre vacío y a una lista vacía', () => {
    expect(buscarDuplicadosStock('', [row('ANDES IPA', '111111111', 5)], 'x')).toEqual([]);
    expect(buscarDuplicadosStock('ANDES IPA 473CM', [], 'x')).toEqual([]);
  });

  it('las palabras cortas y genéricas no cuentan como primeras palabras', () => {
    // "x" y "de" se descartan: las dos claves son "andes" e "ipa".
    const rows = [row('ANDES ORIGEN IPA', '7792798002726', 9)];
    const r = buscarDuplicadosStock('ANDES x de IPA', rows, 'z');
    expect(r.map(d => d.barcode)).toEqual(['7792798002726']);
  });
});

describe('buscarDuplicadosStock con descartes', () => {
  const rows = [
    row('ANDES IPA 473CM', '7792798013944', -24),
    row('ANDES ORIGEN IPA', '7792798002726', 9),
    row('ANDES IPA LATA', '7792798002727', 20),
    row('ANDES IPA BOTELLA', '7792798002728', 4),
  ];

  it('el descartado sale marcado y al final de la lista', () => {
    const r = buscarDuplicadosStock('ANDES IPA 473CM', rows, '7792798013944', 5, ['7792798002726']);
    expect(r.filter(d => !d.descartado).map(d => d.barcode)).toEqual([
      '7792798002727',
      '7792798002728',
    ]);
    expect(r.filter(d => d.descartado).map(d => d.barcode)).toEqual(['7792798002726']);
  });

  it('si se descartan todos no queda ningún candidato vigente', () => {
    const r = buscarDuplicadosStock('ANDES IPA 473CM', rows, '7792798013944', 5, [
      '7792798002726',
      '7792798002727',
      '7792798002728',
    ]);
    expect(r.filter(d => !d.descartado)).toEqual([]);
    expect(r).toHaveLength(3);
    expect(r.every(d => d.descartado === true)).toBe(true);
  });

  it('el descartado no consume lugar del tope', () => {
    // Con tope 2 y el más vendido descartado, igual quedan 2 vigentes.
    const r = buscarDuplicadosStock('ANDES IPA 473CM', rows, '7792798013944', 2, ['7792798002727']);
    expect(r.filter(d => !d.descartado).map(d => d.barcode)).toEqual([
      '7792798002726',
      '7792798002728',
    ]);
  });

  it('un código descartado que ya no está en StarPOS no rompe nada', () => {
    const r = buscarDuplicadosStock('ANDES IPA 473CM', rows, '7792798013944', 5, ['9999999999999']);
    expect(r.filter(d => d.descartado)).toEqual([]);
    expect(r).toHaveLength(3);
  });

  it('sin descartes se comporta igual que antes', () => {
    expect(buscarDuplicadosStock('ANDES IPA 473CM', rows, '7792798013944', 5, [])).toEqual(
      buscarDuplicadosStock('ANDES IPA 473CM', rows, '7792798013944')
    );
  });
});

describe('descartesDe', () => {
  it('limpia lo que no sirve y no repite', () => {
    expect(descartesDe(['  111  ', '222', '111', '', '   ', 7, null, '333'])).toEqual([
      '111',
      '222',
      '333',
    ]);
  });

  it('devuelve una lista vacía para lo que no es una lista', () => {
    expect(descartesDe(undefined)).toEqual([]);
    expect(descartesDe(null)).toEqual([]);
    expect(descartesDe('111')).toEqual([]);
    expect(descartesDe({ a: 1 })).toEqual([]);
  });
});
