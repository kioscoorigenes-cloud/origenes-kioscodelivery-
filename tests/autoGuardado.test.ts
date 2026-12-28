import { describe, it, expect } from 'vitest';
import {
  alEntrarTexto,
  decidirAutoGuardado,
  puedeGuardar,
  MAX_GAP_PISTOLA_MS,
  TIPEO_VACIO,
  type EstadoTipeo,
} from '../src/components/EscaneoRapido';

/**
 * Simula a la pistola USB escribiendo un código caracter por caracter, que es
 * exactamente como la ve el navegador: un teclado muy rápido.
 *
 * Devuelve, por cada tecla, si en ese momento se habría programado el
 * autoguardado. Lo que importa es el ÚLTIMO valor: el componente reinicia la
 * espera de 300 ms en cada tecla, así que solo se guarda lo que quedó cuando
 * dejaron de entrar teclas.
 */
function tipear(texto: string, gapMs: number, desde = 1_000_000) {
  let estado: EstadoTipeo = TIPEO_VACIO;
  let t = desde;
  const pasos: { valor: string; autoGuardar: boolean }[] = [];
  for (let i = 1; i <= texto.length; i++) {
    const valor = texto.slice(0, i);
    const r = alEntrarTexto(estado, valor, t, MAX_GAP_PISTOLA_MS);
    estado = r.estado;
    pasos.push({ valor, autoGuardar: r.autoGuardar });
    t += gapMs;
  }
  return pasos;
}

describe('puedeGuardar (lo que se exige cuando SÍ llega el Enter)', () => {
  it('acepta de 8 a 14 dígitos', () => {
    expect(puedeGuardar('12345678')).toBe(true);
    expect(puedeGuardar('7790895000123')).toBe(true);
    expect(puedeGuardar('12345678901234')).toBe(true);
  });

  it('rechaza lo que no es un código', () => {
    expect(puedeGuardar('1234567')).toBe(false);       // 7 dígitos
    expect(puedeGuardar('123456789012345')).toBe(false); // 15 dígitos
    expect(puedeGuardar('')).toBe(false);
    expect(puedeGuardar('77908-95000123')).toBe(false);
    expect(puedeGuardar('abc12345')).toBe(false);
  });

  it('ignora espacios alrededor', () => {
    expect(puedeGuardar('  7790895000123  ')).toBe(true);
  });
});

describe('decidirAutoGuardado', () => {
  it('guarda si entró de una, sin teclas intermedias (pegado o cámara)', () => {
    expect(decidirAutoGuardado('7790895000123', [])).toBe(true);
  });

  it('guarda a ritmo de pistola', () => {
    expect(decidirAutoGuardado('7790895000123', Array(12).fill(15))).toBe(true);
  });

  it('NO guarda a ritmo humano: ahí se espera el Enter o el botón', () => {
    expect(decidirAutoGuardado('7790895000123', Array(12).fill(300))).toBe(false);
  });

  it('tolera un tirón aislado: usa la mediana, no el máximo', () => {
    // El navegador se trabó una vez en medio de la ráfaga.
    const gaps = [15, 15, 15, 400, 15, 15, 15, 15, 15, 15, 15, 15];
    expect(decidirAutoGuardado('7790895000123', gaps)).toBe(true);
  });

  it('nunca guarda algo que no tiene forma de código, por rápido que entre', () => {
    expect(decidirAutoGuardado('1234567', Array(6).fill(10))).toBe(false);
    expect(decidirAutoGuardado('123456789012345', Array(14).fill(10))).toBe(false);
  });
});

describe('escaneo con pistola SIN Enter', () => {
  it('no dispara en el octavo dígito: espera a que termine el EAN-13', () => {
    const pasos = tipear('7790895000123', 15);
    // A los 8 dígitos el formato ya es válido, y ese es justo el riesgo.
    const octavo = pasos[7];
    expect(octavo.valor).toBe('77908950');
    expect(octavo.autoGuardar).toBe(true);
    // Pero como siguieron entrando teclas, la espera se reinicia y lo que
    // termina guardándose es el código completo.
    const ultimo = pasos[pasos.length - 1];
    expect(ultimo.valor).toBe('7790895000123');
    expect(ultimo.autoGuardar).toBe(true);
  });

  it('un código de 13 dígitos queda listo para guardarse solo al terminar', () => {
    const pasos = tipear('7790580153397', 12);
    expect(pasos[pasos.length - 1]).toEqual({ valor: '7790580153397', autoGuardar: true });
  });

  it('los primeros 7 dígitos nunca disparan nada', () => {
    const pasos = tipear('7790895000123', 15);
    expect(pasos.slice(0, 7).every(p => p.autoGuardar === false)).toBe(true);
  });
});

describe('tipeo humano SIN Enter', () => {
  it('no guarda solo en ningún momento: hace falta Enter o el botón', () => {
    const pasos = tipear('7790895000123', 320);
    expect(pasos.some(p => p.autoGuardar)).toBe(false);
    // Pero el valor final sí es guardable cuando el humano aprieta Enter.
    expect(puedeGuardar(pasos[pasos.length - 1].valor)).toBe(true);
  });

  it('tampoco guarda al pasar por los 8 dígitos, que es el corte peligroso', () => {
    const pasos = tipear('7790895000123', 320);
    expect(pasos[7].valor).toBe('77908950');
    expect(pasos[7].autoGuardar).toBe(false);
  });
});

describe('alEntrarTexto', () => {
  it('vaciar el campo corta la racha: lo que viene después es entrada nueva', () => {
    const rapido = alEntrarTexto(TIPEO_VACIO, '7', 1000);
    const borrado = alEntrarTexto(rapido.estado, '', 1100);
    expect(borrado.estado.tiempos).toEqual([]);
    expect(borrado.autoGuardar).toBe(false);
  });

  it('acumula los momentos de cada tecla', () => {
    let e = TIPEO_VACIO;
    e = alEntrarTexto(e, '7', 1000).estado;
    e = alEntrarTexto(e, '77', 1015).estado;
    e = alEntrarTexto(e, '779', 1030).estado;
    expect(e.tiempos).toEqual([1000, 1015, 1030]);
    expect(e.valor).toBe('779');
  });

  it('no deja crecer la lista de tiempos sin límite', () => {
    let e = TIPEO_VACIO;
    for (let i = 0; i < 50; i++) e = alEntrarTexto(e, 'x'.repeat(i + 1), 1000 + i * 10).estado;
    expect(e.tiempos.length).toBeLessThanOrEqual(20);
  });

  it('no muta el estado anterior', () => {
    const previo: EstadoTipeo = { valor: '77', tiempos: [1000, 1015] };
    alEntrarTexto(previo, '779', 1030);
    expect(previo.tiempos).toEqual([1000, 1015]);
    expect(previo.valor).toBe('77');
  });
});
