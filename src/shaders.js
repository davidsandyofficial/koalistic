// The programs that run on the graphics card. All light is in kilolux and linear colour until
// the last step, which exposes and develops the picture the way a camera would.

import { CLOUD_SKY, CLOUD_SUN } from './sky.js';
import { LAND_LIGHT, LAND_LOOKUP, LAND_VERTEX } from './vista.js';

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DArray;
precision highp sampler2DArrayShadow;
precision highp sampler3D;
`;
const PI = 'const float PI = 3.14159265359;\n';

const HASH = `
float hash1(float n) { return fract(sin(n) * 43758.5453); }
float hash2(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float dither(vec2 p, float t) { return fract(52.9829189 * fract(dot(p + 5.588238 * mod(t, 32.0), vec2(0.06711056, 0.00583715)))); }
float value2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1, 0)), f.x), mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), f.x), f.y); }
`;

/** Sky lookups, shared by everything that needs the colour of the air. */
const SKY = `
uniform sampler2D uSkyTable;
uniform vec4 uSkySun; // sin and cos of its bearing, then unused
vec3 clearSky(vec3 d) {
  float el = asin(clamp(d.y, -1.0, 1.0));
  float v = sign(el) * sqrt(abs(el) / (PI * 0.5)) * 0.5 + 0.5;
  float flat_ = length(d.xz);
  float c = flat_ < 1e-5 ? 1.0 : (d.x * uSkySun.x - d.z * uSkySun.y) / flat_;
  float u = acos(clamp(c, -1.0, 1.0)) / PI;
  return texture(uSkyTable, vec2(clamp(u, 0.004, 0.996), clamp(v, 0.004, 0.996))).rgb;
}
vec2 domeUV(vec3 d) { // the whole sphere on one square, sharper towards the sky than the ground
  return vec2(atan(d.x, -d.z) / (2.0 * PI) + 0.5, 1.0 - acos(clamp(d.y, -1.0, 1.0)) / PI);
}
vec3 domeDir(vec2 uv) {
  float a = (uv.x - 0.5) * 2.0 * PI, t = (1.0 - uv.y) * PI;
  return vec3(sin(t) * sin(a), cos(t), -sin(t) * cos(a));
}
`;

const FULL = `${HEAD}
out vec2 vUV;
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); vUV = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

// --- the sky dome: clear sky plus clouds, painted once and reused --------------------------

/**
 * How much cloud there is at a place, from 0 to 1. Big lumps make the clouds, and finer ones
 * eat into them: in billows at the top and in wisps underneath. The deeper the weather, the
 * lower the clouds and the more they run together. sky.js holds the same sums for photographs.
 */
const CLOUDS = `
uniform sampler3D uPuff;
uniform vec4 uSkyNow; // cover, storm, and how far the clouds have drifted, in metres
float puff(vec3 p) { return texture(uPuff, p).r; }
vec2 cloudLayer() { return vec2(mix(1350.0, 700.0, uSkyNow.y), mix(1500.0, 2600.0, uSkyNow.y)); }
float gStride = 0.0; // how far apart the looks into a cloud are: lumps smaller than that would only show as speckles
float cover(vec3 p, bool fine) {
  vec2 layer = cloudLayer();
  float h = (p.y - layer.x) / layer.y;
  if (h < 0.0 || h > 1.0) return 0.0;
  vec3 q = p + vec3(uSkyNow.z + 700.0, 0.0, uSkyNow.w + 300.0);
  float region = puff(vec3(q.x, 5000.0, q.z) / 31000.0) - 0.42; // clear patches and crowded ones
  float n = puff(q / 7900.0) * 0.66 + puff(q / 2900.0 + 0.3) * 0.34;
  float full = uSkyNow.x + region * 0.9 * (1.0 - uSkyNow.x);
  float tall = mix(0.55, 1.0, clamp(full + region, 0.0, 1.0)); // only thick clouds tower
  float shape = smoothstep(0.0, 0.07, h) * smoothstep(tall, tall * 0.35, h);
  float d = n * (0.62 + 0.38 * shape) - mix(0.72, 0.28, full) + 0.16 * uSkyNow.y;
  d = clamp(d * 3.6, 0.0, 1.0) * shape;
  if (!fine || d <= 0.0) return d * 0.75;
  // Billows on billows: each size of lump eats into the one before.
  float e = puff(q / 1150.0 + 0.7) * 0.5 + mix(0.5, puff(q / 390.0 + vec3(0.0, uSkyNow.z * 0.0001, 0.0)), clamp(1.6 - gStride / 250.0, 0.0, 1.0)) * 0.3 + mix(0.5, puff(q / 125.0 + 0.2), clamp(1.6 - gStride / 80.0, 0.0, 1.0)) * 0.2;
  e = smoothstep(0.18, 0.78, e);
  e = mix(1.0 - e, e, clamp(h * 5.0, 0.0, 1.0));
  float bite = (1.0 - e) * 0.72 * (1.0 - 0.4 * d);
  return clamp((d - bite) / (1.0 - bite) * 1.5, 0.0, 1.0);
}
`;

const DOME = `${HEAD}${PI}
in vec2 vUV;
out vec4 color;
uniform vec3 uSunDir, uSunColor;
uniform float uRound; // which painting of the sky this is: each one looks at slightly different places, and they are blended
${SKY}${CLOUDS}
float phase(float c, float g) { return (1.0 - g * g) / (4.0 * PI * pow(1.0 + g * g - 2.0 * g * c, 1.5)); }
// Light that has come through thick weather has no colour (see gloom in sky.js).
vec3 gloom(vec3 v) { return mix(v, dot(v, vec3(0.2126, 0.7152, 0.0722)) * vec3(0.96, 1.0, 1.07), 0.94 * uSkyNow.y); }
void main() {
  vec3 d = domeDir(vUV);
  vec3 sky = gloom(clearSky(d));
  float through = 1.0;
  vec3 light = vec3(0.0);
  if (uSkyNow.x > 0.01 && d.y > 0.012) {
    vec2 layer = cloudLayer();
    // The world is round, so far clouds sink towards the horizon.
    float R = 6.36e6;
    float b = d.y * R;
    float t0 = sqrt(b * b + 2.0 * R * layer.x) - b, t1 = min(sqrt(b * b + 2.0 * R * (layer.x + layer.y)) - b, t0 + 16000.0);
    const int N = 56;
    float len = (t1 - t0) / float(N);
    gStride = len;
    float c = dot(d, uSunDir);
    vec3 above = gloom(clearSky(vec3(0.0, 1.0, 0.0)) * 1.2 + clearSky(normalize(vec3(uSunDir.x, 0.3, uSunDir.z))) * 0.35);
    vec3 below = gloom(clearSky(vec3(0.0, -1.0, 0.0)));
    float start = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + uRound * 0.618034);
    float mean = 0.0, weight = 0.0;
    float thick = mix(0.028, 0.05, uSkyNow.y);
    for (int i = 0; i < N && through > 0.01; i++) {
      float t = t0 + (float(i) + start) * len;
      vec3 p = d * t; p.y += t * t / (2.0 * R) * (1.0 - d.y * d.y);
      float s = cover(p, true);
      if (s <= 0.002) continue;
      float shade = 0.0, step_ = 45.0, from = 0.0;
      for (int k = 0; k < 6; k++) { from += step_; shade += cover(p + uSunDir * from, k < 2) * step_; step_ *= 1.75; }
      shade *= thick;
      // Light that has bounced inside the cloud many times spreads out and reaches deeper.
      float sun = 0.0, a_ = 1.0, b_ = 1.0, g_ = 1.0;
      for (int k = 0; k < 4; k++) { sun += a_ * exp(-shade * b_) * mix(phase(c, 0.82 * g_), phase(c, -0.18 * g_), 0.28); a_ *= 0.62; b_ *= 0.3; g_ *= 0.55; }
      float h = clamp((p.y - layer.x) / layer.y, 0.0, 1.0);
      float powder = mix(1.0, 1.0 - exp(-s * 5.0), 0.55 * clamp(0.6 - c * 0.6, 0.0, 1.0));
      vec3 l = uSunColor * sun * ${CLOUD_SUN.toFixed(3)} * powder + above * (0.16 + 0.84 * sqrt(h)) * ${CLOUD_SKY.toFixed(3)} * mix(1.0, 0.55, uSkyNow.y) + below * (1.0 - h) * 0.2;
      float a = 1.0 - exp(-s * len * thick * 0.75);
      light += through * a * l;
      mean += through * a * t; weight += through * a;
      through *= 1.0 - a;
    }
    // Far clouds fade into the air between.
    if (weight > 0.0) light = mix(sky * (1.0 - through), light, exp(-(mean / weight) / 30000.0));
    // Thin ice clouds, very high up, drawn out by the wind.
    float q = 9000.0 / (d.y + 0.06);
    vec2 w = d.xz * q / 1000.0 + uSkyNow.zw * 0.0004;
    float streak = puff(vec3(w.x * 0.021 + w.y * 0.012, 0.3, w.y * 0.11)) * 0.6 + puff(vec3(w.x * 0.075, 0.6, w.y * 0.29 + w.x * 0.05)) * 0.4;
    float ice = smoothstep(0.5, 0.95, streak + 0.12 * uSkyNow.x) * 0.45 * smoothstep(0.02, 0.2, d.y) * (1.0 - uSkyNow.y);
    vec3 pale = (uSunColor * (phase(c, 0.7) + 0.06) * 0.9 + above * 0.3) * ice;
    light += through * pale; through *= 1.0 - ice * 0.7;
  }
  vec3 seen = sky * through + light;
  // Falling rain and snow hide the far sky, just as they hide the far hills.
  if (uSkyNow.y > 0.001 && d.y > -0.02) seen = mix(gloom(clearSky(normalize(vec3(d.x, 0.03, d.z)))), seen, exp(-0.3 * uSkyNow.y / max(d.y, 0.03)));
  color = vec4(seen, through);
}`;

/** Blurs the dome by the shape of a rough reflection, one level of roughness at a time. */
const PREFILTER = `${HEAD}${PI}
in vec2 vUV;
out vec4 color;
uniform sampler2D uDome;
uniform float uRough;
uniform float uDiffuse, uFiner; // uFiner: how many times smaller than usual the source is, in halvings
${SKY}
vec2 pair(uint i, uint n) { uint b = i; b = (b << 16u) | (b >> 16u); b = ((b & 0x55555555u) << 1u) | ((b & 0xAAAAAAAAu) >> 1u);
  b = ((b & 0x33333333u) << 2u) | ((b & 0xCCCCCCCCu) >> 2u); b = ((b & 0x0F0F0F0Fu) << 4u) | ((b & 0xF0F0F0F0u) >> 4u); b = ((b & 0x00FF00FFu) << 8u) | ((b & 0xFF00FF00u) >> 8u);
  return vec2(float(i) / float(n), float(b) * 2.3283064365386963e-10); }
void main() {
  vec3 n = domeDir(vUV);
  vec3 up = abs(n.y) < 0.99 ? vec3(0, 1, 0) : vec3(1, 0, 0);
  vec3 t = normalize(cross(up, n)), b = cross(n, t);
  vec3 sum = vec3(0.0);
  float all = 0.0;
  const uint N = 96u;
  for (uint i = 0u; i < N; i++) {
    vec2 x = pair(i, N);
    float phi = 2.0 * PI * x.x;
    vec3 l;
    float w = 1.0;
    if (uDiffuse > 0.5) { float r = sqrt(x.y); l = vec3(r * cos(phi), r * sin(phi), sqrt(1.0 - x.y)); }
    else {
      float a = uRough * uRough, c = sqrt((1.0 - x.y) / (1.0 + (a * a - 1.0) * x.y)), s = sqrt(1.0 - c * c);
      vec3 h = vec3(s * cos(phi), s * sin(phi), c);
      l = 2.0 * h.z * h - vec3(0, 0, 1);
      w = max(0.0, l.z);
    }
    if (w <= 0.0) continue;
    vec3 d = t * l.x + b * l.y + n * l.z;
    sum += min(textureLod(uDome, domeUV(d), max(0.0, (uDiffuse > 0.5 ? 4.0 : 1.0 + uRough * 4.0) - uFiner)).rgb, vec3(400.0)) * w;
    all += w;
  }
  color = vec4(sum / max(all, 1e-4), 1.0);
}`;

// --- solid things ----------------------------------------------------------------------------

const MESH_IN = `
layout(location = 0) in vec3 aPlace;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUV;
layout(location = 3) in vec4 aM0;
layout(location = 4) in vec4 aM1;
layout(location = 5) in vec4 aM2;
layout(location = 6) in vec4 aP0;
layout(location = 7) in vec4 aP1;
layout(location = 8) in vec4 aP2;
layout(location = 9) in vec4 aTint; // painted colour, and 1 when painted
layout(location = 10) in vec4 aMore; // grain axis, seed, stretch, spokes
`;

/** Blades of grass, placed around the camera from nothing but their number. */
const GRASS = `
uniform sampler2D uLand; // heights
uniform vec4 uLandBox; // half size, points on a side, base height, is it terrain?
uniform vec3 uLandAt;
uniform vec4 uGrass; // spacing, blades per side, height, time
uniform vec3 uWind;
uniform vec2 uGrassAt; // middle of the patch
float landAt(vec2 p) {
  if (uLandBox.w < 0.5) return uLandAt.y;
  vec2 g = (p - uLandAt.xz + uLandBox.x) / (2.0 * uLandBox.x) * (uLandBox.y - 1.0);
  g = clamp(g, vec2(0.0), vec2(uLandBox.y - 1.001));
  ivec2 i = ivec2(g); vec2 f = g - vec2(i);
  float a = texelFetch(uLand, i, 0).r, b = texelFetch(uLand, i + ivec2(1, 0), 0).r, c = texelFetch(uLand, i + ivec2(0, 1), 0).r, d = texelFetch(uLand, i + ivec2(1, 1), 0).r;
  return uLandAt.y + (f.x + f.y <= 1.0 ? a + (b - a) * f.x + (c - a) * f.y : d + (c - d) * (1.0 - f.x) + (b - d) * (1.0 - f.y));
}
`;
const BLADE = `
vec3 blade(out vec3 normal, out float along, out float pick, vec3 eye, float t) {
  float side = uGrass.y;
  float id = float(gl_InstanceID);
  vec2 cell = vec2(mod(id, side), floor(id / side)) - side * 0.5;
  cell += floor(uGrassAt / uGrass.x);
  vec2 at = (cell + 0.5 + (vec2(hash2(cell + 3.1), hash2(cell + 7.7)) - 0.5) * 1.6) * uGrass.x;
  pick = hash2(cell * 1.37 + 11.0);
  float clump = value2(at * 0.9) * 0.6 + value2(at * 0.21) * 0.4;
  float y = landAt(at);
  vec2 e = vec2(0.4, 0.0);
  vec3 slope = normalize(vec3(landAt(at - e.xy) - landAt(at + e.xy), 0.8, landAt(at - e.yx) - landAt(at + e.yx)));
  float far = distance(eye.xz, at);
  float edge = side * 0.5 * uGrass.x;
  float grow = smoothstep(edge, edge * 0.4, distance(uGrassAt, at)) * smoothstep(0.66, 0.8, slope.y) * (0.45 + 0.75 * clump) * (0.7 + 0.5 * pick);
  if (uLandBox.w > 0.5 && (abs(at.x - uLandAt.x) > uLandBox.x || abs(at.y - uLandAt.z) > uLandBox.x)) grow = 0.0;
  float tall = uGrass.z * grow;
  int row = gl_VertexID / 2;
  along = float(row) / 4.0;
  float s = (gl_VertexID % 2 == 0 ? -1.0 : 1.0) * (1.0 - along * along) * (row == 4 ? 0.0 : 1.0);
  float turn = pick * 6.2831 + clump * 2.0;
  vec2 dir = vec2(cos(turn), sin(turn));
  vec2 across = vec2(-dir.y, dir.x);
  float wide = 0.0035 + 0.0022 * pick + far * 0.00055;
  float gust = value2(at * 0.35 - uWind.xz * t * 0.35) * 0.9 + 0.25 * sin(t * (2.0 + pick * 2.0) + at.x * 3.0 + at.y * 2.0);
  vec2 lean = dir * (0.35 + 0.5 * pick) + uWind.xz * 0.075 * gust;
  float bend = along * along;
  vec3 p = vec3(at.x, y - 0.01, at.y) + vec3(across.x, 0.0, across.y) * s * wide;
  p.xz += lean * bend * tall;
  p.y += tall * (along - 0.35 * dot(lean, lean) * bend * 0.6);
  vec3 face = normalize(vec3(dir.x, 0.0, dir.y) * 0.9 + vec3(across.x, 0.0, across.y) * s * 0.55 + vec3(0.0, 0.55, 0.0));
  normal = normalize(mix(face, slope, 0.55));
  if (tall < 0.004) p = vec3(0.0, -1e5, 0.0);
  return p;
}
`;

