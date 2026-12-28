import { describe, it, expect } from 'vitest';
import { resolverInStockDesdePrecios, planStockSync } from '../src/services/starpos';
import type { StarPOSStockRow } from '../src/services/starpos';

/**
 * El sync de precios ponia inStock:true cada hora en productos sin ningun dato
 * de stock, porque la API de StarPOS no manda in_stock y la condicion vieja
 * (`localQty === null || localQty > UMBRAL`) daba true justo cuando no habia
 * dato. Asi quedaron 312 productos a la venta sin saber si habia mercaderia.
 */

const fila = (code: string, units: number, name = code, id = `uuid-${code}`): StarPOSStockRow => ({
  units,
  units2: 0,
  location: { id: '0', name: 'General' },
  product: { id, code, name },
});

describe('resolverInStockDesdePrecios', () => {
  it('sin stockQty cargado devuelve null: el sync de precios no opina', () => {
    expect(resolverInStockDesdePrecios(true, null)).toBeNull();
    expect(resolverInStockDesdePrecios(false, null)).toBeNull();
  });

  it('con stock de sobra lo deja visible', () => {
    expect(resolverInStockDesdePrecios(true, 10)).toBe(true);
  });

  it('con 1 unidad o menos lo oculta (mismo umbral que el sync de stock)', () => {
    expect(resolverInStockDesdePrecios(true, 1)).toBe(false);
    expect(resolverInStockDesdePrecios(true, 0)).toBe(false);
    expect(resolverInStockDesdePrecios(true, 2)).toBe(true);
  });

  it('si StarPOS dice que no hay, gana StarPOS', () => {
    expect(resolverInStockDesdePrecios(false, 50)).toBe(false);
  });

  it('un stock negativo no lo deja visible', () => {
    expect(resolverInStockDesdePrecios(true, -5)).toBe(false);
  });
});

describe('planStockSync: ocultar los que no estan en CurrentStock', () => {
  it('oculta un visible que no tiene registro en CurrentStock', () => {
    const plan = planStockSync(
      [{ id: '1', name: 'HALLS CHERRY', barcode: '7622202288227', inStock: true }],
      [fila('7790001234567', 5)]
    );
    expect(plan.ocultarSinRegistro).toHaveLength(1);
    expect(plan.ocultarSinRegistro[0].id).toBe('1');
    expect(plan.ocultarSinRegistro[0].barcode).toBe('7622202288227');
    expect(plan.sinRegistroEnStarPOS).toBe(1);
    // No entra en updates: a estos solo se les escribe inStock, nunca stockQty.
    expect(plan.updates).toHaveLength(0);
  });

  it('no toca al que ya estaba oculto', () => {
    const plan = planStockSync(
      [{ id: '1', name: 'Algo', barcode: '7622202288227', inStock: false }],
      []
    );
    expect(plan.ocultarSinRegistro).toHaveLength(0);
    expect(plan.sinRegistroEnStarPOS).toBe(1);
  });

  it('manualStockOverride lo exime: asi se marcan los que se venden sin control', () => {
    const plan = planStockSync(
      [{ id: '3006', name: 'HIELO X 1KG', inStock: true, manualStockOverride: true }],
      []
    );
    expect(plan.ocultarSinRegistro).toHaveLength(0);
  });

  it('tampoco oculta a los que si tienen registro', () => {
    const plan = planStockSync(
      [{ id: '1', name: 'Coca', barcode: '7790001234567', stockQty: 5, inStock: true }],
      [fila('7790001234567', 5)]
    );
    expect(plan.ocultarSinRegistro).toHaveLength(0);
    expect(plan.sinCambios).toBe(1);
  });

  it('ni a los negativos: esos tienen registro, solo esta mal cargado', () => {
    const plan = planStockSync(
      [{ id: '1', name: 'Pepsi', barcode: '7790001234567', inStock: true }],
      [fila('7790001234567', -8)]
    );
    expect(plan.ocultarSinRegistro).toHaveLength(0);
    expect(plan.negativos).toHaveLength(1);
  });

  it('el que se cruza por id de StarPOS tampoco se oculta', () => {
    const plan = planStockSync(
      [{ id: '3006', name: 'HIELO', inStock: true }],
      [fila('3', 40, 'HIELO X 1KG', '3006')]
    );
    expect(plan.ocultarSinRegistro).toHaveLength(0);
    expect(plan.updates).toHaveLength(1);
  });

  it('guarda la categoria para poder agrupar la lista de revision', () => {
    const plan = planStockSync(
      [{ id: '1', name: 'Doritos', barcode: '7790310984208', inStock: true, cat: 'snacks' }],
      []
    );
    expect(plan.ocultarSinRegistro[0].cat).toBe('snacks');
  });

  it('sin categoria no manda la clave en undefined (Firestore la rechaza)', () => {
    const plan = planStockSync(
      [{ id: '1', name: 'Algo', barcode: '7790310984208', inStock: true }],
      []
    );
    expect('cat' in plan.ocultarSinRegistro[0]).toBe(false);
  });

  it('tambien oculta al que no tiene codigo ni id conocido', () => {
    const plan = planStockSync(
      [{ id: '999999', name: 'Fantasma', inStock: true }],
      []
    );
    expect(plan.ocultarSinRegistro).toHaveLength(1);
    expect(plan.ocultarSinRegistro[0].barcode).toBe('');
    expect(plan.sinBarcode).toHaveLength(1);
  });
});

