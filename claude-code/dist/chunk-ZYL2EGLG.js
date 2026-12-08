#!/usr/bin/env node

// node_modules/@subcortex-ai/sdk/dist/index.js
var SubCortexError = class extends Error {
  /** HTTP status code (0 for network errors) */
  statusCode;
  /** Server-assigned request ID for debugging */
  requestId;
  /** Whether the request can be retried */
  retryable;
  /** Raw response body */
  body;
  constructor(message, statusCode, options) {
    super(message);
    this.name = "SubCortexError";
    this.statusCode = statusCode;
    this.requestId = options?.requestId;
    this.retryable = options?.retryable ?? false;
    this.body = options?.body;
  }
};
var SubCortexValidationError = class extends SubCortexError {
  /** Field-level validation errors if available */
  details;
  constructor(message, options) {
    super(message, 400, { ...options, retryable: false });
    this.name = "SubCortexValidationError";
    this.details = options?.details;
  }
};
var SubCortexAuthenticationError = class extends SubCortexError {
  constructor(message, options) {
    super(message, 401, { ...options, retryable: false });
    this.name = "SubCortexAuthenticationError";
  }
};
var SubCortexAuthorizationError = class extends SubCortexError {
  constructor(message, options) {
    super(message, 403, { ...options, retryable: false });
    this.name = "SubCortexAuthorizationError";
  }
};
var SubCortexNotFoundError = class extends SubCortexError {
  constructor(message, options) {
    super(message, 404, { ...options, retryable: false });
    this.name = "SubCortexNotFoundError";
  }
};
var SubCortexConflictError = class extends SubCortexError {
  constructor(message, options) {
    super(message, 409, { ...options, retryable: false });
    this.name = "SubCortexConflictError";
  }
};
var SubCortexRateLimitError = class extends SubCortexError {
  /** Seconds to wait before retrying */
  retryAfter;
  constructor(message, options) {
    super(message, 429, { ...options, retryable: true });
    this.name = "SubCortexRateLimitError";
    this.retryAfter = options?.retryAfter;
  }
};
var SubCortexServerError = class extends SubCortexError {
  constructor(message, statusCode, options) {
    super(message, statusCode, { ...options, retryable: true });
    this.name = "SubCortexServerError";
  }
};
var SubCortexNetworkError = class extends SubCortexError {
  cause;
  constructor(message, options) {
    super(message, 0, { retryable: true });
    this.name = "SubCortexNetworkError";
    this.cause = options?.cause;
  }
};
var SubCortexTimeoutError = class extends SubCortexNetworkError {
  constructor(timeoutMs) {
    super(`Request timed out after ${timeoutMs}ms`);
    this.name = "SubCortexTimeoutError";
  }
};
function classifyError(statusCode, body, requestId, retryAfterHint) {
  let errorCode = "";
  let message = "";
  let details;
  try {
    const parsed = JSON.parse(body);
    if (parsed.error) {
      errorCode = parsed.error.code || "";
      message = parsed.error.message || "";
      if (parsed.error.details) {
        details = parsed.error.details;
      }
    }
  } catch {
  }
  if (!message) {
    message = body || `HTTP ${statusCode}`;
  }
  const opts = { requestId, body };
  switch (statusCode) {
    case 400:
      return new SubCortexValidationError(message, { ...opts, details });
    case 401:
      return new SubCortexAuthenticationError(message, opts);
    case 403:
      return new SubCortexAuthorizationError(message, opts);
    case 404:
      return new SubCortexNotFoundError(message, opts);
    case 409:
      return new SubCortexConflictError(message, opts);
    case 429: {
      let retryAfter = retryAfterHint;
      if (retryAfter === void 0) {
        try {
          const parsed = JSON.parse(body);
          retryAfter = parsed.retryAfter ?? parsed.retry_after;
        } catch {
        }
      }
      return new SubCortexRateLimitError(message, { ...opts, retryAfter });
    }
    default:
      if (statusCode >= 500) {
        return new SubCortexServerError(message, statusCode, opts);
      }
      return new SubCortexError(message, statusCode, opts);
  }
}
function snakeToCamel(s) {
  return s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
}
function camelToSnake(s) {
  return s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
}
function mapKeys(obj, mapper) {
  if (obj === null || obj === void 0) return obj;
  if (Array.isArray(obj)) return obj.map((item) => mapKeys(item, mapper));
  if (typeof obj === "object") {
    const mapped = {};
    for (const [key, value] of Object.entries(obj)) {
      mapped[mapper(key)] = mapKeys(value, mapper);
    }
    return mapped;
  }
  return obj;
}
function fromWire(data) {
  return mapKeys(data, snakeToCamel);
}
function toWire(data) {
  return mapKeys(data, camelToSnake);
}
var counter = 0;
function generateRequestId() {
  const ts = Date.now().toString(36);
  const seq = (counter++).toString(36);
  const rand = Math.random().toString(36).slice(2, 6);
  return `scx-${ts}-${seq}-${rand}`;
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function computeDelay(attempt, config) {
  const exponential = config.baseDelayMs * Math.pow(2, attempt);
  const capped = Math.min(exponential, config.maxDelayMs);
  const jitter = capped * (0.5 + Math.random());
  return Math.round(jitter);
}
function isRetryable(status) {
  return status === 429 || status >= 500;
}
var HttpTransport = class {
  opts;
  constructor(options) {
    this.opts = {
      ...options,
      baseUrl: options.baseUrl.replace(/\/$/, "")
    };
  }
  /**
   * The verified agent scope this client writes under, if any — the `X-Agent-Scope` header the
   * caller configured (matched case-insensitively). Agent-keyed writes (intake) MUST send this as
   * their `agent_id`: the engine's `ensure_agent_key` rejects a payload whose `agent_id` differs
   * from the verified scope (`AgentScopeMismatch`). Returns undefined for an unscoped (shared-tenant)
   * client, where any `agent_id` is accepted.
   */
  agentScope() {
    const headers = this.opts.headers ?? {};
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === "x-agent-scope") return value;
    }
    return void 0;
  }
  /** GET request with retry and typed response. */
  async get(path, tenantId) {
    return this.request("GET", path, void 0, tenantId);
  }
  /** POST request with retry and typed response. */
  async post(path, body, tenantId) {
    return this.request("POST", path, body, tenantId);
  }
  /** PUT request with retry and typed response. */
  async put(path, body, tenantId) {
    return this.request("PUT", path, body, tenantId);
  }
  /** DELETE request with retry and typed response. */
  async delete(path, tenantId) {
    return this.request("DELETE", path, void 0, tenantId);
  }
  /** Core request method with retry loop. */
  async request(method, path, body, tenantIdOverride) {
    const url = `${this.opts.baseUrl}${path}`;
    const requestId = generateRequestId();
    const tenantId = tenantIdOverride || this.opts.tenantId;
    const headers = {
      Accept: "application/json",
      "X-Request-ID": requestId,
      "X-Tenant-ID": tenantId,
      // The client never asserts a verified identity. The gateway authenticates
      // the API key, takes the tenant from it, and passes the engine a signed
      // edge token; X-Tenant-ID is informational and grants nothing. Agent and
      // user scope (the options of the same name) narrow what a request sees.
      ...this.opts.headers
    };
    if (body !== void 0) {
      headers["Content-Type"] = "application/json";
    }
    if (this.opts.apiKey) {
      headers["Authorization"] = `Bearer ${this.opts.apiKey}`;
    } else if (this.opts.token) {
      headers["Authorization"] = `Bearer ${this.opts.token}`;
    }
    const fetchOpts = {
      method,
      headers,
      body: body !== void 0 ? JSON.stringify(body) : void 0
    };
    let lastError;
    for (let attempt = 0; attempt <= this.opts.retry.maxRetries; attempt++) {
      try {
        const response = await this.fetchWithTimeout(url, fetchOpts);
        if (response.ok) {
          const text2 = await response.text();
          if (!text2) return void 0;
          const parsed = JSON.parse(text2);
          return fromWire(parsed);
        }
        const responseBody = await response.text();
        if (response.status === 429) {
          const retryAfterRaw = response.headers.get("Retry-After");
          const retryAfterSecs = retryAfterRaw ? parseInt(retryAfterRaw, 10) : 0;
          if (attempt < this.opts.retry.maxRetries) {
            const delay = retryAfterSecs > 0 ? retryAfterSecs * 1e3 : computeDelay(attempt, this.opts.retry);
            await sleep(delay);
            lastError = classifyError(response.status, responseBody, requestId, retryAfterSecs || void 0);
            continue;
          }
          throw classifyError(response.status, responseBody, requestId, retryAfterSecs || void 0);
        }
        if (isRetryable(response.status) && attempt < this.opts.retry.maxRetries) {
          lastError = classifyError(response.status, responseBody, requestId);
          await sleep(computeDelay(attempt, this.opts.retry));
          continue;
        }
        throw classifyError(response.status, responseBody, requestId);
      } catch (error) {
        if (error instanceof Error && error.name.startsWith("SubCortex")) {
          if (!error.retryable || attempt >= this.opts.retry.maxRetries) {
            throw error;
          }
          lastError = error;
          await sleep(computeDelay(attempt, this.opts.retry));
          continue;
        }
        if (error instanceof TypeError || error instanceof DOMException) {
          lastError = new SubCortexNetworkError(
            `Network error: ${error.message}`,
            { cause: error }
          );
          if (attempt < this.opts.retry.maxRetries) {
            await sleep(computeDelay(attempt, this.opts.retry));
            continue;
          }
          throw lastError;
        }
        throw error;
      }
    }
    throw lastError || new SubCortexNetworkError("Request failed after all retries");
  }
  /** Fetch with AbortController timeout. */
  async fetchWithTimeout(url, init) {
    const controller = new AbortController();
    const timeoutId = setTimeout(
      () => controller.abort(),
      this.opts.timeoutMs
    );
    if (this.opts.signal) {
      this.opts.signal.addEventListener("abort", () => controller.abort());
    }
    try {
      return await this.opts.fetchImpl(url, {
        ...init,
        signal: controller.signal
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError" && !this.opts.signal?.aborted) {
        throw new SubCortexTimeoutError(this.opts.timeoutMs);
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
    }
  }
};
var enc = (s) => encodeURIComponent(s);
function personSubjectFor(entityId) {
  return `person:${entityId}`;
}
function referenceBody(input) {
  return {
    entity_type: input.entityType,
    name: input.name,
    aliases: input.aliases ?? [],
    identity_attrs: input.identifiers ?? {},
    context: input.context ?? []
  };
}
var IdentityNamespace = class {
  constructor(http, tenantId) {
    this.http = http;
    this.tenantId = tenantId;
  }
  /** Decide what a reference is — match, ambiguous, or new — without writing anything. */
  async resolve(input) {
    const tenantId = input.tenantId || this.tenantId;
    return this.http.post(
      `/api/v1/entities/${enc(tenantId)}/resolve`,
      referenceBody(input)
    );
  }
  /**
   * Resolve and act: return the entity it is (registering what the reference adds), create
   * it when new, or create a provisional entity linked to its candidates when ambiguous.
   */
  async ingest(input) {
    const tenantId = input.tenantId || this.tenantId;
    return this.http.post(`/api/v1/entities/${enc(tenantId)}/ingest`, {
      ...referenceBody(input),
      register_attrs: input.registerAttrs ?? true
    });
  }
  /**
   * The tenant's entities, a page at a time, each with the subject its facts file under: how a
   * console labels a graph and a host reconciles its own people with the brain's.
   */
  async list(options) {
    const tenantId = options?.tenantId || this.tenantId;
    const query = new URLSearchParams();
    if (options?.entityType) query.set("entity_type", options.entityType);
    if (options?.limit !== void 0) query.set("limit", String(options.limit));
    if (options?.offset !== void 0) query.set("offset", String(options.offset));
    const suffix = query.size > 0 ? `?${query.toString()}` : "";
    return this.http.get(`/api/v1/entities/${enc(tenantId)}${suffix}`);
  }
  /** One entity by handle, following merges. */
  async get(id, options) {
    const tenantId = options?.tenantId || this.tenantId;
    return this.http.get(`/api/v1/entities/${enc(tenantId)}/${enc(id)}`);
  }
  /**
   * Remove an entity from the directory: its record, names and identifiers. The host's to do (a
   * client with no user scope), after clearing what was believed about it; a commitment that still
   * names the entity refuses the removal (a conflict error).
   */
  async remove(id, options) {
    const tenantId = options?.tenantId || this.tenantId;
    await this.http.delete(`/api/v1/entities/${enc(tenantId)}/${enc(id)}`);
  }
  /** Fold `loser` into `survivor`: the loser's handle and names resolve to the survivor from now on. */
  async merge(input) {
    const tenantId = input.tenantId || this.tenantId;
    return this.http.post(`/api/v1/entities/${enc(tenantId)}/merge`, {
      loser: input.loser,
      survivor: input.survivor
    });
  }
};
var TITLE_NORMALIZATIONS = [
  [/\bvp\b/gi, "Vice President"],
  [/\bsvp\b/gi, "Senior Vice President"],
  [/\bevp\b/gi, "Executive Vice President"],
  [/\bcto\b/gi, "Chief Technology Officer"],
  [/\bceo\b/gi, "Chief Executive Officer"],
  [/\bcfo\b/gi, "Chief Financial Officer"],
  [/\bcoo\b/gi, "Chief Operating Officer"],
  [/\bcmo\b/gi, "Chief Marketing Officer"],
  [/\bcpo\b/gi, "Chief Product Officer"],
  [/\bcio\b/gi, "Chief Information Officer"],
  [/\bea\b/gi, "Executive Assistant"],
  [/\bpm\b/gi, "Project Manager"],
  [/\bdir\b/gi, "Director"],
  [/\bsr\b/gi, "Senior"],
  [/\bjr\b/gi, "Junior"]
];
function subject(prefix, identifier) {
  let expanded = identifier;
  if (prefix === "role" || prefix === "role") {
    for (const [pattern, replacement] of TITLE_NORMALIZATIONS) {
      expanded = expanded.replace(pattern, replacement);
    }
  }
  const normalized = expanded.toLowerCase().replace(/\s+/g, "-");
  return normalized.startsWith(`${prefix}:`) ? normalized : `${prefix}:${normalized}`;
}
var IdentityPredicate = /* @__PURE__ */ ((IdentityPredicate2) => {
  IdentityPredicate2["NAME"] = "name";
  IdentityPredicate2["FULL_NAME"] = "full_name";
  IdentityPredicate2["ROLE"] = "role";
  IdentityPredicate2["TITLE"] = "title";
  IdentityPredicate2["DEPARTMENT"] = "department";
  IdentityPredicate2["TEAM"] = "team";
  IdentityPredicate2["START_DATE"] = "start_date";
  IdentityPredicate2["EMAIL"] = "email";
  return IdentityPredicate2;
})(IdentityPredicate || {});
var WorkPredicate = /* @__PURE__ */ ((WorkPredicate2) => {
  WorkPredicate2["EXPERTISE"] = "expertise";
  WorkPredicate2["CURRENT_PROJECT"] = "current_project";
  WorkPredicate2["PAIN_POINT"] = "pain_point";
  return WorkPredicate2;
})(WorkPredicate || {});
var EventPredicate = /* @__PURE__ */ ((EventPredicate2) => {
  EventPredicate2["STATUS"] = "status";
  EventPredicate2["STATUS_CHANGE"] = "status_change";
  EventPredicate2["EVENT"] = "event";
  EventPredicate2["DECISION"] = "decision";
  EventPredicate2["OUTCOME"] = "outcome";
  return EventPredicate2;
})(EventPredicate || {});
var RapportPredicate = /* @__PURE__ */ ((RapportPredicate2) => {
  RapportPredicate2["SENTIMENT"] = "sentiment";
  RapportPredicate2["FRUSTRATION"] = "frustration";
  RapportPredicate2["EXCITEMENT"] = "excitement";
  RapportPredicate2["CONCERN"] = "concern";
  RapportPredicate2["GOAL"] = "goal";
  RapportPredicate2["ASPIRATION"] = "aspiration";
  RapportPredicate2["PREFERENCE"] = "preference";
  RapportPredicate2["PAIN_POINT"] = "pain_point";
  RapportPredicate2["INTEREST"] = "interest";
  RapportPredicate2["COMMUNICATION_STYLE"] = "communication_style";
  return RapportPredicate2;
})(RapportPredicate || {});
var MemoryPredicate = /* @__PURE__ */ ((MemoryPredicate2) => {
  MemoryPredicate2["REMINDER"] = "reminder";
  MemoryPredicate2["CONTEXT"] = "context";
  MemoryPredicate2["CONTEXT_TASK"] = "context:task";
  MemoryPredicate2["CURRENT_PROJECT"] = "current_project";
  return MemoryPredicate2;
})(MemoryPredicate || {});
var EntityPredicate = /* @__PURE__ */ ((EntityPredicate2) => {
  EntityPredicate2["TYPE"] = "type";
  EntityPredicate2["DESCRIPTION"] = "description";
  EntityPredicate2["FIELD_TYPE"] = "field_type";
  EntityPredicate2["REQUIRED"] = "required";
  EntityPredicate2["WORKFLOW"] = "workflow";
  return EntityPredicate2;
})(EntityPredicate || {});
var Predicates = {
  ...IdentityPredicate,
  ...WorkPredicate,
  ...EventPredicate,
  ...RapportPredicate,
  ...MemoryPredicate,
  ...EntityPredicate
};
var OrgRelationship = /* @__PURE__ */ ((OrgRelationship2) => {
  OrgRelationship2["REPORTS_TO"] = "reports_to";
  OrgRelationship2["MANAGES"] = "manages";
  OrgRelationship2["MEMBER_OF"] = "member_of";
  OrgRelationship2["HAS_MEMBER"] = "has_member";
  OrgRelationship2["HOLDS_ROLE"] = "holds_role";
  OrgRelationship2["CANDIDATE_FOR"] = "candidate_for";
  OrgRelationship2["CONSIDERING"] = "considering";
  OrgRelationship2["COLLABORATES_WITH"] = "collaborates_with";
  OrgRelationship2["MENTORS"] = "mentors";
  OrgRelationship2["MENTORED_BY"] = "mentored_by";
  OrgRelationship2["STAKEHOLDER_IN"] = "stakeholder_in";
  return OrgRelationship2;
})(OrgRelationship || {});
var EntityRelationship = /* @__PURE__ */ ((EntityRelationship2) => {
  EntityRelationship2["HAS_PROPERTY"] = "has_property";
  EntityRelationship2["BELONGS_TO"] = "belongs_to";
  EntityRelationship2["HAS_MANY"] = "has_many";
  EntityRelationship2["MANY_TO_MANY"] = "many_to_many";
  EntityRelationship2["DEPENDS_ON"] = "depends_on";
  return EntityRelationship2;
})(EntityRelationship || {});
var RelationshipTypes = {
  ...OrgRelationship,
  ...EntityRelationship
};
var ConfidenceScores = {
  [
    "confirmed"
    /* CONFIRMED */
  ]: 0.99,
  [
    "high"
    /* HIGH */
  ]: 0.85,
  [
    "moderate"
    /* MODERATE */
  ]: 0.65,
  [
    "low"
    /* LOW */
  ]: 0.4
};
function confidenceToScore(level) {
  return ConfidenceScores[level] ?? 0.7;
}
var REVERSE_RELATIONSHIPS = {
  // Proper OrgRelationship values
  [
    "reports_to"
    /* REPORTS_TO */
  ]: "manages",
  [
    "manages"
    /* MANAGES */
  ]: "reports_to",
  [
    "member_of"
    /* MEMBER_OF */
  ]: "has_member",
  [
    "has_member"
    /* HAS_MEMBER */
  ]: "member_of",
  [
    "mentors"
    /* MENTORS */
  ]: "mentored_by",
  [
    "mentored_by"
    /* MENTORED_BY */
  ]: "mentors",
  [
    "collaborates_with"
    /* COLLABORATES_WITH */
  ]: "collaborates_with",
  [
    "candidate_for"
    /* CANDIDATE_FOR */
  ]: "considering",
  [
    "considering"
    /* CONSIDERING */
  ]: "candidate_for",
  [
    "stakeholder_in"
    /* STAKEHOLDER_IN */
  ]: "stakeholder_in",
  // Agent-facing predicate names → proper relationship types
  // The model sends 'direct_report' as predicate, SDK maps to proper relationships
  "direct_report": "reports_to",
  "team_member": "member_of",
  "candidate": "candidate_for",
  "manager": "manages",
  "stakeholder": "stakeholder_in",
  "collaborator": "collaborates_with",
  "mentor": "mentored_by"
  /* MENTORED_BY */
};
var SYSTEM_SIGNAL_TYPES = [
  "frustration",
  "excitement",
  "concern",
  "satisfaction",
  "confusion",
  "gratitude",
  "tension",
  "sentiment"
];
function isValidSignalType(type) {
  if (SYSTEM_SIGNAL_TYPES.includes(type)) return true;
  if (type.startsWith("custom:")) return true;
  return false;
}
var SIGNAL_DECAY_CONFIG = {
  confusion: 8,
  excitement: 16,
  frustration: 18,
  tension: 18,
  sentiment: 24,
  concern: 36,
  satisfaction: 48,
  gratitude: 48,
  _default: 24
};
function getDecayHalfLife(signalType) {
  return SIGNAL_DECAY_CONFIG[signalType] ?? SIGNAL_DECAY_CONFIG._default;
}
var POSITIVE_SIGNALS = /* @__PURE__ */ new Set([
  "satisfaction",
  "excitement",
  "gratitude"
]);
var NEGATIVE_SIGNALS = /* @__PURE__ */ new Set([
  "frustration",
  "concern",
  "tension",
  "confusion"
]);
var LEGACY_SIGNAL_PREDICATES = /* @__PURE__ */ new Set([
  "sentiment",
  "frustration",
  "excitement",
  "concern",
  "goal",
  "aspiration",
  "preference",
  "interest"
]);
var SignalsNamespace = class {
  constructor(http, tenantId) {
    this.http = http;
    this.tenantId = tenantId;
  }
  /**
   * Record an emotional signal about a user.
   *
   * @example
   * ```typescript
   * await brain.signals.record({
   *   userId: 'cmk123',
   *   type: 'frustration',
   *   content: 'Frustrated about the hiring timeline',
   *   intensity: 0.85,
   *   aboutSubject: 'context:hiring-ea',
   * })
   * ```
   */
  async record(input) {
    if (!isValidSignalType(input.type)) {
      throw new Error(`Invalid signal type: ${input.type}. Use one of: ${SYSTEM_SIGNAL_TYPES.join(", ")} or custom:{tenant}:{type}`);
    }
    const userSubject = subject("user", input.userId);
    const predicate = `signal:${input.type}`;
    const value = {
      content: input.content,
      intensity: input.intensity ?? 0.7,
      about_subject: input.aboutSubject || null
    };
    const result = await this.http.post("/api/v1/assertions", {
      tenant_id: this.tenantId,
      subject: userSubject,
      predicate,
      value,
      confidence: input.intensity ?? 0.7,
      ...input.sessionId ? { session_id: input.sessionId } : {}
    });
    let resolved = 0;
    if (input.resolveConflicting && POSITIVE_SIGNALS.has(input.type)) {
      try {
        const snapshot = await this.query(userSubject, { windowHours: 72 });
        for (const sig of snapshot.signals) {
          if (!NEGATIVE_SIGNALS.has(sig.type)) continue;
          if (sig.resolvedBy) continue;
          const sameContext = input.aboutSubject ? sig.aboutSubject === input.aboutSubject : !sig.aboutSubject;
          if (sameContext) {
            await this.resolve({ signalId: sig.id, resolvedBySignalId: result.id });
            resolved++;
          }
        }
      } catch {
      }
    }
    return { id: result.id, ...resolved > 0 && { resolved } };
  }
  /**
   * Query signals for a user with computed decay and trajectory.
   * Delegates to the engine's signal query endpoint for server-side computation.
   *
   * @example
   * ```typescript
   * const snapshot = await brain.signals.query('user:cmk123', {
   *   windowHours: 72,
   *   type: 'frustration',
   * })
   * ```
   */
  async query(userSubject, options = {}) {
    const windowHours = options.windowHours ?? 72;
    const query = { window: String(windowHours) };
    if (options.type) query.type = options.type;
    const qs = new URLSearchParams(query).toString();
    const response = await this.http.get(
      `/api/v1/signals/${enc2(this.tenantId)}/${enc2(userSubject)}?${qs}`
    );
    const signals = response.signals.map((s) => ({
      id: s.assertion_id,
      type: s.signal_type,
      content: s.content,
      intensity: s.intensity,
      decayedIntensity: s.decayed_intensity,
      ageHours: Math.round(s.age_hours * 10) / 10,
      aboutSubject: s.about_subject || void 0,
      resolvedBy: s.resolved_by || void 0,
      timestamp: s.timestamp
    }));
    return {
      signals,
      trajectory: response.trajectory,
      aggregateIntensity: response.aggregate_intensity
    };
  }
  /**
   * Resolve a signal — mark it as resolved by a subsequent positive interaction.
   * The resolved signal's effective intensity drops faster.
   *
   * @example
   * ```typescript
   * await brain.signals.resolve({
   *   signalId: 'abc123',
   *   resolvedBySignalId: 'def456',
   * })
   * ```
   */
  async resolve(input) {
    const original = await this.http.get(
      `/api/v1/assertions/${enc2(this.tenantId)}/${enc2(input.signalId)}`
    ).catch(() => null);
    if (!original) return { success: false };
    const value = typeof original.value === "object" && original.value !== null ? { ...original.value, resolved_by: input.resolvedBySignalId } : { content: String(original.value), resolved_by: input.resolvedBySignalId };
    await this.http.post("/api/v1/assertions/supersede", {
      tenant_id: this.tenantId,
      original_assertion_id: input.signalId,
      subject: original.subject,
      predicate: original.predicate,
      value,
      confidence: original.confidence
    });
    return { success: true };
  }
};
function computeDecay(intensity, ageHours, halfLifeHours, isResolved = false) {
  const effectiveHalfLife = isResolved ? halfLifeHours / 4 : halfLifeHours;
  const decayed = intensity * Math.pow(2, -ageHours / effectiveHalfLife);
  return Math.round(decayed * 100) / 100;
}
function extractSignals(assertions, windowHours = 72) {
  const now = Date.now();
  const windowMs = windowHours * 60 * 60 * 1e3;
  const entries = [];
  for (const a of assertions) {
    if (a.isSuperseded) continue;
    const isSignal = a.predicate.startsWith("signal:");
    const isLegacy = LEGACY_SIGNAL_PREDICATES.has(a.predicate);
    if (!isSignal && !isLegacy) continue;
    const timestamp = a.validFrom;
    const ageMs = now - new Date(timestamp).getTime();
    if (ageMs > windowMs) continue;
    const ageHours = ageMs / (60 * 60 * 1e3);
    const type = isSignal ? a.predicate.slice(7) : a.predicate;
    const halfLife = getDecayHalfLife(type);
    let content = "";
    let intensity = a.confidence ?? 0.7;
    let aboutSubject;
    let resolvedBy;
    if (typeof a.value === "object" && a.value !== null) {
      const v = a.value;
      content = v.content || "";
      intensity = v.intensity ?? intensity;
      aboutSubject = v.about_subject || void 0;
      resolvedBy = v.resolved_by || void 0;
    } else {
      content = String(a.value);
    }
    entries.push({
      id: a.id,
      type,
      content,
      intensity,
      decayedIntensity: computeDecay(intensity, ageHours, halfLife, !!resolvedBy),
      ageHours: Math.round(ageHours * 10) / 10,
      aboutSubject,
      resolvedBy,
      timestamp
    });
  }
  entries.sort((a, b) => a.ageHours - b.ageHours);
  return entries;
}
function enc2(s) {
  return encodeURIComponent(s);
}
var UsersNamespace = class {
  constructor(http, tenantId) {
    this.http = http;
    this.tenantId = tenantId;
  }
  /**
   * Identify a user and retrieve their full context.
   *
   * This is the FIRST thing an agent should call at session start.
   * Returns whether the user is known, their memories, connected
   * people, reminders, conflicts, and a summary.
   *
   * @example
   * ```typescript
   * const user = await brain.users.identify({
   *   userId: 'cmk123...',
   *   displayName: 'Tom Santos',
   * })
   *
   * if (!user.isKnown) {
   *   // First encounter — get to know them
   * } else {
   *   // Returning user — reference what you know
   *   // user.reminders — bring these up
   *   // user.conflicts — address these
   *   // user.connectedPeople — context about their org
   * }
   * ```
   */
  async identify(input) {
    const userSubject = subject("user", input.userId);
    const assertions = await this.http.get(
      `/api/v1/assertions/query/${enc3(this.tenantId)}/${enc3(userSubject)}`
    );
    const active = assertions.filter((a) => !a.isSuperseded);
    const isKnown = active.length > 0;
    if (input.displayName && !active.some((a) => a.predicate === "name" || a.predicate === "full_name")) {
      try {
        await this.http.post("/api/v1/assertions", {
          tenant_id: this.tenantId,
          subject: userSubject,
          predicate: "name",
          value: input.displayName,
          confidence: 1
        });
      } catch {
      }
    }
    const nameAssertion = active.find((a) => a.predicate === "name" || a.predicate === "full_name");
    const name = nameAssertion?.value || input.displayName || null;
    const reminders = active.filter((a) => a.predicate === "reminder").map((a) => ({ id: a.id, predicate: a.predicate, value: a.value, confidence: a.confidence, createdAt: a.validFrom }));
    if (input.dismissReminders !== false) {
      for (const reminder of reminders) {
        try {
          await this.http.post(
            `/api/v1/assertions/retract/${enc3(this.tenantId)}/${enc3(reminder.id)}`,
            {}
          );
        } catch {
        }
      }
    }
    const contexts = active.filter((a) => a.predicate === "context" || a.predicate === "context:task").map((a) => ({ id: a.id, predicate: a.predicate, value: a.value, confidence: a.confidence, createdAt: a.validFrom }));
    const signals = extractSignals(assertions);
    const signalIds = new Set(signals.map((s) => s.id));
    let rapportTrajectory = "neutral";
    try {
      const qs = new URLSearchParams({ window: "72" }).toString();
      const snapshot = await this.http.get(
        `/api/v1/signals/${enc3(this.tenantId)}/${enc3(userSubject)}?${qs}`
      );
      rapportTrajectory = snapshot.trajectory;
    } catch {
    }
    const memories = active.filter(
      (a) => a.predicate !== "reminder" && a.predicate !== "context" && a.predicate !== "context:task" && !signalIds.has(a.id)
      // exclude signals from memories
    ).map((a) => ({ id: a.id, predicate: a.predicate, value: a.value, confidence: a.confidence, createdAt: a.validFrom }));
    const connectedPeople = [];
    try {
      const relationships = await this.http.get(`/api/v1/relationships/${enc3(this.tenantId)}/${enc3(userSubject)}`);
      const visited = /* @__PURE__ */ new Set();
      for (const rel of relationships) {
        const other = rel.fromSubject === userSubject ? rel.toSubject : rel.fromSubject;
        if (!other || other === userSubject || visited.has(other)) continue;
        visited.add(other);
        const personAssertions = await this.http.get(
          `/api/v1/assertions/query/${enc3(this.tenantId)}/${enc3(other)}`
        );
        const personActive = personAssertions.filter((a) => !a.isSuperseded);
        const personName = personActive.find((a) => a.predicate === "name");
        const facts = personActive.filter((a) => a.predicate !== "name").map((a) => ({ predicate: a.predicate, value: a.value }));
        connectedPeople.push({
          subject: other,
          name: personName?.value || other,
          relationship: rel.relationshipType,
          facts
        });
      }
    } catch {
    }
    const conflicts = [];
    try {
      if (!input.agentId) throw new Error("agentId is required on IdentifyUserInput to fetch conflicts");
      const pending = await this.http.get(`/api/v1/intake/pending/${enc3(input.agentId)}?status=conflict_detected`);
      for (const item of pending) {
        if (item.acknowledged) continue;
        const hint = item.surfacingHint || "";
        const involvesUser = hint.includes(userSubject) || (item.persistedAssertionIds || []).some((id) => {
          const a = assertions.find((a2) => a2.id === id);
          return a?.subject === userSubject;
        });
        if (!involvesUser) continue;
        let resolvedHint = hint || "A conflict was detected.";
        if (name) {
          resolvedHint = resolvedHint.replace(
            new RegExp(userSubject.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"),
            name
          );
        }
        conflicts.push({ id: item.id, hint: resolvedHint });
      }
    } catch {
    }
    const parts = [];
    if (conflicts.length > 0) {
      parts.push(`ATTENTION: ${conflicts.length} knowledge conflict(s) \u2014 MUST address: ${conflicts.map((c) => c.hint).join(" | ")}`);
    }
    if (reminders.length > 0) {
      parts.push(`REMINDERS (${reminders.length}): ${reminders.map((r) => `"${r.value}"`).join(", ")}. Dismiss each after surfacing.`);
    }
    if (connectedPeople.length > 0) {
      parts.push(`Connected people:
${connectedPeople.map((p) => {
        const factsStr = p.facts.map((f) => `${f.predicate}: ${f.value}`).join(", ");
        return `- ${p.name} (${p.relationship})${factsStr ? ": " + factsStr : ""}`;
      }).join("\n")}`);
    }
    if (memories.length > 0 && parts.length === 0) {
      parts.push(`You know ${memories.length} things about this user.`);
    }
    if (parts.length === 0) {
      parts.push("This is a new user \u2014 no memories yet. Get to know them.");
    }
    return {
      subject: userSubject,
      isKnown,
      name,
      memories,
      connectedPeople,
      reminders,
      contexts,
      conflicts,
      signals,
      rapportTrajectory,
      summary: parts.join("\n")
    };
  }
  /**
   * Register a person that the user mentioned.
   *
   * Creates the person node, their role, and bidirectional
   * relationships to the user. One call does everything.
   *
   * @example
   * ```typescript
   * const result = await brain.users.registerPerson({
   *   name: 'John Smith',
   *   userId: 'cmk123...',
   *   relationship: 'direct_report',
   *   role: 'VP of Engineering',
   * })
   * ```
   */
  async registerPerson(input) {
    const userSubject = subject("user", input.userId);
    let personSubject;
    let entityId;
    let resolution;
    if (input.personSubject) {
      personSubject = input.personSubject;
    } else {
      const ingested = await this.http.post(
        `/api/v1/entities/${enc3(this.tenantId)}/ingest`,
        {
          entity_type: "person",
          name: input.name,
          aliases: [],
          identity_attrs: input.identifiers ?? {},
          context: [],
          register_attrs: true
        }
      );
      entityId = ingested.entity.id;
      personSubject = personSubjectFor(entityId);
      resolution = ingested.resolution.resolution;
    }
    const conf = typeof input.confidence === "number" ? input.confidence : confidenceToScore(
      input.confidence || "confirmed"
      /* CONFIRMED */
    );
    let assertionsCreated = 0;
    let relationshipsCreated = 0;
    const warnings = [];
    const candidates = [];
    candidates.push({ subject: personSubject, predicate: "name", value: input.name, source_confidence: conf, provenance: "agent" });
    if (input.role) {
      candidates.push({ subject: personSubject, predicate: "role", value: input.role, source_confidence: conf, provenance: "agent" });
      try {
        const allAssertions = await this.http.get(
          `/api/v1/assertions/list/${enc3(this.tenantId)}`
        );
        const sameRole = allAssertions.filter(
          (a) => a.subject.startsWith("person:") && a.subject !== personSubject && a.predicate === "role" && a.value === input.role && !a.isSuperseded
        );
        if (sameRole.length > 0) {
          const otherAssertions = await this.http.get(
            `/api/v1/assertions/query/${enc3(this.tenantId)}/${enc3(sameRole[0].subject)}`
          );
          const otherName = otherAssertions.find((a) => a.predicate === "name")?.value || sameRole[0].subject;
          warnings.push(`"${input.role}" is already held by ${otherName}. Is ${otherName} no longer in this role?`);
        }
      } catch {
      }
    }
    if (input.details) {
      candidates.push({ subject: personSubject, predicate: "details", value: input.details, source_confidence: conf, provenance: "agent" });
    }
    candidates.push({
      subject: personSubject,
      predicate: "status",
      value: input.relationship === "candidate" ? "candidate" : "active",
      source_confidence: conf,
      provenance: "agent"
    });
    const correlationId = `register_person_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const intakeResult = await this.http.post("/api/v1/intake/submit", {
      correlation_id: correlationId,
      agent_id: this.http.agentScope() ?? "sdk",
      tenant_id: this.tenantId,
      candidates,
      context: input.sessionId ? { sessionId: input.sessionId } : void 0
    });
    assertionsCreated = intakeResult.accepted + intakeResult.reinforced;
    if (intakeResult.conflicts > 0) {
      const conflictItems = (intakeResult.items || []).filter(
        (i) => i.status === "conflict_detected"
      );
      for (const item of conflictItems) {
        warnings.push(item.surfacingHint || "A conflict was detected with existing data.");
      }
    }
    if (input.role) {
      const roleSubject = subject("role", input.role);
      await this.http.post("/api/v1/assertions", {
        tenant_id: this.tenantId,
        subject: roleSubject,
        predicate: "name",
        value: input.role,
        confidence: conf
      });
      await this.http.post("/api/v1/relationships", {
        tenant_id: this.tenantId,
        from_subject: personSubject,
        to_subject: roleSubject,
        relationship_type: "holds_role",
        confidence: conf
      });
      relationshipsCreated++;
    }
    const FORWARD_MAP = {
      "direct_report": "manages",
      "team_member": "has_member",
      "candidate": "considering",
      "manager": "reports_to",
      "stakeholder": "stakeholder_in",
      "collaborator": "collaborates_with",
      "mentor": "mentors"
      /* MENTORS */
    };
    const forwardType = FORWARD_MAP[input.relationship] || input.relationship;
    const reverseType = REVERSE_RELATIONSHIPS[input.relationship] || REVERSE_RELATIONSHIPS[forwardType] || input.relationship;
    await this.http.post("/api/v1/relationships", {
      tenant_id: this.tenantId,
      from_subject: userSubject,
      to_subject: personSubject,
      relationship_type: forwardType,
      confidence: conf
    });
    relationshipsCreated++;
    await this.http.post("/api/v1/relationships", {
      tenant_id: this.tenantId,
      from_subject: personSubject,
      to_subject: userSubject,
      relationship_type: reverseType,
      confidence: conf
    });
    relationshipsCreated++;
    return {
      personSubject,
      ...entityId ? { entityId } : {},
      ...resolution ? { resolution } : {},
      assertionsCreated,
      relationshipsCreated,
      warnings
    };
  }
  /**
   * Record an emotional state or rapport signal about the user.
   *
   * @example
   * ```typescript
   * await brain.users.recordRapport({
   *   userId: 'cmk123...',
   *   type: 'frustration',
   *   value: 'Frustrated about losing the EA candidate',
   *   aboutPerson: 'Sarah Johnson',
   * })
   * ```
   */
  async recordRapport(input) {
    const userSubject = subject("user", input.userId);
    const conf = typeof input.confidence === "number" ? input.confidence : confidenceToScore(
      input.confidence || "high"
      /* HIGH */
    );
    const candidates = [
      { subject: userSubject, predicate: input.type, value: input.value, source_confidence: conf, provenance: "agent" }
    ];
    if (input.aboutPerson) {
      const personSubject = subject("person", input.aboutPerson);
      candidates.push({
        subject: personSubject,
        predicate: "timeline",
        value: input.value,
        source_confidence: conf,
        provenance: "agent"
      });
    }
    const correlationId = `rapport_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    await this.http.post("/api/v1/intake/submit", {
      correlation_id: correlationId,
      agent_id: this.http.agentScope() ?? "sdk",
      tenant_id: this.tenantId,
      candidates,
      ...input.sessionId ? { context: { session_id: input.sessionId } } : {}
    });
    return { success: true };
  }
  /**
   * Dismiss a reminder after the agent has surfaced it.
   */
  /**
   * @deprecated Reminders are now first-class COMMITMENTS (`client.commitments`) with a real
   * lifecycle and due dates — use `commitments.dismiss(id)` / `commitments.complete(id)`.
   * This method only touches legacy assertion-hack reminders (predicate `"reminder"`,
   * substring-matched) and will be removed with them.
   */
  async dismissReminder(userId, reminderContent) {
    const userSubject = subject("user", userId);
    const assertions = await this.http.get(
      `/api/v1/assertions/query/${enc3(this.tenantId)}/${enc3(userSubject)}`
    );
    const reminder = assertions.find(
      (a) => a.predicate === "reminder" && !a.isSuperseded && a.value.toLowerCase().includes(reminderContent.toLowerCase())
    );
    if (reminder) {
      await this.http.post(`/api/v1/assertions/retract/${enc3(this.tenantId)}/${enc3(reminder.id)}`, {});
      return { success: true };
    }
    return { success: false };
  }
};
function enc3(s) {
  return encodeURIComponent(s);
}
var RulePredicates = {
  BANNED_PATTERN: "rule:banned_pattern",
  REQUIRED_PATTERN: "rule:required_pattern",
  FILE_CONSTRAINT: "rule:file_constraint",
  REQUIRES_PROPAGATION: "rule:requires_propagation"
};
var RULE_PREDICATE_PREFIX = "rule:";
var TYPE_TO_PREDICATE = {
  banned_pattern: RulePredicates.BANNED_PATTERN,
  required_pattern: RulePredicates.REQUIRED_PATTERN,
  file_constraint: RulePredicates.FILE_CONSTRAINT,
  requires_propagation: RulePredicates.REQUIRES_PROPAGATION
};
function defaultSeverity(confidence) {
  if (confidence >= 1) return "block";
  if (confidence >= 0.7) return "warn";
  return "info";
}
var RulesNamespace = class {
  http;
  tenantId;
  constructor(http, tenantId) {
    this.http = http;
    this.tenantId = tenantId;
  }
  /**
   * Create a new rule.
   *
   * Stores an assertion with a `rule:*` predicate and a typed value.
   * Defaults to confidence 1.0 (enforcement) if not specified.
   *
   * @example
   * ```typescript
   * await subcortex.rules.create({
   *   subject: 'project:my-project',
   *   type: 'banned_pattern',
   *   pattern: 'as any',
   *   description: 'No any casts — use proper types',
   * })
   * ```
   */
  async create(input) {
    const confidence = input.confidence ?? 1;
    const severity = input.severity ?? defaultSeverity(confidence);
    const ruleValue = {
      description: input.description,
      pattern: input.pattern,
      fileScope: input.fileScope,
      propagatesTo: input.propagatesTo
    };
    const assertion = await this.http.post(
      `/api/v1/assertions`,
      {
        subject: input.subject,
        predicate: TYPE_TO_PREDICATE[input.type],
        value: { ...ruleValue, severity },
        confidence,
        tenant_id: input.tenantId ?? this.tenantId
      },
      input.tenantId ?? this.tenantId
    );
    return parseRule(assertion);
  }
  /**
   * Get a rule by its assertion ID.
   */
  async get(ruleId, options) {
    const tenant = options?.tenantId ?? this.tenantId;
    const assertion = await this.http.get(
      `/api/v1/assertions/${enc4(tenant)}/${enc4(ruleId)}`
    );
    return parseRule(assertion);
  }
  /**
   * List all rules for this project, optionally filtered by type or severity.
   */
  async list(options) {
    const tenant = options?.tenantId ?? this.tenantId;
    const assertions = await this.http.get(
      `/api/v1/assertions/list/${enc4(tenant)}`
    );
    return assertions.filter((a) => isRuleAssertion(a)).filter((a) => options?.includeSuperseded || !a.isSuperseded).map(parseRule).filter((r) => !options?.type || r.type === options.type).filter((r) => !options?.severity || r.severity === options.severity);
  }
  /**
   * Get all rules whose fileScope matches the given file path.
   *
   * This is the primary query for the PreToolUse hook — "what rules apply
   * to the file I'm about to modify?"
   *
   * @example
   * ```typescript
   * const rules = await subcortex.rules.forFile('app/api/users/route.ts')
   * // Returns banned_pattern and required_pattern rules whose fileScope
   * // matches the path, plus any project-wide rules without a fileScope.
   * ```
   */
  async forFile(filePath, options) {
    const allRules = await this.list(options);
    return allRules.filter((rule) => {
      if (!rule.value.fileScope) return true;
      try {
        const regex = new RegExp(rule.value.fileScope);
        return regex.test(filePath);
      } catch {
        return false;
      }
    });
  }
  /**
   * Get all rules scoped to a specific intent subject.
   *
   * @example
   * ```typescript
   * const apiRules = await subcortex.rules.forIntent('api')
   * // Queries subject "intent:api" for all rule assertions
   * ```
   */
  async forIntent(intent, options) {
    const tenant = options?.tenantId ?? this.tenantId;
    const subject2 = intent.startsWith("intent:") ? intent : `intent:${intent}`;
    const assertions = await this.http.get(
      `/api/v1/assertions/query/${enc4(tenant)}/${enc4(subject2)}`
    );
    return assertions.filter((a) => isRuleAssertion(a)).filter((a) => options?.includeSuperseded || !a.isSuperseded).map(parseRule).filter((r) => !options?.type || r.type === options.type).filter((r) => !options?.severity || r.severity === options.severity);
  }
  /**
   * Get all rules scoped to a specific subject (project, file, intent, etc.).
   */
  async forSubject(subject2, options) {
    const tenant = options?.tenantId ?? this.tenantId;
    const assertions = await this.http.get(
      `/api/v1/assertions/query/${enc4(tenant)}/${enc4(subject2)}`
    );
    return assertions.filter((a) => isRuleAssertion(a)).filter((a) => options?.includeSuperseded || !a.isSuperseded).map(parseRule).filter((r) => !options?.type || r.type === options.type).filter((r) => !options?.severity || r.severity === options.severity);
  }
  /**
   * Update a rule by superseding it.
   *
   * The old rule is marked as superseded, a new one is created.
   * Full assertion history is preserved.
   */
  async update(input) {
    const tenant = input.tenantId ?? this.tenantId;
    const existing = await this.get(input.ruleId, { tenantId: tenant });
    const confidence = input.confidence ?? existing.confidence;
    const severity = input.severity ?? existing.severity;
    const ruleValue = {
      description: input.description ?? existing.value.description,
      pattern: input.pattern ?? existing.value.pattern,
      fileScope: input.fileScope ?? existing.value.fileScope,
      propagatesTo: input.propagatesTo ?? existing.value.propagatesTo
    };
    const assertion = await this.http.post(
      `/api/v1/assertions/supersede`,
      {
        original_assertion_id: input.ruleId,
        subject: existing.subject,
        predicate: existing.predicate,
        value: { ...ruleValue, severity },
        confidence,
        tenant_id: tenant
      },
      tenant
    );
    return parseRule(assertion);
  }
  /**
   * Retract (deactivate) a rule.
   *
   * The assertion's temporal bounds are closed. The rule stops matching
   * in future queries but its history is preserved.
   */
  async retract(ruleId, options) {
    const tenant = options?.tenantId ?? this.tenantId;
    await this.http.post(
      `/api/v1/assertions/retract/${enc4(tenant)}/${enc4(ruleId)}`,
      {},
      tenant
    );
  }
};
function isRuleAssertion(assertion) {
  return assertion.predicate?.startsWith(RULE_PREDICATE_PREFIX) ?? false;
}
function parseRule(assertion) {
  const predicate = assertion.predicate;
  const type = predicate.replace(RULE_PREDICATE_PREFIX, "");
  let ruleValue;
  let severity;
  if (typeof assertion.value === "object" && assertion.value !== null) {
    const val = assertion.value;
    ruleValue = {
      description: String(val.description ?? ""),
      pattern: val.pattern != null ? String(val.pattern) : void 0,
      fileScope: val.fileScope != null ? String(val.fileScope) : void 0,
      propagatesTo: Array.isArray(val.propagatesTo) ? val.propagatesTo.map(String) : void 0
    };
    severity = val.severity ?? defaultSeverity(assertion.confidence);
  } else if (typeof assertion.value === "string") {
    try {
      const parsed = JSON.parse(assertion.value);
      ruleValue = {
        description: String(parsed.description ?? ""),
        pattern: parsed.pattern != null ? String(parsed.pattern) : void 0,
        fileScope: parsed.filePattern != null ? String(parsed.filePattern) : void 0,
        propagatesTo: Array.isArray(parsed.propagatesTo) ? parsed.propagatesTo.map(String) : void 0
      };
      severity = parsed.severity ?? defaultSeverity(assertion.confidence);
    } catch {
      ruleValue = { description: String(assertion.value) };
      severity = defaultSeverity(assertion.confidence);
    }
  } else {
    ruleValue = { description: "" };
    severity = defaultSeverity(assertion.confidence);
  }
  return {
    id: assertion.id,
    tenantId: assertion.tenantId,
    subject: assertion.subject,
    type,
    predicate,
    value: ruleValue,
    severity,
    confidence: assertion.confidence,
    validFrom: assertion.validFrom,
    isSuperseded: assertion.isSuperseded
  };
}
function enc4(s) {
  return encodeURIComponent(s);
}
var StructuralNamespace = class {
  constructor(http, tenantId) {
    this.http = http;
    this.tenantId = tenantId;
  }
  base() {
    return `/api/v1/structural/${encodeURIComponent(this.tenantId)}`;
  }
  /**
   * Promote a belief through the constraint gate into the record hemisphere.
   *
   * @example
   * ```typescript
   * const r = await brain.structural.promote({ assertionId })
   * if (r.outcome === 'rejected') {
   *   for (const v of r.violations) console.log(v.kind, v.column)
   * } else {
   *   console.log('recorded as', r.factRef)   // also on the belief, as an id join
   * }
   * ```
   */
  async promote(input) {
    const res = await this.http.post(`${this.base()}/promote`, {
      assertion_id: input.assertionId,
      branch: input.branch ?? 0
    });
    if (res.outcome === "rejected") {
      return {
        outcome: "rejected",
        assertionId: res.assertionId,
        violations: res.violations ?? []
      };
    }
    if (res.outcome === "already_crossed") {
      return {
        outcome: "already_crossed",
        assertionId: res.assertionId,
        factRef: res.factRef ?? ""
      };
    }
    return {
      outcome: "committed",
      assertionId: res.assertionId,
      factRef: res.factRef ?? "",
      branch: res.branch ?? 0
    };
  }
  /**
   * Define a relation in this tenant's vault. Schema authoring is an ordinary
   * commit against a system relation, so it branches and carries provenance like
   * any other write — authoring on a branch IS a migration.
   */
  async defineRelation(input) {
    const res = await this.http.post(
      `${this.base()}/relations`,
      {
        relation: input.relation,
        strict: input.strict ?? false,
        policy_enforced: input.policyEnforced ?? false,
        branch: input.branch ?? 0
      }
    );
    return { relation: res.relation, strict: res.strict, txId: res.txId };
  }
  /**
   * Read a row at an explicit (transaction time, valid time).
   *
   * The two axes are independent, which is the whole point: "what did we believe
   * last March about what was true last January" is a different question from
   * "what do we believe now about last January", and both are answerable.
   */
  async readAt(input) {
    const q = new URLSearchParams({
      relation: input.relation,
      entity_key: input.entityKey,
      tx_time: String(input.txTime),
      valid_time: String(input.validTime)
    });
    if (input.branch) q.set("branch", String(input.branch));
    const res = await this.http.get(`${this.base()}/records?${q.toString()}`);
    return {
      relation: res.relation,
      entityKey: res.entityKey,
      txTime: res.txTime,
      validTime: res.validTime,
      present: res.present,
      columns: res.columns
    };
  }
  /**
   * Open a PROPOSAL branch.
   *
   * This is how an agent proposes a change it is not authorised to make
   * directly: it commits to the branch, a human reviews the difference, and
   * {@link mergeProposal} is the act of accepting. Earned autonomy expressed as
   * a merge button rather than as a policy document.
   */
  async createBranch(input) {
    return this.http.post(`${this.base()}/branches`, {
      intent: input.intent,
      base: input.base ?? 0,
      retention: input.retention ?? 1
    });
  }
  /**
   * What a proposal would change.
   *
   * The other half of the merge button: approving a proposal you cannot see is
   * not review.
   *
   * A FACT-LEVEL set difference, and the names say so. Calling these
   * `added`/`removed` lied — a reviewer reading "removed: role=CTO" would
   * reasonably conclude merging drops the role, when merge is per-column and
   * trunk keeps both.
   *
   * It does NOT go empty after a successful merge: the merged fact lands on the
   * target under its own transaction, so it is a different entry from the one on
   * the branch. The merge OUTCOME is the signal that a proposal was applied.
   */
  async diffProposal(input) {
    const q = new URLSearchParams({ source: String(input.source), target: String(input.target ?? 0) });
    const res = await this.http.get(`${this.base()}/branches/diff?${q.toString()}`);
    return {
      source: res.source,
      target: res.target,
      onlyOnProposal: res.onlyOnProposal ?? [],
      onlyOnTarget: res.onlyOnTarget ?? []
    };
  }
  /**
   * Accept a proposal: merge it into the branch it forked from.
   *
   * Resolves to a discriminated union rather than throwing on refusal —
   * conflicts and constraint violations are answers a REVIEWER acts on, both
   * wrote nothing, and both return the same thing on a blind retry.
   */
  async mergeProposal(input) {
    const res = await this.http.post(`${this.base()}/branches/merge`, {
      source: input.source,
      target: input.target ?? 0
    });
    if (res.outcome === "conflicts") {
      return { outcome: "conflicts", conflicts: res.conflicts ?? [] };
    }
    if (res.outcome === "rejected") {
      return { outcome: "rejected", violations: res.violations ?? [] };
    }
    return {
      outcome: "merged",
      txId: res.txId ?? "0",
      entitiesMerged: res.entitiesMerged ?? 0
    };
  }
  /**
   * Reject a proposal. Terminal for writes; the DATA is reclaimed by GC later,
   * the provenance never is — so a rejected proposal still explains itself.
   */
  async abandonProposal(input) {
    return this.http.post(`${this.base()}/branches/abandon`, { branch: input.branch });
  }
  /** The belief→record crossings recorded against an entity. */
  async lifecycle(input) {
    const q = new URLSearchParams({ entity_key: input.entityKey });
    if (input.branch) q.set("branch", String(input.branch));
    const res = await this.http.get(
      `${this.base()}/lifecycle?${q.toString()}`
    );
    return res.records ?? [];
  }
};
var enc5 = (s) => encodeURIComponent(s);
var CommitmentsNamespace = class {
  constructor(http, tenantId) {
    this.http = http;
    this.tenantId = tenantId;
  }
  /** Create a commitment (a reminder or a task). Starts `pending`. */
  async create(input) {
    const tenantId = input.tenantId || this.tenantId;
    return this.http.post(`/api/v1/commitments/${enc5(tenantId)}`, {
      kind: input.kind,
      title: input.title,
      detail: input.detail,
      about_subject: input.aboutSubject,
      owner_subject: input.ownerSubject,
      start_at: input.startAt,
      due_at: input.dueAt,
      end_at: input.endAt,
      ...input.sessionId ? { session_id: input.sessionId } : {}
    });
  }
  /** Fetch one commitment by id. */
  async get(id, options) {
    const tenantId = options?.tenantId || this.tenantId;
    return this.http.get(`/api/v1/commitments/${enc5(tenantId)}/${enc5(id)}`);
  }
  /** The immutable lifecycle audit trail for one commitment. */
  async events(id, options) {
    const tenantId = options?.tenantId || this.tenantId;
    return this.http.get(
      `/api/v1/commitments/${enc5(tenantId)}/${enc5(id)}/events`
    );
  }
  /**
   * Drive a lifecycle transition (complete / dismiss / cancel / snooze-reactivate).
   * Illegal transitions (e.g. reopening a terminal commitment) reject with a conflict.
   */
  async transition(input) {
    const tenantId = input.tenantId || this.tenantId;
    return this.http.post(
      `/api/v1/commitments/${enc5(tenantId)}/${enc5(input.id)}/transition`,
      {
        to: input.to,
        note: input.note,
        actor_subject: input.actorSubject
      }
    );
  }
  /**
   * THE scheduler query — commitments due before a bound, in given statuses,
   * optionally for one owner. This is prospective memory: what should fire NOW.
   */
  async listDue(input = {}) {
    const tenantId = input.tenantId || this.tenantId;
    const params = new URLSearchParams();
    if (input.before) params.set("before", input.before);
    if (input.statuses?.length) params.set("status", input.statuses.join(","));
    if (input.ownerSubject) params.set("owner_subject", input.ownerSubject);
    const qs = params.toString();
    return this.http.get(
      `/api/v1/commitments/${enc5(tenantId)}/due${qs ? `?${qs}` : ""}`
    );
  }
  /** Complete a commitment (sugar for `transition(to: "done")`). */
  async complete(id, note, options) {
    return this.transition({ id, to: "done", note, tenantId: options?.tenantId });
  }
  /** Dismiss a commitment without completing it (sugar for `transition(to: "dismissed")`). */
  async dismiss(id, note, options) {
    return this.transition({ id, to: "dismissed", note, tenantId: options?.tenantId });
  }
};
var ConnectiveNamespace = class {
  constructor(http, tenantId) {
    this.http = http;
    this.tenantId = tenantId;
  }
  /**
   * Mint a presence and the one-time credential a body proves it with.
   *
   * Store the credential where the body will read it, once. The engine keeps only a digest, so a
   * lost credential means enrolling a new presence rather than recovering this one.
   */
  async enroll(input, tenantId) {
    const brain = requireText(input.brain, "brain");
    const bodyKind = requireText(input.bodyKind, "bodyKind");
    const tenant = tenantId ?? this.tenantId;
    return this.http.post(
      `/api/v1/connective/enroll/${enc6(tenant)}/presences`,
      toWire({
        brain,
        bodyKind,
        ...input.bodyLabel !== void 0 ? { bodyLabel: input.bodyLabel } : {},
        capabilities: { stream: input.capabilities?.stream ?? true }
      }),
      tenant
    );
  }
  /** The presences a brain holds, newest first — where this brain is live, and in what. */
  async presences(brain, tenantId) {
    const tenant = tenantId ?? this.tenantId;
    const response = await this.http.get(
      `/api/v1/connective/enroll/${enc6(tenant)}/presences?brain=${enc6(requireText(brain, "brain"))}`,
      tenant
    );
    return response.presences ?? [];
  }
  /** Revoke a presence: its credential stops working and a stream it holds is closed. */
  async revoke(presenceId, tenantId) {
    const tenant = tenantId ?? this.tenantId;
    const response = await this.http.delete(
      `/api/v1/connective/enroll/${enc6(tenant)}/presences/${enc6(requireText(presenceId, "presenceId"))}`,
      tenant
    );
    return response.presence;
  }
};
var MemoryCredentialStore = class {
  credential = null;
  constructor(initial) {
    this.credential = initial ?? null;
  }
  async read() {
    return this.credential;
  }
  async write(credential) {
    this.credential = credential;
  }
  async clear() {
    this.credential = null;
  }
};
var DEFAULTS = {
  heartbeatMs: 3e4,
  pollMs: 3e3,
  backoffBaseMs: 500,
  backoffMaxMs: 3e4,
  streamFailuresBeforePolling: 3
};
var ConnectiveBody = class {
  options;
  store;
  fetchImpl;
  sleepImpl;
  presence = null;
  /** The highest sequence handed to `onMessage` and acknowledged. The resume point. */
  handledThrough = 0;
  currentState = "idle";
  running = false;
  streamFailures = 0;
  loop = null;
  heartbeat = null;
  abort = null;
  constructor(options) {
    if (!options.endpoint) {
      throw new SubCortexValidationError("endpoint is required");
    }
    if (typeof options.onMessage !== "function") {
      throw new SubCortexValidationError("onMessage is required");
    }
    if (!options.credential && !options.credentialStore) {
      throw new SubCortexValidationError(
        "a presence credential is required: pass credential, or a credentialStore holding one"
      );
    }
    this.options = options;
    this.store = options.credentialStore ?? new MemoryCredentialStore(options.credential);
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.sleepImpl = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }
  /** Where the connection stands. */
  get state() {
    return this.currentState;
  }
  /** What the credential proves: this tenant, this brain, this presence. Null before `start`. */
  get attachedTo() {
    return this.presence;
  }
  /**
   * The handshake, then stay connected.
   *
   * Resolves once the credential is proven and the presence is attached, and returns what the
   * credential proves — so an integration can show "connected as Brian, in Codex" before any
   * message arrives. Delivery then runs in the background until `stop()`.
   */
  async start() {
    if (this.running) {
      throw new SubCortexValidationError("this body is already started");
    }
    this.running = true;
    this.setState("connecting");
    const attached = await this.request("POST", "/api/v1/connective/body/attach");
    this.presence = attached.presence;
    this.handledThrough = attached.offset;
    this.startHeartbeat();
    this.loop = this.runUntilStopped();
    return attached;
  }
  /**
   * Send a message to a brain.
   *
   * `from` is never given: it is the brain on this body's credential. The recipient is a brain,
   * never a presence, so a brain live in two bodies is reached in both.
   */
  async send(to, body, thread) {
    return this.request("POST", "/api/v1/connective/body/messages", {
      to: requireText(to, "to"),
      body: requireText(body, "body"),
      ...thread !== void 0 ? { thread } : {}
    });
  }
  /** Say "still here" once, out of band. The heartbeat does this on a timer. */
  async touch() {
    const response = await this.request(
      "POST",
      "/api/v1/connective/body/heartbeat"
    );
    this.presence = response.presence;
    return response.presence;
  }
  /**
   * Stop, and go offline.
   *
   * The offset stays exactly where it is, which is what makes a later reconnection resume rather
   * than replay: offline is the offset not advancing, not the messages going somewhere else.
   */
  async stop() {
    if (!this.running) return;
    this.running = false;
    this.stopHeartbeat();
    this.abort?.abort();
    this.abort = null;
    try {
      await this.loop;
    } catch {
    }
    this.loop = null;
    try {
      await this.request("POST", "/api/v1/connective/body/detach");
    } catch (error) {
      this.report(error);
    }
    if (this.currentState !== "revoked" && this.currentState !== "unauthorized") {
      this.setState("idle");
    }
  }
  // ── the connection ────────────────────────────────
  /** Stream, or poll, forever — reconnecting with backoff until stopped. */
  async runUntilStopped() {
    let attempt = 0;
    while (this.running) {
      try {
        if (this.wantsStream()) {
          await this.streamUntilItDrops();
          if (this.running) {
            this.setState("retrying");
            await this.sleepImpl(this.backoff(0));
          }
        } else {
          await this.pollOnce();
          if (this.running) await this.sleepImpl(this.options.pollMs ?? DEFAULTS.pollMs);
        }
        attempt = 0;
      } catch (error) {
        if (!this.running) return;
        if (isTerminal(error)) {
          this.setState(isRevoked(error) ? "revoked" : "unauthorized");
          this.running = false;
          this.stopHeartbeat();
          this.report(error);
          return;
        }
        this.report(error);
        this.streamFailures += 1;
        this.setState("retrying");
        await this.sleepImpl(this.backoff(attempt));
        attempt += 1;
      }
    }
  }
  /**
   * Whether to hold a stream.
   *
   * Capability negotiation in one place: what the body says of itself, else what the presence was
   * enrolled with — and either way, a body whose stream keeps failing stops trying and polls the
   * same log. Nothing about a sender or the engine changes with the answer.
   */
  wantsStream() {
    const asked = this.options.canStream ?? this.presence?.capabilities?.stream ?? true;
    return asked && this.streamFailures < (this.options.streamFailuresBeforePolling ?? DEFAULTS.streamFailuresBeforePolling);
  }
  /** Hold one stream until it ends, handling each message as it arrives. */
  async streamUntilItDrops() {
    const credential = await this.credential();
    this.abort = new AbortController();
    const response = await this.fetchImpl(
      `${this.base()}/api/v1/connective/body/stream?after=${this.handledThrough}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${credential}`, Accept: "text/event-stream" },
        signal: this.abort.signal
      }
    );
    if (!response.ok) {
      throw await failureOf(response);
    }
    if (!response.body) {
      throw new Error("the stream carried no body");
    }
    this.streamFailures = 0;
    this.setState("streaming");
    for await (const event of readServerSentEvents(response.body)) {
      if (!this.running) break;
      if (event.event === "revoked") {
        throw new RevokedError();
      }
      if (event.event !== "message" || !event.data) continue;
      await this.handle(parseMessage(event.data));
    }
  }
  /** Read the log once, from the resume point. The same query the stream catches up with. */
  async pollOnce() {
    this.setState("polling");
    const read = await this.request(
      "GET",
      `/api/v1/connective/body/messages?after=${this.handledThrough}`
    );
    for (const message of read.messages ?? []) {
      if (!this.running) return;
      await this.handle(message);
    }
  }
  /**
   * Hand one message to the body, then acknowledge it.
   *
   * The order matters: acknowledging before the callback would lose a message whose display
   * failed. Acknowledging after means a message can arrive twice — on a drop between the callback
   * and the commit — which is the trade a delivery log makes, and the `seq` lets a body recognize
   * it.
   *
   * **The message is passed as frozen plain data and is never interpreted here.** See the module
   * note on what remains the body's duty.
   */
  async handle(message) {
    if (message.seq <= this.handledThrough) return;
    await this.options.onMessage(Object.freeze({ ...message }));
    this.handledThrough = message.seq;
    try {
      await this.request("POST", "/api/v1/connective/body/offset", { seq: message.seq });
    } catch (error) {
      if (isTerminal(error)) throw error;
      this.report(error);
    }
  }
  // ── plumbing ──────────────────────────────────────
  startHeartbeat() {
    this.stopHeartbeat();
    const every = this.options.heartbeatMs ?? DEFAULTS.heartbeatMs;
    this.heartbeat = setInterval(() => {
      void this.touch().catch((error) => this.report(error));
    }, every);
    this.heartbeat.unref?.();
  }
  stopHeartbeat() {
    if (this.heartbeat) {
      clearInterval(this.heartbeat);
      this.heartbeat = null;
    }
  }
  backoff(attempt) {
    const base = this.options.backoffBaseMs ?? DEFAULTS.backoffBaseMs;
    const max = this.options.backoffMaxMs ?? DEFAULTS.backoffMaxMs;
    const capped = Math.min(base * Math.pow(2, attempt), max);
    return Math.round(capped * (0.5 + Math.random()));
  }
  setState(state) {
    if (this.currentState === state) return;
    this.currentState = state;
    this.options.onStateChange?.(state);
  }
  report(error) {
    this.options.onError?.(error instanceof Error ? error : new Error(String(error)));
  }
  base() {
    return this.options.endpoint.replace(/\/$/, "");
  }
  async credential() {
    const credential = await this.store.read();
    if (!credential) {
      throw new SubCortexValidationError("no presence credential is held");
    }
    return credential;
  }
  /**
   * One call on the body edge.
   *
   * Deliberately not the account's `HttpTransport`: that one is built around an API key and a
   * tenant id, and a body has neither. It presents the presence credential and nothing else —
   * which is exactly what makes it unable to name a tenant or a brain.
   */
  async request(method, path, body) {
    const credential = await this.credential();
    const headers = {
      Accept: "application/json",
      Authorization: `Bearer ${credential}`
    };
    if (body !== void 0) headers["Content-Type"] = "application/json";
    const response = await this.fetchImpl(`${this.base()}${path}`, {
      method,
      headers,
      body: body !== void 0 ? JSON.stringify(body) : void 0
    });
    if (!response.ok) {
      throw await failureOf(response);
    }
    const text2 = await response.text();
    if (!text2) return void 0;
    return fromWire(JSON.parse(text2));
  }
};
var RevokedError = class extends Error {
  name = "SubCortexPresenceRevokedError";
  constructor() {
    super("this presence was revoked");
  }
};
var PresenceUnauthorizedError = class extends Error {
  name = "SubCortexPresenceUnauthorizedError";
  constructor(message) {
    super(message);
  }
};
function isRevoked(error) {
  return error instanceof RevokedError;
}
function isTerminal(error) {
  return error instanceof RevokedError || error instanceof PresenceUnauthorizedError;
}
async function failureOf(response) {
  const text2 = await response.text().catch(() => "");
  let message = text2;
  try {
    message = JSON.parse(text2)?.error?.message ?? text2;
  } catch {
  }
  if (response.status === 401 || response.status === 403) {
    return new PresenceUnauthorizedError(message || "the presence credential is not valid");
  }
  return new Error(`${response.status}: ${message || response.statusText}`);
}
async function* readServerSentEvents(stream) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (; ; ) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const event = parseEventBlock(block);
        if (event) yield event;
        boundary = buffer.indexOf("\n\n");
      }
    }
    const last = parseEventBlock(buffer);
    if (last) yield last;
  } finally {
    reader.releaseLock();
  }
}
function parseEventBlock(block) {
  const event = {};
  const data = [];
  let saw = false;
  for (const raw of block.split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (!line || line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    const value = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /, "");
    if (field === "id") {
      event.id = value;
      saw = true;
    } else if (field === "event") {
      event.event = value;
      saw = true;
    } else if (field === "data") {
      data.push(value);
      saw = true;
    }
  }
  if (!saw) return null;
  if (data.length > 0) event.data = data.join("\n");
  return event;
}
function parseMessage(data) {
  return fromWire(JSON.parse(data));
}
function enc6(value) {
  return encodeURIComponent(value);
}
function requireText(value, name) {
  const text2 = typeof value === "string" ? value.trim() : "";
  if (!text2) throw new SubCortexValidationError(`${name} is required`);
  return text2;
}
var enc7 = (s) => encodeURIComponent(s);
var DecisionsNamespace = class {
  constructor(http, tenantId) {
    this.http = http;
    this.tenantId = tenantId;
  }
  /**
   * Append decisions and outcomes. Atomic per kind and idempotent: an id already present is
   * skipped and counted. An outcome must name a decision in the batch or one this client
   * could have written; otherwise the engine refuses the whole batch with a validation error.
   */
  async record(input) {
    const tenantId = input.tenantId || this.tenantId;
    return this.http.post(`/api/v1/decisions/${enc7(tenantId)}`, {
      decisions: input.decisions ?? [],
      outcomes: input.outcomes ?? []
    });
  }
  /** Decisions visible to this client, newest first. */
  async list(input = {}) {
    const tenantId = input.tenantId || this.tenantId;
    const params = new URLSearchParams();
    if (input.question) params.set("question", input.question);
    if (input.policy) params.set("policy", input.policy);
    if (input.limit !== void 0) params.set("limit", String(input.limit));
    const qs = params.toString();
    return this.http.get(
      `/api/v1/decisions/${enc7(tenantId)}${qs ? `?${qs}` : ""}`
    );
  }
  /** One decision. Another tenant's, another scope's, or none: the same not-found. */
  async get(id, options) {
    const tenantId = options?.tenantId || this.tenantId;
    return this.http.get(`/api/v1/decisions/${enc7(tenantId)}/${enc7(id)}`);
  }
  /**
   * The reliability curve over the rows this client may see, computed by the engine. A
   * host reads this rather than pulling rows; the newest 1000 decisions are the window.
   */
  async calibration(input = {}) {
    const tenantId = input.tenantId || this.tenantId;
    const params = new URLSearchParams();
    if (input.question) params.set("question", input.question);
    if (input.policy) params.set("policy", input.policy);
    if (input.bins !== void 0) params.set("bins", String(input.bins));
    const qs = params.toString();
    return this.http.get(
      `/api/v1/decisions/${enc7(tenantId)}/calibration${qs ? `?${qs}` : ""}`
    );
  }
  /**
   * Which policy may act on a question, for the rows this client can see: the eligible
   * policy with the smallest calibration error, and every policy's standing.
   */
  async promotion(input) {
    const tenantId = input.tenantId || this.tenantId;
    const params = new URLSearchParams({ question: input.question });
    return this.http.get(`/api/v1/decisions/${enc7(tenantId)}/promotion?${params.toString()}`);
  }
  /** The compiled reflex policy for this client's scope. Fetch once per session; never on a hot path. */
  /**
   * Ask the engine to rank a turn's candidates from the scope's own corpus — Striatum
   * floor 2, policy `striatum-turn/v1`. Read-only: the host records the row it gets back
   * beside its own, under that policy, like any candidate.
   */
  async turnOpen(request, options) {
    const tenantId = options?.tenantId ?? this.tenantId;
    return this.http.post(`/api/v1/decisions/${enc7(tenantId)}/turn-open`, request);
  }
  async reflexPolicy(options) {
    const tenantId = options?.tenantId || this.tenantId;
    return this.http.get(`/api/v1/decisions/${enc7(tenantId)}/policy`);
  }
  /** Outcomes visible to this client (visibility follows the decision), newest first. */
  async outcomes(input = {}) {
    const tenantId = input.tenantId || this.tenantId;
    const params = new URLSearchParams();
    if (input.decisionId) params.set("decisionId", input.decisionId);
    if (input.question) params.set("question", input.question);
    if (input.policy) params.set("policy", input.policy);
    if (input.limit !== void 0) params.set("limit", String(input.limit));
    const qs = params.toString();
    return this.http.get(
      `/api/v1/decisions/${enc7(tenantId)}/outcomes${qs ? `?${qs}` : ""}`
    );
  }
};
function filterQuery(filter) {
  const params = new URLSearchParams();
  if (filter?.gender) params.set("gender", filter.gender);
  if (filter?.provider) params.set("provider", filter.provider);
  const query = params.toString();
  return query ? `?${query}` : "";
}
var VoicesNamespace = class {
  constructor(http) {
    this.http = http;
  }
  /** The enabled voices, ordered by name, optionally narrowed by gender and provider. */
  async list(filter) {
    return this.http.get(`/api/v1/voices${filterQuery(filter)}`);
  }
};
function hostProvenanceToWire(p) {
  return {
    source_id: p.sourceId,
    ...p.sourceType ? { source_type: p.sourceType } : {},
    ...p.derivedFrom ? { derived_from: p.derivedFrom } : {},
    ...p.metadata ? { metadata: p.metadata } : {}
  };
}
var AssertionsNamespace = class {
  constructor(http, tenantId) {
    this.http = http;
    this.tenantId = tenantId;
  }
  /** Create an assertion in the knowledge graph. */
  async create(input) {
    const tenantId = input.tenantId || this.tenantId;
    return this.http.post("/api/v1/assertions", {
      tenant_id: tenantId,
      subject: input.subject,
      predicate: input.predicate,
      value: input.value,
      confidence: input.confidence,
      ...input.sessionId ? { session_id: input.sessionId } : {},
      ...input.validFrom ? { valid_from: input.validFrom } : {},
      ...input.hostProvenance ? { host_provenance: hostProvenanceToWire(input.hostProvenance) } : {}
    });
  }
  /** Get an assertion by its content-addressable ID. */
  async get(assertionId, options) {
    const tenantId = options?.tenantId || this.tenantId;
    return this.http.get(
      `/api/v1/assertions/${enc8(tenantId)}/${enc8(assertionId)}`
    );
  }
  /** Query assertions by subject. */
  async query(subject2, options) {
    const tenantId = options?.tenantId || this.tenantId;
    return this.http.get(
      `/api/v1/assertions/query/${enc8(tenantId)}/${enc8(subject2)}`
    );
  }
  /** List all active assertions for the tenant. */
  async list(options) {
    const tenantId = options?.tenantId || this.tenantId;
    return this.http.get(
      `/api/v1/assertions/list/${enc8(tenantId)}`
    );
  }
  /** Supersede an existing assertion with updated values. */
  async supersede(input) {
    const tenantId = input.tenantId || this.tenantId;
    return this.http.post("/api/v1/assertions/supersede", {
      tenant_id: tenantId,
      original_assertion_id: input.originalAssertionId,
      subject: input.subject,
      predicate: input.predicate,
      value: input.value,
      confidence: input.confidence,
      ...input.sessionId ? { session_id: input.sessionId } : {},
      ...input.hostProvenance ? { host_provenance: hostProvenanceToWire(input.hostProvenance) } : {}
    });
  }
  /**
   * Retract an assertion by closing its temporal bounds. `reason` says why: only a mistake
   * (the default) tells the brain the belief was not worth keeping; `moved` (a merge or split
   * carried it to another subject), `resolved` (a context that served its purpose) and
   * `superseded` (a newer value replaced it) do not. Retiring one side of a conflict (a mistake or
   * a supersession) labels the conflict.
   */
  async retract(assertionId, options) {
    const tenantId = options?.tenantId || this.tenantId;
    const qs = options?.reason ? `?reason=${enc8(options.reason)}` : "";
    return this.http.post(
      `/api/v1/assertions/retract/${enc8(tenantId)}/${enc8(assertionId)}${qs}`,
      {}
    );
  }
};
var RelationshipsNamespace = class {
  constructor(http, tenantId) {
    this.http = http;
    this.tenantId = tenantId;
  }
  /** Create a relationship between two subjects. */
  async create(input) {
    const tenantId = input.tenantId || this.tenantId;
    return this.http.post("/api/v1/relationships", {
      tenant_id: tenantId,
      from_subject: input.fromSubject,
      to_subject: input.toSubject,
      relationship_type: input.relationshipType,
      confidence: input.confidence,
      weight: input.weight,
      properties: input.properties
    });
  }
  /**
   * Get relationships for a subject.
   *
   * The engine has accepted `direction`, `relationship_type` and
   * `min_confidence` all along; the SDK sent none of them, so every caller
   * fetched the subject's whole graph and filtered client-side -- which is both
   * slower and WRONG at any scale, because the engine's result is the one that
   * respects the principal's visibility.
   *
   * @example
   * ```typescript
   * const reports = await brain.relationships.query('person:ann', {
   *   direction: 'incoming', relationshipType: 'reports_to', minConfidence: 0.8,
   * })
   * ```
   */
  async query(subject2, options) {
    const tenantId = options?.tenantId || this.tenantId;
    const q = new URLSearchParams();
    if (options?.direction) q.set("direction", options.direction);
    if (options?.relationshipType) q.set("relationship_type", options.relationshipType);
    if (options?.minConfidence !== void 0) q.set("min_confidence", String(options.minConfidence));
    const qs = q.toString();
    return this.http.get(
      `/api/v1/relationships/${enc8(tenantId)}/${enc8(subject2)}${qs ? `?${qs}` : ""}`
    );
  }
  /** List all relationships for the tenant. */
  async list(options) {
    const tenantId = options?.tenantId || this.tenantId;
    return this.http.get(
      `/api/v1/relationships/list/${enc8(tenantId)}`
    );
  }
  /** Retract (hard-delete) a relationship by id. Returns the removed relationship. */
  async retract(relationshipId, options) {
    const tenantId = options?.tenantId || this.tenantId;
    return this.http.post(
      `/api/v1/relationships/retract/${enc8(tenantId)}/${enc8(relationshipId)}`,
      {}
    );
  }
};
var ProfilesNamespace = class {
  constructor(http, tenantId) {
    this.http = http;
    this.tenantId = tenantId;
  }
  path(agentId, tenantId, profileId) {
    const base = `/api/v1/agents/${enc8(tenantId)}/${enc8(agentId)}/profiles`;
    return profileId === void 0 ? base : `${base}/${enc8(profileId)}`;
  }
  /** Every profile of the agent; the active one has `isActive`. */
  async list(agentId, options) {
    return this.http.get(this.path(agentId, options?.tenantId || this.tenantId));
  }
  async get(agentId, profileId, options) {
    return this.http.get(this.path(agentId, options?.tenantId || this.tenantId, profileId));
  }
  async create(agentId, input, options) {
    return this.http.post(this.path(agentId, options?.tenantId || this.tenantId), {
      name: input.name,
      origin: input.origin,
      personality: input.personality,
      instructions: input.instructions ? toWire(input.instructions) : void 0,
      model: toWire(input.model),
      memory_policy: input.memoryPolicy ? toWire(input.memoryPolicy) : void 0,
      revision: input.revision
    });
  }
  async update(agentId, profileId, input, options) {
    return this.http.put(this.path(agentId, options?.tenantId || this.tenantId, profileId), {
      name: input.name,
      personality: input.personality,
      instructions: input.instructions ? toWire(input.instructions) : void 0,
      model: input.model ? toWire(input.model) : void 0,
      memory_policy: input.memoryPolicy ? toWire(input.memoryPolicy) : void 0,
      revision: input.revision
    });
  }
  /** Remove a profile the agent does not run; the active one is refused. */
  async delete(agentId, profileId, revision, options) {
    return this.http.delete(
      `${this.path(agentId, options?.tenantId || this.tenantId, profileId)}?revision=${revision}`
    );
  }
  /** Run this profile from now on, for every host connected to the agent. */
  async activate(agentId, profileId, revision, options) {
    return this.http.post(`${this.path(agentId, options?.tenantId || this.tenantId, profileId)}/activate`, { revision });
  }
};
var AgentsNamespace = class {
  constructor(http, tenantId) {
    this.http = http;
    this.tenantId = tenantId;
    this.profiles = new ProfilesNamespace(http, tenantId);
  }
  /** The agent's profiles: the versions of its configuration. */
  profiles;
  /** Create a new agent, running its first profile. */
  async create(input) {
    const tenantId = input.tenantId || this.tenantId;
    return this.http.post("/api/v1/agents", {
      tenant_id: tenantId,
      name: input.name,
      job_title: input.jobTitle,
      description: input.description,
      capabilities: input.capabilities,
      managed_by: input.managedBy,
      profile_name: input.profileName,
      origin: input.origin,
      personality: input.personality,
      instructions: input.instructions ? toWire(input.instructions) : void 0,
      model: toWire(input.model),
      memory_policy: input.memoryPolicy ? toWire(input.memoryPolicy) : void 0
    });
  }
  /** Get an agent by ID. */
  async get(agentId, options) {
    const tenantId = options?.tenantId || this.tenantId;
    return this.http.get(
      `/api/v1/agents/${enc8(tenantId)}/${enc8(agentId)}`
    );
  }
  /** Update what the agent is in every profile: name, job title, description, capabilities, whether it is active. */
  async update(agentId, input, options) {
    const tenantId = options?.tenantId || this.tenantId;
    return this.http.put(
      `/api/v1/agents/${enc8(tenantId)}/${enc8(agentId)}`,
      {
        name: input.name,
        job_title: input.jobTitle,
        description: input.description,
        capabilities: input.capabilities,
        is_active: input.isActive,
        managed_by: input.managedBy,
        revision: input.revision
      }
    );
  }
  /** Delete an agent. */
  async delete(agentId, options) {
    const tenantId = options?.tenantId || this.tenantId;
    await this.http.delete(`/api/v1/agents/${enc8(tenantId)}/${enc8(agentId)}`);
  }
  /** List all agents for the tenant. */
  async list(options) {
    const tenantId = options?.tenantId || this.tenantId;
    return this.http.get(
      `/api/v1/agents/list/${enc8(tenantId)}`
    );
  }
  /** Get composed system instructions for an agent. */
  async getInstructions(agentId, options) {
    const tenantId = options?.tenantId || this.tenantId;
    return this.http.get(
      `/api/v1/agents/${enc8(tenantId)}/${enc8(agentId)}/instructions`
    );
  }
};
var MemoryNamespace = class {
  constructor(http, tenantId) {
    this.http = http;
    this.tenantId = tenantId;
  }
  /**
   * Store a fact in the agent's memory.
   *
   * Routes through the Thalamus by default. The Thalamus will:
   * - Classify the signal (reject noise)
   * - Check for contradictions with existing assertions
   * - Detect duplicates and reinforce instead of creating new
   *
   * Pass `raw: true` to bypass Thalamus for system operations.
   */
  async store(input) {
    const tenantId = input.tenantId || this.tenantId;
    if (input.raw && input.intent !== void 0) {
      throw new SubCortexValidationError(
        "`intent` is applied by the Thalamus, which `raw: true` bypasses \u2014 remove one of them."
      );
    }
    if (input.raw) {
      return this.http.post("/api/v1/assertions", {
        tenant_id: tenantId,
        subject: input.subject,
        predicate: input.predicate,
        value: input.value,
        confidence: input.confidence
      });
    }
    const correlationId = `mem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    return this.http.post("/api/v1/intake/submit", {
      correlation_id: correlationId,
      agent_id: input.agentId,
      tenant_id: tenantId,
      candidates: [{
        subject: input.subject,
        predicate: input.predicate,
        value: input.value,
        source_confidence: input.confidence ?? 0.95,
        provenance: "agent",
        person_name: input.personName,
        intent: input.intent
      }],
      // The context envelope must go out in snake_case. `IntakeContext` on the
      // server declares `emotional_state` / `session_id`, has no
      // `rename_all = "camelCase"`, and does NOT deny unknown fields -- so
      // passing this object through verbatim did not fail, it silently dropped
      // `emotionalState` and `sessionId` and returned 202. Deep encoding then ran
      // without the two signals it exists to use, and nothing anywhere said so.
      context: toIntakeContextWire(input.context)
    });
  }
  /** Recall all memories for a subject. */
  async recall(subject2, options) {
    const tenantId = options?.tenantId || this.tenantId;
    return this.http.get(
      `/api/v1/assertions/query/${enc8(tenantId)}/${enc8(subject2)}`
    );
  }
  /** Forget a specific memory (retract the assertion). */
  async forget(assertionId, options) {
    const tenantId = options?.tenantId || this.tenantId;
    return this.http.post(
      `/api/v1/assertions/retract/${enc8(tenantId)}/${enc8(assertionId)}`,
      {}
    );
  }
};
var IntakeNamespace = class {
  constructor(http, tenantId) {
    this.http = http;
    this.tenantId = tenantId;
  }
  /** Submit candidate assertions for Thalamus processing. */
  async submit(input) {
    const tenantId = input.tenantId || this.tenantId;
    return this.http.post("/api/v1/intake/submit", {
      correlation_id: input.correlationId,
      agent_id: input.agentId,
      tenant_id: tenantId,
      candidates: input.candidates.map((c) => ({
        subject: c.subject,
        predicate: c.predicate,
        value: c.value,
        source_confidence: c.sourceConfidence,
        valid_from: c.validFrom,
        valid_until: c.validUntil,
        provenance: c.provenance,
        person_name: c.personName,
        intent: c.intent,
        ...c.hostProvenance ? { host_provenance: hostProvenanceToWire(c.hostProvenance) } : {}
      })),
      context: input.context ? {
        topic: input.context.topic,
        emotional_state: input.context.emotionalState,
        session_id: input.context.sessionId,
        excerpt: input.context.excerpt,
        host_scope: input.context.hostScope ? { tenant_id: input.context.hostScope.tenantId, instance: input.context.hostScope.instance, user_id: input.context.hostScope.userId } : void 0
      } : void 0
    });
  }
  /** Get pending intake results for an agent. */
  async pending(agentId, options) {
    let path = `/api/v1/intake/pending/${enc8(agentId)}`;
    const params = [];
    if (options?.status) params.push(`status=${options.status.join(",")}`);
    if (options?.limit) params.push(`limit=${options.limit}`);
    if (params.length) path += `?${params.join("&")}`;
    return this.http.get(path);
  }
  /**
   * Pending intake across the WHOLE tenant, not one agent.
   *
   * `pending(agentId)` answers "what is waiting for this agent". This answers
   * "what is waiting anywhere in the tenant", which is the question an operator
   * or a console asks -- and which previously could not be asked through the SDK
   * at all, despite the engine exposing it.
   */
  async pendingByTenant(options) {
    const tenantId = options?.tenantId || this.tenantId;
    const q = new URLSearchParams();
    if (options?.status) q.set("status", options.status.join(","));
    if (options?.limit) q.set("limit", String(options.limit));
    const qs = q.toString();
    return this.http.get(
      `/api/v1/intake/pending-by-tenant/${enc8(tenantId)}${qs ? `?${qs}` : ""}`
    );
  }
  /** Acknowledge an intake result (mark as consumed). */
  async acknowledge(itemId) {
    await this.http.post(`/api/v1/intake/acknowledge/${enc8(itemId)}`, {});
  }
  /**
   * Settle a pending conflict the way the person says: `new` retires the held value as superseded,
   * `old` retires the newcomer as a mistake, `both` retires nothing. The conflict is cleared and
   * every policy's verdict on it is labeled — as `observedBy`'s correction when a person is named.
   * A conflict already cleared, or another tenant's, is a 404.
   */
  async resolveConflict(input) {
    return this.http.post(
      `/api/v1/intake/conflicts/${enc8(input.conflictId)}/resolve`,
      { keep: input.keep, ...input.observedBy ? { observed_by: input.observedBy } : {} }
    );
  }
  /** Acknowledge all pending items for an agent. */
  async acknowledgeAll(agentId) {
    return this.http.post(
      `/api/v1/intake/acknowledge-all/${enc8(agentId)}`,
      {}
    );
  }
  /** Get intake processing stats for an agent. */
  async stats(agentId) {
    return this.http.get(`/api/v1/intake/stats/${enc8(agentId)}`);
  }
};
var ExperiencesNamespace = class {
  constructor(http, tenantId) {
    this.http = http;
    this.tenantId = tenantId;
  }
  /**
   * Consolidate a finished session into memory: the engine stores the episode under its consent,
   * Synthesis proposes durable facts, decisions and commitments from the whole transcript with the
   * ending known, every person is resolved through the identity store, and the candidates take the
   * same intake a live fact takes. In the session the agent reads; here the brain writes.
   *
   * A session opened through `sessions.open` consolidates once, through this or `sessions.close`;
   * a session never opened is replaced by each consolidation, as before.
   */
  async consolidate(input) {
    const tenantId = input.tenantId || this.tenantId;
    return this.http.post(
      `/api/v1/experiences/${enc8(tenantId)}/${enc8(input.sessionId)}/consolidate`,
      {
        agent_id: input.agentId,
        kind: input.kind,
        platform: input.platform,
        participants: input.participants.map((p) => ({ subject: p.subject, display_name: p.displayName, is_agent: p.isAgent ?? false })),
        consent: input.consent ? { recording: input.consent.recording, retention: input.consent.retention, granted_by: input.consent.grantedBy } : void 0,
        segments: (input.segments ?? []).map((s) => ({ seq: s.seq, at: s.at, speaker: s.speaker, text: s.text, is_agent: s.isAgent ?? false })),
        summary_hint: input.summaryHint,
        started_at: input.startedAt,
        ended_at: input.endedAt,
        host_scope: input.hostScope ? { tenant_id: input.hostScope.tenantId, instance: input.hostScope.instance, user_id: input.hostScope.userId } : void 0,
        ...input.extract !== void 0 ? { extract: input.extract } : {}
      }
    );
  }
  /**
   * Put back a fact Jev left out of a consolidation: filed under the session it came from, and
   * Jev's verdict on it labeled wrong as the person's correction. A second restore is a 409.
   */
  async restoreLeftOut(input) {
    const tenantId = input.tenantId || this.tenantId;
    return this.http.post(
      `/api/v1/experiences/${enc8(tenantId)}/sessions/${enc8(input.sessionId)}/left-out/${enc8(input.decisionId)}/restore`,
      {
        observed_by: input.observedBy,
        host_scope: input.hostScope ? { tenant_id: input.hostScope.tenantId, instance: input.hostScope.instance, user_id: input.hostScope.userId } : void 0
      }
    );
  }
  /**
   * The session record by the host's session id, with the derived experience when the belief log
   * holds one. Read under the checks a session write takes: a client scoped to another agent, or to
   * a user who does not see the session's person, is refused (403).
   */
  async session(sessionId, options) {
    const tenantId = options?.tenantId || this.tenantId;
    return this.http.get(
      `/api/v1/experiences/${enc8(tenantId)}/sessions/${enc8(sessionId)}`
    );
  }
  /**
   * Episodes newest first, past sessions included, filtered by subject and agent. A client acting
   * for a person (agent- or user-scoped) that names a subject gets only that person's sessions: one
   * opened for them or listing them as a participant. A user-scoped client naming none is held to
   * its own user. An unscoped client also gets sessions that wrote an assertion about the subject.
   * A listed record the client may not read (another person's session it attended, or another
   * agent's) comes without its body, live buffer, gist, mandate, summary and left-out facts.
   */
  async list(input) {
    const tenantId = input?.tenantId || this.tenantId;
    const params = new URLSearchParams();
    if (input?.subject) params.set("subject", input.subject);
    if (input?.agentId) params.set("agent_id", input.agentId);
    if (input?.limit) params.set("limit", String(input.limit));
    const qs = params.toString();
    return this.http.get(
      `/api/v1/experiences/${enc8(tenantId)}${qs ? `?${qs}` : ""}`
    );
  }
  /** Get a single experience by ID. */
  async get(experienceId, options) {
    const tenantId = options?.tenantId || this.tenantId;
    return this.http.get(
      `/api/v1/experiences/${enc8(tenantId)}/${enc8(experienceId)}`
    );
  }
};
var SessionsNamespace = class {
  constructor(http, tenantId) {
    this.http = http;
    this.tenantId = tenantId;
  }
  /**
   * Open a session. Opening the same id for the same agent and person again returns the open
   * record (`created: false`). Another agent, another person, another tenant, or a closed session
   * under the id is refused (409).
   */
  async open(input) {
    const tenantId = input.tenantId || this.tenantId;
    return this.http.post(`/api/v1/sessions/${enc8(tenantId)}`, {
      session_id: input.sessionId,
      agent_id: input.agentId,
      subject: input.subject,
      kind: input.kind,
      platform: input.platform,
      continues: input.continues,
      started_at: input.startedAt
    });
  }
  /** Report activity on an open session. A closed session is refused (409): open a new one that names it in `continues`. */
  async touch(sessionId, options) {
    const tenantId = options?.tenantId || this.tenantId;
    return this.http.post(
      `/api/v1/sessions/${enc8(tenantId)}/${enc8(sessionId)}/touch`,
      {}
    );
  }
  /**
   * Append turns to an open session's working memory, as they happen. The engine keeps the newest
   * 400 turns and 60,000 characters, deduplicated by `seq`, counts the append as activity, and
   * rewrites the session's gist off the request path once 8 turns or 2,000 characters have arrived
   * past what it has read. A closed session is refused (409); one the tenant does not hold is a 404.
   */
  async append(sessionId, input) {
    const tenantId = input.tenantId || this.tenantId;
    return this.http.post(
      `/api/v1/sessions/${enc8(tenantId)}/${enc8(sessionId)}/segments`,
      {
        segments: input.segments.map((s) => ({ seq: s.seq, at: s.at, speaker: s.speaker, text: s.text, is_agent: s.isAgent ?? false }))
      }
    );
  }
  /**
   * Close a session with the whole transcript and consolidate it once. A second close is refused
   * (409) unless `redo` is set. A session the idle sweep closed takes one close with its transcript.
   */
  async close(input) {
    const tenantId = input.tenantId || this.tenantId;
    return this.http.post(
      `/api/v1/sessions/${enc8(tenantId)}/${enc8(input.sessionId)}/close`,
      {
        agent_id: input.agentId,
        kind: input.kind,
        platform: input.platform,
        participants: (input.participants ?? []).map((p) => ({ subject: p.subject, display_name: p.displayName, is_agent: p.isAgent ?? false })),
        consent: input.consent ? { recording: input.consent.recording, retention: input.consent.retention, granted_by: input.consent.grantedBy } : void 0,
        segments: (input.segments ?? []).map((s) => ({ seq: s.seq, at: s.at, speaker: s.speaker, text: s.text, is_agent: s.isAgent ?? false })),
        summary_hint: input.summaryHint,
        started_at: input.startedAt,
        ended_at: input.endedAt,
        host_scope: input.hostScope ? { tenant_id: input.hostScope.tenantId, instance: input.hostScope.instance, user_id: input.hostScope.userId } : void 0,
        close_reason: input.closeReason,
        redo: input.redo,
        ...input.extract !== void 0 ? { extract: input.extract } : {}
      }
    );
  }
};
var RecallNamespace = class {
  constructor(http, tenantId) {
    this.http = http;
    this.tenantId = tenantId;
  }
  /** BM25 full-text search across assertions. */
  async search(input) {
    const tenantId = input.tenantId || this.tenantId;
    const params = new URLSearchParams({ q: input.query });
    if (input.limit) params.set("limit", String(input.limit));
    return this.http.get(
      `/api/v1/recall/${enc8(tenantId)}?${params.toString()}`
    );
  }
  /**
   * T3 — cue-driven associative retrieval: "the conversation touched X; what matters?"
   * Ranked + bounded + explained; people named in the cue expand via the relationship
   * graph (the associative jump lexical search can't make).
   */
  async resolve(input) {
    const tenantId = input.tenantId || this.tenantId;
    const params = new URLSearchParams({ cue: input.cue });
    if (input.subject) params.set("subject", input.subject);
    if (input.limit != null) params.set("limit", String(input.limit));
    if (input.maxPeople != null) params.set("max_people", String(input.maxPeople));
    return this.http.get(
      `/api/v1/recall/resolve/${enc8(tenantId)}?${params.toString()}`
    );
  }
  /**
   * The tiered session wake-up — cues, not content. Use this at session start
   * instead of `users.identify()`'s full context dump. Name the session (`sessionId`) to get its
   * lineage and mandate in `session`.
   */
  async prime(input) {
    const tenantId = input.tenantId || this.tenantId;
    const params = new URLSearchParams();
    if (input.windowHours != null) params.set("window", String(input.windowHours));
    if (input.maxPeople != null) params.set("max_people", String(input.maxPeople));
    if (input.maxContexts != null) params.set("max_contexts", String(input.maxContexts));
    if (input.sessionId) params.set("session", input.sessionId);
    if (input.maxWork != null) params.set("max_work", String(input.maxWork));
    const qs = params.toString();
    return this.http.get(
      `/api/v1/recall/prime/${enc8(tenantId)}/${enc8(input.subject)}${qs ? `?${qs}` : ""}`
    );
  }
};
var GraphNamespace = class {
  constructor(http, tenantId) {
    this.http = http;
    this.tenantId = tenantId;
  }
  /** Find paths between two subjects. */
  async findPaths(input) {
    const tenantId = input.tenantId || this.tenantId;
    return this.http.post(
      `/api/v1/graph/${enc8(tenantId)}/paths`,
      {
        from: input.from,
        to: input.to,
        max_depth: input.maxDepth,
        min_confidence: input.minConfidence,
        strategy: input.strategy
      }
    );
  }
  /** BFS traversal from a starting subject. */
  async traverse(input) {
    const tenantId = input.tenantId || this.tenantId;
    return this.http.post(
      `/api/v1/graph/${enc8(tenantId)}/traverse`,
      {
        start_subject: input.startSubject,
        max_depth: input.maxDepth,
        relationship_types: input.relationshipTypes,
        min_confidence: input.minConfidence,
        max_nodes: input.maxNodes
      }
    );
  }
};
var TemporalNamespace = class {
  constructor(http, tenantId) {
    this.http = http;
    this.tenantId = tenantId;
  }
  /** Get assertions valid at a specific point in time. */
  async at(subject2, point, options) {
    const tenantId = options?.tenantId || this.tenantId;
    const pointStr = point instanceof Date ? point.toISOString() : point;
    return this.http.get(
      `/api/v1/temporal/${enc8(tenantId)}/${enc8(subject2)}/at?point=${enc8(pointStr)}`
    );
  }
  /** Get assertions within a date range. */
  async range(subject2, start, end, options) {
    const tenantId = options?.tenantId || this.tenantId;
    const startStr = start instanceof Date ? start.toISOString() : start;
    const endStr = end instanceof Date ? end.toISOString() : end;
    return this.http.get(
      `/api/v1/temporal/${enc8(tenantId)}/${enc8(subject2)}/range?start=${enc8(startStr)}&end=${enc8(endStr)}`
    );
  }
};
var SearchNamespace = class {
  constructor(http, tenantId) {
    this.http = http;
    this.tenantId = tenantId;
  }
  /**
   * Semantic nearest-neighbour search over assertion embeddings.
   *
   * @example
   * ```typescript
   * // The engine embeds this with the same provider it used for the corpus.
   * const hits = await brain.search.semantic({ text: 'who runs hiring?', topK: 5 })
   * ```
   */
  async semantic(input) {
    const tenantId = input.tenantId || this.tenantId;
    const text2 = "text" in input ? input.text : void 0;
    const embedding = "embedding" in input ? input.embedding : void 0;
    if (text2 === void 0 === (embedding === void 0)) {
      throw new Error(
        "search.semantic: provide exactly one of `text` or `embedding`"
      );
    }
    if (text2 !== void 0 && text2.trim() === "") {
      throw new Error("search.semantic: `text` must not be empty");
    }
    return this.http.post(
      `/api/v1/search/${enc8(tenantId)}/semantic`,
      {
        // Only the provided one is sent: the engine matches on
        // (Some, None) / (None, Some) and rejects both-or-neither.
        ...text2 !== void 0 ? { text: text2 } : {},
        ...embedding !== void 0 ? { embedding } : {},
        top_k: input.topK
      }
    );
  }
};
var DEFAULT_RETRY = {
  maxRetries: 3,
  baseDelayMs: 500,
  maxDelayMs: 1e4
};
var EntitiesNamespace = class {
  constructor(http, tenantId) {
    this.http = http;
    this.tenantId = tenantId;
  }
  /** Create an entity with optional description and type. */
  async create(input) {
    const tenantId = input.tenantId || this.tenantId;
    const subject2 = `entity:${input.name.toLowerCase().replace(/\s+/g, "-")}`;
    const typeAssertion = await this.http.post(
      `/api/v1/assertions`,
      {
        tenant_id: tenantId,
        subject: subject2,
        predicate: "type",
        value: input.type || "model",
        confidence: 1
      }
    );
    if (input.description) {
      await this.http.post(
        `/api/v1/assertions`,
        {
          tenant_id: tenantId,
          subject: subject2,
          predicate: "description",
          value: input.description,
          confidence: 1
        }
      );
    }
    return typeAssertion;
  }
  /** Add a property to an entity. */
  async addProperty(input) {
    const tenantId = input.tenantId || this.tenantId;
    const entitySubject = `entity:${input.entityName.toLowerCase().replace(/\s+/g, "-")}`;
    const propertySubject = `property:${input.entityName.toLowerCase().replace(/\s+/g, "-")}.${input.name.toLowerCase().replace(/\s+/g, "-")}`;
    const assertion = await this.http.post(
      `/api/v1/assertions`,
      {
        tenant_id: tenantId,
        subject: propertySubject,
        predicate: "field_type",
        value: input.fieldType,
        confidence: 1
      }
    );
    const relationship = await this.http.post(
      `/api/v1/relationships`,
      {
        tenant_id: tenantId,
        from_subject: entitySubject,
        to_subject: propertySubject,
        relationship_type: "has_property",
        confidence: 1
      }
    );
    if (input.required) {
      await this.http.post(
        `/api/v1/assertions`,
        {
          tenant_id: tenantId,
          subject: propertySubject,
          predicate: "required",
          value: true,
          confidence: 1
        }
      );
    }
    return { assertion, relationship };
  }
  /** Describe an entity by reconstructing its properties and relationships from assertions. */
  async describe(entityName, options) {
    const tenantId = options?.tenantId || this.tenantId;
    const subject2 = `entity:${entityName.toLowerCase().replace(/\s+/g, "-")}`;
    const assertions = await this.http.get(
      `/api/v1/assertions/query/${enc8(tenantId)}/${enc8(subject2)}`
    );
    const relationships = await this.http.get(
      `/api/v1/relationships/${enc8(tenantId)}/${enc8(subject2)}`
    );
    const typeAssertion = assertions.find((a) => a.predicate === "type" && !a.isSuperseded);
    const descAssertion = assertions.find((a) => a.predicate === "description" && !a.isSuperseded);
    const propertyRels = relationships.filter((r) => r.relationshipType === "has_property");
    const properties = await Promise.all(
      propertyRels.map(async (rel) => {
        const propAssertions = await this.http.get(
          `/api/v1/assertions/query/${enc8(tenantId)}/${enc8(rel.toSubject)}`
        );
        const fieldType = propAssertions.find((a) => a.predicate === "field_type" && !a.isSuperseded);
        const required = propAssertions.find((a) => a.predicate === "required" && !a.isSuperseded);
        const name = rel.toSubject.replace(/^property:[^.]+\./, "");
        return {
          name,
          fieldType: fieldType ? String(fieldType.value) : null,
          required: required ? Boolean(required.value) : false
        };
      })
    );
    const otherRels = relationships.filter((r) => r.relationshipType !== "has_property").map((r) => ({
      type: r.relationshipType,
      target: r.toSubject,
      confidence: r.confidence
    }));
    return {
      subject: subject2,
      name: entityName,
      type: typeAssertion ? String(typeAssertion.value) : null,
      description: descAssertion ? String(descAssertion.value) : null,
      properties,
      relationships: otherRels
    };
  }
  /** List all entities for a tenant (subjects with entity: prefix that have a type predicate). */
  async list(options) {
    const tenantId = options?.tenantId || this.tenantId;
    const all = await this.http.get(
      `/api/v1/assertions/list/${enc8(tenantId)}`
    );
    return all.filter((a) => a.subject.startsWith("entity:") && a.predicate === "type" && !a.isSuperseded);
  }
};
function assertSubjectScope(scope) {
  const sep = scope.indexOf(":");
  if (sep <= 0 || sep === scope.length - 1) {
    throw new Error(
      `[SubCortex] userScope must be the user's subject string, e.g. "user:<id>" \u2014 got ${JSON.stringify(scope)}. The engine compares the scope to each subject as written; a bare id sees nothing.`
    );
  }
}
var SubCortexClient = class {
  /** Assertion operations (low-level knowledge primitives) */
  assertions;
  /** Relationship operations */
  relationships;
  /** Agent identity & configuration */
  agents;
  /** Agent memory (semantic wrapper over assertions) */
  memory;
  /** Thalamus cognitive intake pipeline */
  intake;
  /** User rapport building operations */
  users;
  /** Emotional signals — record, query, and resolve */
  signals;
  /** Graph queries — pathfinding and traversal */
  graph;
  /** Temporal queries — point-in-time snapshots and range queries */
  temporal;
  /** Semantic search over assertion embeddings */
  search;
  /** BM25 full-text recall search + the tiered prime wake-up */
  recall;
  /** Commitments — reminders & tasks as lifecycle objects (NOT assertions) */
  commitments;
  /** The decision corpus — typed judgments and their outcomes, the evidence policies are calibrated from */
  decisions;
  /** Identity — who someone IS: resolve a reference to one stable entity, register it, merge two */
  identity;
  /** Episodic memory — experiences grouped by session */
  experiences;
  /** The session lifecycle — open, touch and close a session; a close consolidates it once */
  sessions;
  /** Entity schema management — create, describe, and manage data models */
  entities;
  /** Code guardrails — typed rules stored as assertions with file-scope matching */
  rules;
  /**
   * The RECORD hemisphere, tenant-scoped through the engine.
   *
   * Distinct from the exported `StructuralClient`, which speaks straight to a
   * structural-server with a raw vault name and the shared secret. This one has
   * no vault parameter at all, so it cannot name another tenant's database.
   */
  structural;
  /** The voice catalog: the voices the platform offers, the same for every tenant. */
  voices;
  /**
   * The CONNECTIVE hemisphere, account side: mint a presence for a brain, see where a brain is
   * live, take a presence away.
   *
   * A body's own side is `ConnectiveBody`, which authenticates with a presence credential rather
   * than this client's API key — so a body can never reach these calls.
   */
  connective;
  http;
  constructor(options) {
    if (!options.apiKey && !options.token) {
      console.warn("[SubCortex] No apiKey or token provided \u2014 requests will be unauthenticated.");
    }
    if (options.userScope !== void 0) assertSubjectScope(options.userScope);
    this.http = new HttpTransport({
      baseUrl: options.endpoint,
      tenantId: options.tenantId,
      apiKey: options.apiKey,
      token: options.token,
      retry: { ...DEFAULT_RETRY, ...options.retry },
      timeoutMs: options.timeoutMs ?? 3e4,
      fetchImpl: options.fetch ?? globalThis.fetch,
      // Explicit headers win, so a caller already hand-rolling these keeps
      // working unchanged.
      headers: {
        ...options.userScope ? { "X-User-Scope": options.userScope } : {},
        ...options.agentScope ? { "X-Agent-Scope": options.agentScope } : {},
        ...options.headers ?? {}
      },
      signal: options.signal
    });
    this.assertions = new AssertionsNamespace(this.http, options.tenantId);
    this.relationships = new RelationshipsNamespace(this.http, options.tenantId);
    this.agents = new AgentsNamespace(this.http, options.tenantId);
    this.memory = new MemoryNamespace(this.http, options.tenantId);
    this.intake = new IntakeNamespace(this.http, options.tenantId);
    this.users = new UsersNamespace(this.http, options.tenantId);
    this.signals = new SignalsNamespace(this.http, options.tenantId);
    this.graph = new GraphNamespace(this.http, options.tenantId);
    this.temporal = new TemporalNamespace(this.http, options.tenantId);
    this.search = new SearchNamespace(this.http, options.tenantId);
    this.recall = new RecallNamespace(this.http, options.tenantId);
    this.commitments = new CommitmentsNamespace(this.http, options.tenantId);
    this.decisions = new DecisionsNamespace(this.http, options.tenantId);
    this.identity = new IdentityNamespace(this.http, options.tenantId);
    this.experiences = new ExperiencesNamespace(this.http, options.tenantId);
    this.sessions = new SessionsNamespace(this.http, options.tenantId);
    this.entities = new EntitiesNamespace(this.http, options.tenantId);
    this.rules = new RulesNamespace(this.http, options.tenantId);
    this.structural = new StructuralNamespace(this.http, options.tenantId);
    this.voices = new VoicesNamespace(this.http);
    this.connective = new ConnectiveNamespace(this.http, options.tenantId);
  }
  /**
   * Check SubCortex server health.
   *
   * The answer names the build behind the endpoint (`buildRev`) and what that build does
   * (`capabilities`), so a host that will only send certain data to a build with a certain
   * capability can ask instead of probing. Read a capability through `honorsExtractFalse` and
   * its kin: an absent capability means the build does not have it.
   */
  async health() {
    return this.http.get("/health");
  }
};
function enc8(s) {
  return encodeURIComponent(s);
}
function toIntakeContextWire(context) {
  if (!context) return void 0;
  const wire = {};
  if (context.topic !== void 0) wire.topic = context.topic;
  if (context.emotionalState !== void 0) wire.emotional_state = context.emotionalState;
  if (context.sessionId !== void 0) wire.session_id = context.sessionId;
  if (context.excerpt !== void 0) wire.excerpt = context.excerpt;
  return wire;
}

