import { describe, it, expect } from 'vitest';
import { planStockSync, decidirFuentePrecio, debeBloquearBaja } from '../src/services/starpos';
import type { StarPOSStockRow } from '../src/services/starpos';

/**
 * Los ids de los documentos de la app SON los ids de los articulos de StarPOS.
 * Los articulos que en StarPOS tienen code corto ("3", "8") en vez de EAN nunca
 * van a poder tener barcode, asi que se cruzan por ese id.
 */

const fila = (id: string, code: string, units: number, name = code): StarPOSStockRow => ({
  units,
  units2: 0,
  location: { id: '0', name: 'General' },
  product: { id, code, name },
});

describe('planStockSync: cruce por id de StarPOS', () => {
  it('cruza por id cuando el producto no tiene codigo de barras', () => {
    const plan = planStockSync(
      [{ id: '3006', name: 'HIELO X 1KG', stockQty: 0, inStock: false }],
      [fila('3006', '3', 40, 'HIELO X 1KG')]
    );
    expect(plan.updates).toHaveLength(1);
    expect(plan.updates[0].stockDespues).toBe(40);
    expect(plan.updates[0].inStockDespues).toBe(true);
    expect(plan.updates[0].barcode).toBe('3');
    expect(plan.sinBarcode).toHaveLength(0);
    expect(plan.reactivados).toHaveLength(1);
  });

  it('el caso real: los 5 sin EAN estan negativos, asi que no se tocan', () => {
    const plan = planStockSync(
      [
        { id: '3006', name: 'HIELO X 1KG', stockQty: 5, inStock: true },
        { id: '4538', name: 'PAN', stockQty: 5, inStock: true },
      ],
      [
        fila('3006', '3', -699, 'HIELO X 1KG'),
        fila('4538', '5', -1348, 'PAN ESPECIAL ARTESANO'),
      ]
    );
    expect(plan.updates).toHaveLength(0);
    expect(plan.negativos).toHaveLength(2);
    expect(plan.negativos[0].units).toBe(-699);
    expect(plan.negativos[0].barcode).toBe('3');
  });

  it('respeta manualStockOverride tambien cuando el match es por id', () => {
    const plan = planStockSync(
      [{ id: '9416', name: 'ESPECIES', stockQty: 7, inStock: true, manualStockOverride: true }],
      [fila('9416', '8', 99, 'ESP. PREPIZZA')]
    );
    expect(plan.updates).toHaveLength(0);
    expect(plan.saltadosPorOverride).toHaveLength(1);
    expect(plan.saltadosPorOverride[0].id).toBe('9416');
  });

  it('suma las unidades del mismo id en varias ubicaciones', () => {
    const plan = planStockSync(
      [{ id: '3006', name: 'HIELO', stockQty: 0, inStock: false }],
      [fila('3006', '3', 10, 'HIELO'), fila('3006', '3', 15, 'HIELO')]
    );
    expect(plan.updates[0].stockDespues).toBe(25);
  });

  it('si no cambia nada, cuenta como sin cambios y no escribe', () => {
    const plan = planStockSync(
      [{ id: '3006', name: 'HIELO', stockQty: 40, inStock: true }],
      [fila('3006', '3', 40, 'HIELO')]
    );
    expect(plan.updates).toHaveLength(0);
    expect(plan.sinCambios).toBe(1);
  });

  it('el codigo de barras sigue teniendo prioridad sobre el id', () => {
    const plan = planStockSync(
      [{ id: '3006', name: 'Coca', barcode: '7790001234567', stockQty: 0, inStock: false }],
      [fila('uuid-x', '7790001234567', 8, 'Coca'), fila('3006', '3', 500, 'HIELO')]
    );
    expect(plan.updates).toHaveLength(1);
    expect(plan.updates[0].stockDespues).toBe(8);
    expect(plan.updates[0].barcode).toBe('7790001234567');
  });

  it('un producto con codigo valido que StarPOS no conoce NO se cruza por id', () => {
    // Si tiene EAN y StarPOS no lo tiene, el problema es el codigo: adivinar por
    // id taparia el error y podria traer el stock de otro articulo.
    const plan = planStockSync(
      [{ id: '3006', name: 'Algo', barcode: '7790009999999', stockQty: 0, inStock: false }],
      [fila('3006', '3', 500, 'HIELO')]
    );
    expect(plan.updates).toHaveLength(0);
    expect(plan.sinRegistroEnStarPOS).toBe(1);
  });

  it('sin id conocido sigue cayendo en sinBarcode, como antes', () => {
    const plan = planStockSync(
      [{ id: '999999', name: 'Fantasma', stockQty: 0, inStock: false }],
      [fila('3006', '3', 500, 'HIELO')]
    );
    expect(plan.updates).toHaveLength(0);
    expect(plan.sinBarcode).toHaveLength(1);
    expect(plan.sinRegistroEnStarPOS).toBe(1);
  });

  it('ignora las filas sin id o sin unidades', () => {
    const plan = planStockSync(
      [{ id: '3006', name: 'HIELO', stockQty: 0, inStock: false }],
      [
        { units: 40, product: { id: '', code: '3', name: 'HIELO' } },
        { product: { id: '3006', code: '3', name: 'HIELO' } },
      ]
    );
    expect(plan.updates).toHaveLength(0);
    expect(plan.sinBarcode).toHaveLength(1);
  });
});

describe('decidirFuentePrecio: id de StarPOS', () => {
  const conoce = (b: string) => b === '7790580150433';

  it('usa el id cuando el producto no tiene codigo y StarPOS conoce ese id', () => {
    expect(decidirFuentePrecio(undefined, conoce, true)).toBe('id-starpos');
    expect(decidirFuentePrecio('', conoce, true)).toBe('id-starpos');
    expect(decidirFuentePrecio('3', conoce, true)).toBe('id-starpos');
  });

  it('el codigo de barras gana cuando StarPOS lo conoce', () => {
    expect(decidirFuentePrecio('7790580150433', conoce, true)).toBe('barcode');
  });

  it('con codigo valido desconocido NO cae al id: sigue reportandose', () => {
    expect(decidirFuentePrecio('7790000000001', conoce, true)).toBe('barcode-no-encontrado');
  });

  it('sin codigo y sin id conocido sigue siendo fuzzy', () => {
    expect(decidirFuentePrecio(undefined, conoce, false)).toBe('fuzzy');
    expect(decidirFuentePrecio(undefined, conoce)).toBe('fuzzy');
  });
});

describe('debeBloquearBaja: el match por id es confiable', () => {
  it('no frena una baja fuerte cuando el match es por id de StarPOS', () => {
    expect(debeBloquearBaja('id-starpos', 10000, 2000)).toBe(false);
  });

  it('sigue frenando la baja fuerte en el fuzzy', () => {
    expect(debeBloquearBaja('fuzzy', 10000, 2000)).toBe(true);
  });
});
