// Error types for the football-data.org integration layer.
//
// SAFETY: this module performs no I/O. It does not import Supabase, read any
// service-role key, write to a DB, or call app routes.

export class FootballDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FootballDataError";
  }
}

// Thrown when required configuration (e.g. FOOTBALL_DATA_KEY) is missing.
export class FootballDataConfigError extends FootballDataError {
  constructor(message: string) {
    super(message);
    this.name = "FootballDataConfigError";
  }
}

// Thrown when the provider returns a non-2xx response (or the request fails).
export class FootballDataHttpError extends FootballDataError {
  status: number;
  url: string;
  body: unknown;
  constructor(
    message: string,
    opts: { url: string; status: number; body?: unknown; cause?: unknown }
  ) {
    super(message);
    this.name = "FootballDataHttpError";
    this.status = opts.status;
    this.url = opts.url;
    this.body = opts.body ?? null;
    if (opts.cause !== undefined) this.cause = opts.cause;
  }
}

// Thrown when a response is well-formed HTTP but its JSON shape is unexpected.
export class FootballDataShapeError extends FootballDataError {
  constructor(message: string) {
    super(message);
    this.name = "FootballDataShapeError";
  }
}
