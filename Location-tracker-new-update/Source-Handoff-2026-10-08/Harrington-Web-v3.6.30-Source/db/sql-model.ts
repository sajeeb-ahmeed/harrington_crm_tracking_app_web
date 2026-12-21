/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars */
import { randomUUID } from "node:crypto";
import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { activeConnection, hasActiveTransaction, withTransaction, type SqlSession } from "@/db/mysql";
import { tableForModel } from "@/db/sql-tables";

type AnyRecord = Record<string, any>;
type SortSpec = Record<string, 1 | -1 | "asc" | "desc">;
type Projection = Record<string, 0 | 1> | string | undefined;
type ModelConfig<T extends AnyRecord> = {
  name: string;
  key: (record: Partial<T>) => string | undefined;
  unique?: Array<(record: Partial<T>) => string | null | undefined>;
  defaults?: () => Partial<T>;
  timestamps?: boolean;
};

type SqlRow = RowDataPacket & { data: string | AnyRecord; record_key: string };

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

function serialize(value: unknown): string {
  return JSON.stringify(value, (_key, item) => item instanceof Date ? item.toISOString() : item);
}
function revive(value: unknown): unknown {
  if (typeof value === "string" && DATE_PATTERN.test(value)) return new Date(value);
  if (Array.isArray(value)) return value.map(revive);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as AnyRecord).map(([key, item]) => [key, revive(item)]));
  }
  return value;
}
function parseData(row: SqlRow): AnyRecord {
  const raw = typeof row.data === "string" ? JSON.parse(row.data) : row.data;
  return revive(raw) as AnyRecord;
}
function pathGet(record: AnyRecord, path: string): any {
  const normalized = path === "_id" ? "id" : path;
  return normalized.split(".").reduce((current, key) => current == null ? undefined : current[key], record);
}
function pathSet(record: AnyRecord, path: string, value: any): void {
  const keys = path.split(".");
  let current = record;
  for (let index = 0; index < keys.length - 1; index += 1) {
    current[keys[index]] ??= {};
    current = current[keys[index]];
  }
  current[keys.at(-1)!] = value;
}
function pathDelete(record: AnyRecord, path: string): void {
  const keys = path.split(".");
  let current = record;
  for (let index = 0; index < keys.length - 1; index += 1) {
    current = current?.[keys[index]];
    if (!current) return;
  }
  delete current[keys.at(-1)!];
}
function comparable(value: any): any {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string" && DATE_PATTERN.test(value)) return Date.parse(value);
  return value;
}
function equals(current: any, expected: any): boolean {
  if (current instanceof Date || expected instanceof Date) return comparable(current) === comparable(expected);
  if (Array.isArray(current) && !Array.isArray(expected)) return current.some((item) => equals(item, expected));
  return current === expected;
}
function matchesCondition(current: any, condition: any): boolean {
  if (condition instanceof RegExp) return condition.test(String(current ?? ""));
  if (!condition || typeof condition !== "object" || Array.isArray(condition) || condition instanceof Date) return equals(current, condition);
  const operators = Object.keys(condition).filter((key) => key.startsWith("$"));
  if (!operators.length) return equals(current, condition);
  return operators.every((operator) => {
    const expected = condition[operator];
    switch (operator) {
      case "$in": return Array.isArray(expected) && expected.some((item) => Array.isArray(current) ? current.some((entry) => equals(entry, item)) : equals(current, item));
      case "$nin": return Array.isArray(expected) && !expected.some((item) => Array.isArray(current) ? current.some((entry) => equals(entry, item)) : equals(current, item));
      case "$ne": return !equals(current, expected);
      case "$gt": return comparable(current) > comparable(expected);
      case "$gte": return comparable(current) >= comparable(expected);
      case "$lt": return comparable(current) < comparable(expected);
      case "$lte": return comparable(current) <= comparable(expected);
      case "$exists": return Boolean(expected) ? current !== undefined : current === undefined;
      case "$regex": {
        const regex = expected instanceof RegExp ? expected : new RegExp(String(expected), String(condition.$options ?? ""));
        return regex.test(String(current ?? ""));
      }
      case "$options": return true;
      case "$all": return Array.isArray(current) && Array.isArray(expected) && expected.every((wanted) => current.some((entry) => equals(entry, wanted)));
      case "$size": return Array.isArray(current) && current.length === Number(expected);
      case "$elemMatch": return Array.isArray(current) && current.some((item) => matchesFilter(item, expected));
      case "$type": {
        if (expected === "string") return typeof current === "string";
        if (expected === "number") return typeof current === "number";
        if (expected === "array") return Array.isArray(current);
        if (expected === "date") return current instanceof Date;
        return current != null;
      }
      case "$not": return !matchesCondition(current, expected);
      default: throw new Error(`Unsupported SQL-model query operator: ${operator}`);
    }
  });
}
export function matchesFilter(record: AnyRecord, filter: AnyRecord = {}): boolean {
  return Object.entries(filter).every(([key, condition]) => {
    if (key === "$or") return Array.isArray(condition) && condition.some((entry) => matchesFilter(record, entry));
    if (key === "$and") return Array.isArray(condition) && condition.every((entry) => matchesFilter(record, entry));
    if (key === "$nor") return Array.isArray(condition) && !condition.some((entry) => matchesFilter(record, entry));
    if (key.startsWith("$")) throw new Error(`Unsupported SQL-model top-level query operator: ${key}`);
    return matchesCondition(pathGet(record, key), condition);
  });
}
function project<T extends AnyRecord>(record: T, projection: Projection): Partial<T> {
  if (!projection) return { ...record };
  if (typeof projection === "string") {
    const tokens = projection.split(/\s+/).filter(Boolean);
    const includes = tokens.filter((token) => !token.startsWith("+") && !token.startsWith("-")).map((token) => token.replace(/^\+/, ""));
    if (!includes.length) return { ...record };
    return Object.fromEntries(includes.map((key) => [key, pathGet(record, key)])) as Partial<T>;
  }
  const includeKeys = Object.entries(projection).filter(([, value]) => value === 1).map(([key]) => key);
  if (includeKeys.length) return Object.fromEntries(includeKeys.map((key) => [key, pathGet(record, key)])) as Partial<T>;
  const result = { ...record };
  for (const [key, value] of Object.entries(projection)) if (value === 0) pathDelete(result, key);
  return result;
}
function evaluateExpression(expression: any, record: AnyRecord): any {
  if (typeof expression === "string" && expression.startsWith("$")) return pathGet(record, expression.slice(1));
  if (!expression || typeof expression !== "object" || expression instanceof Date) return expression;
  if (Array.isArray(expression)) return expression.map((item) => evaluateExpression(item, record));
  if ("$ifNull" in expression) {
    const [candidate, fallback] = expression.$ifNull;
    const value = evaluateExpression(candidate, record);
    return value == null ? evaluateExpression(fallback, record) : value;
  }
  if ("$eq" in expression) { const [a, b] = expression.$eq; return equals(evaluateExpression(a, record), evaluateExpression(b, record)); }
  if ("$ne" in expression) { const [a, b] = expression.$ne; return !equals(evaluateExpression(a, record), evaluateExpression(b, record)); }
  if ("$or" in expression) return expression.$or.some((item: any) => Boolean(evaluateExpression(item, record)));
  if ("$and" in expression) return expression.$and.every((item: any) => Boolean(evaluateExpression(item, record)));
  if ("$cond" in expression) {
    const [condition, whenTrue, whenFalse] = expression.$cond;
    return evaluateExpression(condition, record) ? evaluateExpression(whenTrue, record) : evaluateExpression(whenFalse, record);
  }
  return Object.fromEntries(Object.entries(expression).map(([key, value]) => [key, evaluateExpression(value, record)]));
}
function applyUpdate<T extends AnyRecord>(source: T, update: any, inserting = false): T {
  const result = structuredClone(source) as T;
  if (Array.isArray(update)) {
    for (const stage of update) {
      if (stage.$set) for (const [key, value] of Object.entries(stage.$set)) pathSet(result, key, evaluateExpression(value, result));
      if (stage.$unset) for (const key of Object.keys(stage.$unset)) pathDelete(result, key);
    }
    return result;
  }
  const hasOperators = Object.keys(update ?? {}).some((key) => key.startsWith("$"));
  if (!hasOperators) return { ...result, ...update };
  if (update.$set) for (const [key, value] of Object.entries(update.$set)) pathSet(result, key, value);
  if (inserting && update.$setOnInsert) for (const [key, value] of Object.entries(update.$setOnInsert)) pathSet(result, key, value);
  if (update.$inc) for (const [key, value] of Object.entries(update.$inc)) pathSet(result, key, Number(pathGet(result, key) ?? 0) + Number(value));
  if (update.$unset) for (const key of Object.keys(update.$unset)) pathDelete(result, key);
  if (update.$addToSet) for (const [key, value] of Object.entries(update.$addToSet)) {
    const current = Array.isArray(pathGet(result, key)) ? [...pathGet(result, key)] : [];
    const entries = value && typeof value === "object" && "$each" in value ? (value as any).$each : [value];
    for (const entry of entries) if (!current.some((item) => equals(item, entry))) current.push(entry);
    pathSet(result, key, current);
  }
  if (update.$push) for (const [key, value] of Object.entries(update.$push)) {
    const current = Array.isArray(pathGet(result, key)) ? [...pathGet(result, key)] : [];
    const entries = value && typeof value === "object" && "$each" in value ? (value as any).$each : [value];
    current.push(...entries);
    pathSet(result, key, current);
  }
  if (update.$pull) for (const [key, value] of Object.entries(update.$pull)) {
    const current = Array.isArray(pathGet(result, key)) ? pathGet(result, key) : [];
    pathSet(result, key, current.filter((item: any) => !matchesCondition(item, value)));
  }
  return result;
}

