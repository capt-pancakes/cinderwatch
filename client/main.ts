// Frontend entry point.
//
// M0 placeholder: proves the build, the bridge and the fixed-tick loop work end
// to end. The ported Cinderwatch renderer replaces the scene in M2.

import * as THREE from 'three';
import type { Snapshot } from '../shared/protocol';
import { LocalBridge } from './bridge';

const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
const seed = Number(hash.get('seed')) || 1 + Math.floor(Math.random() * 9000);

const canvas = document.getElementById('gl') as HTMLCanvasElement;
const status = document.getElementById('status') as HTMLElement;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
renderer.shadowMap.enabled = true;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x020308);
scene.fog = new THREE.Fog(0x020308, 60, 140);

// The legacy camera angle: 45 degrees of yaw, 38 degrees of elevation.
const camera = new THREE.PerspectiveCamera(30, 1, 0.5, 400);
const yaw = Math.PI / 4, elev = (38 * Math.PI) / 180, dist = 70;
camera.position.set(Math.sin(yaw) * Math.cos(elev) * dist, Math.sin(elev) * dist, Math.cos(yaw) * Math.cos(elev) * dist);
camera.lookAt(0, 0, 0);

const ground = new THREE.Mesh(new THREE.BoxGeometry(36, 2, 36), new THREE.MeshStandardMaterial({ color: 0x3a2e28, roughness: 1 }));
ground.position.y = -1;
ground.receiveShadow = true;
scene.add(ground);

const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.2, 4, 8), new THREE.MeshStandardMaterial({ color: 0x6b6258 }));
beacon.position.y = 2;
beacon.castShadow = true;
scene.add(beacon);

const fire = new THREE.PointLight(0xff8a3c, 60, 30, 1.6);
fire.position.set(0, 5, 0);
fire.castShadow = true;
scene.add(fire, new THREE.HemisphereLight(0x4a5a8a, 0x1a1008, 0.6));

function resize(): void {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

const bridge = new LocalBridge(seed);
let latest: Snapshot | null = null;
bridge.onTick((snap) => {
  latest = snap;
});

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  const alpha = bridge.advance(dt);

  // Purely cosmetic flicker: frontend-only time, never fed back to the backend.
  fire.intensity = 60 + Math.sin(now * 0.013) * 6 + Math.sin(now * 0.031) * 4;

  if (latest) status.textContent = `seed ${seed} · tick ${latest.tick} · alpha ${alpha.toFixed(2)}`;
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
document.getElementById('load')?.remove();
requestAnimationFrame(frame);

// Handle for headless tests and debugging, like legacy's window.__cw.
declare global {
  interface Window {
    __cw?: { bridge: LocalBridge; latest: () => Snapshot | null };
  }
}
window.__cw = { bridge, latest: () => latest };
