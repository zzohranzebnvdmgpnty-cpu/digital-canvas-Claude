const byte = v => Math.round(v * 255).toString(16).padStart(2, '0').toUpperCase();

/** All components are 0...1. */
export function hsvToHex({ h, s, v }) {
  const f = n => { const k = (n + h * 6) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return '#' + byte(f(5)) + byte(f(3)) + byte(f(1));
}

/** Grays have no hue of their own, so they keep `fallbackHue`. */
export function hexToHsv(hex, fallbackHue = 0) {
  const digits = /^\s*#?([0-9a-f]{6})\s*$/i.exec(hex)?.[1];
  if (!digits) return null;
  const n = parseInt(digits, 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const v = Math.max(r, g, b), c = v - Math.min(r, g, b);
  if (!c) return { h: fallbackHue, s: 0, v };
  const h = v === r ? (g - b) / c : v === g ? 2 + (b - r) / c : 4 + (r - g) / c;
  return { h: ((h + 6) % 6) / 6, s: c / v, v };
}