export class SqlDocument<T extends AnyRecord> {
  private readonly model: SqlModel<T>;
  constructor(model: SqlModel<T>, record: T) { this.model = model; Object.assign(this, record); }
  toObject(): T { return Object.fromEntries(Object.entries(this).filter(([key]) => key !== "model")) as T; }
  async save(_options?: { session?: SqlSession }): Promise<this> {
    await this.model.replace(this.toObject());
    return this;
  }
}

type Hydrated<T extends AnyRecord> = T & SqlDocument<T>;

class SqlQuery<T extends AnyRecord, R, L> implements PromiseLike<R> {
  private sortSpec?: SortSpec;
  private skipCount = 0;
  private limitCount?: number;
  private projection?: Projection;
  private plain = false;
  constructor(private readonly executor: () => Promise<T[]>, private readonly single: boolean, private readonly model: SqlModel<T>) {}
  sort(spec: SortSpec): this { this.sortSpec = spec; return this; }
  skip(value: number): this { this.skipCount = Math.max(0, value); return this; }
  limit(value: number): this { this.limitCount = Math.max(0, value); return this; }
  select(value: Projection): this { this.projection = value; return this; }
  session(_session: SqlSession): this { return this; }
  lean<U = L>(): Promise<U> { this.plain = true; return this.execute() as unknown as Promise<U>; }
  async distinct(field: string): Promise<any[]> {
    const rows = await this.executor();
    return [...new Set(rows.flatMap((record) => { const value = pathGet(record, field); return Array.isArray(value) ? value : [value]; }).filter((value) => value !== undefined))];
  }
  private async execute(): Promise<R> {
    let records = await this.executor();
    if (this.sortSpec) {
      const entries = Object.entries(this.sortSpec);
      records.sort((a, b) => {
        for (const [key, direction] of entries) {
          const av = comparable(pathGet(a, key)); const bv = comparable(pathGet(b, key));
          if (av === bv) continue;
          const multiplier = direction === -1 || direction === "desc" ? -1 : 1;
          return av > bv ? multiplier : -multiplier;
        }
        return 0;
      });
    }
    records = records.slice(this.skipCount, this.limitCount == null ? undefined : this.skipCount + this.limitCount);
    const mapped = records.map((record) => project(record, this.projection) as T);
    if (this.single) {
      const first = mapped[0] ?? null;
      return (first == null || this.plain ? first : new SqlDocument(this.model, first) as Hydrated<T>) as unknown as R;
    }
    return (this.plain ? mapped : mapped.map((record) => new SqlDocument(this.model, record) as Hydrated<T>)) as unknown as R;
  }
  then<TResult1 = R, TResult2 = never>(onfulfilled?: ((value: R) => TResult1 | PromiseLike<TResult1>) | null, onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null): PromiseLike<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }
}

