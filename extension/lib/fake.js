// Made-up parts, scaled to the video length. No key or internet needed.
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function fakeParts(duration) {
  const at = (fraction) => clock(duration * fraction);
  return [
    { start: at(0), end: at(0.2), feeling: 'calm, lonely', energy: 2, canLoop: true },
    { start: at(0.2), end: at(0.5), feeling: 'tension rising', energy: 5, canLoop: false },
    { start: at(0.5), end: at(0.8), feeling: 'heroic, explosive', energy: 9, canLoop: true },
    { start: at(0.8), end: at(1), feeling: 'bittersweet release', energy: 4, canLoop: false },
  ];
}
