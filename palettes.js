// Palettes: every weather state is a 5-tone ramp (dark -> light) plus a page tint.
// The art is rendered in tone space (0..1) and then mapped onto a ramp with an
// ordered dither, which is what gives the halftone look.

export const PALETTES = {
  mist: {
    page: '#f6cdae',
    tones: ['#8f3f4a', '#c7565c', '#e07a6a', '#f4a37f', '#fbe4c0'],
  },
  clear: {
    page: '#e9e1bf',
    tones: ['#0b3b57', '#12608a', '#1e8fbb', '#7fd3e0', '#fbf3d8'],
  },
  cloudy: {
    page: '#a8b6a6',
    tones: ['#20302f', '#3c5c58', '#5b8079', '#8fb3a8', '#eef2e0'],
  },
  rain: {
    page: '#aeb68e',
    tones: ['#0b1e22', '#1c3a3a', '#3a5c53', '#6c8b74', '#e8f2e2'],
  },
  thunder: {
    page: '#8f96aa',
    tones: ['#101628', '#26304a', '#414f6b', '#7b86a0', '#e9eef5'],
  },
  snow: {
    page: '#dfe8ee',
    tones: ['#2b3f4d', '#48616f', '#7c97a5', '#c3d6df', '#ffffff'],
  },
  sunset: {
    page: '#f0b66f',
    tones: ['#4d171d', '#a9352a', '#d9632f', '#f0a24a', '#ffe9b0'],
  },
  night: {
    page: '#172d46',
    tones: ['#050a18', '#0b1329', '#132a4a', '#2b4a72', '#f9e6a2'],
  },
};

export const INK = '#fbeed3';

export function rampFor(state) {
  return (PALETTES[state] || PALETTES.clear).tones;
}

export function pageFor(state) {
  return (PALETTES[state] || PALETTES.clear).page;
}

function hexToRgb(hex) {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

export function rgbRamp(state) {
  return rampFor(state).map(hexToRgb);
}
