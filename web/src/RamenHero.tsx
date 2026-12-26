import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { lights, makeRenderer, ramen, release } from './food3d';

/** The sign-in page's ramen bowl: it turns, leans after the pointer, steams and works its chopsticks. */
export default function RamenHero() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current!;
    const renderer = makeRenderer(el);
    if (!renderer) { el.style.display = 'none'; return; }
    const scene = new THREE.Scene();
    lights(scene);
    const camera = new THREE.PerspectiveCamera(30, 1.6, 0.1, 40);
    camera.position.set(0, 2.6, 6.2);
    camera.lookAt(0, 0.35, 0);
    const bowl = ramen();
    const sticks = bowl.getObjectByName('sticks')!;
    scene.add(bowl);
    const steam = Array.from({ length: 9 }, () => {
      const s = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true }));
      scene.add(s);
      return s;
    });
    const fit = () => {
      const { clientWidth: w, clientHeight: h } = el;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    let lean = 0;
    const move = (e: PointerEvent) => { lean = e.clientX / innerWidth - 0.5; };
    const draw = (t: number) => {
      bowl.rotation.y = Math.sin(t * 0.5) * 0.35 + lean * 1.2;
      bowl.position.y = Math.sin(t * 1.4) * 0.05;
      sticks.position.y = Math.max(0, Math.sin(t * 2)) * 0.22;
      steam.forEach((s, i) => {
        const p = (t * 0.35 + i / steam.length) % 1;
        s.position.set(((i % 3) - 1) * 0.35 + Math.sin(p * 6 + i) * 0.16, 0.35 + p * 1.5, -0.1);
        s.scale.setScalar(0.5 + p);
        (s.material as THREE.MeshBasicMaterial).opacity = Math.sin(p * Math.PI) * 0.55;
      });
      renderer.render(scene, camera);
    };
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const size = new ResizeObserver(() => { fit(); if (still) draw(1); });
    size.observe(el);
    let frame = 0;
    const tick = (now: number) => { frame = requestAnimationFrame(tick); draw(now / 1000); };
    if (!still) { frame = requestAnimationFrame(tick); addEventListener('pointermove', move); }
    return () => { cancelAnimationFrame(frame); size.disconnect(); removeEventListener('pointermove', move); release(renderer, scene); };
  }, []);
  return <canvas ref={canvas} className="ramen3d" aria-hidden="true" />;
}
