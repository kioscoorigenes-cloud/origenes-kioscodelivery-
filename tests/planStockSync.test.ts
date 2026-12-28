import { describe, it, expect } from 'vitest';
import { planStockSync } from '../src/services/starpos';
import type { StarPOSStockRow } from '../src/services/starpos';

const row = (code: string, units: number, name = code): StarPOSStockRow => ({
  units,
  units2: 0,
  location: { id: '0', name: 'General' },
  product: { id: `uuid-${code}`, code, name },
});

describe('planStockSync', () => {
  it('actualiza stockQty e inStock cuando StarPOS tiene stock de sobra', () => {
    const plan = planStockSync(
      [{ id: '1', name: 'Coca 500', barcode: '7790001', stockQty: 2, inStock: false }],
      [row('7790001', 20)]
    );
    expect(plan.updates).toHaveLength(1);
    expect(plan.updates[0].stockDespues).toBe(20);
    expect(plan.updates[0].inStockDespues).toBe(true);
    expect(plan.reactivados).toHaveLength(1);
  });

  it('oculta el producto cuando queda 1 unidad o menos (umbral = 1)', () => {
    const plan = planStockSync(
      [{ id: '1', name: 'Mirinda', barcode: '7790002', stockQty: 10, inStock: true }],
      [row('7790002', 1)]
    );
    expect(plan.updates[0].stockDespues).toBe(1);
    expect(plan.updates[0].inStockDespues).toBe(false);
    expect(plan.ocultados).toHaveLength(1);
  });

  it('deja visible el producto con 2 unidades (antes se ocultaba con umbral 3)', () => {
    const plan = planStockSync(
      [{ id: '1', name: 'Naucete', barcode: '7790011', stockQty: 10, inStock: true }],
      [row('7790011', 2)]
    );
    expect(plan.updates[0].stockDespues).toBe(2);
    expect(plan.updates[0].inStockDespues).toBe(true);
    expect(plan.ocultados).toHaveLength(0);
  });

  it('NO escribe nada cuando StarPOS reporta unidades negativas', () => {
    const plan = planStockSync(
      [{ id: '1', name: 'Curitas', barcode: '7790003', stockQty: 5, inStock: true }],
      [row('7790003', -4)]
    );
    expect(plan.updates).toHaveLength(0);
    // Lleva el id del documento para que el panel pueda reemplazarle el código
    // por el del duplicado que sí tiene stock.
    expect(plan.negativos).toEqual([{ id: '1', name: 'Curitas', barcode: '7790003', units: -4 }]);
  });

  it('respeta manualStockOverride y no toca el producto', () => {
    const plan = planStockSync(
      [{ id: '1', name: 'Manual', barcode: '7790004', stockQty: 99, inStock: true, manualStockOverride: true }],
      [row('7790004', 0)]
    );
    expect(plan.updates).toHaveLength(0);
    expect(plan.saltadosPorOverride).toHaveLength(1);
    expect(plan.saltadosPorOverride[0].units).toBe(0);
  });

  it('no toca productos que no están en CurrentStock', () => {
    const plan = planStockSync(
      [{ id: '1', name: 'Fantasma', barcode: '9999999', stockQty: 7, inStock: true }],
      [row('7790005', 10)]
    );
    expect(plan.updates).toHaveLength(0);
    expect(plan.sinRegistroEnStarPOS).toBe(1);
    expect(plan.sinProductoEnTienda).toBe(1);
  });

  it('no escribe cuando el stock ya coincide', () => {
    const plan = planStockSync(
      [{ id: '1', name: 'Igual', barcode: '7790006', stockQty: 12, inStock: true }],
      [row('7790006', 12)]
    );
    expect(plan.updates).toHaveLength(0);
    expect(plan.sinCambios).toBe(1);
  });

  it('matchea por id del documento cuando el id es un código de barras', () => {
    const plan = planStockSync(
      [{ id: '1784820615830', name: 'tulipan tatto', stockQty: 0, inStock: false }],
      [row('1784820615830', 15)]
    );
    expect(plan.updates).toHaveLength(1);
    expect(plan.updates[0].stockDespues).toBe(15);
  });

  it('suma unidades si el mismo código viene en varias ubicaciones', () => {
    const plan = planStockSync(
      [{ id: '1', name: 'Dos depos', barcode: '7790007', stockQty: 0, inStock: false }],
      [row('7790007', 4), row('7790007', 6)]
    );
    expect(plan.updates[0].stockDespues).toBe(10);
  });

  it('trata stockQty ausente como "sin dato" y escribe el valor de StarPOS', () => {
    const plan = planStockSync(
      [{ id: '1', name: 'Sin dato', barcode: '7790008', inStock: true }],
      [row('7790008', 8)]
    );
    expect(plan.updates[0].stockAntes).toBeNull();
    expect(plan.updates[0].stockDespues).toBe(8);
  });

  it('descarta productos sin id de documento (un path vacío voltea el lote entero)', () => {
    const plan = planStockSync(
      [
        { id: '', name: 'Sin id', barcode: '7790012', stockQty: 0, inStock: false },
        { id: '   ', name: 'Id en blanco', barcode: '7790013', stockQty: 0, inStock: false },
        { id: undefined as any, name: 'Id ausente', barcode: '7790014', stockQty: 0, inStock: false },
        { id: '5', name: 'Id valido', barcode: '7790015', stockQty: 0, inStock: false },
      ],
      [row('7790012', 20), row('7790013', 20), row('7790014', 20), row('7790015', 20)]
    );
    expect(plan.updates).toHaveLength(1);
    expect(plan.updates[0].id).toBe('5');
    for (const u of plan.updates) expect(u.id.trim()).not.toBe('');
  });

  it('junta los productos sin código de barras válido para que el admin los escanee', () => {
    const plan = planStockSync(
      [
        { id: '1', name: 'Sin codigo', price: 1500, inStock: true },
        { id: '2', name: 'Codigo corto', barcode: '123', price: 2000, inStock: true },
        { id: '3', name: 'Codigo con letras', barcode: 'ABC12345', price: 900, inStock: true },
        { id: '4', name: 'Con codigo', barcode: '7790016', price: 800, inStock: true },
        { id: '7790580150433', name: 'Id es el codigo', price: 700, inStock: true },
      ],
      [row('7790016', 10), row('7790580150433', 10)]
    );
    expect(plan.sinBarcode.map(s => s.name)).toEqual(['Sin codigo', 'Codigo corto', 'Codigo con letras']);
    expect(plan.sinBarcode[0].price).toBe(1500);
    // El que tiene el código en el id del documento NO cuenta como sin barcode
    expect(plan.sinBarcode.find(s => s.name === 'Id es el codigo')).toBeUndefined();
  });

  it('no deja un producto sin barcode fuera de la lista por no tener precio', () => {
    const plan = planStockSync([{ id: '1', name: 'Sin precio', inStock: true }], []);
    expect(plan.sinBarcode).toHaveLength(1);
    expect(plan.sinBarcode[0].price).toBe(0);
  });

  it('guarda si el producto sin barcode se está mostrando en la tienda', () => {
    // Ordena la cola del escaneo rápido: primero lo que el cliente ya puede pedir.
    const plan = planStockSync(
      [
        { id: '1', name: 'Visible', inStock: true },
        { id: '2', name: 'Oculto', inStock: false },
        { id: '3', name: 'Sin el campo' },
      ],
      []
    );
    expect(plan.sinBarcode.find(s => s.name === 'Visible')!.inStock).toBe(true);
    expect(plan.sinBarcode.find(s => s.name === 'Oculto')!.inStock).toBe(false);
    expect(plan.sinBarcode.find(s => s.name === 'Sin el campo')!.inStock).toBe(false);
  });

  it('nunca produce un stockQty negativo', () => {
    const plan = planStockSync(
      [
        { id: '1', name: 'Cero', barcode: '7790009', stockQty: 5, inStock: true },
        { id: '2', name: 'Negativo', barcode: '7790010', stockQty: 5, inStock: true },
      ],
      [row('7790009', 0), row('7790010', -1)]
    );
    for (const u of plan.updates) expect(u.stockDespues).toBeGreaterThanOrEqual(0);
  });
});