describe('planStockSync: la cola de "Sin codigo de barras"', () => {
  it('deja fuera a las copias de duplicados (ocultas y con stock manual)', () => {
    const plan = planStockSync(
      [{ id: '1784820666174', name: 'tasragui te de tilo', barcode: '', inStock: false, manualStockOverride: true }],
      []
    );
    expect(plan.sinBarcode).toHaveLength(0);
    // Igual se cuentan como no cruzados, solo no se muestran para codificar.
    expect(plan.sinRegistroEnStarPOS).toBe(1);
  });

  it('deja fuera a los productos viejos de la semilla ya archivados', () => {
    const plan = planStockSync(
      [{ id: '1787233587397', name: 'CORONA', inStock: false, manualStockOverride: true }],
      []
    );
    expect(plan.sinBarcode).toHaveLength(0);
  });

  it('sigue mostrando al que esta oculto pero SIN stock manual', () => {
    // Se quedo sin stock solo: todavia hay que codificarlo.
    const plan = planStockSync(
      [{ id: '500', name: 'TIC TAC', inStock: false }],
      []
    );
    expect(plan.sinBarcode).toHaveLength(1);
  });

  it('sigue mostrando al visible con stock manual: ese se vende y hay que codificarlo', () => {
    const plan = planStockSync(
      [{ id: '501', name: 'ALGO', inStock: true, manualStockOverride: true }],
      []
    );
    expect(plan.sinBarcode).toHaveLength(1);
    // Y el override lo exime de que lo oculten por no tener registro.
    expect(plan.ocultarSinRegistro).toHaveLength(0);
  });

  it('y al visible comun y corriente, que es el caso habitual', () => {
    const plan = planStockSync(
      [{ id: '502', name: 'OTRO', inStock: true }],
      []
    );
    expect(plan.sinBarcode).toHaveLength(1);
  });
});

describe('planStockSync: documentos fantasma', () => {
  it('no muestra los documentos con el nombre vacio: no hay nada que codificar', () => {
    const plan = planStockSync([{ id: '33', name: '', inStock: false }], []);
    expect(plan.sinBarcode).toHaveLength(0);
    expect(plan.sinRegistroEnStarPOS).toBe(1);
  });

  it('tampoco los que tienen el nombre en blanco', () => {
    const plan = planStockSync([{ id: '40', name: '   ', inStock: false }], []);
    expect(plan.sinBarcode).toHaveLength(0);
  });

  it('pero uno con nombre si aparece aunque le falte todo lo demas', () => {
    const plan = planStockSync([{ id: '41', name: 'COCA' }], []);
    expect(plan.sinBarcode).toHaveLength(1);
  });
});