const solidVertex = (grass) => `${HEAD}${HASH}
invariant gl_Position;
${grass ? GRASS + BLADE : MESH_IN}
uniform mat4 uView, uViewBefore;
uniform vec3 uEye, uEyeBefore;
uniform float uTime, uTimeBefore;
out vec3 vWorld, vNormal, vPlace, vLocalNormal;
out vec2 vUV;
out vec4 vNow, vWas;
flat out vec4 vTint, vMore;
void main() {
${grass ? `
  float along, pick, a2, p2; vec3 n, n2;
  vec3 w = blade(n, along, pick, uEye, uTime);
  vec3 before = blade(n2, a2, p2, uEyeBefore, uTimeBefore);
  if (distance(before, w) > 0.5) before = w;
  vPlace = vec3(along, pick, value2(w.xz * 0.5)); vNormal = n; vLocalNormal = n; vUV = vec2(0.0); vTint = vec4(0.0); vMore = vec4(0.0);
` : `
  vec3 p = aPlace; p.y *= aMore.z;
  vec4 q = vec4(p, 1.0);
  vec3 w = vec3(dot(aM0, q), dot(aM1, q), dot(aM2, q));
  vec3 before = vec3(dot(aP0, q), dot(aP1, q), dot(aP2, q));
  vNormal = vec3(dot(aM0.xyz, aNormal), dot(aM1.xyz, aNormal), dot(aM2.xyz, aNormal));
  vPlace = p; vLocalNormal = aNormal; vUV = aUV; vTint = aTint; vMore = aMore;
`}
  vWorld = w;
  vNow = uView * vec4(w, 1.0);
  vWas = uViewBefore * vec4(before, 1.0);
  gl_Position = vNow;
}`;

/** Works out the surface at a point: its colour, roughness, bumps and gaps. */
const SURFACE = `
uniform sampler2DArray uColorTex, uDetailTex;
uniform float uLayer, uSteepLayer, uGrain, uSteepGrain, uBaseRough, uMetal, uFar;
uniform vec3 uBase, uSteepBase;
uniform int uKind; // 0 plain, 1 land, 2 grass blade, 3 model with its own pictures
struct Surface { vec3 color; float rough, metal, shade; vec3 normal; vec3 glow; };
vec4 three(sampler2DArray t, vec3 p, vec3 w, float layer) {
  vec4 c = vec4(0.0);
  if (w.x > 0.01) c += texture(t, vec3(p.zy, layer)) * w.x;
  if (w.y > 0.01) c += texture(t, vec3(p.xz, layer)) * w.y;
  if (w.z > 0.01) c += texture(t, vec3(p.xy, layer)) * w.z;
  return c;
}
vec3 bump(vec3 p, vec3 w, float layer, out vec2 other) {
  vec3 n = vec3(0.0); other = vec2(0.0);
  if (w.x > 0.01) { vec4 d = texture(uDetailTex, vec3(p.zy, layer)); n += w.x * vec3(0.0, d.y * 2.0 - 1.0, d.x * 2.0 - 1.0); other += d.zw * w.x; }
  if (w.y > 0.01) { vec4 d = texture(uDetailTex, vec3(p.xz, layer)); n += w.y * vec3(d.x * 2.0 - 1.0, 0.0, d.y * 2.0 - 1.0); other += d.zw * w.y; }
  if (w.z > 0.01) { vec4 d = texture(uDetailTex, vec3(p.xy, layer)); n += w.z * vec3(d.x * 2.0 - 1.0, d.y * 2.0 - 1.0, 0.0); other += d.zw * w.z; }
  return n;
}
`;

// The parts of the surface that need derivatives of place, in the pixel stage.
const SURFACE_MAIN = `
in vec3 vWorld, vNormal, vPlace, vLocalNormal;
in vec2 vUV;
in vec4 vNow, vWas;
flat in vec4 vTint, vMore;
uniform vec3 uEye;
uniform sampler2D uPaintTex, uBumpTex, uRoughTex, uGlowTex;
uniform vec4 uPictures; // which of a model's own pictures exist
uniform vec3 uGlow;
uniform float uTinted; // does a colour from the game repaint this part?
uniform vec2 uLawnAt;
uniform float uSelfShade; // how far out blades of grass are drawn, or 0
Surface surface() {
  Surface s;
  s.glow = uGlow;
  s.metal = uMetal;
  vec3 N = normalize(vNormal);
  if (!gl_FrontFacing) N = -N;
  if (uKind == 2) {
    float along = vPlace.x, pick = vPlace.y;
    vec3 c = mix(uBase * 0.5, uBase * mix(vec3(1.55, 1.6, 1.0), vec3(2.3, 1.95, 1.1), pick * pick * 0.6 + vPlace.z * 0.25), along);
    c = mix(c, uBase * 0.82, smoothstep(uSelfShade * 0.55, uSelfShade, distance(uLawnAt, vWorld.xz))); s.color = c; s.rough = 0.55; s.shade = mix(0.35, 1.0, along); s.normal = N; s.metal = 0.0;
    return s;
  }
  if (uKind == 3) {
    s.color = uBase; s.rough = uBaseRough; s.shade = 1.0;
    if (uPictures.x > 0.5) s.color *= texture(uPaintTex, vUV).rgb;
    if (uPictures.z > 0.5) { vec3 r = texture(uRoughTex, vUV).rgb; s.rough *= r.g; s.metal *= r.b; s.shade = 1.0; }
    if (uPictures.w > 0.5) s.glow *= texture(uGlowTex, vUV).rgb;
    if (uPictures.y > 0.5) {
      vec3 dp1 = dFdx(vWorld), dp2 = dFdy(vWorld); vec2 du1 = dFdx(vUV), du2 = dFdy(vUV);
      vec3 a = cross(dp2, N), b = cross(N, dp1);
      vec3 T = a * du1.x + b * du2.x, B = a * du1.y + b * du2.y;
      float k = inversesqrt(max(dot(T, T), dot(B, B)));
      vec3 m = texture(uBumpTex, vUV).xyz * 2.0 - 1.0;
      N = normalize(T * k * m.x - B * k * m.y + N * m.z);
    }
    if (vTint.a > 0.5 && uTinted > 0.5) s.color = uPictures.x > 0.5 ? s.color * vTint.rgb : vTint.rgb;
    s.normal = N; s.rough = clamp(s.rough, 0.03, 1.0);
    return s;
  }
  // Swap axes so that the grain of wood runs along the longest side.
  vec3 p = vPlace, n = normalize(vLocalNormal);
  float axis = vMore.x;
  if (uKind == 1) { p = vWorld; n = N; }
  else if (axis > 1.5) { p = p.zyx; n = n.zyx; } else if (axis > 0.5) { p = p.yxz; n = n.yxz; }
  vec3 w = pow(abs(n), vec3(6.0));
  w /= w.x + w.y + w.z;
  vec3 q = p / uGrain + vMore.y;
  vec2 other;
  vec4 c = three(uColorTex, q, w, uLayer);
  vec3 b = bump(q, w, uLayer, other);
  vec3 base = vTint.a > 0.5 ? vTint.rgb : uBase;
  vec3 color = base * c.rgb * (255.0 / 128.0);
  if (uKind == 1) {
    // Land: break up the repeats, and show rock where it is steep.
    float far = distance(uEye, vWorld);
    vec4 wide = three(uColorTex, q.zyx * 0.137 + 0.37, w.zyx, uLayer);
    color *= mix(vec3(1.0), wide.rgb * (255.0 / 128.0), 0.45);
    float patch_ = value2(vWorld.xz * 0.11) * 0.6 + value2(vWorld.xz * 0.027) * 0.4;
    color *= 0.82 + 0.36 * patch_;
    if (uSteepLayer >= 0.0) {
      float steep = smoothstep(0.86, 0.7, n.y + (c.a - 0.5) * 0.14 + (patch_ - 0.5) * 0.1);
      if (steep > 0.001) {
        vec3 q2 = p / uSteepGrain; vec2 o2;
        vec4 c2 = three(uColorTex, q2, w, uSteepLayer);
        vec3 b2 = bump(q2, w, uSteepLayer, o2);
        color = mix(color, uSteepBase * c2.rgb * (255.0 / 128.0), steep);
        b = mix(b, b2, steep); other = mix(other, o2, steep);
      }
    }
    b *= 1.0 / (1.0 + far * 0.012);
  }
  if (uSelfShade > 0.0) color *= mix(0.74, 0.62, smoothstep(uSelfShade, uSelfShade * 0.6, distance(uLawnAt, vWorld.xz)));
  s.color = min(color, vec3(0.97));
  vec3 bent = normalize(n + b);
  if (uKind != 1) {
    if (axis > 1.5) bent = bent.zyx; else if (axis > 0.5) bent = bent.yxz;
    // Turn the bump the same way the thing is turned: the difference from the flat normal.
    vec3 flat_ = normalize(vLocalNormal);
    vec3 d = bent - flat_;
    vec3 r0 = dFdx(vPlace), r1 = dFdy(vPlace), w0 = dFdx(vWorld), w1 = dFdy(vWorld);
    vec3 r2 = cross(r0, r1), w2 = cross(w0, w1);
    float det = dot(r2, r2);
    if (det > 1e-30) {
      vec3 i0 = cross(r1, r2) / det, i1 = cross(r2, r0) / det, i2 = r2 / det;
      N = normalize(N + (w0 * dot(i0, d) + w1 * dot(i1, d) + w2 * dot(i2, d)) * (gl_FrontFacing ? 1.0 : -1.0));
    }
  } else N = bent;
  s.normal = N;
  s.rough = clamp(uBaseRough * other.x * (255.0 / 128.0), 0.02, 1.0);
  s.shade = other.y;
  // Bumps too small to see still blur reflections.
  vec3 dx = dFdx(N), dy = dFdy(N);
  s.rough = sqrt(sqrt(clamp(s.rough * s.rough * s.rough * s.rough + min(0.18, 0.25 * (dot(dx, dx) + dot(dy, dy))), 0.0, 1.0)));
  return s;
}
`;

const PREPASS = `${HEAD}${PI}${HASH}${SURFACE}${SURFACE_MAIN}
layout(location = 0) out vec4 oNormal;
layout(location = 1) out vec4 oMove;
uniform vec4 uJitter;
void main() {
  // Only reflections on screen need to know about bumps here, and the fast level has none.
  if (uTier < 0.5) oNormal = vec4(normalize(gl_FrontFacing ? vNormal : -vNormal), 1.0);
  else { Surface s = surface(); oNormal = vec4(s.normal, s.rough); }
  vec2 a = vNow.xy / vNow.w - uJitter.xy, b = vWas.xy / vWas.w - uJitter.zw;
  oMove = vec4((a - b) * 0.5, 0.0, 1.0);
}`;

const SHADOW_VERTEX = `${HEAD}${MESH_IN}
uniform mat4 uView;
void main() { vec3 p = aPlace; p.y *= aMore.z; vec4 q = vec4(p, 1.0); gl_Position = uView * vec4(dot(aM0, q), dot(aM1, q), dot(aM2, q), 1.0); }`;
const NOTHING = `${HEAD}
void main() {}`;