export class SqlModel<T extends AnyRecord> {
  readonly modelName: string;
  readonly tableName: string;
  readonly collection: any;
  constructor(private readonly config: ModelConfig<T>) {
    this.modelName = config.name;
    this.tableName = tableForModel(config.name);
    this.collection = {
      collectionName: this.tableName,
      indexes: async () => [{ name: "PRIMARY" }, { name: "uq_model_a" }, { name: "uq_model_b" }, { name: "uq_model_c" }],
      find: (filter: AnyRecord = {}, options: { projection?: Projection } = {}) => ({
        toArray: async () => (await this.find(filter, options.projection).lean<T[]>()).map((row) => ({ _id: this.key(row), ...row })),
      }),
      updateOne: (filter: AnyRecord, update: any, options?: any) => this.updateOne(filter._id ? { id: String(filter._id) } : filter, update, options),
    };
  }
  async init(): Promise<this> { return this; }
  async createIndexes(): Promise<void> { return undefined; }
  private key(record: Partial<T>): string { return this.config.key(record) ?? String((record as AnyRecord).id ?? (record as AnyRecord).key ?? randomUUID()); }
  private uniques(record: Partial<T>): Array<string | null> {
    return [0, 1, 2].map((index) => this.config.unique?.[index]?.(record) ?? null).map((value) => value == null || value === "" ? null : String(value).slice(0, 191));
  }
  private materialize(input: Partial<T>): T {
    const now = new Date();
    const result = { ...(this.config.defaults?.() ?? {}), ...input } as AnyRecord;
    if (!result.id && this.config.key(result as Partial<T>) === undefined && !("key" in result)) result.id = randomUUID();
    if (this.config.timestamps !== false) {
      result.createdAt ??= now;
      result.updatedAt = now;
    }
    return result as T;
  }
  private async rows(filter: AnyRecord = {}, forUpdate = false): Promise<T[]> {
    const { where, params } = this.whereFor(filter);
    const sql = `SELECT record_key, data FROM \`${this.tableName}\`${where.length ? ` WHERE ${where.join(" AND ")}` : ""}${forUpdate ? " FOR UPDATE" : ""}`;
    const [rows] = await activeConnection().execute<SqlRow[]>(sql, params);
    return rows.map((row: SqlRow) => parseData(row) as T).filter((record: T) => matchesFilter(record, filter));
  }

