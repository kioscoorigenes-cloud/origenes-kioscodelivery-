/**
 * Tests de la fusion del catalogo: el orden listener -> pagina.
 *
 * El 01/01/2027 la tienda en produccion quedo con 46 productos de ~2000.
 * Buscar "coca", "fanta" o "quilmes" daba cero y Gaseosas mostraba 2. La causa
 * era el orden: loadProducts chequeaba `realtimeLoaded` al ENTRAR, pero
 * despues hacia dos awaits (el import dinamico de firebase y el getDocs). Si
 * el listener llegaba en el medio, el getDocs resolvia igual y aplicaba su
 * primera pagina de 50 con reset=true sobre el catalogo completo, y ademas la
 * guardaba asi en localStorage.
 */
import { describe, it, expect } from 'vitest';
import { fusionarPaginaProductos } from '../src/utils/catalogo';
import type { Product } from '../src/types';

const prod = (id: number, name = 'Producto ' + id): Product => ({
  id,
  name,
  name_lower: name.toLowerCase(),
  brand: '',
  price: 1000,
  orig: null,
  cat: 'gaseosas',
  desc: '',
  image: '',
  inStock: true,
} as Product);

/** Un catálogo "completo" chico, para que los tests se lean. */
const catalogoCompletoDe = (n: number) => Array.from({ length: n }, (_, i) => prod(i + 1));

describe('fusionarPaginaProductos — el orden listener → página', () => {
  it('EL BUG: una página con reset NO puede pisar el catálogo completo', () => {
    const completo = catalogoCompletoDe(2000);
    const primeraPagina = completo.slice(0, 46);

    const r = fusionarPaginaProductos({
      actuales: completo,
      pagina: primeraPagina,
      reset: true,
      catalogoCompleto: true,
    });

    // null = descartar la página y no tocar ni el estado ni localStorage.
    expect(r).toBeNull();
  });

  it('tampoco la pisa una página sin reset (scroll infinito)', () => {
    const completo = catalogoCompletoDe(2000);
    expect(fusionarPaginaProductos({
      actuales: completo,
      pagina: [prod(1)],
      reset: false,
      catalogoCompleto: true,
    })).toBeNull();
  });

  it('ni siquiera una página vacía lo borra', () => {
    const completo = catalogoCompletoDe(2000);
    expect(fusionarPaginaProductos({
      actuales: completo,
      pagina: [],
      reset: true,
      catalogoCompleto: true,
    })).toBeNull();
  });

  it('el orden inverso (página → listener) sí aplica la página', () => {
    // Acá el listener todavía no llegó: la página es lo único que hay.
    const r = fusionarPaginaProductos({
      actuales: [],
      pagina: catalogoCompletoDe(46),
      reset: true,
      catalogoCompleto: false,
    });
    expect(r).not.toBeNull();
    expect(r).toHaveLength(46);
  });

  it('con reset reemplaza lo que había (cambio de categoría)', () => {
    const r = fusionarPaginaProductos({
      actuales: [prod(1), prod(2), prod(3)],
      pagina: [prod(70), prod(71)],
      reset: true,
      catalogoCompleto: false,
    });
    expect(r!.map(p => p.id)).toEqual([70, 71]);
  });

  it('sin reset suma a lo que había, ordenado por id', () => {
    const r = fusionarPaginaProductos({
      actuales: [prod(3), prod(1)],
      pagina: [prod(2), prod(5)],
      reset: false,
      catalogoCompleto: false,
    });
    expect(r!.map(p => p.id)).toEqual([1, 2, 3, 5]);
  });

  it('deduplica por id y se queda con la versión más nueva', () => {
    const viejo = prod(7, 'Coca vieja');
    const nuevo = { ...prod(7, 'Coca Cola 2,25'), price: 3500 };
    const r = fusionarPaginaProductos({
      actuales: [viejo],
      pagina: [nuevo],
      reset: false,
      catalogoCompleto: false,
    });
    expect(r).toHaveLength(1);
    expect(r![0].name).toBe('Coca Cola 2,25');
    expect(r![0].price).toBe(3500);
  });

  it('no muta las listas que recibe', () => {
    const actuales = [prod(1)];
    const pagina = [prod(2)];
    fusionarPaginaProductos({ actuales, pagina, reset: false, catalogoCompleto: false });
    expect(actuales).toHaveLength(1);
    expect(pagina).toHaveLength(1);
  });

  it('la secuencia real del bug, paso a paso', () => {
    // 1. Arranca vacío, se dispara loadProducts(reset=true) y el listener.
    let enMemoria: Product[] = [];
    let catalogoCompleto = false;

    // 2. El listener gana la carrera y trae los 2000.
    enMemoria = catalogoCompletoDe(2000);
    catalogoCompleto = true;

    // 3. Recién ahora resuelve el getDocs con su primera página de 46.
    const fusionada = fusionarPaginaProductos({
      actuales: enMemoria,
      pagina: catalogoCompletoDe(46),
      reset: true,
      catalogoCompleto,
    });
    if (fusionada !== null) enMemoria = fusionada;

    // 4. Los 2000 siguen en memoria: buscar "quilmes" encuentra algo.
    expect(enMemoria).toHaveLength(2000);
  });
});
