// Dev gallery of the pilgrim wizards (npm run dev, then /dev/wizards.html). URL parameters: roles=0,1,2,3,4
// state=walk|wait|sing|rest|stuck|flee|quiet (one per pilgrim, cycled), looks=..., t=seconds simulated,
// dist/h/cx/ty/fov/yaw (camera + facing), spacing.
import * as THREE from 'three';
import { PilgrimRenderer } from '../src/pilgrims/PilgrimRenderer.ts';
const q = new URLSearchParams(location.search); 
const canvas = document.getElementById('c');
const r = new THREE.WebGLRenderer({ canvas, antialias: true });
r.setSize(innerWidth, innerHeight, false); r.toneMapping = THREE.AgXToneMapping; r.toneMappingExposure = 1.25;
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x0b1020); scene.fog = new THREE.Fog(0x0b1020, 20, 80);
scene.add(new THREE.HemisphereLight(0x5a6a9a, 0x1a1a22, 0.9));
const moon = new THREE.DirectionalLight(0xaabbee, 0.9); moon.position.set(-3, 6, 4); scene.add(moon);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ color: 0x3a4152, roughness: 1 }));
ground.rotation.x = -Math.PI / 2; scene.add(ground);
const cam = new THREE.PerspectiveCamera(+(q.get('fov') || 35), innerWidth / innerHeight, 0.1, 200);
const pr = new PilgrimRenderer(); scene.add(pr.root);
await pr.ready;
const roles = (q.get('roles') || '0,1,2,3,4').split(',').map(Number);
const states = (q.get('state') || 'walk').split(',');
const looks = (q.get('looks') || '0,1,2,3,4,5,6,7,8,9').split(',').map(Number);
const sp = +(q.get('spacing') || 1.6);
const SN = { walk: 0, rest: 1, stuck: 2, flee: 3, sing: 4, wait: 5, quiet: 6 };
const ps = []; let id = 1;
roles.forEach((role, i) => {
  const st = states[i % states.length];
  const x = (i - (roles.length - 1) / 2) * sp;
  const p = { id: id++, role, look: looks[i % looks.length], lantern: [1, 0.68, 0.32], state: SN[st] ?? 5, stuck: st === 'stuck', fear: 0,
    anim: { speed: st === 'walk' ? 2.4 : st === 'flee' ? 4.2 : 0, lean: st === 'walk' ? -0.12 : 0, lightEnergy: role === 1 ? 2.4 : 1.6, staffX: 0, nameAlpha: 0 },
    position: new THREE.Vector3(x, 0, 0), prevPosition: new THREE.Vector3(x, 0, 0), renderPos: new THREE.Vector3(), lanternPos: new THREE.Vector3(),
    yaw: +(q.get('yaw') || Math.PI), onFloor: true, velocity: new THREE.Vector3(), quietT: st === 'quiet' ? 0 : -1 };
  ps.push(p);
  const L = new THREE.PointLight(0xffb060, role === 1 ? 6 : 3, role === 1 ? 9 : 6, 1.6); scene.add(L); p.light = L;
});
const dist = +(q.get('dist') || 6), h = +(q.get('h') || 1.6);
cam.position.set(+(q.get('cx') || 0), h, dist); cam.lookAt(0, +(q.get('ty') || 0.9), 0);
let t = +(q.get('t0') || 0);
const step = (dt) => { t += dt; for (const p of ps) { if (p.quietT >= 0) p.quietT += dt; } pr.update(ps, 1, t); pr.glows.end(); for (const p of ps) p.light.position.copy(p.lanternPos); };
const T = +(q.get('t') || 1.3); for (let k = 0; k < T * 60; k++) step(1 / 60);
r.render(scene, cam);
window.done = true; window.pr = pr; window.ps = ps; window.THREE = THREE; window.step = (s) => { for (let k = 0; k < s * 60; k++) step(1 / 60); r.render(scene, cam); };
