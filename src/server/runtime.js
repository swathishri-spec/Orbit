const truthy = (value) => value === "true";

export const hostedDemo = truthy(process.env.HOSTED_DEMO);
export const runningOnRender = Boolean(process.env.RENDER || process.env.RENDER_SERVICE_ID);

export function validateRuntime() {
  if (runningOnRender && (process.env.NODE_ENV !== "production" || !hostedDemo)) {
    throw new Error("Render deployments must set NODE_ENV=production and HOSTED_DEMO=true.");
  }
  if (hostedDemo && process.env.NODE_ENV !== "production") {
    throw new Error("HOSTED_DEMO=true requires NODE_ENV=production.");
  }
  if (hostedDemo) {
    const value = process.env.DATABASE_URL;
    if (!value) throw new Error("HOSTED_DEMO=true requires DATABASE_URL.");
    let databaseUrl;
    try { databaseUrl = new URL(value); } catch { throw new Error("DATABASE_URL must be a valid PostgreSQL URL."); }
    if (!databaseUrl.hostname.endsWith(".neon.tech") || databaseUrl.searchParams.get("sslmode") !== "verify-full") {
      throw new Error("Hosted demo DATABASE_URL must be a Neon URL with sslmode=verify-full.");
    }
    if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0") {
      throw new Error("Hosted demo must not disable TLS certificate verification.");
    }
  }
}
