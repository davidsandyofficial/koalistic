// Real materials. One word decides how a thing weighs, slides, bounces, sounds and looks.
//
//   density   kg/m^3
//   friction  sliding friction coefficient, dry, against the same kind of surface
//   bounce    coefficient of restitution at gentle speeds
//   stiff     Young's modulus, Pa          (sets the pitch of a knock)
//   squash    Poisson's ratio
//   loss      damping loss factor          (sets how long it rings)
//   tough     energy to open a crack, J/m^2, along the grain for wood (what it takes to break)
//   roll      rolling resistance, as a fraction of the radius
//   color     diffuse colour, or the metal's reflection colour, as sRGB
//   rough     microfacet roughness from 0 (mirror) to 1 (chalk)
//   metal     true for metals
//   pattern   which procedural surface to grow, and `grain`, its real size in metres
//   clear     how much light goes through, with `ior` and `tint` (light left after 1 m)
//   soft      how far light spreads under the surface, in metres
//
// The figures are typical handbook values. Real samples vary, so treat them as a good
// starting point and use `like` to make your own.

const table = {
  steel: { density: 7850, tough: 150000, friction: 0.57, bounce: 0.72, stiff: 200e9, squash: 0.29, loss: 0.0002, roll: 0.0005, color: '#c6c5c1', metal: true, rough: 0.28, pattern: 'brushed', grain: 0.25 },
  iron: { density: 7870, tough: 20000, friction: 0.6, bounce: 0.6, stiff: 120e9, squash: 0.26, loss: 0.003, roll: 0.001, color: '#8f8a85', metal: true, rough: 0.55, pattern: 'cast', grain: 0.3 },
  rust: { density: 7000, tough: 3000, friction: 0.7, bounce: 0.35, stiff: 100e9, squash: 0.27, loss: 0.02, roll: 0.004, color: '#7a3f22', rough: 0.85, pattern: 'rust', grain: 0.6 },
  aluminium: { density: 2700, tough: 25000, friction: 0.5, bounce: 0.65, stiff: 69e9, squash: 0.33, loss: 0.0003, roll: 0.001, color: '#e9eaeb', metal: true, rough: 0.3, pattern: 'brushed', grain: 0.25 },
  copper: { density: 8960, tough: 80000, friction: 0.5, bounce: 0.55, stiff: 117e9, squash: 0.34, loss: 0.002, roll: 0.001, color: '#f0a98c', metal: true, rough: 0.24, pattern: 'polished', grain: 0.4 },
  brass: { density: 8500, tough: 40000, friction: 0.45, bounce: 0.6, stiff: 100e9, squash: 0.34, loss: 0.0004, roll: 0.001, color: '#e6c56e', metal: true, rough: 0.2, pattern: 'polished', grain: 0.4 },
  gold: { density: 19300, tough: 100000, friction: 0.45, bounce: 0.4, stiff: 79e9, squash: 0.42, loss: 0.0007, roll: 0.001, color: '#ffd891', metal: true, rough: 0.16, pattern: 'polished', grain: 0.4 },
  silver: { density: 10490, tough: 80000, friction: 0.45, bounce: 0.5, stiff: 83e9, squash: 0.37, loss: 0.0005, roll: 0.001, color: '#fbf9f4', metal: true, rough: 0.14, pattern: 'polished', grain: 0.4 },
  chrome: { density: 7190, tough: 20000, friction: 0.41, bounce: 0.7, stiff: 279e9, squash: 0.21, loss: 0.0005, roll: 0.0005, color: '#c8cacb', metal: true, rough: 0.04, pattern: 'smooth', grain: 1 },

  oak: { density: 720, tough: 350, friction: 0.45, bounce: 0.5, stiff: 12e9, squash: 0.35, loss: 0.012, roll: 0.005, color: '#9a6d42', rough: 0.55, pattern: 'wood', grain: 0.5 },
  pine: { density: 510, tough: 220, friction: 0.45, bounce: 0.45, stiff: 9e9, squash: 0.35, loss: 0.014, roll: 0.006, color: '#c99a62', rough: 0.6, pattern: 'wood', grain: 0.45 },
  walnut: { density: 640, tough: 300, friction: 0.42, bounce: 0.48, stiff: 11.6e9, squash: 0.35, loss: 0.012, roll: 0.005, color: '#5c3d28', rough: 0.42, pattern: 'wood', grain: 0.5 },
  bark: { density: 420, tough: 60, friction: 0.7, bounce: 0.25, stiff: 1e9, squash: 0.3, loss: 0.06, roll: 0.03, color: '#5d4a3a', rough: 0.95, pattern: 'bark', grain: 0.5 },
  cork: { density: 180, tough: 120, friction: 0.65, bounce: 0.6, stiff: 0.02e9, squash: 0.1, loss: 0.15, roll: 0.01, color: '#b98d5c', rough: 0.9, pattern: 'speckle', grain: 0.12 },
  cardboard: { density: 200, tough: 900, friction: 0.45, bounce: 0.25, stiff: 0.8e9, squash: 0.3, loss: 0.08, roll: 0.01, color: '#b08a5e', rough: 0.9, pattern: 'paper', grain: 0.4 },
  paper: { density: 800, tough: 700, friction: 0.45, bounce: 0.2, stiff: 3e9, squash: 0.3, loss: 0.08, roll: 0.01, color: '#ece7db', rough: 0.95, pattern: 'paper', grain: 0.3 },

  concrete: { density: 2400, tough: 100, friction: 0.75, bounce: 0.6, stiff: 30e9, squash: 0.2, loss: 0.01, roll: 0.006, color: '#9b9993', rough: 0.88, pattern: 'concrete', grain: 2 },
  brick: { density: 1920, tough: 40, friction: 0.65, bounce: 0.5, stiff: 15e9, squash: 0.2, loss: 0.012, roll: 0.01, color: '#84503f', rough: 0.9, pattern: 'brick', grain: 0.92 },
  asphalt: { density: 2350, tough: 300, friction: 0.85, bounce: 0.45, stiff: 3e9, squash: 0.35, loss: 0.05, roll: 0.008, color: '#3b3b3c', rough: 0.92, pattern: 'asphalt', grain: 0.8 },
  granite: { density: 2700, tough: 110, friction: 0.6, bounce: 0.65, stiff: 60e9, squash: 0.25, loss: 0.005, roll: 0.003, color: '#8b8580', rough: 0.45, pattern: 'granite', grain: 0.5 },
  marble: { density: 2710, tough: 45, friction: 0.45, bounce: 0.62, stiff: 55e9, squash: 0.25, loss: 0.004, roll: 0.002, color: '#ebe7e0', rough: 0.14, pattern: 'marble', grain: 1.4, soft: 0.003 },
  rock: { density: 2650, tough: 90, friction: 0.65, bounce: 0.5, stiff: 50e9, squash: 0.25, loss: 0.008, roll: 0.02, color: '#7d766c', rough: 0.92, pattern: 'rock', grain: 2.5 },
  ceramic: { density: 2400, tough: 30, friction: 0.45, bounce: 0.6, stiff: 70e9, squash: 0.22, loss: 0.001, roll: 0.002, color: '#f1eee7', rough: 0.1, pattern: 'smooth', grain: 1 },
  tile: { density: 2300, tough: 25, friction: 0.5, bounce: 0.6, stiff: 65e9, squash: 0.22, loss: 0.003, roll: 0.002, color: '#dfe4e2', rough: 0.12, pattern: 'tile', grain: 1.2 },
  glass: { density: 2500, tough: 9, friction: 0.4, bounce: 0.68, stiff: 70e9, squash: 0.22, loss: 0.0006, roll: 0.001, color: '#ffffff', rough: 0.02, pattern: 'smooth', grain: 1, clear: 1, ior: 1.52, tint: '#a8d8c4' },
  plaster: { density: 1200, tough: 12, friction: 0.6, bounce: 0.35, stiff: 5e9, squash: 0.2, loss: 0.02, roll: 0.01, color: '#e9e4da', rough: 0.95, pattern: 'plaster', grain: 1.5 },

  sand: { density: 1600, tough: 0.5, friction: 0.65, bounce: 0.05, stiff: 0.05e9, squash: 0.3, loss: 0.4, roll: 0.15, color: '#c8ab7c', rough: 0.97, pattern: 'sand', grain: 1.6 },
  soil: { density: 1400, tough: 3, friction: 0.7, bounce: 0.1, stiff: 0.03e9, squash: 0.3, loss: 0.4, roll: 0.1, color: '#5a4331', rough: 0.98, pattern: 'soil', grain: 1.2 },
  grass: { density: 1300, tough: 20, friction: 0.5, bounce: 0.3, stiff: 0.02e9, squash: 0.3, loss: 0.4, roll: 0.06, color: '#5b6b36', rough: 0.92, pattern: 'grass', grain: 1.5 },
  gravel: { density: 1700, tough: 1, friction: 0.7, bounce: 0.15, stiff: 0.2e9, squash: 0.25, loss: 0.2, roll: 0.12, color: '#85817a', rough: 0.95, pattern: 'gravel', grain: 0.8 },
  snow: { density: 300, tough: 0.2, friction: 0.2, bounce: 0.02, stiff: 0.005e9, squash: 0.2, loss: 0.5, roll: 0.12, color: '#f3f7fb', rough: 0.9, pattern: 'snow', grain: 1.5, soft: 0.01 },
  ice: { density: 917, tough: 2, friction: 0.03, bounce: 0.35, stiff: 9.3e9, squash: 0.33, loss: 0.01, roll: 0.001, color: '#eaf5fb', rough: 0.08, pattern: 'ice', grain: 2, clear: 0.6, ior: 1.31, tint: '#8cc8e8' },

  rubber: { density: 1150, tough: 20000, friction: 1.0, bounce: 0.82, stiff: 0.01e9, squash: 0.49, loss: 0.15, roll: 0.01, color: '#26262a', rough: 0.75, pattern: 'speckle', grain: 0.2 },
  plastic: { density: 1050, tough: 1800, friction: 0.35, bounce: 0.55, stiff: 2.4e9, squash: 0.36, loss: 0.02, roll: 0.003, color: '#d8433b', rough: 0.35, pattern: 'smooth', grain: 1 },
  foam: { density: 40, tough: 80, friction: 0.7, bounce: 0.4, stiff: 0.005e9, squash: 0.1, loss: 0.3, roll: 0.03, color: '#e8dfc4', rough: 0.98, pattern: 'speckle', grain: 0.1 },
  leather: { density: 900, tough: 15000, friction: 0.55, bounce: 0.6, stiff: 0.1e9, squash: 0.4, loss: 0.12, roll: 0.01, color: '#6e4024', rough: 0.55, pattern: 'leather', grain: 0.18 },
  cloth: { density: 400, tough: 8000, friction: 0.55, bounce: 0.1, stiff: 0.05e9, squash: 0.3, loss: 0.4, roll: 0.05, color: '#8a94a8', rough: 0.98, pattern: 'weave', grain: 0.06 },
  skin: { density: 1010, tough: 2000, friction: 0.7, bounce: 0.2, stiff: 0.0005e9, squash: 0.48, loss: 0.4, roll: 0.05, color: '#c98f74', rough: 0.5, pattern: 'leather', grain: 0.05, soft: 0.006 },
  wax: { density: 930, tough: 15, friction: 0.4, bounce: 0.2, stiff: 0.3e9, squash: 0.4, loss: 0.1, roll: 0.01, color: '#ede0b8', rough: 0.4, pattern: 'smooth', grain: 1, soft: 0.012 },

  tennis: { density: 370, tough: 10000, friction: 0.6, bounce: 0.75, stiff: 0.005e9, squash: 0.45, loss: 0.15, roll: 0.02, color: '#c5dc3a', rough: 0.98, pattern: 'weave', grain: 0.04 },
};

