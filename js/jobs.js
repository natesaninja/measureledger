/** Guided measuring jobs. Lengths are meters. The screen asks what you are measuring, not which meter mode to pick. */
import { leg } from './calc.js';
import { estimateFlooring, estimatePaint } from './estimate.js';
import { M_PER } from './units.js';

const FT2 = M_PER.ft ** 2;
const YD3 = 0.764554858;

const diagram = inner => `<svg class="diagram" viewBox="0 0 240 88" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2">${inner}</svg>`;

export const JOBS = [
  {
    id: 'wall',
    title: 'Wall or length',
    blurb: 'How long is this wall?',
    diagram: diagram('<line x1="28" y1="44" x2="212" y2="44"/><line x1="28" y1="32" x2="28" y2="56"/><line x1="212" y1="32" x2="212" y2="56"/>'),
    steps: [
      { label: 'Length', prompt: 'Aim at the far wall and press the button on your meter.', hint: 'Stand at one end of the wall. Point the laser at the other end.' },
    ],
  },
  {
    id: 'quick',
    title: 'Quick measure',
    blurb: 'One distance, nothing else.',
    diagram: diagram('<line x1="28" y1="44" x2="212" y2="44"/>'),
    steps: [
      { label: 'Distance', prompt: 'Point at the far end and press the button on your meter.', hint: 'One shot. You can type the number if the meter is not connected.' },
    ],
  },
  {
    id: 'floor',
    title: 'Room floor',
    blurb: 'Flooring or carpet.',
    diagram: diagram('<rect x="54" y="16" width="132" height="56" rx="2"/>'),
    steps: [
      { label: 'Length', prompt: 'Measure the length of the room. Aim at the far wall and press the button on your meter.', hint: 'This is the longer side of the floor.' },
      { label: 'Width', prompt: 'Measure the width. Turn and aim at the side wall, then press the button on your meter.', hint: 'This is the shorter side of the floor.' },
    ],
  },
  {
    id: 'paint',
    title: 'Wall paint',
    blurb: 'How much paint for one wall.',
    diagram: diagram('<rect x="70" y="14" width="100" height="60" rx="2"/>'),
    steps: [
      { label: 'Width', prompt: 'Measure across the wall. Aim at the far edge and press the button on your meter.', hint: 'Left to right, not up.' },
      { label: 'Height', prompt: 'Measure from the floor to the top of the wall, then press the button on your meter.', hint: 'If you cannot reach the top, use Height I can\'t reach instead.' },
    ],
  },
  {
    id: 'room',
    title: 'Room size',
    blurb: 'Length, width, and height.',
    diagram: diagram('<path d="M70 30h80v34H70z"/><path d="M70 30l18-12h80l-18 12"/><path d="M150 30l18-12v34l-18 12"/>'),
    steps: [
      { label: 'Length', prompt: 'Measure the length of the room and press the button on your meter.', hint: 'One wall to the opposite wall.' },
      { label: 'Width', prompt: 'Measure the width of the room and press the button on your meter.', hint: 'The other direction across the floor.' },
      { label: 'Height', prompt: 'Measure from the floor to the ceiling and press the button on your meter.', hint: 'Point straight up if you can see the ceiling.' },
    ],
  },
  {
    id: 'concrete',
    title: 'Concrete or gravel',
    blurb: 'How much material fills this space.',
    diagram: diagram('<path d="M64 34h90v30H64z"/><path d="M64 34l20-14h90l-20 14"/><path d="M154 34l20-14v30l-20 14"/>'),
    steps: [
      { label: 'Length', prompt: 'Measure the length of the area and press the button on your meter.', hint: 'The long side of the pad or the hole.' },
      { label: 'Width', prompt: 'Measure the width and press the button on your meter.', hint: 'The short side.' },
      { label: 'Depth', prompt: 'Measure how deep it is and press the button on your meter.', hint: 'Thickness of the concrete, or how deep the gravel goes.' },
    ],
  },
  {
    id: 'height',
    title: 'Height I can\'t reach',
    blurb: 'A ceiling or a wall that is too tall to shoot straight up.',
    diagram: diagram('<path d="M56 70h128L56 18z"/><path d="M56 58h12v12"/>'),
    steps: [
      { label: 'Along the floor', prompt: 'Stand back. Measure along the floor to the wall and press the button on your meter.', hint: 'This is the flat distance from your feet to the wall.' },
      { label: 'Up to the top', prompt: 'From the same spot, aim at the top and press the button on your meter.', hint: 'This shot must be longer than the one along the floor.' },
    ],
  },
];

export function jobById(id) {
  return JOBS.find(j => j.id === id) || null;
}

export function createJob(id) {
  if (!jobById(id)) return null;
  return { id, index: 0, values: [], done: false };
}

export function jobStep(job) {
  const spec = jobById(job?.id);
  if (!spec || job.done) return null;
  const step = spec.steps[job.index];
  if (!step) return null;
  return { ...step, number: job.index + 1, total: spec.steps.length };
}

