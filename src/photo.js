// Takes photographs from Node, sharing the work between processor cores.
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { encodePng } from './png.js';
import { bakeLand } from './land-photo.js';
import { cameraOf } from './scene.js';
import { clean, createTracer, develop, materialsOf } from './trace.js';

if (!isMainThread && workerData?.koalisticPhoto) {
  const { scene, materials, view, options } = workerData.koalisticPhoto;
  const tracer = createTracer(scene, materials, view, options);
  parentPort.on('message', ({ y0, y1, samples, round }) => {
    const rows = tracer.rows(y0, y1, samples, round);
    parentPort.postMessage({ y0, rows }, [rows.buffer]);
  });
  parentPort.postMessage({ ready: true });
}

/**
 * Photographs a scene. Resolves to a PNG file as a Buffer.
 * @param {object} scene from sim.scene()
 * @param {(name: string) => object} find finds materials
 * @param {{ width?: number, height?: number, samples?: number, view?: object, orbit?: object, models?: Map }} [options]
 */
export async function photograph(whole, find, { width = 640, height = 360, samples = 24, view, orbit, models } = {}) {
  const seen = view ?? cameraOf(whole, orbit);
  const scene = bakeLand(whole, seen, width / height);
  const materials = materialsOf(scene, find);
  // Only the plain parts of a model can be sent to another core.
  const plain = new Map([...(models ?? [])].map(([file, m]) => [file, { height: m.height, parts: m.parts.map((p) => ({ mesh: p.mesh, look: p.look })) }]));
  const options = { width, height, texture: width > 700 ? 512 : 256, models: plain };
  const total = new Float32Array(width * height * 10);
  const add = (y0, rows) => {
    for (let i = 0, at = y0 * width * 10; i < rows.length; i++) total[at + i] += rows[i];
  };
  const crew = Math.min(8, Math.max(1, availableParallelism()));
  const BAND = 12;
  const jobs = [];
  for (let y = 0; y < height; y += BAND) jobs.push({ y0: y, y1: Math.min(height, y + BAND), samples, round: 0 });
  if (crew === 1) {
    const tracer = createTracer(scene, materials, seen, options);
    for (const j of jobs) add(j.y0, tracer.rows(j.y0, j.y1, j.samples, j.round));
  } else {
    await Promise.all(Array.from({ length: crew }, () => new Promise((done, fail) => {
      const worker = new Worker(new URL(import.meta.url), { workerData: { koalisticPhoto: { scene, materials, view: seen, options } } });
      const next = () => {
        const job = jobs.shift();
        if (job) worker.postMessage(job);
        else worker.terminate().then(done);
      };
      worker.on('message', (m) => {
        if (m.rows) add(m.y0, m.rows);
        next();
      });
      worker.on('error', fail);
    })));
  }
  return encodePng(width, height, develop(clean(total, width, height, samples), width, height, scene.exposure + 0.8 * scene.snow));
}