const defaults = { metal: false, clear: 0, ior: 1.5, tint: '#ffffff', soft: 0, glow: 0 };

/** Every built-in material by name. */
export const MATERIALS = new Map(Object.entries(table).map(([name, m]) => [name, Object.freeze({ name, ...defaults, ...m })]));

/** What a game may set on its own materials, with the unit each one needs. */
export const MATERIAL_FIELDS = {
  like: 'material', density: 'kg/m^3', friction: 'num', bounce: 'num', stiffness: 'Pa', damping: 'num', rolling: 'num', toughness: 'J/m^2',
  color: 'color', roughness: 'num', metal: 'bool', clear: 'num', tint: 'color', glow: 'num',
};
const INSIDE = { stiffness: 'stiff', damping: 'loss', rolling: 'roll', roughness: 'rough', toughness: 'tough' };
const LIMITS = {
  density: [1, 30000], friction: [0, 5], bounce: [0, 1], stiff: [1e3, 2e12], loss: [1e-5, 1], roll: [0, 1], tough: [0, 1e9], rough: [0.02, 1], clear: [0, 1], glow: [0, 1e6],
};

/** Builds a game's own material on top of a built-in one. Values outside what is physical are pulled back. */
export function makeMaterial(name, fields, find) {
  const base = find(fields.like ?? 'plastic');
  const out = { ...base, name };
  for (const [key, value] of Object.entries(fields)) {
    if (key === 'like') continue;
    const inside = INSIDE[key] ?? key;
    const limit = LIMITS[inside];
    out[inside] = limit ? Math.min(limit[1], Math.max(limit[0], value)) : value;
  }
  return Object.freeze(out);
}

/** How two surfaces act together. The softer one decides most of the bounce. */
export function meet(a, b) {
  return {
    friction: Math.sqrt(a.friction * b.friction),
    bounce: (a.bounce * b.stiff + b.bounce * a.stiff) / (a.stiff + b.stiff),
    roll: Math.max(a.roll, b.roll),
  };
}
