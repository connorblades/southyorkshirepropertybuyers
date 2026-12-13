/* A reading-position highlight only. All steps stay visible without scripting. */
(() => {
  'use strict';
  const path = document.querySelector('[data-sypb-decision-path]');
  if (!path || !window.matchMedia || !window.requestAnimationFrame) return;
  const steps = Array.from(path.querySelectorAll('.decision-step'));
  if (!steps.length) return;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let active = null;
  let queued = false;
  const display = item => {
    if (item === active) return;
    if (active) active.classList.remove('is-reading');
    if (item) item.classList.add('is-reading');
    active = item;
  };
  const update = () => {
    queued = false;
    if (motion.matches) { display(null); return; }
    const line = window.innerHeight * .48;
    const bounds = path.getBoundingClientRect();
    if (bounds.top > line || bounds.bottom < line) { display(null); return; }
    let closest = null;
    let distance = Infinity;
    for (const step of steps) {
      const rect = step.getBoundingClientRect();
      const fromLine = Math.abs(line - Math.min(rect.bottom, Math.max(line, rect.top)));
      if (fromLine < distance) { closest = step; distance = fromLine; }
    }
    display(closest);
  };
  const queue = () => {
    if (motion.matches) { display(null); return; }
    if (!queued) { queued = true; window.requestAnimationFrame(update); }
  };
  window.addEventListener('scroll', queue, {passive: true});
  window.addEventListener('resize', queue, {passive: true});
  if (motion.addEventListener) motion.addEventListener('change', queue);
  queue();
})();
