const slides = Array.from(document.querySelectorAll<HTMLElement>('[data-slide]'));
const dots = document.getElementById('slide-dots')!;
const previousButton = document.getElementById('previous-slide') as HTMLButtonElement;
const nextButton = document.getElementById('next-slide') as HTMLButtonElement;
const slideNames = ['The physical problem', 'Choose a transform', 'Transform the PDE', 'Solve the ODE', 'Interpret the solution', 'Pulse width questions'];
let activeSlide = 0;

function renderDots() {
  dots.innerHTML = slides.map((_, index) => `<button type="button" aria-label="Go to slide ${index + 1}: ${slideNames[index]}" aria-current="${index === activeSlide}" data-go-to="${index}"></button>`).join('');
}

function showSlide(index: number) {
  activeSlide = Math.max(0, Math.min(slides.length - 1, index));
  slides.forEach((slide, slideIndex) => {
    const selected = slideIndex === activeSlide;
    slide.hidden = !selected;
    slide.classList.toggle('is-active', selected);
  });
  previousButton.disabled = activeSlide === 0;
  nextButton.disabled = activeSlide === slides.length - 1;
  nextButton.innerHTML = activeSlide === slides.length - 1 ? 'DONE <span aria-hidden="true">✓</span>' : 'NEXT <span aria-hidden="true">→</span>';
  renderDots();
  if (activeSlide !== 5 && simulationRunning) stopSimulation();
  if (activeSlide === 5) drawPropagation();
}

previousButton.addEventListener('click', () => showSlide(activeSlide - 1));
nextButton.addEventListener('click', () => showSlide(activeSlide + 1));
dots.addEventListener('click', (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-go-to]');
  if (button) showSlide(Number(button.dataset.goTo));
});
window.addEventListener('keydown', (event) => {
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement) return;
  if (event.key === 'ArrowRight' || event.key === 'PageDown') { event.preventDefault(); showSlide(activeSlide + 1); }
  else if (event.key === 'ArrowLeft' || event.key === 'PageUp') { event.preventDefault(); showSlide(activeSlide - 1); }
  else if (event.key === 'Home') showSlide(0);
  else if (event.key === 'End') showSlide(slides.length - 1);
});

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const introCanvas = document.getElementById('intro-pulse') as HTMLCanvasElement;
const introDistance = document.getElementById('intro-distance')!;
const propagationCanvas = document.getElementById('propagation-chart') as HTMLCanvasElement;
const distanceSlider = document.getElementById('distance-slider') as HTMLInputElement;
const distanceReadout = document.getElementById('sim-distance')!;
const widthReadout = document.getElementById('sim-width')!;
const playSimulation = document.getElementById('play-sim') as HTMLButtonElement;
let simulationFrame = 0;
let animationStart = performance.now();
let simulationRunning = false;
let lastSimulationFrame = 0;

function setupCanvas(canvas: HTMLCanvasElement): { context: CanvasRenderingContext2D; width: number; height: number } | null {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const pixelWidth = Math.round(rect.width * ratio);
  const pixelHeight = Math.round(rect.height * ratio);
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  return { context, width: rect.width, height: rect.height };
}

function plotFrame(context: CanvasRenderingContext2D, width: number, height: number, xLabel: string, yLabel: string) {
  const left = 38, right = width - 12, top = 12, bottom = height - 28;
  context.clearRect(0, 0, width, height);
  context.lineWidth = 1;
  context.font = '10px ui-monospace, monospace';
  context.fillStyle = 'rgba(219,214,208,.58)';
  context.strokeStyle = 'rgba(219,214,208,.13)';
  for (let tick = 0; tick <= 4; tick++) {
    const y = top + (bottom - top) * tick / 4;
    context.beginPath(); context.moveTo(left, y); context.lineTo(right, y); context.stroke();
    context.fillText((1 - tick / 4).toFixed(tick === 0 || tick === 4 ? 0 : 2), 4, y + 3);
  }
  context.strokeStyle = 'rgba(219,214,208,.48)';
  context.beginPath(); context.moveTo(left, top); context.lineTo(left, bottom); context.lineTo(right, bottom); context.stroke();
  context.fillStyle = 'rgba(219,214,208,.65)';
  context.fillText(yLabel, 4, 10);
  context.fillText(xLabel, right - context.measureText(xLabel).width, height - 4);
  return { left, right, top, bottom };
}

