const DISPLAY_DURATION_MS = 12_000;

export function playbackDurations(elapsedTimes) {
  const longest = Math.max(...elapsedTimes);
  return elapsedTimes.map(time => longest === 0 ? 0 : DISPLAY_DURATION_MS * (time / longest));
}

export function eventTarget(total, duration, elapsed, profile) {
  if (elapsed >= duration) return total;
  if (profile) return profileTarget(profile, duration, elapsed);
  return Math.floor(total * (elapsed / duration));
}

function profileTarget(profile, duration, elapsed) {
  const last = profile.at(-1);
  const profileTime = elapsed / duration * last.elapsed_ns;
  if (profileTime >= last.elapsed_ns) return last.event;
  let lo = 0;
  let hi = profile.length - 1;
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (profile[mid].elapsed_ns <= profileTime) lo = mid;
    else hi = mid;
  }
  const left = profile[lo];
  const right = profile[hi];
  const progress = (profileTime - left.elapsed_ns) / (right.elapsed_ns - left.elapsed_ns);
  return Math.floor(left.event + (right.event - left.event) * progress);
}
