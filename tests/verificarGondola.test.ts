import { describe, it, expect } from 'vitest';
import {
  assertCamposAsignacion,
  CAMPOS_ASIGNACION,
  stockPorCodigo,
  buscarProductosAppParecidos,
  verificarCodigoGondola,
  planAsignacionGondola,
  type ArticuloCatalogo,
  type StarPOSStockRow,
  type ProductoAppVerificacion,
} from '../src/services/starpos';

const fila = (code: string, name: string, units: number, location = 'depo'): StarPOSStockRow => ({
  units,
  location: { id: location, name: location },
  product: { id: code, code, name },
});

const art = (barcode: string, name: string, price: number): ArticuloCatalogo => ({ barcode, name, price });

const prod = (p: Partial<ProductoAppVerificacion> & { id: string }): ProductoAppVerificacion => ({
  name: '', barcode: '', price: 0, stockQty: null, inStock: false, ...p,
});

describe('stockPorCodigo', () => {
  it('suma las unidades del mismo código repartidas en varias ubicaciones', () => {
    const m = stockPorCodigo([
      fila('7790895002601', 'FANTA 2 1/4', 4, 'salon'),
      fila('7790895002601', 'FANTA 2 1/4', 2, 'deposito'),
      fila('7790001', 'OTRO', 9),
    ]);
    expect(m.get('7790895002601')).toBe(6);
    expect(m.get('7790001')).toBe(9);
  });

  it('ignora filas sin código o sin unidades numéricas', () => {
    const m = stockPorCodigo([
      { units: 5, product: { code: '   ', name: 'X' } },
      { units: undefined, product: { code: '7790002', name: 'Y' } },
      fila('7790003', 'Z', 1),
    ]);
    expect(m.size).toBe(1);
    expect(m.get('7790003')).toBe(1);
  });

  it('conserva los negativos: un -24 tiene que poder verse', () => {
    expect(stockPorCodigo([fila('7792798013944', 'ANDES IPA', -24)]).get('7792798013944')).toBe(-24);
  });
});

describe('buscarProductosAppParecidos', () => {
  const productos = [
    prod({ id: 'fanta', name: 'FANTA X 2,25', barcode: '7790895001017', price: 3200, stockQty: 0, inStock: true }),
    prod({ id: 'coca', name: 'COCA COLA 2,25', barcode: '7790895111111', price: 3200 }),
    prod({ id: 'fanta-lata', name: 'Fanta lata 354', barcode: '7790895222222', price: 1200 }),
  ];
  const stocks = stockPorCodigo([fila('7790895001017', 'FANTA VIEJA', 0)]);

  it('el caso real: FANTA 2 1/4 encuentra FANTA X 2,25 de la app', () => {
    const r = buscarProductosAppParecidos('FANTA 2 1/4', 3200, productos, stocks);
    expect(r.map(x => x.id)).toEqual(['fanta', 'fanta-lata']);
    expect(r[0].barcode).toBe('7790895001017');
    expect(r[0].mismoPrecio).toBe(true);
  });

  it('alcanza una sola palabra útil: los nombres del POS no comparten dos', () => {
    // "FANTA 2 1/4" normalizado deja solo "fanta" como palabra útil.
    const r = buscarProductosAppParecidos('FANTA 2 1/4', null, productos, stocks);
    expect(r.length).toBe(2);
  });

  it('no devuelve nada si el nombre no tiene ninguna palabra útil', () => {
    expect(buscarProductosAppParecidos('x 1 2', 100, productos, stocks)).toEqual([]);
    expect(buscarProductosAppParecidos('', 100, productos, stocks)).toEqual([]);
  });

  it('prioriza el que comparte las dos palabras por encima del que coincide en precio', () => {
    const lista = [
      prod({ id: 'solo-precio', name: 'CERVEZA LATA', price: 5000 }),
      prod({ id: 'dos-palabras', name: 'CERVEZA QUILMES LATA', price: 9999 }),
    ];
    const r = buscarProductosAppParecidos('CERVEZA QUILMES 473', 5000, lista, new Map());
    expect(r[0].id).toBe('dos-palabras');
    expect(r[0].coincidencias).toBe(2);
    expect(r[1].mismoPrecio).toBe(true);
  });

  it('a igual coincidencia y sin precio igual, ordena por precio más cercano', () => {
    const lista = [
      prod({ id: 'lejos', name: 'AGUA MINERAL', price: 9000 }),
      prod({ id: 'cerca', name: 'AGUA SABORIZADA', price: 1700 }),
    ];
    const r = buscarProductosAppParecidos('AGUA 500', 1600, lista, new Map());
    expect(r[0].id).toBe('cerca');
  });

  it('trae el stock real del código que el producto tiene hoy', () => {
    const r = buscarProductosAppParecidos('FANTA 2 1/4', 3200, productos, stocks);
    expect(r[0].stockReal).toBe(0);
    // Sin fila en CurrentStock es null, que no es lo mismo que 0.
    expect(r[1].stockReal).toBeNull();
  });

  it('respeta el tope', () => {
    const muchos = Array.from({ length: 20 }, (_, i) =>
      prod({ id: `p${i}`, name: `AGUA ${i}`, price: 100 + i }));
    expect(buscarProductosAppParecidos('AGUA MINERAL', 100, muchos, new Map(), 3)).toHaveLength(3);
  });

  it('ignora productos sin nombre', () => {
    const r = buscarProductosAppParecidos('AGUA 500', 100, [prod({ id: 'x', name: '' })], new Map());
    expect(r).toEqual([]);
  });
});

