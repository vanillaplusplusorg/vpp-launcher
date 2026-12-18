'use strict';

(() => {
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h, s, l = (max + min) / 2;
    if (max === min) h = s = 0;
    else {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      switch (max) {
        case r: h = (g - b) / d + (g < b ? 6 : 0); break;
        case g: h = (b - r) / d + 2; break;
        case b: h = (r - g) / d + 4; break;
      }
      h /= 6;
    }
    return [h * 360, s, l];
  }

  function hslToRgb(h, s, l) {
    h /= 360;
    let r, g, b;
    if (s === 0) r = g = b = l;
    else {
      const hue2rgb = (p, q, t) => {
        if (t < 0) t += 1;
        if (t > 1) t -= 1;
        if (t < 1/6) return p + (q - p) * 6 * t;
        if (t < 1/2) return q;
        if (t < 2/3) return p + (q - p) * (2/3 - t) * 6;
        return p;
      };
      const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
      const p = 2 * l - q;
      r = hue2rgb(p, q, h + 1/3);
      g = hue2rgb(p, q, h);
      b = hue2rgb(p, q, h - 1/3);
    }
    return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
  }

  function accentText(rgb, isLight) {
    if (!isLight) return `color-mix(in srgb, rgb(${rgb.join(' ')}) 65%, white)`;
    const [h, s] = rgbToHsl(...rgb);
    const lightness = h >= 35 && h <= 165 ? 0.25 : 0.32;
    // Gray has no hue; increasing its saturation would invent a red accent.
    const saturation = s < 0.05 ? s : Math.min(0.85, Math.max(0.55, s * 0.9));
    return `rgb(${hslToRgb(h, saturation, lightness).join(' ')})`;
  }

  function petalShade(rgb, shade) {
    const target = shade < 0 ? 0 : 255;
    return `rgb(${rgb.map(c => Math.round(c + (target - c) * Math.abs(shade))).join(', ')})`;
  }

  function buttonText(rgb) {
    const [r, g, b] = rgb.map(value => {
      const channel = value / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return luminance + 0.05 >= Math.sqrt(0.05 * 1.05) ? '#000000' : '#ffffff';
  }

  function rgbToHsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let h = 0;
    if (d) {
      if (max === r) h = ((g - b) / d) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h = (h * 60 + 360) % 360;
    }
    return [h, max === 0 ? 0 : d / max, max];
  }

  function hsvToRgb(h, s, v) {
    const c = v * s;
    const hp = ((h % 360) + 360) % 360 / 60;
    const x = c * (1 - Math.abs(hp % 2 - 1));
    const m = v - c;
    let r = 0, g = 0, bl = 0;
    if (hp < 1) [r, g, bl] = [c, x, 0];
    else if (hp < 2) [r, g, bl] = [x, c, 0];
    else if (hp < 3) [r, g, bl] = [0, c, x];
    else if (hp < 4) [r, g, bl] = [0, x, c];
    else if (hp < 5) [r, g, bl] = [x, 0, c];
    else [r, g, bl] = [c, 0, x];
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((bl + m) * 255)];
  }

  function computeSmoke(rgb, isLight) {
    if (isLight) return [248, 248, 250];
    if (rgb[0] === 244 && rgb[1] === 168 && rgb[2] === 190) return [22, 12, 16];
    const [h, s] = rgbToHsl(...rgb);
    if (s < 0.05) return [17, 17, 19];
    const targetSat = Math.min(0.32, Math.max(0.18, s * 0.38));
    return hslToRgb(h, targetSat, 0.068);
  }

  const rgbHex = rgb => '#' + rgb.map(n => Number(n).toString(16).padStart(2, '0')).join('');
  const hexRgb = hex => [0, 2, 4].map(i => parseInt(String(hex).replace('#', '').slice(i, i + 2), 16));

  const colors = { rgbToHsl, hslToRgb, rgbToHsv, hsvToRgb, accentText, petalShade, buttonText, computeSmoke, rgbHex, hexRgb };
  if (typeof module !== 'undefined' && module.exports) module.exports = colors;
  else window.launcherColors = colors;
})();