  /**
   * Exact paging in MySQL for the admin attendance list. Only used when MySQL
   * evaluates the whole filter (employee, status, date), so LIMIT/OFFSET and
   * COUNT match what the JavaScript filter would return. Returns null when the
   * filter needs JavaScript evaluation; callers then use the generic path.
   */
  private attendancePushable(filter: AnyRecord): boolean {
    if (this.modelName !== "AttendanceSession") return false;
    const isText = (value: unknown) => typeof value === "string" && value.length > 0;
    for (const [key, value] of Object.entries(filter)) {
      if (key === "employeeId") {
        if (isText(value)) continue;
        if (value && typeof value === "object" && Object.keys(value).length === 1 && Array.isArray((value as AnyRecord).$in) && (value as AnyRecord).$in.every(isText)) continue;
        return false;
      }
      if (key === "status") { if (isText(value)) continue; return false; }
      if (key === "date") {
        if (isText(value)) continue;
        if (value && typeof value === "object" && Object.keys(value).every((op) => (op === "$gte" || op === "$lte") && isText((value as AnyRecord)[op]))) continue;
        return false;
      }
      return false;
    }
    return true;
  }
  async countPushedAttendance(filter: AnyRecord): Promise<number | null> {
    if (!this.attendancePushable(filter)) return null;
    if (Array.isArray(filter.employeeId?.$in) && filter.employeeId.$in.length === 0) return 0;
    const { where, params } = this.whereFor(filter);
    const [rows] = await activeConnection().execute<SqlRow[]>(`SELECT COUNT(*) AS n FROM \`${this.tableName}\`${where.length ? ` WHERE ${where.join(" AND ")}` : ""}`, params);
    return Number((rows[0] as unknown as { n: number })?.n ?? 0);
  }
  async pagePushedAttendanceByCheckIn(filter: AnyRecord, skip: number, limit: number): Promise<T[] | null> {
    if (!this.attendancePushable(filter)) return null;
    if (Array.isArray(filter.employeeId?.$in) && filter.employeeId.$in.length === 0) return [];
    const { where, params } = this.whereFor(filter);
    const safeLimit = Math.max(0, Math.min(1000, Math.floor(limit)));
    const safeSkip = Math.max(0, Math.floor(skip));
    const [rows] = await activeConnection().execute<SqlRow[]>(
      `SELECT record_key, data FROM \`${this.tableName}\`${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY check_in_value DESC, record_key DESC LIMIT ${safeLimit} OFFSET ${safeSkip}`,
      params,
    );
    return rows.map((row: SqlRow) => parseData(row) as T).filter((record: T) => matchesFilter(record, filter));
  }

