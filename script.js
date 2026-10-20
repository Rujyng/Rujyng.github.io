// Footer year
document.getElementById('year').textContent = new Date().getFullYear();

// Light/dark toggle (defaults to the OS preference until the user picks one)
const root = document.documentElement;
const toggle = document.getElementById('theme-toggle');

function currentTheme() {
  if (root.dataset.theme) return root.dataset.theme;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

root.dataset.theme = currentTheme();

toggle.addEventListener('click', () => {
  const next = currentTheme() === 'dark' ? 'light' : 'dark';
  root.dataset.theme = next;
  try { localStorage.setItem('theme', next); } catch (e) {}
});

// Constellation background: drifting dots joined by faint lines when close together
(function () {
  const canvas = document.getElementById('constellation');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const LINK_DIST = 115;   // max distance (px) for drawing a line between two dots
  const MOUSE_DIST = 180;  // dots within this distance of the cursor link to it
  const SPEED = 0.3;       // max drift speed (px per frame)

  let width, height, dots = [], color, running = false, visible = true;
  const mouse = { x: null, y: null };

  function readColor() {
    color = getComputedStyle(root).getPropertyValue('--particle').trim();
  }

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    const widthChanged = canvas.clientWidth !== width;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Phones change height when the address bar hides; keep the same dots then
    if (!widthChanged) return draw();

    // Scale the number of dots to the screen area
    const count = Math.min(110, Math.round((width * height) / 14000));
    dots = Array.from({ length: count }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() * 2 - 1) * SPEED,
      vy: (Math.random() * 2 - 1) * SPEED,
    }));
    draw();
  }

  function draw() {
    ctx.clearRect(0, 0, width, height);

    for (let i = 0; i < dots.length; i++) {
      const a = dots[i];

      for (let j = i + 1; j < dots.length; j++) {
        const b = dots[j];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d < LINK_DIST) {
          ctx.strokeStyle = `rgba(${color}, ${(1 - d / LINK_DIST) * 0.6})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }

      if (mouse.x !== null) {
        const d = Math.hypot(a.x - mouse.x, a.y - mouse.y);
        if (d < MOUSE_DIST) {
          ctx.strokeStyle = `rgba(${color}, ${(1 - d / MOUSE_DIST) * 0.8})`;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(mouse.x, mouse.y);
          ctx.stroke();
        }
      }

      ctx.fillStyle = `rgba(${color}, 0.9)`;
      ctx.beginPath();
      ctx.arc(a.x, a.y, 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function step() {
    for (const p of dots) {
      p.x += p.vx;
      p.y += p.vy;
      // Bounce off the edges
      if (p.x < 0 || p.x > width) p.vx *= -1;
      if (p.y < 0 || p.y > height) p.vy *= -1;
    }
    draw();
    if (visible) requestAnimationFrame(step);
    else running = false;
  }

  function start() {
    if (reduceMotion || running) return;
    running = true;
    requestAnimationFrame(step);
  }

  // Only animate while the hero is on screen
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) start();
  }).observe(canvas);

  // Redraw in the right color when the theme changes
  new MutationObserver(() => { readColor(); draw(); })
    .observe(root, { attributes: true, attributeFilter: ['data-theme'] });

  const hero = canvas.parentElement;
  hero.addEventListener('mousemove', (e) => {
    const r = canvas.getBoundingClientRect();
    mouse.x = e.clientX - r.left;
    mouse.y = e.clientY - r.top;
    if (reduceMotion) draw();
  });
  hero.addEventListener('mouseleave', () => {
    mouse.x = mouse.y = null;
    if (reduceMotion) draw();
  });

  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 150);
  });

  readColor();
  resize();
  start();
})();
