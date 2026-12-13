/* Decorative artwork only: the words, buttons and form never wait for motion. */
(() => {
  if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const marks = document.querySelectorAll('[data-sypb-motion]');
  if (!marks.length) return;
  const observer = new IntersectionObserver((entries) => {
    entries.forEach(({ target, isIntersecting }) => {
      if (!isIntersecting) return;
      target.classList.add('seller-motion-seen');
      observer.unobserve(target);
    });
  }, { threshold: .25 });
  marks.forEach(mark => observer.observe(mark));
})();
