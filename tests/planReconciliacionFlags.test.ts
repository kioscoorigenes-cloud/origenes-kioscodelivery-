import { describe, it, expect } from 'vitest';
import { planReconciliacionFlags } from '../src/services/starpos';

describe('planReconciliacionFlags', () => {
  it('deja vigente el flag cuyo producto sigue bloqueado', () => {
    const { aResolver, vigentes } = planReconciliacionFlags(
      [{ id: 'p1', productId: 'p1' }],
      new Set(['p1'])
    );
    expect(vigentes).toEqual(['p1']);
    expect(aResolver).toEqual([]);
  });

  it('resuelve el flag cuyo producto ya no tiene baja > 30%', () => {
    const { aResolver, vigentes } = planReconciliacionFlags(
      [{ id: 'p1', productId: 'p1' }],
      new Set(['p2'])
    );
    expect(aResolver).toEqual(['p1']);
    expect(vigentes).toEqual([]);
  });

  it('resuelve el flag de un producto que ya no existe', () => {
    // Un producto borrado nunca entra en bloqueadosAhora.
    const { aResolver } = planReconciliacionFlags(
      [{ id: 'borrado', productId: 'borrado' }],
      new Set(['p1', 'p2'])
    );
    expect(aResolver).toEqual(['borrado']);
  });

  it('usa el id del documento cuando el flag viejo no tiene productId', () => {
    const { vigentes } = planReconciliacionFlags(
      [{ id: 'p1' }],
      new Set(['p1'])
    );
    expect(vigentes).toEqual(['p1']);
  });

  it('separa vigentes de resueltos en una tanda mezclada', () => {
    const { aResolver, vigentes } = planReconciliacionFlags(
      [
        { id: 'a', productId: 'a' },
        { id: 'b', productId: 'b' },
        { id: 'c', productId: 'c' },
        { id: 'd', productId: 'd' },
      ],
      new Set(['b', 'd'])
    );
    expect(vigentes).toEqual(['b', 'd']);
    expect(aResolver).toEqual(['a', 'c']);
  });

  it('no resuelve nada si no hay flags pendientes', () => {
    const { aResolver, vigentes } = planReconciliacionFlags([], new Set(['p1']));
    expect(aResolver).toEqual([]);
    expect(vigentes).toEqual([]);
  });

  it('resuelve todo cuando no hay ningun bloqueo vigente', () => {
    const { aResolver } = planReconciliacionFlags(
      [{ id: 'a', productId: 'a' }, { id: 'b', productId: 'b' }],
      new Set()
    );
    expect(aResolver).toEqual(['a', 'b']);
  });

  it('respeta el productId cuando difiere del id del documento', () => {
    // Defensivo: si algún flag quedó escrito con otro id de documento,
    // lo que manda para decidir es el producto al que apunta.
    const { vigentes, aResolver } = planReconciliacionFlags(
      [{ id: 'doc-raro', productId: 'p9' }],
      new Set(['p9'])
    );
    expect(vigentes).toEqual(['doc-raro']);
    expect(aResolver).toEqual([]);
  });
});
