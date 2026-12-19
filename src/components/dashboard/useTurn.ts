"use client";
import { useRef } from "react";

const clamp = (v: number, [lo, hi]: [number, number]) => Math.min(hi, Math.max(lo, v));
type Turn = { x: string; y: string; start: [number, number]; limitX: [number, number]; limitY: [number, number]; speed?: number };

/** Drag to turn a 3D scene. Writes CSS variables straight to the element, so nothing re-renders while dragging. */
export function useTurn(o: Turn) {
  const scene = useRef<HTMLDivElement>(null), at = useRef(o.start), moved = useRef(false);
  const drag = useRef<{ x: number; y: number; from: [number, number] } | null>(null);
  const turnTo = (p: [number, number]) => {
    at.current = p;
    scene.current?.style.setProperty(o.x, `${p[0]}deg`);
    scene.current?.style.setProperty(o.y, `${p[1]}deg`);
  };
  const end = () => { drag.current = null; if (scene.current) scene.current.style.transitionDuration = ""; };
  const handlers = {
    onPointerDown: (e: React.PointerEvent) => {
      moved.current = false;
      if (e.button === 0) drag.current = { x: e.clientX, y: e.clientY, from: at.current };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y, k = o.speed ?? 0.3;
      if (!moved.current) {
        if (Math.abs(dx) + Math.abs(dy) < 6) return;
        moved.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        if (scene.current) scene.current.style.transitionDuration = "0ms";
      }
      // On a touch screen, up and down keeps scrolling the page.
      turnTo([clamp(d.from[0] - (e.pointerType === "mouse" ? dy * k : 0), o.limitX), clamp(d.from[1] + dx * k, o.limitY)]);
    },
    onPointerUp: end, onPointerCancel: end,
    onDragStart: (e: React.DragEvent) => e.preventDefault(),
    // Letting go after a turn isn't a click on whatever is underneath.
    onClickCapture: (e: React.MouseEvent) => { if (moved.current) { e.preventDefault(); e.stopPropagation(); moved.current = false; } },
  };
  return { scene, turnTo, handlers };
}