  private whereFor(filter: AnyRecord): { where: string[]; params: any[] } {
    const where: string[] = [];
    const params: any[] = [];

    const addScalar = (column: string, condition: any) => {
      if (condition == null || typeof condition !== "object" || condition instanceof Date) {
        where.push(`${column} = ?`);
        params.push(condition instanceof Date ? condition.toISOString() : condition);
        return;
      }
      if (Array.isArray(condition.$in) && condition.$in.length) {
        where.push(`${column} IN (${condition.$in.map(() => "?").join(",")})`);
        params.push(...condition.$in.map((value: any) => value instanceof Date ? value.toISOString() : value));
      }
      if (condition.$gte != null) { where.push(`${column} >= ?`); params.push(condition.$gte instanceof Date ? condition.$gte.toISOString() : condition.$gte); }
      if (condition.$gt != null) { where.push(`${column} > ?`); params.push(condition.$gt instanceof Date ? condition.$gt.toISOString() : condition.$gt); }
      if (condition.$lte != null) { where.push(`${column} <= ?`); params.push(condition.$lte instanceof Date ? condition.$lte.toISOString() : condition.$lte); }
      if (condition.$lt != null) { where.push(`${column} < ?`); params.push(condition.$lt instanceof Date ? condition.$lt.toISOString() : condition.$lt); }
    };

    const idCondition = filter.id ?? filter._id;
    if (typeof idCondition === "string" && idCondition) {
      where.push("record_key = ?");
      params.push(idCondition.slice(0, 191));
    } else {
      // Every model has up to three deterministic unique slots. If the supplied
      // filter contains enough plain fields to derive one, use the corresponding
      // indexed slot to avoid loading the whole JSON table. The complete filter is
      // still evaluated in JavaScript after the SQL read, preserving compatibility.
      for (let index = 0; index < 3; index += 1) {
        let uniqueValue: string | null | undefined;
        try { uniqueValue = this.config.unique?.[index]?.(filter as Partial<T>); } catch { uniqueValue = null; }
        if (uniqueValue != null && uniqueValue !== "" && !String(uniqueValue).includes("[object Object]")) {
          where.push(`unique_${String.fromCharCode(97 + index)} = ?`);
          params.push(String(uniqueValue).slice(0, 191));
          break;
        }
      }
    }

    // High-volume JSON models expose indexed generated columns. Push common filters
    // into MySQL before compatibility filtering/sorting happens in Node.
    if (this.modelName === "LocationLog") {
      if (filter.employeeId !== undefined) addScalar("employee_id", filter.employeeId);
      if (filter.capturedAt !== undefined) addScalar("captured_at", filter.capturedAt);
      if (filter.visitId !== undefined) addScalar("visit_id", filter.visitId);
      if (filter.trackingSessionId !== undefined) addScalar("tracking_session_id", filter.trackingSessionId);
      if (filter.source !== undefined) addScalar("source_value", filter.source);
    }
    if (this.modelName === "AttendanceSession" || this.modelName === "TrackingSession") {
      if (filter.employeeId !== undefined) addScalar("employee_id", filter.employeeId);
      if (typeof filter.status === "string" || Array.isArray(filter.status?.$in)) addScalar("status_value", filter.status);
      if (this.modelName === "AttendanceSession" && filter.date !== undefined) addScalar("date_value", filter.date);
    }
    if (this.modelName === "ActivityLog") {
      if (filter.actorUserId !== undefined) addScalar("actor_user_id", filter.actorUserId);
      if (filter.action !== undefined) addScalar("action_value", filter.action);
      if (filter.entityType !== undefined) addScalar("entity_type_value", filter.entityType);
      if (filter.entityId !== undefined) addScalar("entity_id_value", filter.entityId);
      if (filter.createdAt !== undefined) addScalar("event_created_at", filter.createdAt);
    }
    // Every alert first looks for an earlier one about the same event. Without
    // this the whole table travels to Node each time, and it only ever grows.
    if (this.modelName === "Notification") {
      for (const field of ["userId", "entityId"] as const) {
        const value = filter[field];
        if (typeof value === "string" && value) { where.push(`JSON_UNQUOTE(JSON_EXTRACT(data, '$.${field}')) = ?`); params.push(value); }
      }
    }
    if (this.modelName === "PerformanceEvent") {
      if (filter.employeeId !== undefined) addScalar("employee_id", filter.employeeId);
      if (filter.kind !== undefined) addScalar("kind_value", filter.kind);
      if (filter.occurredAt !== undefined) addScalar("occurred_at_value", filter.occurredAt);
    }

    return { where, params };
  }
  find(filter: AnyRecord = {}, projection?: Projection): SqlQuery<T, Hydrated<T>[], T[]> {
    const query = new SqlQuery<T, Hydrated<T>[], T[]>(async () => this.rows(filter), false, this);
    if (projection) query.select(projection);
    return query;
  }
  findOne(filter: AnyRecord = {}, projection?: Projection): SqlQuery<T, Hydrated<T> | null, T | null> {
    const query = new SqlQuery<T, Hydrated<T> | null, T | null>(async () => this.rows(filter), true, this);
    if (projection) query.select(projection);
    return query;
  }
  findById(id: string): SqlQuery<T, Hydrated<T> | null, T | null> { return this.findOne({ id }); }
  async create(input: Partial<T> | Partial<T>[], _options?: any): Promise<any> {
    if (Array.isArray(input)) return Promise.all(input.map((record) => this.create(record)));
    const record = this.materialize(input);
    await this.replace(record, true);
    return new SqlDocument(this, record);
  }
  async insertMany(records: Partial<T>[], _options?: Record<string, unknown>): Promise<any[]> { return Promise.all(records.map((record) => this.create(record))); }
  async replace(record: T, insertOnly = false): Promise<void> {
    const key = this.key(record);
    const [a, b, c] = this.uniques(record);
    const sql = insertOnly
      ? `INSERT INTO \`${this.tableName}\` (record_key, unique_a, unique_b, unique_c, data) VALUES (?, ?, ?, ?, ?)`
      : `INSERT INTO \`${this.tableName}\` (record_key, unique_a, unique_b, unique_c, data) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE unique_a=VALUES(unique_a), unique_b=VALUES(unique_b), unique_c=VALUES(unique_c), data=VALUES(data), updated_at=CURRENT_TIMESTAMP(3)`;
    // Keep values parameterized, but avoid mysql2's server-side prepared
    // statement cache for JSON document writes. Some Hostinger MariaDB/MySQL
    // combinations reject a cached INSERT when these unique slots alternate
    // between NULL and strings (attendance -> tracking -> location writes),
    // surfacing only as "Incorrect arguments to mysqld_stmt_execute".
    // `query` performs the same placeholder escaping without that cache.
    await activeConnection().query(sql, [key.slice(0, 191), a, b, c, serialize(record)]);
  }
  async countDocuments(filter: AnyRecord = {}): Promise<number> { return (await this.rows(filter)).length; }
  async exists(filter: AnyRecord = {}): Promise<{ _id: string } | null> {
    const record = (await this.rows(filter))[0];
    return record ? { _id: this.key(record) } : null;
  }
  async distinct(field: string, filter: AnyRecord = {}): Promise<any[]> {
    return [...new Set((await this.rows(filter)).flatMap((record) => {
      const value = pathGet(record, field); return Array.isArray(value) ? value : [value];
    }).filter((value) => value !== undefined))];
  }
  async updateOne(filter: AnyRecord, update: any, options: Record<string, any> = {}): Promise<{ matchedCount: number; modifiedCount: number; upsertedCount: number }> {
    if (!hasActiveTransaction()) return withTransaction(() => this.updateOne(filter, update, options));
    const found = (await this.rows(filter, true))[0];
    if (found) {
      const next = applyUpdate(found, update, false);
      if (this.config.timestamps !== false) (next as AnyRecord).updatedAt = new Date();
      await this.replace(next);
      return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
    }
    if (!options.upsert) return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
    const base = Object.fromEntries(Object.entries(filter).filter(([key, value]) => !key.startsWith("$") && (value == null || typeof value !== "object" || value instanceof Date))) as Partial<T>;
    const inserted = this.materialize(applyUpdate(base as T, update, true));
    await this.replace(inserted, true);
    return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
  }
  async updateMany(filter: AnyRecord, update: any, _options: Record<string, any> = {}): Promise<{ matchedCount: number; modifiedCount: number }> {
    if (!hasActiveTransaction()) return withTransaction(() => this.updateMany(filter, update, _options));
    const rows = await this.rows(filter, true);
    for (const row of rows) {
      const next = applyUpdate(row, update, false);
      if (this.config.timestamps !== false) (next as AnyRecord).updatedAt = new Date();
      await this.replace(next);
    }
    return { matchedCount: rows.length, modifiedCount: rows.length };
  }
  async findOneAndUpdate(filter: AnyRecord, update: any, options: Record<string, any> = {}): Promise<any> {
    if (!hasActiveTransaction()) return withTransaction(() => this.findOneAndUpdate(filter, update, options));
    const before = (await this.rows(filter, true))[0] ?? null;
    if (!before) {
      if (!options.upsert) return null;
      const base = Object.fromEntries(Object.entries(filter).filter(([key, value]) => !key.startsWith("$") && (value == null || typeof value !== "object" || value instanceof Date))) as Partial<T>;
      const inserted = this.materialize(applyUpdate(base as T, update, true));
      await this.replace(inserted, true);
      return (options.new || options.returnDocument === "after") ? new SqlDocument(this, inserted) : null;
    }
    const next = applyUpdate(before, update, false);
    if (this.config.timestamps !== false) (next as AnyRecord).updatedAt = new Date();
    await this.replace(next);
    return (options.new || options.returnDocument === "after") ? new SqlDocument(this, next) : new SqlDocument(this, before);
  }
  async deleteOne(filter: AnyRecord, _options?: Record<string, unknown>): Promise<{ deletedCount: number }> {
    if (!hasActiveTransaction()) return withTransaction(() => this.deleteOne(filter, _options));
    const record = (await this.rows(filter, true))[0];
    if (!record) return { deletedCount: 0 };
    const [result] = await activeConnection().execute<ResultSetHeader>(`DELETE FROM \`${this.tableName}\` WHERE record_key = ?`, [this.key(record)]);
    return { deletedCount: result.affectedRows };
  }
  async deleteMany(filter: AnyRecord): Promise<{ deletedCount: number }> {
    if (!hasActiveTransaction()) return withTransaction(() => this.deleteMany(filter));
    const records = await this.rows(filter, true);
    for (const record of records) {
      await activeConnection().execute(`DELETE FROM \`${this.tableName}\` WHERE record_key = ?`, [this.key(record)]);
    }
    return { deletedCount: records.length };
  }
  async bulkWrite(operations: any[], _options?: Record<string, unknown>): Promise<{ modifiedCount: number; upsertedCount: number }> {
    let modifiedCount = 0; let upsertedCount = 0;
    for (const operation of operations) {
      if (operation.updateOne) {
        const result = await this.updateOne(operation.updateOne.filter, operation.updateOne.update, { upsert: operation.updateOne.upsert });
        modifiedCount += result.modifiedCount; upsertedCount += result.upsertedCount;
      } else if (operation.insertOne) { await this.create(operation.insertOne.document); upsertedCount += 1; }
      else if (operation.deleteOne) { modifiedCount += (await this.deleteOne(operation.deleteOne.filter)).deletedCount; }
    }
    return { modifiedCount, upsertedCount };
  }
  async aggregate<U = AnyRecord>(pipeline: any[]): Promise<U[]> {
    const firstMatch = pipeline[0]?.$match ?? {};
    let records: any[] = await this.rows(firstMatch);
    for (let stageIndex = 0; stageIndex < pipeline.length; stageIndex += 1) {
      const stage = pipeline[stageIndex];
      if (stage.$match) { if (stageIndex !== 0) records = records.filter((record) => matchesFilter(record, stage.$match)); }
      else if (stage.$group) {
        const idExpression = stage.$group._id;
        const groups = new Map<any, any>();
        for (const record of records) {
          const id = typeof idExpression === "string" && idExpression.startsWith("$")
            ? pathGet(record, idExpression.slice(1))
            : evaluateExpression(idExpression, record);
          const groupKey = typeof id === "object" ? JSON.stringify(id) : String(id);
          const entry = groups.get(groupKey) ?? { _id: id };
          for (const [key, expression] of Object.entries(stage.$group)) {
            if (key === "_id") continue;
            const accumulator = expression as AnyRecord;
            if (accumulator.$sum != null) {
              entry[key] = Number(entry[key] ?? 0) + Number(accumulator.$sum === 1 ? 1 : evaluateExpression(accumulator.$sum, record));
            } else if (accumulator.$max != null) {
              const candidate = evaluateExpression(accumulator.$max, record);
              if (entry[key] == null || (candidate != null && comparable(candidate) > comparable(entry[key]))) entry[key] = candidate;
            } else if (accumulator.$first != null && !(key in entry)) {
              entry[key] = accumulator.$first === "$$ROOT" ? record : evaluateExpression(accumulator.$first, record);
            }
          }
          groups.set(groupKey, entry);
        }
        records = [...groups.values()];
      } else if (stage.$count) records = [{ [stage.$count]: records.length }];
      else if (stage.$sort) records.sort((a, b) => Object.entries(stage.$sort).reduce((result, [key, direction]) => result || ((comparable(pathGet(a, key)) > comparable(pathGet(b, key)) ? 1 : -1) * Number(direction)), 0));
      else if (stage.$limit) records = records.slice(0, stage.$limit);
    }
    return records as U[];
  }
}

export function sqlModel<T extends AnyRecord>(config: ModelConfig<T>): SqlModel<T> { return new SqlModel<T>(config); }