/** The surface of endless land: grass or whatever the game says, rock, scree, snow and the road. */
const LAND_SURFACE = `
struct Surface { vec3 color; float rough, metal, shade; vec3 normal; vec3 glow; };
in vec3 vWorld;
in vec4 vNow, vWas;
in float vMix;
flat in int vRing;
uniform vec3 uEye;
uniform sampler2DArray uColorTex, uDetailTex;
uniform highp sampler2DArray uLandB; // slope, distance from the middle of the road, patchiness
uniform vec4 uGround[5]; // for ground, steep, high, road and gravel: layer, metres per repeat, roughness, and 1 if it exists
uniform vec3 uGroundColor[5];
uniform vec2 uGroundShift[5];
const float uReps[5] = float[5](7.0, 14.0, 7.0, 6.0, 7.0); // repeats across the view before the pattern doubles in size
uniform vec4 uAlps; // snow line, half the width of the road, how far along it the base is, height of the land's own zero
/** One kind of ground, at whatever size of repeat suits the distance, so that it never looks flat or tiled. */
void ground(int i, vec3 n, float far, bool sides, out vec3 color, out vec3 bump_, out vec3 other) {
  vec4 g = uGround[i];
  vec3 p = vec3(vWorld.x + uGroundShift[i].x, vWorld.y, vWorld.z + uGroundShift[i].y) / g.y;
  float o = max(0.0, log2(far / (g.y * uReps[i])));
  float o0 = floor(o), f = smoothstep(0.15, 0.85, o - o0);
  vec3 w = sides ? pow(abs(n), vec3(5.0)) : vec3(0.0, 1.0, 0.0);
  w /= w.x + w.y + w.z;
  vec4 c = vec4(0.0), d = vec4(0.0);
  vec3 b = vec3(0.0);
  for (int k = 0; k < 2; k++) {
    float share = k == 0 ? 1.0 - f : f;
    if (share < 0.01) continue;
    vec3 q = p / exp2(o0 + float(k));
    vec2 dx = dFdx(q.xz), dy = dFdy(q.xz);
    if (w.y > 0.02) { c += textureGrad(uColorTex, vec3(q.xz, g.x), dx, dy) * w.y * share; vec4 t = textureGrad(uDetailTex, vec3(q.xz, g.x), dx, dy); d += t * w.y * share; b += vec3(t.x * 2.0 - 1.0, 0.0, t.y * 2.0 - 1.0) * w.y * share; }
    if (w.x > 0.02) { c += texture(uColorTex, vec3(q.zy, g.x)) * w.x * share; vec4 t = texture(uDetailTex, vec3(q.zy, g.x)); d += t * w.x * share; b += vec3(0.0, t.y * 2.0 - 1.0, t.x * 2.0 - 1.0) * w.x * share; }
    if (w.z > 0.02) { c += texture(uColorTex, vec3(q.xy, g.x)) * w.z * share; vec4 t = texture(uDetailTex, vec3(q.xy, g.x)); d += t * w.z * share; b += vec3(t.x * 2.0 - 1.0, t.y * 2.0 - 1.0, 0.0) * w.z * share; }
  }
  color = uGroundColor[i] * c.rgb * (255.0 / 128.0);
  bump_ = b;
  other = vec3(clamp(g.z * d.z * (255.0 / 128.0), 0.02, 1.0), d.w, c.a);
}
void blend(inout vec3 color, inout vec3 b, inout vec3 o, int i, vec3 n, float far, bool sides, float share) {
  if (share < 0.004) return;
  vec3 c2, b2, o2; ground(i, n, far, sides, c2, b2, o2);
  color = mix(color, c2, share); b = mix(b, b2, share); o = mix(o, o2, share);
}
vec3 gFlat;
Surface surface() {
  Surface s; s.glow = vec3(0.0); s.metal = 0.0;
  vec4 a = textureLod(uLandB, vec3(vWorld.xz * uRing[vRing].x + uRing[vRing].yz, float(vRing)), 0.0);
  if (vMix > 0.0) { int k = vRing + 1; a = mix(a, textureLod(uLandB, vec3(vWorld.xz * uRing[k].x + uRing[k].yz, float(k)), 0.0), vMix); }
  float far = distance(uEye, vWorld);
  vec3 n = normalize(vec3(-a.x, 1.0, -a.y));
  float patch_ = a.w, side = abs(a.z);
  float over = uAlps.y > 0.0 ? side - uAlps.y : 1e3; // metres outside the edge of the road
  vec3 color, b, o;
  float speck = value2(vWorld.xz * 0.9) - 0.5;
  bool onRoad = over < -0.35;
  if (!onRoad) {
    ground(0, n, far, false, color, b, o);
    // Grass is never one green: dry and lush patches at several sizes.
    float dry = clamp(0.5 + patch_ * 0.9 + speck * 0.18, 0.0, 1.0);
    color *= mix(vec3(0.72, 0.86, 0.66), vec3(1.32, 1.12, 0.92), dry);
    float tall = vWorld.y - uAlps.x;
    float rough_ = (o.z - 0.5) * 0.16 + patch_ * 0.12;
    float bare = max(smoothstep(0.83, 0.70, n.y + rough_), uGround[2].w * smoothstep(-420.0, -120.0, tall + patch_ * 260.0 + (0.8 - n.y) * 300.0));
    if (uGround[1].w > 0.5 && bare > 0.004) {
      vec3 c2, b2, o2; ground(1, n, far, true, c2, b2, o2);
      // Bands and stains, then paler broken stone where it lies less steeply.
      float band = value2(vec2(vWorld.y * 0.05 + patch_ * 2.0, patch_ * 3.0));
      c2 *= mix(vec3(0.74, 0.76, 0.80), vec3(1.18, 1.10, 1.0), band * 0.7 + 0.3 * o2.z);
      float scree = smoothstep(0.72, 0.84, n.y + rough_ * 0.7);
      c2 = mix(c2, c2 * vec3(1.22, 1.17, 1.1), scree); b2 *= mix(1.0, 0.6, scree);
      color = mix(color, c2, bare); b = mix(b, b2, bare); o = mix(o, o2, bare);
    }
    if (uGround[2].w > 0.5) {
      float lying = smoothstep(0.56, 0.72, n.y + (o.z - 0.5) * 0.22 + speck * 0.05);
      float snow = smoothstep(-60.0, 130.0, tall + patch_ * 240.0 - (n.y < 0.8 ? 40.0 : 0.0) + (o.z - 0.5) * 90.0) * lying;
      blend(color, b, o, 2, n, far, false, snow);
    }
    if (over < 6.0) {
      float grit = smoothstep(1.9, 1.1, over + (o.z - 0.5) * 1.1 + speck * 0.9);
      blend(color, b, o, 4, n, far, false, grit);
    }
  } else { color = vec3(0.0); b = vec3(0.0); o = vec3(1.0, 1.0, 0.5); }
  if (over < 0.4) {
    vec3 c2, b2, o2; ground(3, n, far, false, c2, b2, o2);
    float along = vWorld.z + uAlps.z;
    float x = a.z;
    // Old seal: paler where wheels polish it, darker between, patched and stained.
    float lane = abs(abs(x) - uAlps.y * 0.5);
    float worn = exp(-pow((lane - 0.75) * 2.6, 2.0));
    c2 *= 1.45 + 0.24 * worn - 0.16 * exp(-lane * lane * 14.0) + patch_ * 0.22 + speck * 0.1;
    o2.x = mix(o2.x, o2.x * 0.8, worn);
    b2 *= mix(1.0, 0.65, worn);
    // Painted lines, worn through by grit.
    float px = max(fwidth(x), 1e-4) * 0.75;
    float middle = 1.0 - smoothstep(0.055 - px, 0.055 + px, abs(x));
    float dash = fract(along / 10.0) * 10.0, pz = max(fwidth(along), 1e-4);
    middle *= smoothstep(-pz, pz, dash - 0.02) * (1.0 - smoothstep(3.0 - pz, 3.0 + pz, dash));
    float edge = 1.0 - smoothstep(0.05 - px, 0.05 + px, abs(abs(x) - (uAlps.y - 0.28)));
    float paint = max(middle, edge) * min(1.0, 0.075 / px) * smoothstep(0.12, 0.42, o2.z + 0.24 + speck * 0.35 + patch_ * 0.12);
    c2 = mix(c2, vec3(0.62, 0.61, 0.57), paint * 0.88);
    o2.x = mix(o2.x, 0.55, paint);
    float share = smoothstep(0.12, -0.12, over + (o.z - 0.5) * 0.22 + speck * 0.24);
    if (onRoad) { color = c2; b = b2; o = o2; }
    else { color = mix(color, c2, share); b = mix(b, b2, share); o = mix(o, o2, share); }
  }
  gFlat = n;
#ifdef WEATHER
  gPools = smoothstep(0.3, -0.2, over);
#endif
  s.color = min(color, vec3(0.97));
  s.normal = normalize(n + b * mix(1.0, 0.75, smoothstep(300.0, 6000.0, far)));
  s.rough = o.x;
  s.shade = mix(1.0, o.y, 0.8);
  vec3 dx = dFdx(s.normal), dy = dFdy(s.normal);
  s.rough = sqrt(sqrt(clamp(s.rough * s.rough * s.rough * s.rough + min(0.18, 0.25 * (dot(dx, dx) + dot(dy, dy))), 0.0, 1.0)));
  return s;
}
`;

