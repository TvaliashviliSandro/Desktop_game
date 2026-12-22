// main.gd REGIONS and STORY. Every three beacons the range changes: name, story line, fog colour, fog
// density, sky horizon tint, Hush tint, snow amount scale. Colours are Godot (sRGB) values.
export interface Region {
  name: string;
  line: string;
  fog: [number, number, number];
  fogDensity: number;
  horizon: [number, number, number];
  hush: [number, number, number];
  snow: number;
}

export const REGIONS: Region[] = [
  { name: 'The Foothills of Ash', line: 'Where the lanterns were lit, and the Hush first stirred.', fog: [0.3, 0.33, 0.43], fogDensity: 0.0035, horizon: [0.2, 0.23, 0.33], hush: [0.16, 0.18, 0.26], snow: 0.6 },
  { name: 'The Pale Steps', line: 'Old terraces cut by hands no one remembers. The air grows thin.', fog: [0.36, 0.4, 0.52], fogDensity: 0.0045, horizon: [0.26, 0.3, 0.42], hush: [0.18, 0.2, 0.3], snow: 1.0 },
  { name: 'The Silent Crown', line: 'Ice, wind, and the last light in the world.', fog: [0.45, 0.5, 0.62], fogDensity: 0.006, horizon: [0.34, 0.38, 0.5], hush: [0.22, 0.22, 0.34], snow: 1.6 },
  { name: 'Beyond the Crown', line: 'No map goes further. They climb anyway.', fog: [0.42, 0.38, 0.55], fogDensity: 0.005, horizon: [0.36, 0.3, 0.48], hush: [0.24, 0.16, 0.3], snow: 1.3 },
];

/** One line at each beacon lit: the pilgrims' story, told in fragments. */
export const STORY = [
  '"We carry the last of the fire," said the eldest. "Up is the only way left."',
  'Below, the villages are already quiet. No one looks back.',
  "A bell, older than the mountain's name. It still remembers how to ring.",
  'Someone carved steps here once. The pilgrims walk them without speaking.',
  'The youngest asks if the Hush can climb. No one answers.',
  'The fire gathers strangers out of the snow. They have been waiting.',
  'Above the clouds now. The stars are close enough to hear.',
  'The wind falls silent. Even the Hush seems to listen.',
  'The Crown. Every lantern that was ever carried here, burning at once.',
];
