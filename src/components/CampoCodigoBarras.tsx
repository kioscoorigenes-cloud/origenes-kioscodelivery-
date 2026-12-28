import React, { useEffect, useRef, useState } from 'react';
import {
  alEntrarTexto,
  puedeGuardar,
  ESPERA_AUTOGUARDADO_MS,
  TIPEO_VACIO,
  type EstadoTipeo,
} from './EscaneoRapido';

/**
 * Campo de código de barras para pistola USB.
 *
 * La pistola se comporta como un teclado: escribe los dígitos de corrido en
 * donde esté el foco. Por eso el campo se auto-enfoca al montarse y se lo
 * devuelve a sí mismo cuando lo pierde, así escanear no requiere tocar nada.
 *
 * Guarda con Enter o, si el lector no manda Enter, solo: cuando el valor tiene
 * 8 a 14 dígitos entrados a ritmo de pistola y pasan 300 ms sin teclas.
 *
 * La lógica de detección vive en EscaneoRapido (alEntrarTexto / puedeGuardar),
 * así los dos caminos de carga se comportan igual y hay un solo lugar testeado.
 */
export const CampoCodigoBarras: React.FC<{
  label: string;
  onCodigo: (code: string) => void;
  disabled?: boolean;
  /** Texto del botón de confirmación. */
  textoBoton?: string;
}> = ({ label, onCodigo, disabled, textoBoton = 'Guardar' }) => {
  const [codigo, setCodigo] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const autoRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tipeoRef = useRef<EstadoTipeo>(TIPEO_VACIO);

  const enfocar = () => inputRef.current?.focus();

  useEffect(() => { if (!disabled) enfocar(); }, [disabled]);
  useEffect(() => () => { if (autoRef.current) clearTimeout(autoRef.current); }, []);

  const limpiarAuto = () => {
    if (autoRef.current) { clearTimeout(autoRef.current); autoRef.current = null; }
  };

  const confirmar = (valor: string) => {
    limpiarAuto();
    if (!puedeGuardar(valor)) return;
    setCodigo('');
    tipeoRef.current = TIPEO_VACIO;
    onCodigo(valor.trim());
  };

  const alTipear = (valor: string) => {
    setCodigo(valor);
    const { estado, autoGuardar } = alEntrarTexto(tipeoRef.current, valor, Date.now());
    tipeoRef.current = estado;
    limpiarAuto();
    if (autoGuardar) {
      autoRef.current = setTimeout(() => confirmar(valor), ESPERA_AUTOGUARDADO_MS);
    }
  };

  return (
    <div
      className="mt-2 space-y-2"
      onPointerDown={e => {
        if (!(e.target as HTMLElement).closest('button, input')) enfocar();
      }}
    >
      {codigo.length > 0 && (
        <div className="text-center bg-slate-900 rounded-xl py-2.5 px-2">
          <p className="text-2xl font-black text-white tracking-[0.15em] tabular-nums break-all leading-tight">
            {codigo}
          </p>
          <p className={`text-[10px] font-black mt-0.5 uppercase tracking-wide ${
            puedeGuardar(codigo) ? 'text-emerald-400' : 'text-slate-400'
          }`}>
            {codigo.trim().length} {codigo.trim().length === 1 ? 'dígito' : 'dígitos'}
            {puedeGuardar(codigo) ? ' · listo' : ' · faltan 8 a 14'}
          </p>
        </div>
      )}
      <input
        ref={inputRef}
        inputMode="numeric"
        autoFocus
        disabled={disabled}
        placeholder="Escaneá con la pistola"
        aria-label={label}
        value={codigo}
        onChange={e => alTipear(e.target.value)}
        onBlur={() => { if (!disabled) setTimeout(enfocar, 0); }}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); confirmar(codigo); } }}
        className="w-full min-h-[48px] px-3 text-base font-black text-center tabular-nums bg-white border-2 border-slate-300 rounded-xl focus:outline-none focus:ring-4 focus:ring-blue-200 focus:border-blue-500 disabled:opacity-50"
      />
      <button
        type="button"
        disabled={disabled || !puedeGuardar(codigo)}
        onClick={() => confirmar(codigo)}
        className="w-full min-h-[44px] text-sm font-black rounded-xl bg-[#1E3A5F] text-white disabled:opacity-40"
      >
        {textoBoton}
      </button>
    </div>
  );
};