describe('verificarCodigoGondola', () => {
  const catalogo = [art('7790895002601', 'FANTA 2 1/4', 3200), art('7790895001017', 'FANTA VIEJA', 3100)];
  const rows = [fila('7790895002601', 'FANTA 2 1/4', 6), fila('7790895001017', 'FANTA VIEJA', 0)];
  const productos = [
    prod({ id: 'fanta', name: 'FANTA X 2,25', barcode: '7790895001017', price: 3100, stockQty: 0, inStock: true }),
    prod({ id: 'agua', name: 'AGUA', barcode: '7790000000001', price: 1600 }),
  ];

  it('el caso real: el código de góndola no lo tiene nadie y sugiere la FANTA de la app', () => {
    const r = verificarCodigoGondola('7790895002601', catalogo, rows, productos);
    expect(r.starpos).toEqual({ name: 'FANTA 2 1/4', price: 3200, stock: 6 });
    expect(r.enLaApp).toBeNull();
    expect(r.parecidos.map(p => p.id)).toEqual(['fanta']);
    expect(r.parecidos[0].barcode).toBe('7790895001017');
  });

  it('si un producto de la app ya tiene el código, no propone parecidos', () => {
    const r = verificarCodigoGondola('7790895001017', catalogo, rows, productos);
    expect(r.enLaApp?.id).toBe('fanta');
    expect(r.enLaApp?.stockReal).toBe(0);
    expect(r.parecidos).toEqual([]);
  });

  it('un código que está en CurrentStock pero no en el catálogo se muestra igual, sin precio', () => {
    const r = verificarCodigoGondola('7790000999999', catalogo, [...rows, fila('7790000999999', 'SOLO EN STOCK', 3)], productos);
    expect(r.starpos).toEqual({ name: 'SOLO EN STOCK', price: null, stock: 3 });
  });

  it('un código del catálogo sin fila de stock devuelve stock null, no 0', () => {
    const r = verificarCodigoGondola('7790895002601', catalogo, [], productos);
    expect(r.starpos?.stock).toBeNull();
  });

  it('un código que StarPOS no conoce devuelve starpos null y sin parecidos', () => {
    const r = verificarCodigoGondola('7799999999999', catalogo, rows, productos);
    expect(r.starpos).toBeNull();
    expect(r.enLaApp).toBeNull();
    expect(r.parecidos).toEqual([]);
  });

  it('no toca las entradas que recibe', () => {
    const copia = JSON.parse(JSON.stringify(productos));
    verificarCodigoGondola('7790895002601', catalogo, rows, productos);
    expect(productos).toEqual(copia);
  });
});

describe('planAsignacionGondola', () => {
  const a = art('7790895002601', 'FANTA 2 1/4', 3200);

  it('el caso real: deja el código, el precio y el stock de StarPOS', () => {
    const { cambios, bajaFuerte } = planAsignacionGondola({ price: 3100 }, a, 6, '7790895002601');
    expect(cambios).toEqual({ barcode: '7790895002601', price: 3200, stockQty: 6, inStock: true });
    expect(bajaFuerte).toBe(false);
  });

  it('con 1 unidad el producto queda oculto: mismo umbral que el sync', () => {
    expect(planAsignacionGondola({ price: 100 }, a, 1, '7790895002601').cambios.inStock).toBe(false);
    expect(planAsignacionGondola({ price: 100 }, a, 2, '7790895002601').cambios.inStock).toBe(true);
  });

  it('un stock negativo del POS no se copia como negativo', () => {
    const { cambios } = planAsignacionGondola({ price: 100 }, a, -24, '7790895002601');
    expect(cambios.stockQty).toBe(0);
    expect(cambios.inStock).toBe(false);
  });

  it('sin fila de stock no toca stockQty ni inStock', () => {
    const { cambios } = planAsignacionGondola({ price: 100 }, a, null, '7790895002601');
    expect(cambios).toEqual({ barcode: '7790895002601', price: 3200 });
  });

  it('sin artículo en el catálogo solo cambia el código', () => {
    const { cambios } = planAsignacionGondola({ price: 100 }, null, null, '7790895002601');
    expect(cambios).toEqual({ barcode: '7790895002601' });
  });

  it('avisa cuando el precio de StarPOS es más de 30% menor, pero no lo bloquea', () => {
    const { cambios, bajaFuerte, precioAnterior } = planAsignacionGondola(
      { price: 10000 }, art('7790000000001', 'X', 2000), 5, '7790000000001');
    expect(bajaFuerte).toBe(true);
    expect(cambios.price).toBe(2000);
    expect(precioAnterior).toBe(10000);
  });

  it('una baja del 30% justo no dispara el aviso', () => {
    const r = planAsignacionGondola({ price: 1000 }, art('7790000000001', 'X', 700), 5, '7790000000001');
    expect(r.bajaFuerte).toBe(false);
  });

  it('una suba de precio nunca es baja fuerte', () => {
    const r = planAsignacionGondola({ price: 100 }, art('7790000000001', 'X', 9999), 5, '7790000000001');
    expect(r.bajaFuerte).toBe(false);
  });
});

