const { create } = require('qrcode/lib/core/qrcode');
/* Four quiet modules all around. The SVG interpolates numeric geometry only. */
globalThis.qrImage = function qrImage(url) {
  const text = String(url);
  let parsed;
  try { parsed = new URL(text); } catch { return ''; }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';

  let modules;
  try { modules = create(text, { errorCorrectionLevel: 'M' }).modules; } catch { return ''; }
  const dimension = modules.size + 8;
  const strokes = [];
  for (let row = 0; row < modules.size; row++) {
    let start = -1;
    for (let column = 0; column <= modules.size; column++) {
      const dark = column < modules.size && modules.get(row, column);
      if (dark && start < 0) start = column;
      if (!dark && start >= 0) {
        strokes.push('M' + (4 + start) + ',' + (4 + row) + 'h' + (column - start) + 'v1H' + (4 + start) + 'z');
        start = -1;
      }
    }
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="QR code for this link" width="256" height="256" viewBox="0 0 ' + dimension + ' ' + dimension + '" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path fill="#112c37" d="' + strokes.join('') + '"/></svg>';
};