// src/body/credentials.ts
import { chmodSync, mkdirSync, readFileSync, writeFileSync, existsSync, unlinkSync } from "fs";
import { homedir } from "os";
import { dirname, join } from "path";
var FILE = join(homedir(), ".claude", "subcortex-body.json");
function readCredentials() {
  try {
    return JSON.parse(readFileSync(FILE, "utf-8"));
  } catch {
    return null;
  }
}
function writeCredentials(credentials) {
  mkdirSync(dirname(FILE), { recursive: true });
  writeFileSync(FILE, JSON.stringify(credentials, null, 2), { mode: 384 });
  chmodSync(FILE, 384);
}
function clearCredentials() {
  if (existsSync(FILE)) unlinkSync(FILE);
}
function accessTokenIsFresh(credentials) {
  return credentials.accessTokenExpiresAt - 60 > Math.floor(Date.now() / 1e3);
}
function rememberBrainCredential(brainRef, credential) {
  if (!brainRef) return;
  const credentials = readCredentials();
  if (!credentials) return;
  writeCredentials({
    ...credentials,
    brainCredentials: { ...credentials.brainCredentials ?? {}, [brainRef]: credential }
  });
}
function brainCredential(brainRef) {
  const credentials = readCredentials();
  if (!credentials) return null;
  const held = credentials.brainCredentials?.[brainRef];
  if (held) return held;
  return credentials.brainRef === brainRef ? credentials.presenceCredential ?? null : null;
}

