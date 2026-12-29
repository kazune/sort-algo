const DISPLAY_DURATION_MS = 12_000;

export function playbackDurations(elapsedTimes) {
  const longest = Math.max(...elapsedTimes);
  return elapsedTimes.map(time => longest === 0 ? 0 : DISPLAY_DURATION_MS * (time / longest));
}

export function eventTarget(total, duration, elapsed) {
  return elapsed >= duration ? total : Math.floor(total * (elapsed / duration));
}