/** Light that falls on a surface: sun, lamps, sky, and what the screen shows of its surroundings. */
const LIGHT = `
uniform mat4 uView, uViewBefore, uViewBack;
uniform vec3 uSunDir, uSunColor;
uniform sampler2DArray uShadowRaw;
uniform sampler2DArrayShadow uShadow;
uniform mat4 uShadowView[5];
uniform vec4 uShadowSize; // metres across each cascade
uniform float uShadowTexel, uTime, uFrame;
// uTier, the quality from 0 to 2, is written into the text by render.js, so drivers can leave out what a level never does.
uniform sampler2D uEnv, uDiffuseSky, uShade, uDepth, uBefore, uNormals;
uniform float uEnvLevels, uHasBefore, uExposure, uSkyHidden, uWaterLevel;
uniform vec2 uScreen;
uniform int uLamps;
uniform vec4 uLampAt[12]; // place, then cosine of spread (or -2 for a bulb)
uniform vec4 uLampColor[12];
uniform vec4 uLampDir[12];
uniform float uLampShadow; // which lamp has the shadow map, or -1
uniform vec3 uEyeAt;
uniform vec4 uWeather; // how wet things are, how hard it rains, how much snow lies, seconds
uniform vec4 uFlash; // light of a lightning flash, and where from (bearing)
uniform vec4 uShadeAt; // the middle of the map of cloud shadows, metres across, and 1 if there is one
uniform float uRolling; // 1 for land, whose flat triangles would otherwise shade themselves

#ifdef LAND
${LAND_LOOKUP}${LAND_LIGHT}
#endif
float ggx(float nh, float a) { float a2 = a * a, d = nh * nh * (a2 - 1.0) + 1.0; return a2 / (PI * d * d); }
float smithV(float nv, float nl, float a) { float a2 = a * a; return 0.5 / max(1e-5, nl * sqrt(nv * nv * (1.0 - a2) + a2) + nv * sqrt(nl * nl * (1.0 - a2) + a2)); }
vec3 fresnel(vec3 f0, float c) { float x = 1.0 - c, x2 = x * x; return f0 + (clamp(50.0 * dot(f0, vec3(0.333)), 0.0, 1.0) - f0) * x2 * x2 * x; }
vec2 envShare(float rough, float nv) { vec4 r = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04); float a = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y; return vec2(-1.04, 1.04) * a + r.zw; }
/** Light from the whole sky on a surface facing n. The other half of that picture holds the glow of the air. */
vec3 skyOn(vec3 n) { vec2 uv = domeUV(n); return textureLod(uDiffuseSky, vec2(uv.x, 0.5 + 0.5 * clamp(uv.y, 0.016, 0.984)), 0.0).rgb + uFlash.rgb * (0.45 + 0.55 * max(0.0, dot(n, vec3(sin(uFlash.w) * 0.8, 0.6, -cos(uFlash.w) * 0.8)))); }
vec3 airGlow(vec3 d) { vec2 uv = domeUV(d); return textureLod(uDiffuseSky, vec2(uv.x, 0.5 * clamp(uv.y, 0.016, 0.984)), 0.0).rgb + uFlash.rgb * 0.3; }
vec3 envAt(vec3 d, float rough) { return textureLod(uEnv, domeUV(d), rough * uEnvLevels).rgb; }

vec2 disk(int i, int n, float turn) { float r = sqrt((float(i) + 0.5) / float(n)), a = float(i) * 2.399963 + turn; return r * vec2(cos(a), sin(a)); }

/** Sunlight that gets here, with shadows that blur with distance from what casts them. */
float sunlight(vec3 p, vec3 n, float turn) {
  float nl = dot(n, uSunDir);
  if (nl <= 0.0) return 0.0;
  int k = 3; vec3 c = vec3(0.0);
  for (int i = 0; i < 3; i++) {
    vec3 o = p + n * (uShadowSize[i] * uShadowTexel * (1.5 + 2.0 * (1.0 - nl)) + uRolling * float(i * i) * 0.12);
    c = (uShadowView[i] * vec4(o, 1.0)).xyz * 0.5 + 0.5;
    if (all(lessThan(abs(c.xy - 0.5), vec2(0.47))) && c.z < 1.0) { k = i; break; }
  }
  if (k == 3) return 1.0;
  float metres = uShadowSize[k];
  float deep = uShadowSize.w; // metres from near to far of every cascade
  int n1 = uTier > 1.5 ? 12 : 6, n2 = uTier > 1.5 ? 20 : uTier > 0.5 ? 12 : 6;
  float block = 0.0, count = 0.0;
  float search = min(0.35, 0.6 / metres);
  for (int i = 0; i < n1; i++) {
    float z = texture(uShadowRaw, vec3(c.xy + disk(i, n1, turn) * search, float(k))).r;
    if (z < c.z - 0.0002) { block += z; count += 1.0; }
  }
  if (count < 0.5) return 1.0;
  float gap = (c.z - block / count) * deep;
  float wide = clamp(gap * 0.0095, metres * uShadowTexel * 1.1, 0.9) / metres;
  float lit = 0.0;
  for (int i = 0; i < n2; i++) lit += texture(uShadow, vec4(c.xy + disk(i, n2, turn) * wide, float(k), c.z));
  return lit / float(n2);
}

/** Small gaps the shadow maps are too coarse for, looked up in the picture itself. */
float contact(vec3 p, vec3 dir, float far, float jitter) {
  vec4 a = uView * vec4(p, 1.0), b = uView * vec4(p + dir * far, 1.0);
  const int N = 10;
  for (int i = 0; i < N; i++) {
    vec4 q = mix(a, b, (float(i) + jitter) / float(N));
    vec3 s = q.xyz / q.w * 0.5 + 0.5;
    if (any(greaterThan(abs(s.xy - 0.5), vec2(0.5)))) break;
    float z = textureLod(uDepth, s.xy, 0.0).r;
    float have = 1.0 / (1.0 - z), want = 1.0 / (1.0 - s.z); // both grow with distance
    float d = (want - have) / want;
    if (d > 0.0006 && d < 0.02) return 0.0;
  }
  return 1.0;
}

/** How much of the sky is overhead, from a map drawn looking straight down. */
float open_(vec3 p, vec3 n, float turn) {
  if (uSkyHidden < 0.5) return 1.0;
  vec3 c = (uShadowView[4] * vec4(p + n * 0.12 + vec3(0.0, 0.06, 0.0), 1.0)).xyz * 0.5 + 0.5;
  if (any(greaterThan(abs(c.xy - 0.5), vec2(0.49))) || c.z > 1.0) return 1.0;
  float sum = 0.0;
  for (int i = 0; i < 12; i++) sum += texture(uShadow, vec4(c.xy + disk(i, 12, turn) * 0.05 * (0.25 + 0.75 * float(i) / 12.0), 4.0, c.z));
  return mix(0.06, 1.0, sum / 12.0);
}

/** The share of the sun that the clouds let through to a place, from a map of their shadows. */
float cloudShade(vec3 p) {
  if (uShadeAt.w < 0.5) return 1.0;
  vec2 g = (p.xz - uSunDir.xz / max(uSunDir.y, 0.08) * p.y - uShadeAt.xy) / uShadeAt.z;
  float edge = max(abs(g.x), abs(g.y));
  return mix(textureLod(uDiffuseSky, g + 0.5, 0.0).a, 0.75, smoothstep(0.42, 0.49, edge));
}
/** Rings that drops make in standing water, as a slope. */
vec2 rings(vec2 p, float t, float rain) {
  vec2 sum = vec2(0.0);
  for (int i = 0; i < 3; i++) {
    vec2 q = p * (3.2 + 2.3 * float(i)) + float(i) * 17.3, c = floor(q);
    float h = hash2(c + float(i) * 31.0);
    if (h > rain) continue;
    float age = fract(t * (0.9 + h) + h * 91.0);
    float turn = floor(t * (0.9 + h) + h * 91.0);
    vec2 d = q - c - 0.5 - (vec2(hash2(c + turn), hash2(c - turn + 9.2)) - 0.5) * 0.5;
    float r = length(d), w = r - age * 0.45;
    sum += d / max(r, 1e-3) * sin(w * 55.0) * exp(-w * w * 420.0) * (1.0 - age) * smoothstep(0.5, 0.4, r);
  }
  return sum;
}
float gPools = 1.0; // whether water can stand here
/** Wets or whitens what lies under the open sky. trace.js does the same for photographs. */
void weather(inout Surface s, vec3 p, vec3 lie_, float jitter) {
  if (uWeather.x + uWeather.z < 0.002) return;
  float up = lie_.y, open = 1.0, far = distance(uEyeAt, p);
  if (uSkyHidden > 0.5) {
    vec3 c = (uShadowView[4] * vec4(p + lie_ * 0.05 + vec3(0.0, 0.08, 0.0), 1.0)).xyz * 0.5 + 0.5;
    if (all(lessThan(abs(c.xy - 0.5), vec2(0.49))) && c.z < 1.0) { 
      open = 0.0;
      for (int i = 0; i < 4; i++) open += texture(uShadow, vec4(c.xy + disk(i, 4, jitter * 6.28) * 0.006, 4.0, c.z)) * 0.25;
      if (uSkyHidden > 1.5) { vec3 g = (uShadowView[4] * vec4(p + vec3(0.0, 0.012, 0.0), 1.0)).xyz * 0.5 + 0.5; open *= texture(uShadow, vec4(g.xy, 5.0, g.z)); }
    }
  }
  if (uWeather.z > 0.0) {
    float lies = smoothstep(0.3, 0.7, up + (value2(p.xz * 1.3) - 0.5) * 0.3 - (1.0 - min(1.0, uWeather.z * 1.4)) * 0.75) * open;
    s.color = mix(s.color, vec3(0.86, 0.88, 0.92), lies); s.rough = mix(s.rough, 0.8, lies); s.metal *= 1.0 - lies;
    s.normal = normalize(mix(s.normal, lie_, lies * 0.6));
  }
  float wet = uWeather.x * open * mix(0.5, 1.0, smoothstep(-0.1, 0.4, up)) * smoothstep(-0.3, 0.0, up);
  if (wet < 0.002) return;
  float m = value2(p.xz * 0.55) * 0.62 + value2(p.xz * 1.9) * 0.38;
  float pool = smoothstep(0.58, 0.68, m + 0.2 * (wet - 0.6)) * smoothstep(0.985, 0.997, up) * wet * gPools;
  s.color *= 1.0 - 0.45 * wet * min(1.0, s.rough * 1.3) * (1.0 - s.metal);
  s.rough = mix(s.rough, min(s.rough, 0.16), wet * 0.8);
  // Drops keep a wet surface trembling, and water that stands shows their rings.
  vec2 r = far < 26.0 && uWeather.y > 0.01 && up > 0.8 ? rings(p.xz, uWeather.w, uWeather.y) * smoothstep(26.0, 10.0, far) : vec2(0.0);
  s.rough = mix(s.rough, 0.035, pool);
  s.normal = normalize(mix(s.normal, lie_, max(pool, wet * 0.35)) - vec3(r.x, 0.0, r.y) * (0.05 * wet + 0.13 * pool));
  s.shade = mix(s.shade, 1.0, pool);
}

/** Reflections of things on screen, followed through last frame's picture. */
vec4 mirror(vec3 p, vec3 r, float rough, float jitter) {
  if (uHasBefore < 0.5 || uTier < 0.5) return vec4(0.0);
  float far = 14.0;
  vec4 a = uView * vec4(p + r * 0.05, 1.0), b = uView * vec4(p + r * far, 1.0);
  if (b.w < 0.1) { far *= 0.5 * a.w / max(0.001, a.w - b.w); b = uView * vec4(p + r * far, 1.0); if (b.w < 0.05) return vec4(0.0); }
  int N = uTier > 1.5 ? 40 : 20;
  float last = 0.0;
  for (int i = 0; i < N; i++) {
    float t = (float(i) + jitter) / float(N); t *= t;
    vec4 q = mix(a, b, t);
    vec3 s = q.xyz / q.w * 0.5 + 0.5;
    if (any(greaterThan(abs(s.xy - 0.5), vec2(0.5)))) return vec4(0.0);
    float z = textureLod(uDepth, s.xy, 0.0).r;
    float have = 1.0 / (1.0 - z), want = 1.0 / (1.0 - s.z);
    float d = (want - have) / want;
    if (d > 0.0) {
      if (d > 0.06 + (t - last) * 2.0) { last = t; continue; }
      float lo = last, hi = t;
      for (int k = 0; k < 5; k++) { float m = (lo + hi) * 0.5; vec4 h = mix(a, b, m); vec3 u = h.xyz / h.w * 0.5 + 0.5; if (1.0 / (1.0 - u.z) > 1.0 / (1.0 - textureLod(uDepth, u.xy, 0.0).r)) hi = m; else lo = m; }
      vec4 h = mix(a, b, hi);
      vec3 u = h.xyz / h.w * 0.5 + 0.5;
      if (dot(texture(uNormals, u.xy).xyz, r) > -0.03) return vec4(0.0); // a mirror ray can't land on a face that looks away
      vec4 w = uViewBack * vec4(u.xy * 2.0 - 1.0, textureLod(uDepth, u.xy, 0.0).r * 2.0 - 1.0, 1.0);
      vec4 o = uViewBefore * vec4(w.xyz / w.w, 1.0);
      vec2 uv = o.xy / o.w * 0.5 + 0.5;
      vec2 e = smoothstep(vec2(0.5), vec2(0.38), abs(u.xy - 0.5)) * step(abs(uv - 0.5), vec2(0.5));
      return vec4(textureLod(uBefore, uv, rough * 3.0).rgb, e.x * e.y * smoothstep(0.55, 0.3, rough) * smoothstep(1.0, 0.7, t));
    }
    last = t;
  }
  return vec4(0.0);
}

struct Lit { vec3 soft, shiny; };
void addLight(inout Lit o, vec3 n, vec3 v, vec3 l, vec3 light, float a, float nv, vec3 f0) {
  float nl = clamp(dot(n, l), 0.0, 1.0);
  if (nl <= 0.0) return;
  vec3 h = normalize(v + l);
  float nh = clamp(dot(n, h), 0.0, 1.0), vh = clamp(dot(v, h), 0.0, 1.0);
  vec3 F = fresnel(f0, vh);
  o.shiny += light * nl * ggx(nh, a) * smithV(nv, nl, a) * F;
  o.soft += light * nl * (1.0 - F) / PI;
}

vec3 airBetween(vec3 color, vec3 p, vec3 eye, float jitter);

vec3 shine(Surface s, vec3 p, vec3 v, float softness, float sheen, float thin, float jitter) {
  vec3 n = s.normal;
  float nv = max(abs(dot(n, v)), 1e-4);
  float a = max(0.0016, s.rough * s.rough);
  vec3 f0 = mix(vec3(0.04), s.color, s.metal);
  vec3 body = s.color * (1.0 - s.metal);
  float turn = jitter * 6.2831853;
  vec2 uv = gl_FragCoord.xy / uScreen;
  float shade = min(texture(uShade, uv).r, 1.0) * s.shade;
  float sky = open_(p, n, turn);
#ifdef LAND
  vec2 hills = behindHills(p, uEyeAt);
  sky *= mix(1.0, hills.y, 0.9);
#endif
  Lit o = Lit(vec3(0.0), vec3(0.0));
  // The sun is a disc, not a point, so very smooth things show a round glint.
  vec3 light = uSunColor;
  float seen = 0.0;
  if (dot(n, uSunDir) > 0.0 && light.r + light.g + light.b > 0.0) {
    seen = sunlight(p, n, turn);
#ifdef LAND
    seen *= hills.x;
#endif
    // Close up only: far away, a pixel covers more than the gaps this looks for.
    float off = distance(uEyeAt, p);
    if (uTier > 0.5 && seen > 0.0 && off < 14.0) seen *= mix(contact(p + n * (0.004 + off * 0.0012), uSunDir, 0.22, jitter), 1.0, smoothstep(7.0, 14.0, off));
  }
  seen *= cloudShade(p);
  addLight(o, n, v, uSunDir, light * seen, max(a, 0.0055), nv, f0);
  if (softness > 0.0 || thin > 0.0) {
    // Light that comes back out of skin, wax, leaves and snow.
    float back = clamp(dot(-n, uSunDir) * 0.6 + 0.4, 0.0, 1.0) * pow(clamp(dot(-v, uSunDir), 0.0, 1.0), 3.0);
    float around = clamp((dot(n, uSunDir) + 0.5) / 2.25, 0.0, 1.0) - clamp(dot(n, uSunDir), 0.0, 1.0) * 0.6667;
    float there = thin > 0.0 ? sunlight(p, uSunDir, turn) : 1.0;
#ifdef LAND
    there *= hills.x;
#endif
    o.soft += light * there * (max(0.0, around) * min(1.0, softness * 60.0) * vec3(1.0, 0.45, 0.3) + back * thin * 0.9) / PI;
  }
  if (thin > 0.0) o.shiny *= 0.12; // leaves shade each other's glints
  if (sheen > 0.0) { float x = 1.0 - nv; o.soft += light * seen * clamp(dot(n, uSunDir), 0.0, 1.0) * x * x * x * sheen / PI; }
  for (int i = 0; i < uLamps; i++) {
    vec3 d = uLampAt[i].xyz - p;
    float r2 = max(dot(d, d), 0.0025);
    vec3 l = d * inversesqrt(r2);
    float fall = 1.0 / r2;
    float reach = clamp(1.0 - r2 * r2 / (uLampColor[i].w * uLampColor[i].w), 0.0, 1.0);
    fall *= reach * reach;
    if (uLampAt[i].w > -1.5) fall *= smoothstep(uLampAt[i].w, mix(uLampAt[i].w, 1.0, 0.25), dot(-l, uLampDir[i].xyz));
    if (fall <= 0.0) continue;
    if (uLampShadow == float(i)) {
      vec4 q = uShadowView[3] * vec4(p + n * 0.03, 1.0);
      vec3 c = q.xyz / q.w * 0.5 + 0.5;
      if (q.w > 0.0 && all(lessThan(abs(c.xy - 0.5), vec2(0.5)))) {
        float lit = 0.0;
        for (int k = 0; k < 8; k++) lit += texture(uShadow, vec4(c.xy + disk(k, 8, turn) * 0.004, 3.0, c.z - 0.0006));
        fall *= lit / 8.0;
      }
    } else if (uTier > 1.5 && r2 < 100.0 && distance(uEyeAt, p) < 12.0) fall *= contact(p + n * 0.012, l, min(0.5, sqrt(r2)), jitter);
    addLight(o, n, v, l, uLampColor[i].rgb * fall, max(a, 0.004), nv, f0);
  }
  // The sky and the ground around, shaded by what is close by.
  vec3 all_ = skyOn(n);
  vec3 r = reflect(-v, n);
  vec3 bounce = 1.0 / (1.0 - body * (1.0 - shade) * 0.8); // pale corners pass light on
  o.soft += all_ * shade * bounce * sky;
  vec2 share = envShare(s.rough, nv);
  vec3 spec = f0 * share.x + share.y;
  spec *= 1.0 + f0 * (1.0 / max(0.05, share.x + share.y) - 1.0); // light that bounces twice in rough metal
  float hidden = clamp(pow(nv + shade, exp2(-16.0 * s.rough - 1.0)) - 1.0 + shade, 0.0, 1.0);
  vec3 around = envAt(normalize(mix(r, n, a * 0.6)), s.rough);
  // Rays that dip below the horizon of the real surface see the thing itself.
  around *= sky;
  if (s.rough < 0.55) { vec4 m = mirror(p + n * 0.02, r, s.rough, jitter); around = mix(around * hidden, m.rgb, m.a); hidden = 1.0; }
  o.shiny += around * spec * hidden;
  if (sheen > 0.0) { float x = 1.0 - nv; o.soft += all_ * x * x * x * x * sheen * shade; }
  return body * o.soft + o.shiny + s.glow;
}

uniform vec4 uAir; // haze per metre near the ground, how fast it thins, fog per metre, shafts of light
vec3 airBetween(vec3 color, vec3 p, vec3 eye, float jitter) {
  vec3 d = p - eye;
  float far = length(d);
  vec3 dir = d / max(far, 1e-4);
  float k = uAir.y;
  float thick = abs(dir.y) > 1e-3 ? (1.0 - exp(-clamp(d.y * k, -30.0, 30.0))) / (d.y * k) : 1.0;
  float haze = uAir.x * exp(-max(0.0, eye.y) * k) * far * thick + uAir.z * far;
  vec3 clear = exp(-haze - far * vec3(5.8e-6, 13.6e-6, 33.1e-6) * 1.2);
  vec3 level = normalize(vec3(dir.x, max(dir.y, 0.03), dir.z));
  vec3 glow = airGlow(level);
  float c = dot(dir, uSunDir);
  float ph = 0.0796 * (1.0 - 0.36) / pow(1.36 - 1.2 * c, 1.5);
  float lit = 1.0;
  if (uTier > 0.5 && uAir.w > 0.5 && far > 0.5) {
    // Look for sunlight at points along the way, which makes visible shafts.
    lit = 0.0;
    float reach = min(far, 70.0);
    for (int i = 0; i < 10; i++) {
      vec3 q = eye + dir * reach * (float(i) + jitter) / 10.0;
      float s = 1.0;
      for (int m = 0; m < 3; m++) { vec3 c2 = (uShadowView[m] * vec4(q, 1.0)).xyz * 0.5 + 0.5; if (all(lessThan(abs(c2.xy - 0.5), vec2(0.48)))) { s = texture(uShadow, vec4(c2.xy, float(m), c2.z)); break; } }
      lit += s / 10.0;
    }
  }
#ifdef LAND
  float sunny = sunnyAir(eye, dir, far, jitter);
  lit = min(lit, 1.0) * sunny; glow *= mix(0.62, 1.0, sunny);
#endif
  vec3 fogLight = glow * 0.85 + uSunColor * ph * lit * 0.55;
  return color * clear + fogLight * (1.0 - clear);
}
`;

const FORWARD = `${HEAD}${PI}${HASH}${SKY}${SURFACE}${SURFACE_MAIN}${LIGHT}
out vec4 color;
uniform vec4 uTouch; // softness, sheen, thinness
void main() {
  Surface s = surface();
  vec3 v = normalize(uEye - vWorld);
  float jitter = dither(gl_FragCoord.xy, uFrame);
  if (uWaterLevel > -1e5 && uKind != 2) {
    // Things that have been in the water stay dark and shiny for a while above it.
    float wet = smoothstep(0.25, 0.02, vWorld.y - uWaterLevel) * (1.0 - s.metal);
    s.color *= mix(1.0, 0.5, wet); s.rough = mix(s.rough, 0.18, wet * 0.8);
  }
  if (uKind == 2) s.color *= 1.0 - 0.25 * uWeather.x;
  else weather(s, vWorld, normalize(gl_FrontFacing ? vNormal : -vNormal), jitter);
  vec3 c = shine(s, vWorld, v, uTouch.x, uTouch.y, uTouch.z, jitter);
  color = vec4(min(airBetween(c, vWorld, uEye, jitter), vec3(6e4)), 1.0);
}`;

