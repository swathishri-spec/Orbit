const entries = new Map();

function keyFor(req, scope, account = "") {
  return `${scope}:${req.ip}:${account}`;
}

export function limitRequests({ scope, max, windowMs, account = () => "" }) {
  return (req, res, next) => {
    const timestamp = Date.now();
    const key = keyFor(req, scope, String(account(req) || "").trim().toLowerCase());
    const current = entries.get(key);
    const recent = current?.filter((value) => value > timestamp - windowMs) || [];
    if (recent.length >= max) {
      res.setHeader("Retry-After", Math.ceil((recent[0] + windowMs - timestamp) / 1000));
      return res.status(429).json({ error: "Too many attempts. Please wait and try again." });
    }
    recent.push(timestamp);
    entries.set(key, recent);
    if (entries.size > 5000) {
      for (const [storedKey, values] of entries) if (!values.some((value) => value > timestamp - windowMs)) entries.delete(storedKey);
    }
    next();
  };
}