/** Record one finished length and move to the next step. Partial averages stay outside this function. */
export function acceptShot(job, meters) {
  if (!job || job.done) return job;
  const value = +meters;
  if (!(value > 0)) return job;
  const spec = jobById(job.id);
  const values = job.values.slice();
  values[job.index] = value;
  const next = job.index + 1;
  if (next >= spec.steps.length) return { ...job, values, index: spec.steps.length, done: true };
  return { ...job, values, index: next, done: false };
}

/** Drop the shot you just took, or the last one if the result is already showing. */
export function redoShot(job) {
  if (!job) return job;
  if (job.done) {
    const index = Math.max(0, job.values.length - 1);
    return { ...job, values: job.values.slice(0, index), index, done: false };
  }
  if (job.index > 0 && job.values[job.index] == null) {
    const index = job.index - 1;
    return { ...job, values: job.values.slice(0, index), index, done: false };
  }
  return job;
}

function whole(n) {
  return Math.round(n);
}

export function jobResult(job) {
  if (!job?.done) return null;
  const spec = jobById(job.id);
  const [a, b, c] = job.values;
  if (job.id === 'wall' || job.id === 'quick') {
    return { id: job.id, title: spec.title, kind: 'length', value: a, lengthM: a, sentences: [], materials: null };
  }
  if (job.id === 'floor') {
    const floorM2 = a * b;
    const est = estimateFlooring({ floorM2 }, { waste: 0.1 });
    return {
      id: job.id, title: spec.title, kind: 'area', value: floorM2,
      lengthM: a, widthM: b, floorM2, areaSqFt: est.areaSqFt, withWasteSqFt: est.withWasteSqFt,
      sentences: [], materials: 'floor',
    };
  }
  if (job.id === 'paint') {
    const areaM2 = a * b;
    const paint = estimatePaint({ netWallM2: areaM2, ceilingM2: 0 }, { coats: 2, coverageSqFtPerGal: 350, ceiling: false });
    return {
      id: job.id, title: spec.title, kind: 'area', value: areaM2,
      lengthM: a, heightM: b, areaM2, areaSqFt: areaM2 / FT2, gallons: paint.gallons,
      sentences: [], materials: 'paint',
    };
  }
  if (job.id === 'room') {
    const floorM2 = a * b;
    const volumeM3 = a * b * c;
    return {
      id: job.id, title: spec.title, kind: 'volume', value: volumeM3,
      lengthM: a, widthM: b, heightM: c, floorM2, volumeM3,
      sentences: [], materials: 'room',
    };
  }
  if (job.id === 'concrete') {
    const volumeM3 = a * b * c;
    return {
      id: job.id, title: spec.title, kind: 'volume', value: volumeM3,
      lengthM: a, widthM: b, heightM: c, volumeM3, yards: volumeM3 / YD3,
      sentences: [], materials: 'concrete',
    };
  }
  if (job.id === 'height') {
    const heightM = leg(b, a);
    if (!Number.isFinite(heightM)) {
      return { id: job.id, title: spec.title, kind: 'length', error: 'short', lengthM: a, widthM: b, sentences: [], materials: null };
    }
    return { id: job.id, title: spec.title, kind: 'length', value: heightM, lengthM: a, widthM: b, heightM, sentences: [], materials: null };
  }
  return null;
}

/** Plain sentences. `fmt` turns meters into the user's length unit. `area` and `vol` format m² and m³. */
export function jobSentences(result, { length, area, volume } = {}) {
  if (!result) return [];
  const len = length || (m => `${(m / M_PER.ft).toFixed(1)} ft`);
  const ar = area || (m2 => `${whole(m2 / FT2)} sq ft`);
  const vol = volume || (m3 => `${(m3 / YD3).toFixed(1)} cubic yards`);
  if (result.error === 'short') return ['That second shot is shorter than the first. Stay in the same spot, aim higher, and try again.'];
  if (result.id === 'wall' || result.id === 'quick') return [`This length is ${len(result.value)}.`];
  if (result.id === 'floor') {
    return [`Your floor is ${whole(result.areaSqFt)} sq ft. With 10% waste you'll need about ${whole(result.withWasteSqFt)} sq ft of flooring.`];
  }
  if (result.id === 'paint') {
    return [`This wall is ${whole(result.areaSqFt)} sq ft. Two coats need about ${result.gallons.toFixed(2)} gallons of paint.`];
  }
  if (result.id === 'room') {
    return [`This room is ${len(result.lengthM)} by ${len(result.widthM)} by ${len(result.heightM)}. The floor is ${ar(result.floorM2)}.`];
  }
  if (result.id === 'concrete') {
    return [`You need about ${vol(result.volumeM3)} of concrete or gravel.`];
  }
  if (result.id === 'height') return [`The height is ${len(result.heightM)}.`];
  return [];
}

export { whole as roundSqFt };