function drawGaussian(context: CanvasRenderingContext2D, bounds: { left: number; right: number; top: number; bottom: number }, q: number, color: string, lineWidth: number, alpha = 1) {
  const widthRatio = Math.sqrt(1 + q * q);
  context.beginPath();
  for (let index = 0; index <= 200; index++) {
    const normalizedTime = -4 + index * 8 / 200;
    const intensity = Math.exp(-(normalizedTime * normalizedTime) / (widthRatio * widthRatio)) / widthRatio;
    const x = bounds.left + (bounds.right - bounds.left) * index / 200;
    const y = bounds.bottom - intensity * (bounds.bottom - bounds.top);
    if (index === 0) context.moveTo(x, y); else context.lineTo(x, y);
  }
  context.globalAlpha = alpha;
  context.strokeStyle = color;
  context.lineWidth = lineWidth;
  context.stroke();
  context.globalAlpha = 1;
}

function drawIntro(time = performance.now()) {
  const canvas = setupCanvas(introCanvas);
  if (!canvas) return;
  const { context, width, height } = canvas;
  const bounds = plotFrame(context, width, height, 'time  t/T₀', 'I/I₀');
  const phase = reducedMotion ? 0.72 : ((time - animationStart) / 1000 % 8) / 8;
  const q = phase * 3.7;
  [0, 1.4, 2.8].forEach((distance, index) => drawGaussian(context, bounds, distance, index === 2 ? '#ffad69' : '#82b8ff', index === 2 ? 2.6 : 1.25, index === 2 ? 1 : .38));
  drawGaussian(context, bounds, q, '#f4eee8', 2.2, .88);
  introDistance.innerHTML = `z = ${q.toFixed(1)} L<sub>D</sub>`;
}

function animateIntro(time: number) {
  drawIntro(time);
  if (!reducedMotion) requestAnimationFrame(animateIntro);
}

function drawPropagation() {
  if (!propagationCanvas) return;
  const canvas = setupCanvas(propagationCanvas);
  if (!canvas) return;
  const { context, width, height } = canvas;
  const bounds = plotFrame(context, width, height, 'time  t/T₀', 'I/I₀');
  const q = Number(distanceSlider.value);
  [0, .55, 1.1, 1.8, 2.7].filter((sample) => sample < q - .15).forEach((sample) => drawGaussian(context, bounds, sample, '#82b8ff', 1.1, .38));
  drawGaussian(context, bounds, q, '#ffad69', 2.7, 1);
  distanceReadout.textContent = `q = ${q.toFixed(2)}`;
  widthReadout.textContent = `T/T₀ = ${Math.sqrt(1 + q * q).toFixed(2)}`;
  distanceSlider.style.setProperty('--slider-progress', `${q / 4 * 100}%`);
}

distanceSlider.addEventListener('input', () => {
  if (simulationRunning) stopSimulation();
  drawPropagation();
});
function stopSimulation() {
  simulationRunning = false;
  cancelAnimationFrame(simulationFrame);
  playSimulation.setAttribute('aria-pressed', 'false');
  playSimulation.innerHTML = '▶ <span>Animate propagation</span>';
}
playSimulation.addEventListener('click', () => {
  simulationRunning = !simulationRunning;
  playSimulation.setAttribute('aria-pressed', String(simulationRunning));
  playSimulation.innerHTML = simulationRunning ? 'Ⅱ <span>Pause propagation</span>' : '▶ <span>Animate propagation</span>';
  if (simulationRunning) { lastSimulationFrame = performance.now(); simulationFrame = requestAnimationFrame(animateSimulation); }
  else cancelAnimationFrame(simulationFrame);
});
function animateSimulation(now: number) {
  if (!simulationRunning) return;
  const delta = Math.min((now - lastSimulationFrame) / 1000, .1);
  lastSimulationFrame = now;
  const next = Number(distanceSlider.value) + delta * .7;
  distanceSlider.value = String(next >= 4 ? 0 : next);
  drawPropagation();
  simulationFrame = requestAnimationFrame(animateSimulation);
}

const revealDistance = document.getElementById('reveal-distance') as HTMLButtonElement;
const distanceAnswer = document.getElementById('distance-answer')!;
revealDistance.addEventListener('click', () => {
  const expanded = revealDistance.getAttribute('aria-expanded') === 'true';
  revealDistance.setAttribute('aria-expanded', String(!expanded));
  revealDistance.innerHTML = expanded ? 'Reveal the distance <span aria-hidden="true">↓</span>' : 'Hide the distance <span aria-hidden="true">↑</span>';
  distanceAnswer.hidden = expanded;
});
window.addEventListener('resize', () => {
  drawIntro();
  if (activeSlide === 5) drawPropagation();
});
renderDots();
showSlide(0);
drawIntro();
if (!reducedMotion) requestAnimationFrame(animateIntro);