// src/body/oauth.ts
import { createHash, randomBytes } from "crypto";
import { createServer } from "http";
import { spawn } from "child_process";
import { mkdirSync as mkdirSync2, readFileSync as readFileSync2, statSync, unlinkSync as unlinkSync2, writeFileSync as writeFileSync2 } from "fs";
import { homedir as homedir2 } from "os";
import { dirname as dirname2, join as join2 } from "path";
var DEFAULT_ENDPOINT = "https://api.subcortex.app";
var SCOPES = ["brains.read", "memory.read", "memory.write", "presence.hold"];
function base64url(buffer) {
  return buffer.toString("base64url");
}
async function discover(endpoint) {
  const response = await fetch(`${endpoint}/.well-known/oauth-authorization-server`);
  if (!response.ok) throw new Error(`Discovery failed: ${response.status}`);
  const metadata = await response.json();
  if (!metadata.code_challenge_methods_supported?.includes("S256")) {
    throw new Error("This server does not offer PKCE with S256; refusing to continue.");
  }
  return metadata;
}
async function register(metadata, redirectUri) {
  const response = await fetch(metadata.registration_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      redirect_uris: [redirectUri],
      client_name: "Claude Code",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: SCOPES.join(" ")
    })
  });
  if (!response.ok) throw new Error(`Registration failed: ${response.status} ${await response.text()}`);
  const client = await response.json();
  if (!client.client_id) throw new Error("Registration returned no client_id");
  return client.client_id;
}
function browserOpeners(platform, isWsl) {
  if (platform === "darwin") return [["open", []]];
  if (platform === "win32") return [["rundll32", ["url.dll,FileProtocolHandler"]]];
  if (isWsl) {
    return [
      ["wslview", []],
      ["rundll32.exe", ["url.dll,FileProtocolHandler"]],
      ["/mnt/c/Windows/System32/rundll32.exe", ["url.dll,FileProtocolHandler"]],
      ["xdg-open", []]
    ];
  }
  return [["xdg-open", []]];
}
function runningUnderWsl() {
  if (process.platform !== "linux") return false;
  if (process.env.WSL_DISTRO_NAME) return true;
  try {
    return /microsoft/i.test(readFileSync2("/proc/version", "utf-8"));
  } catch {
    return false;
  }
}
async function openBrowser(url) {
  if (process.env.SUBCORTEX_NO_BROWSER) return false;
  for (const [program, args] of browserOpeners(process.platform, runningUnderWsl())) {
    const started = await new Promise((resolve) => {
      try {
        const child = spawn(program, [...args, url], { detached: true, stdio: "ignore" });
        child.once("error", () => resolve(false));
        child.once("spawn", () => {
          child.unref();
          resolve(true);
        });
      } catch {
        resolve(false);
      }
    });
    if (started) return true;
  }
  return false;
}
async function connect(endpointOption) {
  const endpoint = (endpointOption ?? process.env.SUBCORTEX_ENDPOINT ?? DEFAULT_ENDPOINT).replace(/\/+$/, "");
  const metadata = await discover(endpoint);
  const verifier = base64url(randomBytes(32));
  const challenge = base64url(createHash("sha256").update(verifier).digest());
  const state = base64url(randomBytes(16));
  const path = `/callback/${base64url(randomBytes(9))}`;
  const { server, port, waitForCode } = await listen(path, state);
  const redirectUri = `http://127.0.0.1:${port}${path}`;
  try {
    const clientId = await register(metadata, redirectUri);
    const authorize = new URL(metadata.authorization_endpoint);
    authorize.searchParams.set("response_type", "code");
    authorize.searchParams.set("client_id", clientId);
    authorize.searchParams.set("state", state);
    authorize.searchParams.set("code_challenge", challenge);
    authorize.searchParams.set("code_challenge_method", "S256");
    authorize.searchParams.set("redirect_uri", redirectUri);
    authorize.searchParams.set("scope", SCOPES.join(" "));
    authorize.searchParams.set("resource", `${endpoint}/api/mcp`);
    const url = authorize.toString();
    const opened = await openBrowser(url);
    process.stderr.write(
      opened ? `
Opened your browser at SubCortex to sign in. If no browser window appeared, open this link:

${url}

` : `
Could not open a browser here. Open this link to sign in:

${url}

`
    );
    const code = await waitForCode;
    const tokens = await exchange(metadata, { clientId, code, verifier, redirectUri, endpoint });
    const credentials = {
      endpoint,
      clientId,
      redirectUri,
      accessToken: tokens.access_token,
      accessTokenExpiresAt: Math.floor(Date.now() / 1e3) + (tokens.expires_in ?? 3600),
      refreshToken: tokens.refresh_token,
      presenceCredential: tokens.subcortex?.presence?.credential,
      brainRef: tokens.subcortex?.brain?.ref,
      brainName: tokens.subcortex?.brain?.name,
      projectName: tokens.subcortex?.brain?.project
    };
    writeCredentials(credentials);
    return {
      credentials,
      presence: tokens.subcortex?.presence ? { streamUrl: tokens.subcortex.presence.stream_url, messagesUrl: tokens.subcortex.presence.messages_url } : null,
      presenceUnavailable: tokens.subcortex?.presence_unavailable ?? null
    };
  } finally {
    server.close();
  }
}
async function exchange(metadata, input) {
  const response = await fetch(metadata.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: input.code,
      client_id: input.clientId,
      code_verifier: input.verifier,
      redirect_uri: input.redirectUri,
      resource: `${input.endpoint}/api/mcp`
    })
  });
  if (!response.ok) throw new Error(`Token exchange failed: ${response.status} ${await response.text()}`);
  return await response.json();
}
var CONNECT_WAIT_MS = 10 * 60 * 1e3;
async function listen(path, state, waitMs = CONNECT_WAIT_MS) {
  let resolveCode;
  let rejectCode;
  const waitForCode = new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("The sign-in was not finished within 10 minutes. Run /subcortex:subcortex-connect again.")),
      waitMs
    );
    timer.unref();
    resolveCode = (code) => {
      clearTimeout(timer);
      resolve(code);
    };
    rejectCode = (error) => {
      clearTimeout(timer);
      reject(error);
    };
  });
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== path) {
      response.writeHead(404).end("Not found");
      return;
    }
    const error = url.searchParams.get("error");
    if (error) {
      response.writeHead(200, { "Content-Type": "text/plain" }).end(`Claude Code was not connected: ${error}. You can close this tab.`);
      rejectCode(new Error(`Authorization was refused: ${error}`));
      return;
    }
    if (url.searchParams.get("state") !== state) {
      response.writeHead(400).end("State did not match. You can close this tab.");
      rejectCode(new Error("The callback state did not match the request"));
      return;
    }
    const code = url.searchParams.get("code");
    if (!code) {
      response.writeHead(400).end("No code. You can close this tab.");
      rejectCode(new Error("The callback carried no code"));
      return;
    }
    response.writeHead(200, { "Content-Type": "text/plain" }).end("Claude Code is connected. You can close this tab.");
    resolveCode(code);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  return { server, port, waitForCode };
}
async function freshAccessToken() {
  const before = readCredentials();
  if (!before) throw new Error("This body is not connected. Run: subcortex connect");
  if (accessTokenIsFresh(before)) return before.accessToken;
  return await withRefreshLock(async () => {
    const credentials = readCredentials();
    if (!credentials) throw new Error("This body is not connected. Run: subcortex connect");
    if (accessTokenIsFresh(credentials)) return credentials.accessToken;
    return await refreshAccessToken(credentials);
  });
}
var REFRESH_LOCK = join2(homedir2(), ".claude", "subcortex-refresh.lock");
var REFRESH_LOCK_STALE_MS = 3e4;
var REFRESH_LOCK_WAIT_MS = 2e4;
async function withRefreshLock(fn, lockPath = REFRESH_LOCK) {
  const deadline = Date.now() + REFRESH_LOCK_WAIT_MS;
  for (; ; ) {
    try {
      mkdirSync2(dirname2(lockPath), { recursive: true });
      writeFileSync2(lockPath, String(process.pid), { flag: "wx", mode: 384 });
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      try {
        if (Date.now() - statSync(lockPath).mtimeMs > REFRESH_LOCK_STALE_MS) {
          unlinkSync2(lockPath);
          continue;
        }
      } catch {
      }
      if (Date.now() > deadline) throw new Error("Another process is refreshing this body's authorization; try again.");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  try {
    return await fn();
  } finally {
    try {
      unlinkSync2(lockPath);
    } catch {
    }
  }
}
async function refreshAccessToken(credentials) {
  const metadata = await discover(credentials.endpoint);
  const response = await fetch(metadata.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: credentials.refreshToken,
      client_id: credentials.clientId
    })
  });
  if (!response.ok) {
    throw new Error(
      `This body's authorization could not be refreshed (${response.status}). Run: subcortex connect`
    );
  }
  const tokens = await response.json();
  writeCredentials({
    ...credentials,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    accessTokenExpiresAt: Math.floor(Date.now() / 1e3) + (tokens.expires_in ?? 3600)
  });
  return tokens.access_token;
}
async function collectPresence(attachment) {
  const credentials = readCredentials();
  if (!credentials) throw new Error("This body is not connected. Run: subcortex connect");
  const token = await freshAccessToken();
  const response = await fetch(`${credentials.endpoint}/api/mcp/presence`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(attachment ?? {})
  });
  if (!response.ok) {
    throw new Error(`A presence could not be collected (${response.status}): ${await response.text()}`);
  }
  const answer = await response.json();
  const isDefault = !attachment?.brain || attachment.brain === readCredentials()?.brainRef;
  if (isDefault) {
    writeCredentials({ ...readCredentials(), presenceCredential: answer.presence.credential });
  }
  rememberBrainCredential(answer.brain?.ref ?? attachment?.brain ?? "", answer.presence.credential);
  return answer.presence.credential;
}

