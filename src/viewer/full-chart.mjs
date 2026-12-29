const palettes = {
  light: { main: "#4579ae", aux: "#7176a2", compare: "#a85e00", write: "#007263", source: "#943b7e" },
  dark: { main: "#659ad0", aux: "#9a9dc2", compare: "#ffb75c", write: "#54d3bd", source: "#f1a7d9" },
};

export function drawRegion(plot, array, marks, offset, length, maximum) {
  const { canvas, label, title, base, color } = plot;
  const start = base + offset;
  const { width: cssWidth, height: cssHeight } = canvas.getBoundingClientRect();
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.round(cssWidth * ratio);
  const height = Math.round(cssHeight * ratio);
  label.textContent = `${title} ${start}–${start + length - 1}`;
  plot.start = start;
  plot.length = length;
  if (!width || !height) return;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext("2d");
  const palette = palettes[window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"];
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = palette[color];

  const columns = Math.min(Math.max(1, Math.floor(cssWidth)), length);
  for (let column = 0; column < columns; column++) {
    const lo = start + Math.floor(column * length / columns);
    const hi = start + Math.floor((column + 1) * length / columns);
    let low = Infinity;
    let high = -Infinity;
    for (let index = lo; index < hi; index++) {
      const value = array[index];
      if (value !== null) {
        low = Math.min(low, value);
        high = Math.max(high, value);
      }
    }
    if (high === -Infinity) continue;
    const left = Math.floor(column * width / columns);
    const right = Math.floor((column + 1) * width / columns);
    const top = height - Math.max(1, Math.round(high / maximum * height));
    const bottom = columns === length ? height : height - Math.round(low / maximum * height);
    const gap = right - left > 4 ? 1 : 0;
    ctx.fillRect(left, top, right - left - gap, Math.max(1, bottom - top));
  }

  for (const [index, mark] of marks) {
    if (index < start || index >= start + length) continue;
    const left = Math.floor((index - start) * width / length);
    const barWidth = Math.max(2, Math.floor(width / length));
    ctx.fillStyle = palette[mark];
    ctx.fillRect(Math.min(left, width - barWidth), 0, barWidth, Math.max(2, Math.round(ratio * 3)));
    const value = array[index];
    if (value !== null) {
      const top = height - Math.max(1, Math.round(value / maximum * height));
      ctx.fillRect(Math.min(left, width - barWidth), top, barWidth, Math.max(2, Math.round(ratio * 3)));
    }
  }
}

export function pointIndex(plot, clientX) {
  const { left, width } = plot.canvas.getBoundingClientRect();
  if (width <= 0 || plot.length === undefined) return null;
  const offset = Math.floor((clientX - left) / width * plot.length);
  return plot.start + Math.min(plot.length - 1, Math.max(0, offset));
}