const LAND_FORWARD = `${HEAD}${PI}${HASH}${SKY}
#ifndef LAND
#define LAND 1
#endif
#define WEATHER 1
${LAND_SURFACE.slice(0, LAND_SURFACE.indexOf('in vec3'))}${LIGHT}${LAND_SURFACE.slice(LAND_SURFACE.indexOf('in vec3'))}
out vec4 color;
void main() {
  Surface s = surface();
  float jitter = dither(gl_FragCoord.xy, uFrame);
  weather(s, vWorld, gFlat, jitter);
  vec3 c = shine(s, vWorld, normalize(uEye - vWorld), 0.0, 0.0, 0.0, jitter);
  color = vec4(min(airBetween(c, vWorld, uEye, jitter), vec3(6e4)), 1.0);
}`;
/** What shiny things near the camera reflect: the sky with the hills in front of it. */
const SURROUND = `${HEAD}${PI}${SKY}${LAND_LOOKUP}
in vec2 vUV;
out vec4 color;
uniform sampler2D uDome;
uniform highp sampler2DArray uLandB;
uniform vec3 uEye, uSunDir, uSunColor;
uniform vec3 uGroundColor[5];
uniform vec4 uAlps;
uniform float uHaze;
void main() {
  vec3 d = domeDir(vUV);
  vec3 sky = textureLod(uDome, vUV, 1.0).rgb;
  color = vec4(sky, 1.0);
  if (d.y > 0.92) return;
  float t = 0.25, last = 0.0; bool hit = false; vec4 c = vec4(0.0);
  for (int i = 0; i < 52; i++) {
    vec3 p = uEye + d * t;
    c = landC(ringFor(p.xz, uEye.xz), p.xz);
    if (p.y < c.x + c.y) { hit = true; break; }
    last = t; t = t * 1.17 + 0.12;
    if (t > 14000.0) break;
  }
  if (!hit) return;
  for (int i = 0; i < 4; i++) { float m = (last + t) * 0.5; vec3 p = uEye + d * m; vec4 q = landC(ringFor(p.xz, uEye.xz), p.xz); if (p.y < q.x + q.y) { t = m; c = q; } else last = m; }
  vec3 p = uEye + d * t;
  int k = ringFor(p.xz, uEye.xz);
  vec4 b = textureLod(uLandB, vec3(p.xz * uRing[k].x + uRing[k].yz, float(k)), 0.0);
  vec3 n = normalize(vec3(-b.x, 1.0, -b.y));
  vec3 base = mix(uGroundColor[0], uGroundColor[1], smoothstep(0.85, 0.7, n.y) * step(0.001, uGroundColor[1].r));
  base = mix(base, uGroundColor[2], smoothstep(-60.0, 130.0, p.y - uAlps.x + b.w * 240.0) * smoothstep(0.56, 0.72, n.y) * step(0.001, uGroundColor[2].r));
  if (uAlps.y > 0.0) base = mix(uGroundColor[3] * 1.4, base, smoothstep(-0.2, 0.4, abs(b.z) - uAlps.y));
  float sun = max(0.0, dot(n, uSunDir)) * smoothstep(0.2, -0.2, c.z / uRing[k].w);
  vec3 lit = base * (uSunColor * sun / PI + textureLod(uDome, vec2(0.5, 0.9), 6.0).rgb * c.w);
  color = vec4(mix(textureLod(uDome, vec2(vUV.x, 0.52), 5.0).rgb, lit, exp(-t * uHaze)), 1.0);
}`;
const LAND_PREPASS = `${HEAD}${PI}${HASH}${LAND_LOOKUP}${LAND_SURFACE}
layout(location = 0) out vec4 oNormal;
layout(location = 1) out vec4 oMove;
uniform vec4 uJitter;
void main() {
  if (uTier < 0.5) oNormal = vec4(normalize(vec3(-textureLod(uLandB, vec3(vWorld.xz * uRing[vRing].x + uRing[vRing].yz, float(vRing)), 0.0).xy, 1.0).xzy), 1.0);
  else { Surface s = surface(); oNormal = vec4(s.normal, s.rough); }
  vec2 a = vNow.xy / vNow.w - uJitter.xy, b = vWas.xy / vWas.w - uJitter.zw;
  oMove = vec4((a - b) * 0.5, 0.0, 1.0);
}`;

// --- things scattered over land -----------------------------------------------------------------

/** Puts one copy of a plant or stone on the land, exactly where the land's own mesh is. */
const STANDING = `
${LAND_LOOKUP}
layout(location = 3) in vec4 aAt; // where, how big, how it is turned
layout(location = 4) in vec4 aAs; // the slope under it, its own shade, which of its kind
uniform mat4 uView, uViewBefore;
uniform vec3 uEye, uWind;
uniform vec2 uTileAt;
uniform vec4 uSpan; // where it starts to shrink away, and where it is gone
uniform vec4 uPlantMore; // how much light goes through, is it green, does it lean with the land, is it stone
uniform float uSlide, uTime, uTimeBefore;
float standOn(vec2 at) {
  int k = ringFor(at, uEye.xz);
  float r = distance(at, uEye.xz) / (uRings.y * float(1 << k));
  vec4 a = landC(k, at); float h = a.x + a.y;
  float m = k + 1 < int(uRings.x) ? clamp((r - uSlide) / (0.985 - uSlide), 0.0, 1.0) : 0.0;
  if (m > 0.0) { vec4 b = landC(k + 1, at); h = mix(h, b.x + b.y, m); }
  return h;
}
vec2 sway(vec2 at, float t, float own) {
  float gust = value2(at * 0.05 - uWind.xz * t * 0.05) * 0.8 + 0.2;
  float shiver = sin(t * (2.1 + own * 1.7) + at.x * 1.3 + at.y * 0.9) * 0.35 + sin(t * (5.3 + own * 2.0) + at.y * 2.1) * 0.12;
  return uWind.xz * 0.022 * gust * (1.0 + shiver);
}
`;
const PLANT_VERTEX = `${HEAD}${HASH}
invariant gl_Position;
layout(location = 0) in vec3 aPlace;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec4 aSkin; // place in the picture, how much wind moves it, what it is
${STANDING}
out vec3 vWorld, vNormal, vPlace;
out vec4 vSkin, vNow, vWas;
flat out float vOwn;
void main() {
  vec2 at = aAt.xy + uTileAt;
  float size = aAt.z * (1.0 - smoothstep(uSpan.x, uSpan.y, distance(at, uEye.xz)));
  float c = cos(aAt.w), s = sin(aAt.w);
  vec3 p = aPlace * size;
  p = vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
  vec3 n = vec3(c * aNormal.x + s * aNormal.z, aNormal.y, -s * aNormal.x + c * aNormal.z);
  p.y += dot(p.xz, aAs.xy) * uPlantMore.z;
  vec3 root = vec3(at.x, standOn(at) - 0.03 - (1.0 - uPlantMore.z) * min(0.5, length(aAs.xy) * 0.35), at.y);
  float bend = aSkin.z * size * (uPlantMore.z > 0.5 ? 0.9 : 2.2);
  vec2 now = sway(at, uTime, aAs.z) * bend, was = sway(at, uTimeBefore, aAs.z) * bend;
  vWorld = root + p + vec3(now.x, -dot(now, now) * 0.4, now.y);
  vNormal = n; vPlace = aPlace; vSkin = aSkin; vOwn = aAs.z;
  vNow = uView * vec4(vWorld, 1.0);
  vWas = uViewBefore * vec4(root + p + vec3(was.x, -dot(was, was) * 0.4, was.y), 1.0);
  gl_Position = vNow;
}`;
/** The same thing far away: one upright picture that turns to face the camera, or the sun when it casts a shadow. */
const FAR_VERTEX = `${HEAD}${HASH}
invariant gl_Position;
${STANDING}
uniform vec2 uFarSize[4];
uniform float uFarRows;
uniform vec3 uFacing; // a direction to face, or zero for the camera
out vec3 vWorld;
out vec4 vNow, vWas;
out vec2 vUV;
flat out vec3 vRight, vToward;
flat out vec4 vWhich; // two pictures, how they mix, and its own shade
void main() {
  vec2 at = aAt.xy + uTileAt;
  float size = aAt.z * (1.0 - smoothstep(uSpan.x, uSpan.y, distance(at, uEye.xz)));
  vec2 toward = normalize(dot(uFacing, uFacing) > 0.0 ? uFacing.xz : uEye.xz - at);
  vec3 right = vec3(toward.y, 0.0, -toward.x);
  vec2 c = vec2(gl_VertexID % 2, gl_VertexID / 2);
  vec2 box = uFarSize[int(aAs.w + 0.5)] * size;
  vec3 root = vec3(at.x, standOn(at) - 0.03 - min(0.5, length(aAs.xy) * 0.35), at.y);
  vWorld = root + right * (c.x * 2.0 - 1.0) * box.x + vec3(0.0, c.y * box.y, 0.0);
  float turn = (atan(toward.x, toward.y) - aAt.w) / (2.0 * 3.14159265) * 8.0;
  float v0 = floor(turn);
  vWhich = vec4(mod(v0, 8.0), mod(v0 + 1.0, 8.0), turn - v0, aAs.z);
  vUV = vec2(c.x, (floor(aAs.w + 0.5) + c.y) / uFarRows);
  vRight = right; vToward = vec3(toward.x, 0.0, toward.y);
  vNow = uView * vec4(vWorld, 1.0);
  vWas = uViewBefore * vec4(vWorld, 1.0);
  gl_Position = vNow;
}`;
const PLANT_COLORS = `
uniform sampler2D uLeaves;
uniform vec3 uPlant, uPlantBark;
/** Colour of a leaf, a blade or bark, from where it is on the plant. */
vec3 plantColor(vec4 skin, float own, vec4 leaf, vec3 place) {
  int part = int(floor(skin.w)); float shade = fract(skin.w) * 2.0;
  if (part == 1) { vec3 c = uPlant * leaf.r * (255.0 / 150.0) * mix(vec3(1.0), vec3(1.5, 1.05, 0.7), leaf.g * 0.55 + own * 0.3); return c * mix(0.45, 1.12, shade) * (0.82 + 0.36 * own); }
  if (part == 2) { float t = skin.y; vec3 root = uPlant * vec3(0.42, 0.44, 0.30), tip = uPlant * mix(vec3(1.0, 0.96, 0.85), vec3(1.45, 1.32, 1.12), skin.x); return mix(root, tip, smoothstep(0.0, 0.75, t)) * (0.84 + 0.34 * own); }
  return uPlantBark * (0.62 + 0.55 * value2(vec2(skin.x * 14.0, place.y * 5.0))) * (part == 0 ? 0.9 : 1.0);
}
`;
const PLANT_SURFACE = `
in vec3 vWorld, vNormal, vPlace;
in vec4 vSkin, vNow, vWas;
flat in float vOwn;
uniform vec3 uEye;
uniform vec4 uPlantMore;
uniform sampler2DArray uColorTex, uDetailTex;
uniform float uStoneLayer;
${PLANT_COLORS}
Surface surface(float speck) {
  Surface s; s.glow = vec3(0.0); s.metal = 0.0;
  int part = int(floor(vSkin.w)); float shade = fract(vSkin.w) * 2.0;
  vec4 leaf = vec4(1.0);
  if (part == 1) { leaf = texture(uLeaves, vSkin.xy); if (leaf.a < 0.3 + 0.4 * speck) discard; }
  s.color = min(plantColor(vSkin, vOwn, leaf, vPlace), vec3(0.95));
  vec3 n = normalize(vNormal);
  if (part == 3) {
    vec3 w = pow(abs(n), vec3(5.0)); w /= w.x + w.y + w.z; vec3 q = vWorld * 0.75; vec4 c = vec4(0.0), d = vec4(0.0); vec3 b = vec3(0.0); vec4 t;
    c += texture(uColorTex, vec3(q.zy, uStoneLayer)) * w.x; t = texture(uDetailTex, vec3(q.zy, uStoneLayer)); d += t * w.x; b += vec3(0.0, t.y * 2.0 - 1.0, t.x * 2.0 - 1.0) * w.x;
    c += texture(uColorTex, vec3(q.xz, uStoneLayer)) * w.y; t = texture(uDetailTex, vec3(q.xz, uStoneLayer)); d += t * w.y; b += vec3(t.x * 2.0 - 1.0, 0.0, t.y * 2.0 - 1.0) * w.y;
    c += texture(uColorTex, vec3(q.xy, uStoneLayer)) * w.z; t = texture(uDetailTex, vec3(q.xy, uStoneLayer)); d += t * w.z; b += vec3(t.x * 2.0 - 1.0, t.y * 2.0 - 1.0, 0.0) * w.z;
    // Lichen likes the tops of stones.
    float lichen = smoothstep(0.62, 0.8, value2(vPlace.xz * 5.0 + vOwn * 40.0) * 0.7 + value2(vPlace.xz * 17.0) * 0.3) * smoothstep(0.1, 0.6, n.y);
    s.color = mix(uPlant * (0.8 + 0.4 * vOwn) * c.rgb * (255.0 / 128.0), vec3(0.42, 0.42, 0.30), lichen * 0.6);
    n = normalize(n + b * 0.8); s.rough = 0.92; s.shade = d.w * shade;
  } else if (part == 1) { if (dot(n, uEye - vWorld) < 0.0) n = normalize(n - 1.4 * dot(n, normalize(uEye - vWorld)) * normalize(uEye - vWorld)); s.rough = 0.62; s.shade = mix(0.5, 1.0, shade); }
  else if (part == 2) { s.rough = 0.6; s.shade = mix(0.3, 1.0, shade); }
  else { s.rough = 0.95; s.shade = 0.85; }
  s.normal = n;
  return s;
}
`;
const FAR_SURFACE = `
in vec3 vWorld;
in vec4 vNow, vWas;
in vec2 vUV;
flat in vec3 vRight, vToward;
flat in vec4 vWhich;
uniform vec3 uEye;
uniform vec4 uPlantMore;
uniform sampler2D uFarColor, uFarWay;
Surface surface(float speck) {
  Surface s; s.glow = vec3(0.0); s.metal = 0.0;
  float v = fract(speck * 7.31) < vWhich.z ? vWhich.y : vWhich.x;
  vec2 uv = vec2((v + clamp(vUV.x, 0.004, 0.996)) / 8.0, vUV.y);
  vec2 dx = dFdx(vec2(vUV.x / 8.0, vUV.y)), dy = dFdy(vec2(vUV.x / 8.0, vUV.y));
  vec4 c = textureGrad(uFarColor, uv, dx, dy);
  if (c.a < 0.16 + 0.55 * speck) discard;
  vec4 w = textureGrad(uFarWay, uv, dx, dy);
  s.color = c.rgb * c.rgb * (0.82 + 0.36 * vWhich.w) * mix(vec3(1.0), vec3(1.16, 1.02, 0.84), vWhich.w);
  vec3 n = w.xyz * 2.0 - 1.0;
  s.normal = normalize(vRight * n.x + vec3(0.0, n.y, 0.0) + vToward * n.z);
  s.rough = 0.7; s.shade = mix(0.35, 1.0, w.w);
  return s;
}
`;
const SURFACE_KIND = 'struct Surface { vec3 color; float rough, metal, shade; vec3 normal; vec3 glow; };\n';
const standingPrepass = (own) => `${HEAD}${PI}${HASH}${SURFACE_KIND}${own}
layout(location = 0) out vec4 oNormal;
layout(location = 1) out vec4 oMove;
uniform vec4 uJitter;
uniform float uFrame;
void main() {
  Surface s = surface(dither(gl_FragCoord.xy, uFrame));
  oNormal = vec4(s.normal, s.rough);
  vec2 a = vNow.xy / vNow.w - uJitter.xy, b = vWas.xy / vWas.w - uJitter.zw;
  oMove = vec4((a - b) * 0.5, 0.0, 1.0);
}`;
const standingForward = (own) => `${HEAD}${PI}${HASH}${SKY}${SURFACE_KIND}
#ifndef LAND
#define LAND 1
#endif
${LIGHT}${own}
out vec4 color;
void main() {
  float jitter = dither(gl_FragCoord.xy, uFrame);
  Surface s = surface(jitter);
  s.color *= 1.0 - 0.25 * uWeather.x; s.rough = mix(s.rough, 0.35, uWeather.x * 0.7);
  s.color = mix(s.color, vec3(0.84, 0.87, 0.91), uWeather.z * smoothstep(0.1, 0.7, s.normal.y));
  vec3 c = shine(s, vWorld, normalize(uEye - vWorld), 0.0, 0.12 * uPlantMore.y, uPlantMore.x, jitter);
  color = vec4(min(airBetween(c, vWorld, uEye, jitter), vec3(6e4)), 1.0);
}`;
const PLANT_SHADOW = `${HEAD}
in vec4 vSkin; in vec3 vWorld, vNormal, vPlace; in vec4 vNow, vWas;
uniform sampler2D uLeaves;
void main() { if (vSkin.w >= 1.0 && vSkin.w < 2.0 && texture(uLeaves, vSkin.xy).a < 0.4) discard; }`;
const FAR_SHADOW = `${HEAD}
in vec2 vUV; flat in vec4 vWhich; uniform sampler2D uFarColor;
void main() { if (texture(uFarColor, vec2((vWhich.x + clamp(vUV.x, 0.004, 0.996)) / 8.0, vUV.y)).a < 0.4) discard; }`;
const PAINT_VERTEX = `${HEAD}
layout(location = 0) in vec3 aPlace; layout(location = 1) in vec3 aNormal; layout(location = 2) in vec4 aSkin;
uniform float uTurn; uniform vec4 uSpan;
out vec3 vPlace, vWay; out vec4 vSkin;
void main() {
  vec3 toward = vec3(sin(uTurn), 0.0, cos(uTurn)), right = vec3(toward.z, 0.0, -toward.x);
  vPlace = aPlace; vSkin = aSkin; vWay = vec3(dot(aNormal, right), aNormal.y, dot(aNormal, toward));
  gl_Position = vec4(dot(aPlace, right) / uSpan.x, aPlace.y / uSpan.y * 2.0 - 1.0, -dot(aPlace, toward) / (uSpan.x * 2.0), 1.0);
}`;
const PAINT = `${HEAD}${HASH}${PLANT_COLORS}
in vec3 vPlace, vWay; in vec4 vSkin;
layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oWay;
void main() {
  vec4 leaf = vec4(1.0);
  if (vSkin.w >= 1.0 && vSkin.w < 2.0) { leaf = texture(uLeaves, vSkin.xy); if (leaf.a < 0.4) discard; }
  vec3 n = normalize(vWay); if (n.z < 0.0) n = normalize(vec3(n.xy, -0.4 * n.z));
  oColor = vec4(sqrt(clamp(plantColor(vSkin, 0.5, leaf, vPlace), 0.0, 1.0)), 1.0);
  oWay = vec4(n * 0.5 + 0.5, fract(vSkin.w) * 2.0);
}`;

