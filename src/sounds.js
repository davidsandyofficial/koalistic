// What a sound block says, kept as plain data until something wants to hear it.

/** Notes down the layers of a sound without making any noise. */
export const recorder = {
  tone: (wave, from, to, length, volume = 0.5) => ({ kind: 'tone', wave, from, to, length, volume }),
  strike: (material, size, volume = 0.7) => ({ kind: 'strike', material, size, volume }),
  hiss: (pitch, length, volume = 0.4) => ({ kind: 'hiss', pitch, length, volume }),
  engine: (cylinders) => ({ kind: 'engine', cylinders }),
  pause: (length) => ({ kind: 'pause', length }),
  file: (name) => ({ kind: 'file', name }),
};
