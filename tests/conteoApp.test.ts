/**
 * Tests del "conteo desde la app": el puente para los productos con stock
 * negativo en StarPOS.
 *
 * Un negativo en el POS significa que se vendio mercaderia que nunca se
 * ingreso, asi que el numero no sirve y el sync no lo escribe. Eso dejaba al
 * producto sin stockQty por tiempo indefinido. Con el conteo, alguien cuenta
 * las unidades en la gondola y ese numero manda —descontandole lo que se siga
 * vendiendo por el POS— hasta que el POS se corrija.
 */
import { describe, it, expect } from 'vitest';
import {
  leerConteoApp,
  ventasPorArticuloDesde,
  resolverStockConConteo,
  planStockSync,
  type ConteoApp,
  type StarPOSTicket,
} from '../src/services/starpos';

const conteo = (cantidad: number, fecha = '2027-01-02T10:00:00.000Z'): ConteoApp => ({
  cantidad,
  fecha,
  admin: 'operador@kiosco',
});

const ticket = (
  id: string,
  timestamp: string,
  lineas: Array<{ product_id: string; units: number }>
): StarPOSTicket => ({
  id,
  ticket_number: id,
  timestamp,
  ticket_lines: lineas.map((l, i) => ({
    id: `${id}-${i}`,
    product_id: l.product_id,
    product_name: 'ARTICULO ' + l.product_id,
    units: l.units,
    price: 1000,
    subtotal: 1000 * l.units,
  })),
  tax_lines: [],
  payments: [],
  subtotal: 0,
  total: 0,
});

describe('leerConteoApp', () => {
  it('lee un conteo bien formado', () => {
    expect(leerConteoApp(conteo(12))).toEqual({
      cantidad: 12,
      fecha: '2027-01-02T10:00:00.000Z',
      admin: 'operador@kiosco',
    });
  });

  it('acepta el conteo en cero', () => {
    expect(leerConteoApp(conteo(0))?.cantidad).toBe(0);
  });

  it('trunca los decimales', () => {
    expect(leerConteoApp({ ...conteo(0), cantidad: 7.8 })?.cantidad).toBe(7);
  });

  it('rechaza basura y campos a medias', () => {
    expect(leerConteoApp(null)).toBeNull();
    expect(leerConteoApp(undefined)).toBeNull();
    expect(leerConteoApp(12)).toBeNull();
    expect(leerConteoApp({})).toBeNull();
    expect(leerConteoApp({ cantidad: 5 })).toBeNull();                       // sin fecha
    expect(leerConteoApp({ cantidad: '5', fecha: '2027-01-02' })).toBeNull(); // cantidad string
    expect(leerConteoApp({ cantidad: -3, fecha: '2027-01-02' })).toBeNull();  // negativa
  });

  it('rechaza una fecha que no parsea', () => {
    // Si pasara, TODAS las ventas históricas contarían como posteriores al
    // conteo y el stock quedaría clavado en 0.
    expect(leerConteoApp({ cantidad: 5, fecha: 'ayer a la tarde' })).toBeNull();
    expect(leerConteoApp({ cantidad: 5, fecha: '   ' })).toBeNull();
  });

  it('tolera que falte el admin', () => {
    expect(leerConteoApp({ cantidad: 5, fecha: '2027-01-02T10:00:00Z' })?.admin).toBe('');
  });
});

