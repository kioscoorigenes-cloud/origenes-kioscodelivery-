import { describe, it, expect } from 'vitest';
import { planStockSync } from '../src/services/starpos';
import type { StarPOSStockRow } from '../src/services/starpos';

/**
 * Interruptor settings/starpos_config.ocultarNegativos.
 * Por defecto false: un negativo es un error de carga del POS, no
 * necesariamente falta de mercaderia, asi que el producto sigue a la venta.
 */

const fila = (code: string, units: number, name = code, id = `uuid-${code}`): StarPOSStockRow => ({
  units,
  units2: 0,
  location: { id: '0', name: 'General' },
  product: { id, code, name },
});

const visibleNegativo = [{ id: '1', name: 'PEPSI X3LT', barcode: '7790001234567', inStock: true }];
const filasNegativas = [fila('7790001234567', -8, 'PEPSI X3LT')];

describe('ocultarNegativos', () => {
  it('por defecto NO oculta: el negativo sigue a la venta', () => {
    const plan = planStockSync(visibleNegativo, filasNegativas);
    expect(plan.negativos).toHaveLength(1);
    expect(plan.ocultarNegativos).toHaveLength(0);
    expect(plan.updates).toHaveLength(0);
  });

  it('con el interruptor explicito en false tampoco', () => {
    const plan = planStockSync(visibleNegativo, filasNegativas, { ocultarNegativos: false });
    expect(plan.ocultarNegativos).toHaveLength(0);
  });

  it('con el interruptor en true lo marca para ocultar', () => {
    const plan = planStockSync(visibleNegativo, filasNegativas, { ocultarNegativos: true });
    expect(plan.ocultarNegativos).toHaveLength(1);
    expect(plan.ocultarNegativos[0]).toEqual({
      id: '1', name: 'PEPSI X3LT', barcode: '7790001234567', units: -8,
    });
    // Sigue apareciendo en la lista de revision del panel.
    expect(plan.negativos).toHaveLength(1);
    // Y nunca se le escribe un stockQty inventado.
    expect(plan.updates).toHaveLength(0);
  });

  it('respeta manualStockOverride aunque el interruptor este en true', () => {
    const plan = planStockSync(
      [{ id: '3006', name: 'HIELO X 1KG', barcode: '7790001234567', inStock: true, manualStockOverride: true }],
      filasNegativas,
      { ocultarNegativos: true }
    );
    expect(plan.ocultarNegativos).toHaveLength(0);
    expect(plan.negativos).toHaveLength(1);
  });

  it('no vuelve a ocultar al que ya estaba oculto', () => {
    const plan = planStockSync(
      [{ id: '1', name: 'PEPSI', barcode: '7790001234567', inStock: false }],
      filasNegativas,
      { ocultarNegativos: true }
    );
    expect(plan.ocultarNegativos).toHaveLength(0);
  });

  it('tambien aplica a los que se cruzan por id de StarPOS', () => {
    const plan = planStockSync(
      [{ id: '4538', name: 'PAN', inStock: true }],
      [fila('5', -1348, 'PAN ESPECIAL ARTESANO', '4538')],
      { ocultarNegativos: true }
    );
    expect(plan.ocultarNegativos).toHaveLength(1);
    expect(plan.ocultarNegativos[0].barcode).toBe('5');
    expect(plan.ocultarNegativos[0].units).toBe(-1348);
  });

  it('y respeta el override tambien en la rama por id', () => {
    const plan = planStockSync(
      [{ id: '4538', name: 'PAN', inStock: true, manualStockOverride: true }],
      [fila('5', -1348, 'PAN ESPECIAL ARTESANO', '4538')],
      { ocultarNegativos: true }
    );
    expect(plan.ocultarNegativos).toHaveLength(0);
  });

  it('el stock positivo no entra nunca en la lista', () => {
    const plan = planStockSync(
      [{ id: '1', name: 'Coca', barcode: '7790001234567', stockQty: 5, inStock: true }],
      [fila('7790001234567', 5)],
      { ocultarNegativos: true }
    );
    expect(plan.ocultarNegativos).toHaveLength(0);
  });

  it('cero no es negativo: lo maneja el umbral normal', () => {
    const plan = planStockSync(
      [{ id: '1', name: 'Coca', barcode: '7790001234567', stockQty: 5, inStock: true }],
      [fila('7790001234567', 0)],
      { ocultarNegativos: true }
    );
    expect(plan.ocultarNegativos).toHaveLength(0);
    expect(plan.updates).toHaveLength(1);
    expect(plan.updates[0].inStockDespues).toBe(false);
  });
});
