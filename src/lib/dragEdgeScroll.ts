import { useEffect, type RefObject } from "react";

/** Velocity in px/s; only small, invisible bands inside the visible canvas scroll. */
export function dragEdgeVelocity(
  rect: Pick<DOMRect, "top" | "bottom" | "left" | "right">,
  x: number,
  y: number,
  viewportHeight: number
): number {
  const top = Math.max(0, rect.top);
  const bottom = Math.min(viewportHeight, rect.bottom);
  const band = Math.min(56, (bottom - top) / 4);
  if (band <= 0 || x < rect.left || x >= rect.right || y < top || y >= bottom) return 0;
  const up = y - top;
  const down = bottom - y;
  const distance = Math.min(up, down);
  if (distance >= band) return 0;
  const pressure = 1 - distance / band;
  return (up < down ? -1 : 1) * (140 + 700 * pressure * pressure);
}

export function useDragEdgeScroll(ref: RefObject<HTMLElement | null>, enabled: boolean) {
  useEffect(() => {
    const canvas = ref.current;
    if (!enabled || !canvas) return;

    let speed = 0;
    let frame: number | null = null;
    let lastTime = 0;

    const stop = () => {
      speed = 0;
      lastTime = 0;
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
    };

    const tick = (now: number) => {
      frame = null;
      const elapsed = lastTime ? Math.min(now - lastTime, 40) : 16;
      lastTime = now;
      const before = canvas.scrollTop;
      const max = canvas.scrollHeight - canvas.clientHeight;
      const target = Math.max(0, Math.min(max, before + speed * elapsed / 1000));
      if (target === before) { stop(); return; }
      canvas.scrollTop = target;
      frame = requestAnimationFrame(tick);
    };

    const over = (event: DragEvent) => {
      if (!(event.target instanceof Node) || !canvas.contains(event.target)) { stop(); return; }
      speed = dragEdgeVelocity(canvas.getBoundingClientRect(), event.clientX, event.clientY, window.innerHeight);
      if (speed === 0) stop();
      else if (frame === null) frame = requestAnimationFrame(tick);
      // Do not claim the event. The existing drop slots still decide what can be dropped.
    };

    const leave = (event: DragEvent) => {
      if (event.relatedTarget instanceof Node) {
        if (!canvas.contains(event.relatedTarget)) stop();
        return;
      }
      const rect = canvas.getBoundingClientRect();
      if (event.target === canvas || event.clientX < rect.left || event.clientX >= rect.right ||
          event.clientY < Math.max(0, rect.top) || event.clientY >= Math.min(window.innerHeight, rect.bottom)) stop();
    };

    window.addEventListener("dragenter", over, true);
    window.addEventListener("dragover", over, true);
    canvas.addEventListener("dragleave", leave);
    window.addEventListener("drop", stop, true);
    window.addEventListener("dragend", stop, true);
    window.addEventListener("blur", stop);
    return () => {
      stop();
      window.removeEventListener("dragenter", over, true);
      window.removeEventListener("dragover", over, true);
      canvas.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", stop, true);
      window.removeEventListener("dragend", stop, true);
      window.removeEventListener("blur", stop);
    };
  }, [enabled, ref]);
}