describe('ventasPorArticuloDesde', () => {
  const tickets = [
    ticket('t1', '2027-01-02T09:00:00.000Z', [{ product_id: '501', units: 3 }]),  // antes
    ticket('t2', '2027-01-02T11:00:00.000Z', [{ product_id: '501', units: 2 }]),  // después
    ticket('t3', '2027-01-02T12:00:00.000Z', [
      { product_id: '501', units: 1 },
      { product_id: '777', units: 5 },
    ]),
  ];

  it('suma solo lo vendido después del conteo', () => {
    const v = ventasPorArticuloDesde(tickets, '2027-01-02T10:00:00.000Z');
    expect(v.get('501')).toBe(3); // 2 + 1, sin el ticket de las 09:00
    expect(v.get('777')).toBe(5);
  });

  it('el borde es estricto: un ticket en el mismo instante es anterior', () => {
    const v = ventasPorArticuloDesde(
      [ticket('t', '2027-01-02T10:00:00.000Z', [{ product_id: '501', units: 9 }])],
      '2027-01-02T10:00:00.000Z'
    );
    expect(v.get('501')).toBeUndefined();
  });

  it('ignora tickets sin fecha usable en vez de contarlos', () => {
    const v = ventasPorArticuloDesde(
      [ticket('t', 'no es una fecha', [{ product_id: '501', units: 9 }])],
      '2027-01-02T10:00:00.000Z'
    );
    expect(v.size).toBe(0);
  });

  it('ignora líneas sin id o con unidades raras', () => {
    const t = ticket('t', '2027-01-02T12:00:00.000Z', [{ product_id: '501', units: 2 }]);
    t.ticket_lines.push({ id: 'x', product_id: '', product_name: '', units: 5, price: 0, subtotal: 0 });
    t.ticket_lines.push({ id: 'y', product_id: '88', product_name: '', units: -2, price: 0, subtotal: 0 });
    const v = ventasPorArticuloDesde([t], '2027-01-02T10:00:00.000Z');
    expect(v.get('501')).toBe(2);
    expect(v.get('88')).toBeUndefined();
    expect(v.size).toBe(1);
  });

  it('con una fecha inválida devuelve vacío en vez de contar todo', () => {
    expect(ventasPorArticuloDesde(tickets, 'cualquier cosa').size).toBe(0);
  });
});

describe('resolverStockConConteo', () => {
  it('conteo + ventas posteriores: descuenta lo vendido', () => {
    const r = resolverStockConConteo(conteo(10), -4, 3);
    expect(r.stockQty).toBe(7);
    expect(r.inStock).toBe(true);
    expect(r.borrarConteo).toBe(false);
  });

  it('StarPOS corregido: gana StarPOS y el conteo se borra', () => {
    const r = resolverStockConConteo(conteo(10), 25, 3);
    expect(r.stockQty).toBe(25); // no 7: manda el POS
    expect(r.inStock).toBe(true);
    expect(r.borrarConteo).toBe(true);
  });

  it('StarPOS corregido a 0 también borra el conteo', () => {
    const r = resolverStockConConteo(conteo(10), 0, 0);
    expect(r.stockQty).toBe(0);
    expect(r.inStock).toBe(false);
    expect(r.borrarConteo).toBe(true);
  });

  it('conteo 0: el producto se apaga', () => {
    const r = resolverStockConConteo(conteo(0), -4, 0);
    expect(r.stockQty).toBe(0);
    expect(r.inStock).toBe(false);
    expect(r.borrarConteo).toBe(false);
  });

  it('si se vendió más de lo contado, el piso es 0 y no un negativo', () => {
    const r = resolverStockConConteo(conteo(3), -4, 10);
    expect(r.stockQty).toBe(0);
    expect(r.inStock).toBe(false);
  });

  it('el umbral de visibilidad es > 1: con 1 unidad no se ofrece', () => {
    expect(resolverStockConConteo(conteo(1), -4, 0).inStock).toBe(false);
    expect(resolverStockConConteo(conteo(2), -4, 0).inStock).toBe(true);
  });

  it('sin ventas posteriores queda el conteo tal cual', () => {
    expect(resolverStockConConteo(conteo(8), -1, 0).stockQty).toBe(8);
  });
});