const SKYDOME = `${HEAD}${PI}${HASH}${SKY}
in vec2 vUV;
out vec4 color;
uniform sampler2D uDome;
uniform mat4 uViewBack;
uniform vec3 uEye, uSunDir, uSunColor;
uniform vec4 uAir;
uniform float uMoon, uTime;
uniform vec4 uFlash;
void main() {
  vec4 q = uViewBack * vec4(vUV * 2.0 - 1.0, 0.0, 1.0); // the lens has no far end, so aim through a point nearby
  vec3 d = normalize(q.xyz / q.w - uEye);
  vec4 dome = textureLod(uDome, domeUV(d), 0.0);
  vec3 c = dome.rgb;
  float s = dot(d, uSunDir);
  float edge = uMoon > 0.5 ? 0.99996 : 0.9999892; // half a degree across
  if (d.y > -0.02) {
    float disc = smoothstep(edge - 0.0000012, edge + 0.0000012, s);
    float r = sqrt(clamp((1.0 - s) / (1.0 - edge), 0.0, 1.0));
    vec3 face = uMoon > 0.5 ? vec3(0.004) * (0.75 + 0.35 * value2(d.xy * 900.0)) : uSunColor * 900.0 * (1.0 - 0.55 * r * r);
    c += face * disc * dome.a;
    if (uMoon > 0.5) {
      // Stars, each a tiny point with its own colour and brightness.
      vec3 g = floor(d * 190.0); float h = fract(sin(dot(g, vec3(12.99, 78.23, 37.72))) * 43758.5);
      vec3 at = normalize((g + 0.5 + (vec3(fract(h * 91.7), fract(h * 47.3), fract(h * 13.1)) - 0.5) * 0.7) / 190.0);
      float star = h > 0.985 ? smoothstep(0.0011, 0.0, distance(d, at)) * pow(fract(h * 777.0), 6.0) : 0.0;
      c += star * 0.0022 * mix(vec3(1.0, 0.75, 0.55), vec3(0.7, 0.85, 1.2), fract(h * 333.0)) * dome.a * smoothstep(0.0, 0.25, d.y);
    }
  }
  // Lightning lights the clouds from inside, most of all near where it strikes.
  float near = d.x * sin(uFlash.w) - d.z * cos(uFlash.w);
  c += uFlash.rgb * (1.0 - dome.a) * (0.12 + 1.5 * pow(max(0.0, near), 6.0)) * (0.4 + dot(dome.rgb, vec3(0.05)));
  float fog = 1.0 - exp(-uAir.z * 3000.0 * exp(-max(0.0, d.y) * 14.0));
  c = mix(c, textureLod(uDome, domeUV(normalize(vec3(d.x, 0.04, d.z))), 5.0).rgb, fog);
  color = vec4(min(c, vec3(6e4)), 1.0);
}`;

/** Gaps between things, found from the depth of nearby pixels (ground-truth ambient occlusion). */
const SHADE = `${HEAD}${PI}${HASH}
in vec2 vUV;
out vec4 color;
uniform sampler2D uDepth, uNormals;
uniform mat4 uViewBack, uLook;
uniform vec3 uEye;
uniform vec2 uTexel;
uniform float uFrame, uZoom, uSteps;
vec3 placeAt(vec2 uv) { vec4 q = uViewBack * vec4(uv * 2.0 - 1.0, min(textureLod(uDepth, uv, 0.0).r, 0.99999) * 2.0 - 1.0, 1.0); return q.xyz / q.w; }
void main() {
  float z = textureLod(uDepth, vUV, 0.0).r;
  if (z >= 1.0) { color = vec4(1.0); return; }
  vec3 p = placeAt(vUV), v = uEye - p; float far = length(v); v /= far;
  vec3 n = normalize(texture(uNormals, vUV).xyz);
  p += n * far * 0.0015;
  float j = dither(gl_FragCoord.xy, uFrame), j2 = hash2(gl_FragCoord.xy + uFrame * 3.7);
  float size = clamp(0.9 * uZoom / far, 0.006, 0.28);
  float sum = 0.0;
  const int SIDES = 2;
  int steps = int(uSteps);
  vec3 right = normalize(vec3(uLook[0].x, uLook[1].x, uLook[2].x)), up = normalize(vec3(uLook[0].y, uLook[1].y, uLook[2].y));
  for (int s = 0; s < SIDES; s++) {
    float a = (float(s) + j) * PI / float(SIDES);
    vec2 dir = vec2(cos(a), sin(a));
    vec3 across = right * dir.x + up * dir.y;
    vec3 plane = normalize(cross(across, v));
    vec3 pn = n - plane * dot(n, plane); float pl = length(pn);
    vec3 t = normalize(cross(v, plane));
    float g = sign(dot(pn, t)) * acos(clamp(dot(pn / max(pl, 1e-4), v), -1.0, 1.0));
    float h1 = -1.0, h2 = -1.0;
    for (int k = 0; k < steps; k++) {
      float r = (float(k) + 0.2 + j2 * 0.8) / float(steps); r *= r;
      vec2 o = dir * r * size * vec2(uTexel.x / uTexel.y, 1.0);
      vec3 a1 = placeAt(vUV + o) - p, a2 = placeAt(vUV - o) - p;
      float l1 = length(a1), l2 = length(a2);
      h1 = max(h1, mix(-1.0, dot(a1 / l1, v), clamp(1.6 - l1 / 1.1, 0.0, 1.0)));
      h2 = max(h2, mix(-1.0, dot(a2 / l2, v), clamp(1.6 - l2 / 1.1, 0.0, 1.0)));
    }
    float side1 = dot(across, t) > 0.0 ? 1.0 : -1.0;
    float t1 = acos(clamp(side1 > 0.0 ? h1 : h2, -1.0, 1.0)), t2 = -acos(clamp(side1 > 0.0 ? h2 : h1, -1.0, 1.0));
    t1 = g + min(t1 - g, PI * 0.5); t2 = g + max(t2 - g, -PI * 0.5);
    sum += pl * 0.25 * (-cos(2.0 * t1 - g) + cos(g) + 2.0 * t1 * sin(g) - cos(2.0 * t2 - g) + cos(g) + 2.0 * t2 * sin(g));
  }
  color = vec4(clamp(sum / float(SIDES), 0.03, 1.0), far, 0.0, 1.0);
}`;
const SHADE_BLUR = `${HEAD}
in vec2 vUV;
out vec4 color;
uniform sampler2D uFrom;
uniform vec2 uTexel;
void main() {
  vec2 c = texture(uFrom, vUV).rg; float sum = c.r, all = 1.0;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    if (x == 0 && y == 0) continue;
    vec2 s = texture(uFrom, vUV + vec2(x, y) * uTexel).rg;
    float w = exp(-abs(s.g - c.g) / (0.02 * c.g + 0.02) - float(x * x + y * y) * 0.12);
    sum += s.r * w; all += w;
  }
  color = vec4(sum / all, c.g, 0.0, 1.0);
}`;

// --- glass, water and particles ------------------------------------------------------------------

const GLASS = `${HEAD}${PI}${HASH}${SKY}${SURFACE}${SURFACE_MAIN}${LIGHT}
out vec4 color;
uniform sampler2D uBehind;
uniform vec3 uClearTint;
uniform float uPane; // 1 for a thin window, which doesn't bend what is behind it
uniform vec4 uClear; // refractive index, how clear, how thick, and the radius of a ball
void main() {
  Surface s = surface();
  vec3 v = normalize(uEye - vWorld), n = s.normal;
  float jitter = dither(gl_FragCoord.xy, uFrame);
  float nv = clamp(dot(n, v), 0.0, 1.0);
  float f0 = pow((uClear.x - 1.0) / (uClear.x + 1.0), 2.0);
  float F = f0 + (1.0 - f0) * pow(1.0 - nv, 5.0);
  vec3 r = reflect(-v, n);
  vec3 seen = envAt(r, s.rough);
  vec4 m = mirror(vWorld + n * 0.02, r, s.rough, jitter);
  seen = mix(seen, m.rgb, m.a);
  float turn = jitter * 6.2831853;
  Lit o = Lit(vec3(0.0), vec3(0.0));
  addLight(o, n, v, uSunDir, uSunColor * sunlight(vWorld, n, turn), max(0.006, s.rough * s.rough), max(nv, 1e-3), vec3(f0));
  // Bend the view on the way in and again on the way out, then see what that ray meets.
  vec3 t = refract(-v, n, 1.0 / uClear.x);
  float path = uClear.w > 0.0 ? 2.0 * uClear.w * max(0.0, dot(-n, t)) : uClear.z / max(0.3, dot(-n, t));
  vec3 leave = vWorld + t * path;
  vec3 away = uClear.w > 0.0 ? normalize(n * uClear.w + t * path) : -n;
  vec3 onward = refract(t, -away, uClear.x);
  if (dot(onward, onward) < 0.1) onward = reflect(t, -away);
  vec3 behind = textureLod(uBehind, gl_FragCoord.xy / uScreen, s.rough * 5.0).rgb;
  float close_ = distance(uEye, vWorld);
  if (uClear.w > 0.0) {
    // A ball shows the world upside down, so follow the ray to the picture, or to the sky.
    behind = envAt(onward, s.rough * 0.5);
    vec4 hit = mirror(leave + onward * 0.02, onward, s.rough * 0.5, jitter);
    vec4 q = uView * vec4(leave + onward * close_ * 0.8, 1.0);
    vec2 uv = q.xy / q.w * 0.5 + 0.5;
    vec2 e = smoothstep(vec2(0.5), vec2(0.42), abs(uv - 0.5));
    if (q.w > 0.0) behind = mix(behind, textureLod(uBehind, clamp(uv, 0.002, 0.998), 1.0).rgb, e.x * e.y * (onward.y < 0.05 ? 1.0 : 0.35));
    behind = mix(behind, hit.rgb, hit.a);
  } else {
    vec4 q = uView * vec4(leave + (-v) * 0.1, 1.0);
    vec2 uv = clamp(q.xy / q.w * 0.5 + 0.5, vec2(0.002), vec2(0.998));
    if (textureLod(uDepth, uv, 0.0).r >= gl_FragCoord.z - 0.0001) behind = textureLod(uBehind, uv, s.rough * 5.0).rgb;
  }
  if (uPane > 0.5) { path = 1.0; behind = textureLod(uBehind, gl_FragCoord.xy / uScreen, s.rough * 5.0).rgb; }
  behind *= pow(uClearTint, vec3(path));
  vec3 cloudy = s.color * (skyOn(n) + uSunColor * 0.25 * max(0.0, dot(n, uSunDir)) / PI);
  vec3 through = mix(cloudy, behind, uClear.y);
  vec3 c = through * (1.0 - F) + seen * F + o.shiny;
  color = vec4(min(airBetween(c, vWorld, uEye, jitter), vec3(6e4)), 1.0);
}`;

