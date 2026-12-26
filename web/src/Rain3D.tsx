import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { dish, lights, makeRenderer, release } from './food3d';

type Body = { o: THREE.Object3D; vy: number; vx: number; spin: THREE.Vector3; loop: boolean };

/**
 * 3D dishes tumbling down the page: a few drift in the side margins, and each change of `shower`
 * (a logo click) drops a burst of them. One canvas, no pointer events, off with reduced motion.
 */
export default function Rain3D({ shower = 0 }: { shower?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const burst = useRef<() => void>(() => {});

  useEffect(() => {
    const el = canvas.current!;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const renderer = makeRenderer(el, 1);
    if (!renderer) return;
    const scene = new THREE.Scene();
    lights(scene);
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 60);
    camera.position.z = 14;
    let halfW = 1, halfH = 1;
    const fit = () => {
      renderer.setSize(innerWidth, innerHeight, false);
      camera.aspect = innerWidth / innerHeight;
      camera.updateProjectionMatrix();
      halfH = Math.tan(THREE.MathUtils.degToRad(20)) * camera.position.z;
      halfW = halfH * camera.aspect;
    };
    fit();
    addEventListener('resize', fit);

    const bodies: Body[] = [];
    const rand = (a: number, b: number) => a + Math.random() * (b - a);
    function add(kind: number, loop: boolean, x: number, y: number) {
      const o = dish(kind);
      o.scale.setScalar(loop ? rand(0.32, 0.5) : rand(0.5, 0.85));
      o.position.set(x, y, loop ? rand(-2, 0) : rand(-3, 2));
      o.rotation.set(rand(-0.5, 0.9), rand(0, 6), rand(-0.6, 0.6));
      scene.add(o);
      bodies.push({ o, loop, vy: loop ? rand(0.45, 0.9) : rand(3, 7), vx: rand(-0.3, 0.3), spin: new THREE.Vector3(rand(-0.7, 0.7), rand(-1.2, 1.2), rand(-0.6, 0.6)) });
    }
    const margin = () => (Math.random() < 0.5 ? -1 : 1) * halfW * rand(0.76, 0.96);
    for (let i = 0; i < 7; i++) add(i, true, (i % 2 ? 1 : -1) * halfW * rand(0.76, 0.96), rand(-halfH, halfH * 1.6));

    let showering = 0;
    burst.current = () => {
      // every third one is ramen
      for (let i = 0; i < 22; i++) { add(i % 3 ? i : 0, false, rand(-halfW, halfW), halfH + rand(1, 9)); showering++; }
      el.classList.add('on');
    };

    let frame = 0, last = performance.now();
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      for (let i = bodies.length - 1; i >= 0; i--) {
        const b = bodies[i]!;
        if (!b.loop) b.vy += 7 * dt;
        b.o.position.y -= b.vy * dt;
        b.o.position.x += b.vx * dt;
        b.o.rotation.x += b.spin.x * dt; b.o.rotation.y += b.spin.y * dt; b.o.rotation.z += b.spin.z * dt;
        if (b.o.position.y > -halfH - 2) continue;
        if (b.loop) b.o.position.set(margin(), halfH + rand(1, 3), b.o.position.z);
        else {
          scene.remove(b.o);
          bodies.splice(i, 1);
          if (--showering === 0) el.classList.remove('on');
        }
      }
      renderer.render(scene, camera);
    };
    frame = requestAnimationFrame(tick); // the browser pauses this while the tab is hidden

    return () => { cancelAnimationFrame(frame); removeEventListener('resize', fit); burst.current = () => {}; release(renderer, scene); };
  }, []);

  useEffect(() => { if (shower) burst.current(); }, [shower]);
  return <canvas ref={canvas} className="rain" aria-hidden="true" />;
}
