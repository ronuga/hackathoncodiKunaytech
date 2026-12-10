const FONT: Record<string, string[]> = {
  A: ['010', '101', '111', '101', '101'],
  B: ['110', '101', '110', '101', '110'],
  C: ['011', '100', '100', '100', '011'],
  D: ['110', '101', '101', '101', '110'],
  E: ['111', '100', '111', '100', '111'],
  F: ['111', '100', '111', '100', '100'],
  G: ['011', '100', '101', '101', '011'],
  H: ['101', '101', '111', '101', '101'],
  I: ['111', '010', '010', '010', '111'],
  J: ['001', '001', '001', '101', '010'],
  K: ['101', '110', '100', '110', '101'],
  L: ['100', '100', '100', '100', '111'],
  M: ['101', '111', '111', '101', '101'],
  N: ['110', '101', '101', '101', '101'],
  O: ['010', '101', '101', '101', '010'],
  P: ['110', '101', '110', '100', '100'],
  Q: ['010', '101', '101', '110', '011'],
  R: ['110', '101', '110', '101', '101'],
  S: ['011', '100', '010', '001', '110'],
  T: ['111', '010', '010', '010', '010'],
  U: ['101', '101', '101', '101', '111'],
  V: ['101', '101', '101', '101', '010'],
  W: ['101', '101', '111', '111', '101'],
  X: ['101', '101', '010', '101', '101'],
  Y: ['101', '101', '010', '010', '010'],
  Z: ['111', '001', '010', '100', '111'],
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['110', '001', '010', '100', '111'],
  '3': ['110', '001', '010', '001', '110'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '110', '001', '110'],
  '6': ['011', '100', '111', '101', '111'],
  '7': ['111', '001', '010', '010', '010'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '110'],
};
const SKIP = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y', 'the', 'and']);

export function logoLetters(name: string): string {
  const words = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter((w) => w && !SKIP.has(w.toLowerCase()));
  const first = words[0]?.[0] ?? 'C';
  const second = words.length > 1 ? words[words.length - 1][0] : (words[0]?.[1] ?? 'O');
  return first + second;
}

export function dotsLogo(name: string): boolean[] {
  const [a, b] = logoLetters(name);
  const ga = FONT[a] ?? FONT['C'];
  const gb = FONT[b] ?? FONT['O'];
  const dots: boolean[] = [];
  for (let row = 0; row < 5; row++) {
    for (const bit of `${ga[row]}0${gb[row]}`) dots.push(bit === '1');
  }
  return dots;
}

export interface PlacedDot {
  cx: number;
  cy: number;
  r: number;
  on: boolean;
}

export function placeDots(name: string, at: number, side: number): PlacedDot[] {
  const pitch = (side - 1.2) / 7;
  return dotsLogo(name).map((on, i) => {
    const col = i % 7;
    const row = (i - col) / 7;
    return {
      cx: at + 0.6 + pitch * (col + 0.5),
      cy: at + side / 2 + (row - 2) * pitch,
      r: pitch * 0.36,
      on,
    };
  });
}