const WAVES = `
uniform vec4 uWave[8]; // size, kx, kz, speed
uniform vec4 uWaveMore[8]; // how far it carries water along x and z, and where it starts
uniform int uWaves;
uniform float uWaveTime;
/** Where the water that is now at a place would be if the sea were still (water.js does the same sums). */
vec2 waterFrom(vec2 p) {
  vec2 u = p;
  for (int n = 0; n < 3; n++) {
    vec2 d = vec2(0.0);
    for (int i = 0; i < uWaves; i++) d += uWaveMore[i].xy * cos(dot(uWave[i].yz, u) - uWave[i].w * uWaveTime + uWaveMore[i].z);
    u = p - d;
  }
  return u;
}
float waveHigh(vec2 u) { float y = 0.0; for (int i = 0; i < uWaves; i++) y += uWave[i].x * sin(dot(uWave[i].yz, u) - uWave[i].w * uWaveTime + uWaveMore[i].z); return y; }
/** How much water is squeezed together, some seconds ago. */
float squeezed(vec2 u, float ago) {
  vec3 j = vec3(1.0, 1.0, 0.0);
  for (int i = 0; i < uWaves; i++) { vec4 w = uWave[i]; vec2 m = uWaveMore[i].xy; j -= vec3(m.x * w.y, m.y * w.z, m.x * w.z) * sin(dot(w.yz, u) - w.w * (uWaveTime - ago) + uWaveMore[i].z); }
  return 1.0 - j.x * j.y + j.z * j.z;
}
`;
const WATER_VERTEX = `${HEAD}${WAVES}
layout(location = 0) in vec3 aPlace;
uniform mat4 uView;
uniform vec3 uEye;
uniform float uWaterLevel;
out vec3 vWorld; out vec2 vFrom;
void main() {
  vec3 p = aPlace; p.xz += floor(uEye.xz / 2.0) * 2.0;
  vFrom = waterFrom(p.xz);
  p.y = uWaterLevel + waveHigh(vFrom) * smoothstep(900.0, 200.0, distance(p.xz, uEye.xz));
  vWorld = p; gl_Position = uView * vec4(p, 1.0);
}`;
const WATER = `${HEAD}${PI}${HASH}${WAVES}${SKY}
struct Surface { vec3 color; float rough, metal, shade; vec3 normal; vec3 glow; };
${LIGHT}
in vec3 vWorld; in vec2 vFrom;
out vec4 color;
uniform sampler2D uBehind;
uniform sampler2DArray uDetailTex;
uniform float uRipple, uRippleLayer, uWindy;
uniform vec2 uCaps; // how hard a squeeze starts to break, and breaks fully
uniform vec3 uEye, uWindWay;
void main() {
  vec3 v = normalize(uEye - vWorld);
  float far = distance(uEye, vWorld), jitter = dither(gl_FragCoord.xy, uFrame);
  // The slope of the sea. Waves too small to be seen at this distance are left out here and make the surface rougher instead.
  float foot = far * 0.0013 / max(0.04, abs(v.y)), lost_waves = 0.0, high = 0.0;
  vec2 g = vec2(0.0); vec3 j = vec3(1.0, 1.0, 0.0);
  for (int i = 0; i < uWaves; i++) {
    vec4 q = uWave[i]; vec2 m = uWaveMore[i].xy;
    float at = dot(q.yz, vFrom) - q.w * uWaveTime + uWaveMore[i].z, k2 = dot(q.yz, q.yz), keep = exp(-k2 * foot * foot * 0.12);
    float s = sin(at); high += q.x * s; g += keep * q.x * cos(at) * q.yz;
    j -= keep * vec3(m.x * q.y, m.y * q.z, m.x * q.z) * s;
    lost_waves += (1.0 - keep * keep) * q.x * q.x * k2 * 0.5;
  }
  g = vec2(j.y * g.x - j.z * g.y, j.x * g.y - j.z * g.x) / max(0.15, j.x * j.y - j.z * j.z);
  // Ripples too small for the physics: two sheets of bumps sliding over each other.
  vec2 a = texture(uDetailTex, vec3(vWorld.xz / 5.3 + uWindWay.xz * uWaveTime * 0.045, uRippleLayer)).xy - 0.5;
  vec2 b = texture(uDetailTex, vec3(vWorld.zx / 2.1 - uWindWay.zx * uWaveTime * 0.07 + 0.3, uRippleLayer)).xy - 0.5;
  vec2 c0 = texture(uDetailTex, vec3(vWorld.xz / 23.0 + uWindWay.xz * uWaveTime * 0.02, uRippleLayer)).xy - 0.5;
  vec2 fine = (a + b * 0.7 + c0 * 1.4) * uRipple / (1.0 + far * 0.02);
  // Wind roughens the sea with ripples smaller than any of these (Cox and Munk, 1954).
  float unseen = lost_waves + 0.8 * (0.003 + 0.00512 * uWindy) * (1.0 - 1.0 / pow(1.0 + far * 0.02, 2.0));
  vec3 n = normalize(vec3(-g.x - fine.x, 1.0, -g.y - fine.y));
  // Far away, only the sides of waves that face the camera can be seen.
  n = normalize(n + vec3(v.x, 0.0, v.z) * sqrt(unseen) * 0.9 * (1.0 - abs(v.y)));
  bool under = uEye.y < vWorld.y;
  if (under) n = -n;
  float nv = clamp(dot(n, v), 0.02, 1.0);
  float F = 0.02 + 0.98 * pow(1.0 - nv, 5.0);
  vec2 uv = gl_FragCoord.xy / uScreen;
  vec2 bent = clamp(uv + n.xz * 0.06 * clamp(4.0 / far, 0.0, 1.0), vec2(0.002), vec2(0.998));
  float z = textureLod(uDepth, bent, 0.0).r;
  if (z < gl_FragCoord.z) { bent = uv; z = textureLod(uDepth, uv, 0.0).r; }
  vec4 q = uViewBack * vec4(bent * 2.0 - 1.0, min(z, 0.99999) * 2.0 - 1.0, 1.0);
  vec3 floor_ = q.xyz / q.w;
  float path = under ? 0.0 : min(distance(floor_, vWorld), 60.0);
  float deep = max(0.0, vWorld.y - floor_.y);
  vec3 lost_ = vec3(0.45, 0.075, 0.045) + 0.03; // what water takes from each metre of light
  float turn = jitter * 6.2831853;
  float sun = sunlight(vWorld, vec3(0, 1, 0), turn);
  vec3 lightIn = skyOn(vec3(0, 1, 0)) + uSunColor * sun * max(0.0, uSunDir.y) / PI;
  // Sunlight focused by the waves dances on the bottom.
  float ca = 0.0;
  if (deep < 6.0) { vec2 cp = floor_.xz / 1.7; vec2 d1 = texture(uDetailTex, vec3(cp + uWaveTime * 0.05, uRippleLayer)).xy - 0.5, d2 = texture(uDetailTex, vec3(cp.yx * 1.3 - uWaveTime * 0.04, uRippleLayer)).xy - 0.5; ca = pow(clamp(1.0 - abs(d1.x + d2.y) * 7.0, 0.0, 1.0), 3.0) * smoothstep(0.0, 0.6, deep) * exp(-deep * 0.4); }
  vec3 behind = textureLod(uBehind, bent, 0.0).rgb * (1.0 + ca * 1.4 * sun);
  vec3 below = behind * exp(-lost_ * path) + lightIn * vec3(0.012, 0.05, 0.055) * (1.0 - exp(-lost_ * path * 1.3));
  vec3 r = reflect(-v, n); if (!under) r.y = abs(r.y);
  float rough = clamp(sqrt(sqrt(2.0 * unseen + 6e-6)), 0.05, 0.62);
  vec3 seen = envAt(r, rough);
  vec4 m = mirror(vWorld + vec3(0.0, 0.05, 0.0), r, rough, jitter);
  seen = mix(seen, m.rgb, m.a);
  Lit o = Lit(vec3(0.0), vec3(0.0));
  addLight(o, n, v, uSunDir, uSunColor * sun, max(0.012, rough * rough), nv, vec3(0.02));
  float foam = smoothstep(0.22, 0.0, deep) * (z < 1.0 ? 1.0 : 0.0) * smoothstep(0.35, 0.75, value2(vWorld.xz * 5.0 + uWaveTime * 0.6) * 0.6 + value2(vWorld.xz * 17.0 - uWaveTime * 0.4) * 0.4 + 0.12);
  // Whitecaps: water that is squeezed hard breaks, and its foam stays behind while the crest runs on.
  float white = 0.0;
  if (uWaves > 0) for (int i = 0; i < (uTier < 0.5 ? 2 : 4); i++) white = max(white, smoothstep(uCaps.x, uCaps.y, squeezed(vFrom, float(i) * 0.55)) * (1.0 - float(i) * 0.24));
  if (white > 0.004) {
    float lace = value2(vFrom * 1.7) * 0.4 + value2(vFrom * 5.3 + 3.1) * 0.33 + value2(vFrom * 15.0 + uWaveTime * 0.3) * 0.27;
    foam += mix(smoothstep(1.0 - white * 0.74, 1.3 - white * 0.74, lace + 0.12), white * 0.75, smoothstep(40.0, 220.0, far));
  }
  // Sunlight that comes through the thin top of a wave, seen from its shaded side.
  float through = pow(max(0.0, dot(-v, uSunDir)), 3.0) * smoothstep(0.0, 1.0, high / max(0.05, uWave[0].x * 2.4)) * clamp(0.45 + dot(n.xz, v.xz) * 1.6, 0.0, 1.0);
  if (!under) below += uSunColor * sun * vec3(0.007, 0.048, 0.046) * through * min(1.0, uWave[0].x * 5.0);
  vec3 c = mix(below, seen, F) + o.shiny;
  float froth = 0.78 + 0.3 * (value2(vFrom * 21.0) - 0.5) + 0.25 * (value2(vFrom * 6.0) - 0.5);
  vec3 onFoam = skyOn(n) + uSunColor * sun * max(0.0, dot(normalize(n + vec3(0.0, 0.4, 0.0)), uSunDir)) / PI;
  c = mix(c, onFoam * froth, clamp(foam, 0.0, 0.94));
  color = vec4(min(airBetween(c, vWorld, uEye, jitter), vec3(6e4)), 1.0);
}`;

const PUFF_VERTEX = `${HEAD}
layout(location = 0) in vec4 aAt; // place, size
layout(location = 1) in vec4 aLook; // kind, age 0 to 1, turn, brightness
layout(location = 2) in vec4 aHue;
uniform mat4 uView;
uniform vec3 uRight, uUp;
out vec2 vUV; out vec4 vLook, vHue; out vec3 vWorld;
void main() {
  vec2 c = vec2(gl_VertexID % 2, gl_VertexID / 2) * 2.0 - 1.0;
  float s = sin(aLook.z), k = cos(aLook.z);
  vec2 r = vec2(c.x * k - c.y * s, c.x * s + c.y * k);
  vec3 p = aAt.xyz + (uRight * r.x + uUp * r.y) * aAt.w;
  vUV = c; vLook = aLook; vHue = aHue; vWorld = p; gl_Position = uView * vec4(p, 1.0);
}`;
const PUFFS = `${HEAD}${PI}${HASH}${SKY}
struct Surface { vec3 color; float rough, metal, shade; vec3 normal; vec3 glow; };
${LIGHT}
in vec2 vUV; in vec4 vLook, vHue; in vec3 vWorld;
out vec4 color;
uniform vec3 uEye;
void main() {
  float r = length(vUV);
  if (r > 1.0) discard;
  float age = vLook.y;
  float n = value2(vUV * 2.2 + vLook.z * 9.0 + vWorld.xz * 0.3) * 0.6 + value2(vUV * 5.5 - vLook.z * 5.0) * 0.4;
  float far = distance(uEye, vWorld);
  vec4 q = uViewBack * vec4(gl_FragCoord.xy / uScreen * 2.0 - 1.0, min(textureLod(uDepth, gl_FragCoord.xy / uScreen, 0.0).r, 0.99999) * 2.0 - 1.0, 1.0);
  float gap = distance(q.xyz / q.w, uEye) - far;
  if (gap < 0.0) discard;
  float a; vec3 c;
  if (vLook.x < 0.5) { // smoke and dust
    a = smoothstep(1.0, 0.1, r + (n - 0.5) * 0.9) * vHue.a * smoothstep(0.0, 0.12, age) * (1.0 - age);
    float around = 0.5 + 0.5 * dot(normalize(vec3(vUV, 0.7)), normalize(vec3(dot(uSunDir, vec3(uView[0].x, uView[1].x, uView[2].x)), uSunDir.y, 0.4)));
    vec3 light = skyOn(vec3(0, 1, 0)) + uSunColor * around * 0.32 / PI * 2.0 * sunlight(vWorld, uSunDir, 0.0);
    for (int i = 0; i < uLamps; i++) { vec3 d = uLampAt[i].xyz - vWorld; light += uLampColor[i].rgb / max(dot(d, d), 0.05) / 4.0 / PI; }
    c = vHue.rgb * light;
  } else if (vLook.x < 1.5) { // flame
    float f = smoothstep(1.0, 0.0, r + (n - 0.45) * 1.3 + age * 0.4);
    a = 0.0;
    c = mix(vec3(1.0, 0.16, 0.02), vec3(1.0, 0.62, 0.22), f * (1.0 - age)) * f * f * vLook.w * (1.0 - age);
  } else { a = 0.0; c = vHue.rgb * vLook.w * smoothstep(1.0, 0.0, r) * (1.0 - age); }
  float soft_ = clamp(gap * 3.0, 0.0, 1.0) * clamp((far - 0.15) * 3.0, 0.0, 1.0);
  a *= soft_; c *= soft_;
  color = vec4(vLook.x < 0.5 ? c * a : c, a);
}`;

// --- developing the picture -------------------------------------------------------------------------

/** Joins several jittered frames into one smooth one. */
const SMOOTH = `${HEAD}
in vec2 vUV;
out vec4 color;
uniform sampler2D uNow, uBefore, uMove, uDepth;
uniform vec2 uTexel;
uniform float uHasBefore;
uniform mat4 uViewBack, uViewBefore;
vec3 pack(vec3 c) { return c / (1.0 + max(c.r, max(c.g, c.b)) * uHasBefore); }
vec3 open(vec3 c) { return c / max(1e-4, 1.0 - max(c.r, max(c.g, c.b)) * uHasBefore); }
uniform float uExposure;
vec3 ycc(vec3 c) { return vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0.0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25))); }
vec3 back(vec3 c) { return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
vec3 get(vec2 uv) { return pack(texture(uNow, uv).rgb * uExposure); }
vec3 older(vec2 uv) {
  vec2 size = 1.0 / uTexel, p = uv * size, c = floor(p - 0.5) + 0.5, f = p - c;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2, t0 = (c - 1.0) * uTexel, t3 = (c + 2.0) * uTexel, t12 = (c + w2 / w12) * uTexel;
  vec4 r = vec4(texture(uBefore, vec2(t12.x, t0.y)).rgb, 1.0) * w12.x * w0.y + vec4(texture(uBefore, vec2(t0.x, t12.y)).rgb, 1.0) * w0.x * w12.y + vec4(texture(uBefore, t12).rgb, 1.0) * w12.x * w12.y
    + vec4(texture(uBefore, vec2(t3.x, t12.y)).rgb, 1.0) * w3.x * w12.y + vec4(texture(uBefore, vec2(t12.x, t3.y)).rgb, 1.0) * w12.x * w3.y;
  return max(r.rgb / r.a, vec3(0.0));
}
void main() {
  vec3 c = get(vUV);
  if (uHasBefore < 0.5) { color = vec4(texture(uNow, vUV).rgb, 1.0); return; }
  vec3 m1 = vec3(0.0), m2 = vec3(0.0);
  vec2 closest = vUV; float near = 1.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vUV + vec2(x, y) * uTexel;
    vec3 s = ycc(get(o)); m1 += s; m2 += s * s;
    float z = textureLod(uDepth, o, 0.0).r; if (z < near) { near = z; closest = o; }
  }
  m1 /= 9.0; vec3 spread = sqrt(max(m2 / 9.0 - m1 * m1, vec3(0.0)));
  vec4 mv = texture(uMove, closest);
  vec2 move = mv.xy;
  if (mv.a < 0.5) { vec4 q = uViewBack * vec4(vUV * 2.0 - 1.0, min(near, 0.99999) * 2.0 - 1.0, 1.0); vec4 o = uViewBefore * vec4(q.xyz / q.w, 1.0); move = vUV - (o.xy / o.w * 0.5 + 0.5); }
  vec2 uv = vUV - move;
  if (any(greaterThan(abs(uv - 0.5), vec2(0.5)))) { color = vec4(texture(uNow, vUV).rgb, 1.0); return; }
  vec3 h = ycc(pack(older(uv) * uExposure));
  vec3 lo = m1 - spread * 1.25, hi = m1 + spread * 1.25;
  vec3 mid = (lo + hi) * 0.5, half_ = (hi - lo) * 0.5 + 1e-4, d = h - mid;
  float k = max(abs(d.x) / half_.x, max(abs(d.y) / half_.y, abs(d.z) / half_.z));
  if (k > 1.0) h = mid + d / k;
  float mixNow = mix(0.07, 0.22, clamp(length(move / uTexel) * 0.05, 0.0, 1.0));
  color = vec4(max(open(mix(back(h), c, mixNow)), vec3(0.0)) / uExposure, 1.0);
}`;

