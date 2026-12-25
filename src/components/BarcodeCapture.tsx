import React, { useEffect, useRef, useState } from 'react';

/**
 * Captura de código de barras: pistola USB/Bluetooth (tipeo + Enter), cámara
 * del celular (BarcodeDetector nativo) o tipeado a mano.
 *
 * Solo captura y avisa el código por onDetected; no sabe qué se hace con él.
 */
export const BarcodeCapture: React.FC<{
  onDetected: (code: string) => void;
  onCancel: () => void;
  label?: string;
}> = ({ onDetected, onCancel, label }) => {
  const [manual, setManual] = useState('');
  const [camaraAbierta, setCamaraAbierta] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const BARCODE_RE = /^\d{8,14}$/;

  const confirmar = (code: string) => {
    const limpio = code.trim();
    if (!BARCODE_RE.test(limpio)) {
      setError('El código tiene que ser de 8 a 14 dígitos.');
      return;
    }
    setError(null);
    onDetected(limpio);
  };

  // Cámara: mismo flujo que el scanner del formulario de productos.
  useEffect(() => {
    if (!camaraAbierta) return;
    const video = videoRef.current;
    if (!video) return;

    let stream: MediaStream | null = null;
    let animFrameId: number | null = null;
    let stopped = false;

    const startCamera = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }
        });
        if (stopped) { stream.getTracks().forEach(t => t.stop()); return; }
        video.srcObject = stream;
        await video.play();

        if ('BarcodeDetector' in window) {
          const detector = new (window as any).BarcodeDetector({
            formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39']
          });
          const scan = async () => {
            if (stopped) return;
            try {
              const barcodes = await detector.detect(video);
              if (barcodes.length > 0) {
                confirmar(barcodes[0].rawValue);
                setCamaraAbierta(false);
                return;
              }
            } catch { /* un frame ilegible no es un error */ }
            animFrameId = requestAnimationFrame(scan);
          };
          animFrameId = requestAnimationFrame(scan);
        } else {
          setError('Este navegador no detecta códigos con la cámara. Escaneá con la pistola o escribilo.');
        }
      } catch {
        setError('No se pudo acceder a la cámara.');
        setCamaraAbierta(false);
      }
    };

    startCamera();

    return () => {
      stopped = true;
      if (animFrameId) cancelAnimationFrame(animFrameId);
      if (stream) stream.getTracks().forEach(t => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camaraAbierta]);

  return (
    <div className="mt-2 bg-blue-50/60 border border-blue-200 rounded-xl p-3 space-y-2">
      {label && <p className="text-[10.5px] font-black text-blue-900 uppercase tracking-wide">{label}</p>}

      <div className="flex gap-1.5">
        <input
          inputMode="numeric"
          autoFocus
          placeholder="Escaneá o escribí el código"
          aria-label="Código de barras"
          value={manual}
          onChange={e => { setManual(e.target.value); setError(null); }}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); confirmar(manual); } }}
          className="flex-1 min-h-[40px] px-2 text-xs font-bold bg-white border border-blue-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-400"
        />
        <button
          type="button"
          onClick={() => { setError(null); setCamaraAbierta(v => !v); }}
          className="min-h-[40px] px-3 bg-blue-600 text-white rounded-lg text-[11px] font-black shrink-0"
          title="Escanear con la cámara del celular"
        >
          📱 Cámara
        </button>
      </div>

      {camaraAbierta && (
        <div className="bg-white border border-blue-200 rounded-lg p-2 text-center">
          <div className="w-full aspect-video bg-slate-900 rounded-lg overflow-hidden">
            <video ref={videoRef} className="w-full h-full object-cover" />
          </div>
          <p className="text-[10px] text-blue-500 font-semibold mt-1.5">
            Apuntá la cámara al código de barras del producto
          </p>
        </div>
      )}

      {error && <p className="text-[11px] font-bold text-red-600">{error}</p>}

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => confirmar(manual)}
          className="min-h-[40px] px-3 text-[11px] font-black rounded-lg bg-[#1E3A5F] text-white"
        >
          Guardar código
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="min-h-[40px] px-3 text-[11px] font-black rounded-lg border border-slate-300 text-slate-600"
        >
          Cancelar
        </button>
      </div>

      <p className="text-[10px] text-blue-500 font-semibold">
        💡 En la PC escaneá con la pistola: el código aparece solo y se guarda con Enter.
      </p>
    </div>
  );
};