describe('planAsignacionGondola — candados manuales', () => {
  const a = art('7790895002601', 'FANTA 2 1/4', 3200);

  it('con manualPriceOverride guarda el código pero no toca el precio', () => {
    const r = planAsignacionGondola(
      { price: 3100, manualPriceOverride: true }, a, 6, '7790895002601');
    expect(r.cambios).toEqual({ barcode: '7790895002601', stockQty: 6, inStock: true });
    expect(r.precioManual).toBe(true);
    expect(r.precioNuevo).toBeNull();
  });

  it('con manualStockOverride guarda el código pero no toca stock ni visibilidad', () => {
    const r = planAsignacionGondola(
      { price: 3100, manualStockOverride: true }, a, 6, '7790895002601');
    expect(r.cambios).toEqual({ barcode: '7790895002601', price: 3200 });
    expect(r.stockManual).toBe(true);
  });

  it('con los dos candados solo escribe el código', () => {
    const r = planAsignacionGondola(
      { price: 3100, manualPriceOverride: true, manualStockOverride: true }, a, 6, '7790895002601');
    expect(r.cambios).toEqual({ barcode: '7790895002601' });
  });

  it('un candado en false no bloquea nada', () => {
    const r = planAsignacionGondola(
      { price: 3100, manualPriceOverride: false, manualStockOverride: false }, a, 6, '7790895002601');
    expect(r.cambios).toEqual({ barcode: '7790895002601', price: 3200, stockQty: 6, inStock: true });
  });

  it('el candado de precio también silencia el aviso de baja fuerte', () => {
    const r = planAsignacionGondola(
      { price: 10000, manualPriceOverride: true }, art('7790000000001', 'X', 2000), 5, '7790000000001');
    expect(r.bajaFuerte).toBe(false);
    expect(r.cambios.price).toBeUndefined();
  });

  it('informa el precio anterior y el nuevo para poder mostrar el cambio', () => {
    const r = planAsignacionGondola({ price: 3100 }, a, 6, '7790895002601');
    expect(r.precioAnterior).toBe(3100);
    expect(r.precioNuevo).toBe(3200);
  });
});

describe('assertCamposAsignacion', () => {
  it('deja pasar los cuatro campos permitidos', () => {
    expect(() => assertCamposAsignacion(
      { barcode: '1', price: 2, stockQty: 3, inStock: true })).not.toThrow();
  });

  it('corta si el plan incluyera una foto, un nombre o una descripción', () => {
    expect(() => assertCamposAsignacion({ barcode: '1', image: 'x' })).toThrow(/image/);
    expect(() => assertCamposAsignacion({ barcode: '1', name: 'x' })).toThrow(/name/);
    expect(() => assertCamposAsignacion({ barcode: '1', desc: 'x' })).toThrow(/desc/);
  });

  it('el conjunto permitido es exactamente esos cuatro campos', () => {
    expect([...CAMPOS_ASIGNACION].sort()).toEqual(['barcode', 'inStock', 'price', 'stockQty']);
  });

  it('todo lo que produce planAsignacionGondola pasa el guard', () => {
    const casos = [
      planAsignacionGondola({ price: 100 }, art('7790000000001', 'X', 200), 9, '7790000000001'),
      planAsignacionGondola({ price: 100 }, null, null, '7790000000001'),
      planAsignacionGondola({ price: 100, manualStockOverride: true }, art('7790000000001', 'X', 200), -3, '7790000000001'),
    ];
    for (const c of casos) expect(() => assertCamposAsignacion(c.cambios)).not.toThrow();
  });
});