const BLOOM_DOWN = `${HEAD}
in vec2 vUV; out vec4 color; uniform sampler2D uFrom; uniform vec2 uTexel; uniform float uFirst;
vec3 g(vec2 o) { vec3 c = min(texture(uFrom, vUV + o * uTexel).rgb, vec3(6e4)); return c; }
void main() {
  vec3 a = g(vec2(-2, 2)), b = g(vec2(0, 2)), c = g(vec2(2, 2)), d = g(vec2(-2, 0)), e = g(vec2(0)), f = g(vec2(2, 0)), h = g(vec2(-2, -2)), i = g(vec2(0, -2)), j = g(vec2(2, -2));
  vec3 k = g(vec2(-1, 1)), l = g(vec2(1, 1)), m = g(vec2(-1, -1)), n = g(vec2(1, -1));
  color = vec4(e * 0.125 + (a + c + h + j) * 0.03125 + (b + d + f + i) * 0.0625 + (k + l + m + n) * 0.125, 1.0);
}`;
const BLOOM_UP = `${HEAD}
in vec2 vUV; out vec4 color; uniform sampler2D uFrom; uniform vec2 uTexel; uniform float uShare;
void main() {
  vec3 s = vec3(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) s += texture(uFrom, vUV + vec2(x, y) * uTexel).rgb * float((2 - abs(x)) * (2 - abs(y))) / 16.0;
  color = vec4(s, uShare);
}`;
/** Measures how bright the picture is, and lets the eye adjust slowly. */
const METER = `${HEAD}
in vec2 vUV; out vec4 color; uniform sampler2D uFrom, uBefore; uniform float uStep, uHasBefore;
void main() {
  float sum = 0.0, all = 0.0;
  for (int y = 0; y < 12; y++) for (int x = 0; x < 12; x++) {
    vec2 uv = (vec2(x, y) + 0.5) / 12.0;
    float l = dot(textureLod(uFrom, uv, 0.0).rgb, vec3(0.2126, 0.7152, 0.0722));
    float w = 1.0 - 0.75 * length((uv - vec2(0.5, 0.42)) * vec2(1.3, 1.2));
    sum += log2(max(l, 1e-7)) * w; all += w;
  }
  float now = sum / all, was = texelFetch(uBefore, ivec2(0), 0).r;
  color = vec4(uHasBefore > 0.5 ? mix(was, now, uStep) : now, 0.0, 0.0, 1.0);
}`;
/** Blur for things out of focus, as wide as a real lens would make it. */
const FOCUS = `${HEAD}
in vec2 vUV; out vec4 color; uniform sampler2D uFrom, uDepth, uMove; uniform vec2 uTexel, uClip; uniform vec4 uLens; // focus, blur scale, most, shutter
${HASH}
uniform float uFrame;
float away(vec2 uv) { float z = textureLod(uDepth, uv, 0.0).r * 2.0 - 1.0; return 2.0 * uClip.x * uClip.y / (uClip.y + uClip.x - z * (uClip.y - uClip.x)); }
float blur(float d) { return clamp((d - uLens.x) / d * uLens.y, -uLens.z, uLens.z); }
void main() {
  vec3 c = texture(uFrom, vUV).rgb; float d = away(vUV), mine = blur(d);
  vec3 sum = c; float all = 1.0, turn = dither(gl_FragCoord.xy, uFrame) * 6.283;
  if (uLens.y > 0.0) {
    float r = 0.6;
    for (float a = turn; r < uLens.z; a += 2.39996) {
      vec2 o = vUV + vec2(cos(a), sin(a)) * uTexel * r;
      vec3 s = texture(uFrom, o).rgb; float sd = away(o), sb = abs(blur(sd));
      if (sd > d) sb = clamp(sb, 0.0, abs(mine) * 2.0);
      float w = smoothstep(r - 0.5, r + 0.5, sb);
      sum += mix(sum / all, s, w); all += 1.0; r += 1.15 / r + 0.18;
    }
  }
  c = sum / all;
  if (uLens.w > 0.0) {
    vec2 m = texture(uMove, vUV).xy * uLens.w; float l = length(m / uTexel);
    if (l > 1.0) { m *= min(1.0, 40.0 / l); vec3 t = c; for (int i = 1; i <= 8; i++) t += texture(uFrom, vUV + m * ((float(i) - 0.5 + turn / 6.283 * 0.5) / 8.0 - 0.5)).rgb; c = t / 9.0; }
  }
  color = vec4(c, 1.0);
}`;
const DEVELOP = `${HEAD}${HASH}
in vec2 vUV; out vec4 color; uniform sampler2D uFrom, uBloom, uMeter; uniform vec2 uTexel; uniform float uStops, uFrame, uGrainy, uFixed;
/** AgX, by Troy Sobotka: colours lose saturation as they burn out, as they do on film. */
vec3 agx(vec3 v) {
  v = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104) * v;
  v = clamp((log2(max(v, 1e-10)) + 12.47393) / (4.026069 + 12.47393), 0.0, 1.0);
  vec3 x2 = v * v, x4 = x2 * x2;
  v = 15.5 * x4 * x2 - 40.14 * x4 * v + 31.96 * x4 - 6.868 * x2 * v + 0.4298 * x2 + 0.1191 * v - 0.00232;
  v = pow(max(v, 0.0), vec3(1.12)); v = mix(vec3(dot(v, vec3(0.2126, 0.7152, 0.0722))), v, 1.14);
  return mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116) * v;
}
void main() {
  vec3 c = texture(uFrom, vUV).rgb;
  vec3 around = texture(uFrom, vUV + vec2(uTexel.x, 0)).rgb + texture(uFrom, vUV - vec2(uTexel.x, 0)).rgb + texture(uFrom, vUV + vec2(0, uTexel.y)).rgb + texture(uFrom, vUV - vec2(0, uTexel.y)).rgb;
  c = max(c + (c - around * 0.25) * 0.32, min(c, around * 0.25) * 0.9);
  c = mix(c, texture(uBloom, vUV).rgb, 0.045);
  float ev = uFixed > 0.0 ? uFixed : 0.2 / exp2(texelFetch(uMeter, ivec2(0), 0).r) * exp2(clamp((texelFetch(uMeter, ivec2(0), 0).r - 1.0) * 0.16, -2.2, 0.6));
  c *= ev * exp2(uStops);
  vec2 q = vUV - 0.5; c *= 1.0 - dot(q, q) * 0.42;
  c = agx(c);
  float g = (hash2(gl_FragCoord.xy + mod(uFrame, 64.0) * 7.13) - 0.5) * uGrainy;
  c = clamp(c, 0.0, 1.0) + g * (0.35 + 0.65 * (1.0 - c.g));
  color = vec4(c, 1.0);
}`;
/** How much sun the clouds let through to each place on the ground, around the camera. */
const CLOUD_SHADE = `${HEAD}${PI}
in vec2 vUV;
out vec4 color;
uniform vec3 uSunDir;
uniform vec4 uShadeAt;
${CLOUDS}
void main() {
  vec2 layer = cloudLayer();
  vec3 p = vec3((vUV.x - 0.5) * uShadeAt.z, 0.0, (vUV.y - 0.5) * uShadeAt.z), d = uSunDir / max(uSunDir.y, 0.08);
  float sum = 0.0;
  const int N = 14;
  for (int i = 0; i < N; i++) sum += cover(p + d * (layer.x + layer.y * (float(i) + 0.5) / float(N)), true);
  color = vec4(0.0, 0.0, 0.0, 0.16 + 0.84 * exp(-sum / float(N) * layer.y * 0.012));
}`;

/** Falling rain or snow: a box of drops that travels with the camera and wraps round it. */
const RAIN_VERTEX = `${HEAD}${HASH}
uniform mat4 uView;
uniform vec3 uEye, uFall; // how the drops move, metres a second
uniform vec4 uRain; // how hard, 1 for snow, seconds, how many drops
uniform vec2 uScreen;
uniform sampler2DArrayShadow uShadow;
uniform mat4 uShadowView[5];
uniform float uSkyHidden;
out vec2 vUV; out float vThere;
vec3 pick(float n) { vec3 q = fract(vec3(n) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xxy + q.yzz) * q.zyx); }
void main() {
  vec3 box = uRain.y > 0.5 ? vec3(16.0, 12.0, 16.0) : vec3(22.0, 16.0, 22.0);
  float id = float(gl_InstanceID);
  vec3 h = pick(id + 1.7), k = pick(id * 1.31 + 401.0);
  vec3 fall = uFall * (0.75 + 0.5 * k.x);
  if (uRain.y > 0.5) fall.xz += vec2(sin(uRain.z * (0.7 + k.y) + k.z * 6.3), cos(uRain.z * (0.6 + k.z) + k.y * 6.3)) * 0.35;
  // Nearer drops are drawn as streaks as long as they travel while the shutter is open.
  vec3 at = uEye + mod(h * box + uFall * (0.75 + 0.5 * k.x) * uRain.z - uEye + box * 0.5, box) - box * 0.5;
  if (uRain.y > 0.5) at.xz += vec2(sin(uRain.z * (0.7 + k.y) + k.z * 6.3), cos(uRain.z * (0.6 + k.z) + k.y * 6.3)) * 0.4;
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vec3 to = at - uEye; float far = length(to);
  vec3 along = uRain.y > 0.5 ? vec3(0.0) : uFall * (0.020 + 0.012 * k.z);
  float pixel = far * 1.3 / uScreen.y; // about one pixel, at this distance
  float wide = uRain.y > 0.5 ? 0.0035 + 0.0035 * k.y : 0.0011 + 0.0007 * k.y;
  float drawn = max(wide, pixel * 0.7);
  vec3 side, top;
  if (uRain.y > 0.5) { side = normalize(cross(to, vec3(0, 1, 0))) * drawn; top = normalize(cross(side, to)) * drawn; }
  else { side = normalize(cross(along, to)) * drawn; top = along * 0.5; }
  vThere = min(1.0, wide / drawn) * smoothstep(0.35, 1.2, far) * smoothstep(box.x * 0.5, box.x * 0.34, max(abs(to.x), abs(to.z))) * step(id, uRain.w * uRain.x);
  if (uSkyHidden > 0.5) {
    vec3 c = (uShadowView[4] * vec4(at, 1.0)).xyz * 0.5 + 0.5;
    if (all(lessThan(abs(c.xy - 0.5), vec2(0.49))) && c.z < 1.0) vThere *= texture(uShadow, vec4(c.xy, 4.0, c.z)) * (uSkyHidden > 1.5 ? texture(uShadow, vec4(c.xy, 5.0, c.z)) : 1.0);
  }
  vUV = corner * 2.0 - 1.0;
  gl_Position = vThere < 0.004 ? vec4(2.0, 2.0, 2.0, 1.0) : uView * vec4(at + side * vUV.x + top * vUV.y, 1.0);
}`;
const RAIN = `${HEAD}${PI}${SKY}
in vec2 vUV; in float vThere;
out vec4 color;
uniform vec4 uRain, uFlash;
uniform sampler2D uDiffuseSky, uDepth;
uniform vec2 uScreen;
void main() {
  if (gl_FragCoord.z > textureLod(uDepth, gl_FragCoord.xy / uScreen, 0.0).r) discard;
  vec3 sky = textureLod(uDiffuseSky, vec2(0.5, 0.99), 0.0).rgb + uFlash.rgb * 0.6;
  float a = uRain.y > 0.5 ? smoothstep(1.0, 0.45, length(vUV)) * 0.9 : (1.0 - vUV.x * vUV.x) * (1.0 - vUV.y * vUV.y) * 0.34;
  a *= vThere;
  color = vec4(sky * (uRain.y > 0.5 ? 1.0 : 1.25) * a, a);
}`;
/** A stroke of lightning: glowing lines through points worked out beforehand. */
const BOLT_VERTEX = `${HEAD}
layout(location = 0) in vec4 aFrom; layout(location = 1) in vec4 aTo; // places and how bright
uniform mat4 uView; uniform vec3 uEye; uniform vec2 uScreen;
out float vAcross, vBright;
void main() {
  vec4 e = gl_VertexID < 2 ? aFrom : aTo;
  vec3 to = e.xyz - uEye; float far = length(to);
  vec3 side = normalize(cross(aTo.xyz - aFrom.xyz, to));
  vAcross = (gl_VertexID & 1) == 0 ? -1.0 : 1.0; vBright = e.w;
  gl_Position = uView * vec4(e.xyz + side * vAcross * max(far * 5.0 / uScreen.y, 0.4), 1.0);
}`;
const BOLT = `${HEAD}
in float vAcross, vBright; out vec4 color; uniform vec4 uFlash; uniform sampler2D uDepth; uniform vec2 uScreen;
void main() {
  if (gl_FragCoord.z > textureLod(uDepth, gl_FragCoord.xy / uScreen, 0.0).r) discard;
  float x = abs(vAcross);
  color = vec4(uFlash.rgb * vBright * (exp(-x * x * 40.0) * 14.0 + exp(-x * 5.0) * 0.8), 0.0);
}`;
const COPY = `${HEAD}
in vec2 vUV; out vec4 color; uniform sampler2D uFrom; void main() { color = texture(uFrom, vUV); }`;

export const PROGRAMS = {
  dome: [FULL, DOME], prefilter: [FULL, PREFILTER], sky: [FULL, SKYDOME], shade: [FULL, SHADE], shadeBlur: [FULL, SHADE_BLUR],
  shadow: [SHADOW_VERTEX, NOTHING],
  prepass: [solidVertex(false), PREPASS], forward: [solidVertex(false), FORWARD], glass: [solidVertex(false), GLASS],
  grassPrepass: [solidVertex(true), PREPASS], grass: [solidVertex(true), FORWARD],
  surround: [FULL, SURROUND], landPrepass: [LAND_VERTEX, LAND_PREPASS], land: [LAND_VERTEX, LAND_FORWARD],
  plantPrepass: [PLANT_VERTEX, standingPrepass(PLANT_SURFACE)], plant: [PLANT_VERTEX, standingForward(PLANT_SURFACE)], plantShadow: [PLANT_VERTEX, PLANT_SHADOW],
  farPrepass: [FAR_VERTEX, standingPrepass(FAR_SURFACE)], far: [FAR_VERTEX, standingForward(FAR_SURFACE)], farShadow: [FAR_VERTEX, FAR_SHADOW], plantPaint: [PAINT_VERTEX, PAINT],
  water: [WATER_VERTEX, WATER], puffs: [PUFF_VERTEX, PUFFS], cloudShade: [FULL, CLOUD_SHADE], rain: [RAIN_VERTEX, RAIN], bolt: [BOLT_VERTEX, BOLT],
  smooth: [FULL, SMOOTH], bloomDown: [FULL, BLOOM_DOWN], bloomUp: [FULL, BLOOM_UP], meter: [FULL, METER], focus: [FULL, FOCUS], develop: [FULL, DEVELOP], copy: [FULL, COPY],
};
