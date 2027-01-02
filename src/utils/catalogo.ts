/**
 * Fusion del catalogo: que hacer con una pagina de productos que llega tarde.
 *
 * La tienda carga el catalogo por dos caminos a la vez:
 *   1. getDocs paginado (50 por pagina), que arranca al montar y al cambiar
 *      de categoria.
 *   2. onSnapshot sobre toda la coleccion, que trae los ~2000 de una.
 *
 * El 01/01/2027 la tienda quedo con 46 productos en memoria: buscar "coca" o
 * "quilmes" daba cero y Gaseosas mostraba 2. La causa es el ORDEN. loadProducts
 * chequeaba `realtimeLoaded` al entrar, pero despues hacia dos awaits (el
 * import dinamico de firebase y el getDocs). Si el listener llegaba durante
 * esos awaits, el getDocs resolvia igual y su `setProducts(primera pagina)` con
 * reset=true pisaba el catalogo completo, y encima lo guardaba asi en
 * localStorage, asi que la proxima visita tambien arrancaba con 46.
 *
 * La regla: una vez que el listener trajo el catalogo completo, ninguna pagina
 * puede reemplazarlo. La busqueda y las categorias filtran sobre lo que hay en
 * memoria, asi que no hace falta pedir nada mas.
 *
 * Archivo puro (no toca React ni Firestore) para poder testear el orden.
 */
import type { Product } from '../types';

export interface OpcionesFusionCatalogo {
  /** Lo que ya hay en memoria. */
  actuales: Product[];
  /** La pagina que acaba de volver de getDocs. */
  pagina: Product[];
  /** true en la primera pagina y al cambiar de categoria (reemplaza en vez de sumar). */
  reset: boolean;
  /** true cuando onSnapshot ya trajo TODOS los productos. */
  catalogoCompleto: boolean;
}

/**
 * Devuelve la lista nueva, o `null` si la pagina se descarta y no hay que
 * tocar nada (ni el estado ni localStorage).
 */
export function fusionarPaginaProductos(o: OpcionesFusionCatalogo): Product[] | null {
  // El listener gana siempre: tiene mas productos y mas frescos.
  if (o.catalogoCompleto) return null;

  const base = o.reset ? o.pagina : [...o.actuales, ...o.pagina];
  // Dedup por id quedandose con el ultimo visto, que es el mas nuevo.
  const porId = new Map<number, Product>();
  for (const p of base) porId.set(p.id, p);
  return Array.from(porId.values()).sort((a, b) => a.id - b.id);
}
