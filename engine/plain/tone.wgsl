// The tone curve, a text of its own. After a change: node kit/plain/make-shader.mjs

// Up to a soft knee colours stay as they are. Above it the strongest part bends towards 1 and the others go with it, so
// that nothing changes its hue. What is far brighter than white turns white itself, as in a photograph, but late: what only
// glows stays red or gold.
fn tone(c: vec3f) -> vec3f {
  let knee = 0.76;
  let top = max(c.r, max(c.g, c.b));
  if (top <= knee) { return c; }
  let bent = 1.0 - (1.0 - knee) * exp((knee - top) / (1.0 - knee));
  let over = top - bent;
  return mix(c * (bent / top), vec3f(bent), 1.0 - exp(-0.16 * over * over / (over + 4.0)));
}