// src/body/brains.ts
async function listBrains(endpoint) {
  const token = await freshAccessToken();
  const response = await fetch(`${endpoint}/api/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "list_my_brains", arguments: {} }
    })
  });
  if (!response.ok) throw new Error(`Could not list brains (${response.status})`);
  const answer = await response.json();
  return answer.result?.structuredContent?.brains ?? [];
}
function agentIdOf(ref) {
  return ref.slice(ref.indexOf(":") + 1);
}
var BrainDirectory = class {
  constructor(fetchBrains) {
    this.fetchBrains = fetchBrains;
  }
  fetchBrains;
  byAgentId = /* @__PURE__ */ new Map();
  loaded = false;
  async lookup(agentId) {
    const held = this.byAgentId.get(agentId);
    if (held) return held;
    try {
      const brains = await this.fetchBrains();
      this.byAgentId = new Map(brains.map((brain) => [agentIdOf(brain.ref), brain]));
      this.loaded = true;
    } catch {
      if (!this.loaded) return null;
    }
    return this.byAgentId.get(agentId) ?? null;
  }
};

export {
  ConnectiveBody,
  SubCortexClient,
  readCredentials,
  clearCredentials,
  brainCredential,
  connect,
  freshAccessToken,
  collectPresence,
  listBrains,
  agentIdOf,
  BrainDirectory
};
//# sourceMappingURL=chunk-ZYL2EGLG.js.map