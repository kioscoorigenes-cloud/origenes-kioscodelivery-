import { describe, it, expect } from 'vitest';
import { esProductoUsable, getFallbackStoreImage } from '../src/data';

describe('esProductoUsable', () => {
  it('acepta un producto normal', () => {
    expect(esProductoUsable({ id: 42, name: 'Coca Cola 2,25' })).toBe(true);
  });

  it('rechaza los 7 documentos fantasma (solo price e inStock)', () => {
    // Son reales: docIds 1, 31, 33, 40, 41, 43 y 44 en Firestore.
    expect(esProductoUsable({ price: 1500, inStock: true })).toBe(false);
  });

  it('rechaza los documentos sin id numérico', () => {
    // 28 documentos de products no tienen el campo id. La carga paginada los
    // excluía sola (ordena por id), el listener en vivo no.
    expect(esProductoUsable({ name: 'Algo', price: 100 })).toBe(false);
    expect(esProductoUsable({ id: '42', name: 'Algo' })).toBe(false);
    expect(esProductoUsable({ id: NaN, name: 'Algo' })).toBe(false);
  });

  it('rechaza nombres vacíos o que son solo espacios', () => {
    expect(esProductoUsable({ id: 1, name: '' })).toBe(false);
    expect(esProductoUsable({ id: 1, name: '   ' })).toBe(false);
    expect(esProductoUsable({ id: 1, name: null })).toBe(false);
  });

  it('rechaza lo que no es un objeto', () => {
    expect(esProductoUsable(null)).toBe(false);
    expect(esProductoUsable(undefined)).toBe(false);
    expect(esProductoUsable('producto')).toBe(false);
  });
});

describe('getFallbackStoreImage con datos incompletos', () => {
  // El bug: `name.split('')` reventaba con "Cannot read properties of undefined
  // (reading 'split')" DENTRO del onSnapshot de products. Eso dejaba la cola
  // interna del SDK de Firestore en estado fallado: se cortaba la actualización
  // en vivo del catálogo y las escrituras siguientes no resolvían nunca.
  it('no revienta sin ningún dato', () => {
    expect(() => getFallbackStoreImage(undefined, undefined, undefined)).not.toThrow();
    expect(getFallbackStoreImage(undefined)).toMatch(/^data:image\/svg\+xml/);
  });

  it('no revienta con null', () => {
    expect(() => getFallbackStoreImage(null, null, null)).not.toThrow();
  });

  it('sin nombre usa el texto "Producto"', () => {
    const uri = decodeURIComponent(getFallbackStoreImage(undefined, undefined, undefined));
    expect(uri).toContain('Producto');
  });

  it('el id del gradiente es el mismo en la definición y en el relleno', () => {
    // Antes se calculaba dos veces por separado; si no coinciden, el rect queda
    // sin color.
    // Un nombre que no matchea ninguna foto de stock, para llegar al SVG.
    const uri = decodeURIComponent(getFallbackStoreImage('Alfajor Jorgito', 'Jorgito', 'kiosco'));
    const definido = uri.match(/linearGradient id="(g_\d+)"/);
    const usado = uri.match(/fill="url\(#(g_\d+)\)"/);
    expect(definido).not.toBeNull();
    expect(usado).not.toBeNull();
    expect(usado![1]).toBe(definido![1]);
  });

  it('sigue reconociendo la categoría por el nombre', () => {
    expect(getFallbackStoreImage('Pepsi 2,25')).toContain('unsplash');
    expect(getFallbackStoreImage(undefined, undefined, 'cervezas')).toMatch(/^data:image/);
  });
});