describe('planStockSync con conteo desde la app', () => {
  const fila = (code: string, units: number, id = '501') => ({
    units,
    product: { id, code, name: 'CERVEZA BEAGLE' },
  });

  it('el producto contado sale de la lista de negativos y recibe stock', () => {
    const plan = planStockSync(
      [{
        id: 'p1',
        name: 'Cerveza Beagle',
        barcode: '7790001112223',
        stockQty: null as unknown as number,
        inStock: false,
        conteoApp: conteo(10),
      }],
      [fila('7790001112223', -4)],
      { ventasPorArticulo: new Map([['501', 3]]) }
    );

    expect(plan.negativos).toHaveLength(0);
    expect(plan.contados).toHaveLength(1);
    expect(plan.contados[0]).toMatchObject({
      id: 'p1',
      unitsStarpos: -4,
      contado: 10,
      vendidasDesdeConteo: 3,
      stockDespues: 7,
      inStockDespues: true,
    });
    expect(plan.updates).toHaveLength(1);
    expect(plan.updates[0].stockDespues).toBe(7);
    expect(plan.reactivados).toHaveLength(1); // estaba apagado y se prende
  });

  it('sin conteo, un negativo sigue yendo a la lista de negativos', () => {
    const plan = planStockSync(
      [{ id: 'p1', name: 'Cerveza Beagle', barcode: '7790001112223', inStock: false }],
      [fila('7790001112223', -4)]
    );
    expect(plan.contados).toHaveLength(0);
    expect(plan.negativos).toHaveLength(1);
    expect(plan.updates).toHaveLength(0);
  });

  it('StarPOS corregido: el conteo se marca para borrar y manda el POS', () => {
    const plan = planStockSync(
      [{
        id: 'p1',
        name: 'Cerveza Beagle',
        barcode: '7790001112223',
        stockQty: 7,
        inStock: true,
        conteoApp: conteo(10),
      }],
      [fila('7790001112223', 25)]
    );

    expect(plan.conteosResueltos).toHaveLength(1);
    expect(plan.conteosResueltos[0]).toMatchObject({ id: 'p1', units: 25 });
    expect(plan.contados).toHaveLength(0);
    expect(plan.negativos).toHaveLength(0);
    expect(plan.updates[0].stockDespues).toBe(25); // el del POS, no el conteo
  });

  it('conteo 0 con StarPOS negativo: el producto se apaga', () => {
    const plan = planStockSync(
      [{
        id: 'p1',
        name: 'Cerveza Beagle',
        barcode: '7790001112223',
        stockQty: 5,
        inStock: true,
        conteoApp: conteo(0),
      }],
      [fila('7790001112223', -4)]
    );
    expect(plan.contados[0].stockDespues).toBe(0);
    expect(plan.updates[0].inStockDespues).toBe(false);
    expect(plan.ocultados).toHaveLength(1);
  });

  it('manualStockOverride le gana al conteo', () => {
    const plan = planStockSync(
      [{
        id: 'p1',
        name: 'Cerveza Beagle',
        barcode: '7790001112223',
        inStock: true,
        manualStockOverride: true,
        conteoApp: conteo(10),
      }],
      [fila('7790001112223', -4)]
    );
    expect(plan.contados).toHaveLength(0);
    expect(plan.updates).toHaveLength(0);
    expect(plan.negativos).toHaveLength(1); // sigue reportándose
  });

  it('un conteo con la fecha rota se ignora: el producto vuelve a negativos', () => {
    const plan = planStockSync(
      [{
        id: 'p1',
        name: 'Cerveza Beagle',
        barcode: '7790001112223',
        inStock: false,
        conteoApp: { cantidad: 10, fecha: 'ayer', admin: 'x' },
      }],
      [fila('7790001112223', -4)]
    );
    expect(plan.contados).toHaveLength(0);
    expect(plan.negativos).toHaveLength(1);
  });

  it('si el stock contado ya coincide, no se escribe nada', () => {
    const plan = planStockSync(
      [{
        id: 'p1',
        name: 'Cerveza Beagle',
        barcode: '7790001112223',
        stockQty: 7,
        inStock: true,
        conteoApp: conteo(10),
      }],
      [fila('7790001112223', -4)],
      { ventasPorArticulo: new Map([['501', 3]]) }
    );
    expect(plan.contados).toHaveLength(1);
    expect(plan.updates).toHaveLength(0);
    expect(plan.sinCambios).toBe(1);
  });

  it('también funciona cuando el match es por id de StarPOS, sin código', () => {
    const plan = planStockSync(
      [{ id: '501', name: 'Cerveza Beagle', inStock: false, conteoApp: conteo(10) }],
      [{ units: -4, product: { id: '501', code: '3', name: 'CERVEZA' } }],
      { ventasPorArticulo: new Map([['501', 2]]) }
    );
    expect(plan.negativos).toHaveLength(0);
    expect(plan.contados[0].stockDespues).toBe(8);
  });
});
