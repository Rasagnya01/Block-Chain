import { timingSafeEqual } from "node:crypto";

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export interface SlidingWindowOptions {
  maxRequests: number;
  windowMs: number;
  now?: () => number;
}

export interface GlobalCooldownOptions {
  cooldownMs: number;
  now?: () => number;
}

/**
 * Safely extracts the client IP from request headers (`x-forwarded-for` first hop,
 * then `x-real-ip`, otherwise `"unknown"`).
 */
export function extractClientIp(
  headers: Headers | Record<string, string | null | undefined>,
): string {
  const get = (name: string): string | null | undefined => {
    if (typeof (headers as Headers).get === "function") {
      return (headers as Headers).get(name);
    }
    const record = headers as Record<string, string | null | undefined>;
    return record[name] ?? record[name.toLowerCase()];
  };

  const forwarded = get("x-forwarded-for");
  if (typeof forwarded === "string" && forwarded.trim().length > 0) {
    const firstHop = forwarded.split(",")[0]?.trim();
    if (firstHop) return firstHop;
  }

  const realIp = get("x-real-ip");
  if (typeof realIp === "string" && realIp.trim().length > 0) {
    return realIp.trim();
  }

  return "unknown";
}

/** Timing-safe string equality check for optional shared API secrets. */
export function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    // Still run a dummy compare on same-length buffer to keep timing uniform.
    timingSafeEqual(bufA, Buffer.alloc(bufA.length));
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

/**
 * In-memory sliding-window per-key rate limiter.
 *
 * Scope note: State lives in process memory, so on serverless platforms (e.g. Vercel)
 * limits apply per warm function instance rather than globally across all regions/instances.
 * This keeps the hackathon deployment zero-dependency; for globally shared multi-region
 * enforcement in production, swap the backing store for Upstash Redis or Vercel KV.
 */
export function createSlidingWindowLimiter(options: SlidingWindowOptions) {
  const { maxRequests, windowMs, now = () => Date.now() } = options;
  const buckets = new Map<string, number[]>();

  const prune = (key: string, currentTime: number): number[] => {
    const cutoff = currentTime - windowMs;
    const existing = buckets.get(key) ?? [];
    const active = existing.filter((ts) => ts > cutoff);
    if (active.length === 0) {
      buckets.delete(key);
    } else {
      buckets.set(key, active);
    }
    return active;
  };

  const evaluate = (active: number[], currentTime: number): RateLimitDecision => {
    if (active.length >= maxRequests) {
      const oldest = active[0];
      const retryMs = Math.max(0, oldest + windowMs - currentTime);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil(retryMs / 1000)),
      };
    }
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - active.length - 1),
      retryAfterSeconds: 0,
    };
  };

  return {
    /** Non-mutating check: inspects whether a request would be allowed without consuming quota. */
    peek(key: string): RateLimitDecision {
      const normalizedKey = key.trim().toLowerCase() || "unknown";
      const currentTime = now();
      const active = prune(normalizedKey, currentTime);
      return evaluate(active, currentTime);
    },
    /** Consumes one quota slot for `key` (call only after validation passes). */
    consume(key: string): RateLimitDecision {
      const normalizedKey = key.trim().toLowerCase() || "unknown";
      const currentTime = now();
      const active = prune(normalizedKey, currentTime);
      const decision = evaluate(active, currentTime);
      if (!decision.allowed) return decision;
      active.push(currentTime);
      buckets.set(normalizedKey, active);
      return decision;
    },
    /** Convenience alias for `consume(key)`. */
    check(key: string): RateLimitDecision {
      return this.consume(key);
    },
    reset(key?: string): void {
      if (key === undefined) {
        buckets.clear();
      } else {
        buckets.delete(key.trim().toLowerCase() || "unknown");
      }
    },
  };
}

/** In-memory global cooldown gate between expensive multi-tx operations. */
export function createGlobalCooldownLimiter(options: GlobalCooldownOptions) {
  const { cooldownMs, now = () => Date.now() } = options;
  let lastAcceptedAt: number | null = null;

  return {
    check(): RateLimitDecision {
      const currentTime = now();
      if (lastAcceptedAt !== null) {
        const elapsed = currentTime - lastAcceptedAt;
        if (elapsed < cooldownMs) {
          const retryMs = cooldownMs - elapsed;
          return {
            allowed: false,
            remaining: 0,
            retryAfterSeconds: Math.max(1, Math.ceil(retryMs / 1000)),
          };
        }
      }

      lastAcceptedAt = currentTime;
      return {
        allowed: true,
        remaining: 0,
        retryAfterSeconds: 0,
      };
    },
    reset(): void {
      lastAcceptedAt = null;
    },
  };
}
