// In-memory stand-in for the Supabase JS client, covering only the query-builder
// surface DBService uses. It mimics the PostgREST behaviours that matter here:
//   - every response is capped at `maxRows` (1000 by default) WITHOUT an error,
//     with or without .range(): exactly the silent truncation paging must handle
//   - .single() errors on 0 rows, .maybeSingle() returns null
//   - `users(*)` on group_members embeds the referenced user row
// Every executed query is recorded in `fake.calls` for round-trip and
// cross-group assertions; `fake.failWhen(fn)` injects errors.

const clone = (v) => (v === null || typeof v !== 'object' ? v : JSON.parse(JSON.stringify(v)));

export const fake = {
  tables: {},
  calls: [],
  maxRows: 1000,
  latencyMs: 0,
  failures: [],

  reset(tables = {}) {
    this.tables = {
      users: [],
      groups: [],
      group_members: [],
      spaces: [],
      space_members: [],
      profiles: [],
      expenses: [],
      expense_splits: [],
      settlements: [],
      savings: [],
      budgets: [],
      categories: [],
      ...clone(tables),
    };
    this.calls = [];
    this.maxRows = 1000;
    this.latencyMs = 0;
    this.failures = [];
    this.delayBefore = null;
    this.delayAfter = null;
    this.session = null;
    this.generation = 0;
    this.authenticatedReads = false;
    this.tokens = new Map();
    this.inFlight = 0;
    this.maxInFlight = 0;
  },

  signInAs(id) {
    this.authenticatedReads = true;
    this.generation++;
    this.session = id ? { user: { id }, access_token: `test-token:${this.generation}` } : null;
    if (id) this.tokens.set(`Bearer ${this.session.access_token}`, id);
  },

  readGeneration(id) {
    return this.session?.user.id === id ? this.generation : null;
  },

  /** Inject an error for every executed query matching `predicate(call)`. */
  failWhen(predicate) {
    this.failures.push(predicate);
  },

  callsTo(table, op = 'select') {
    return this.calls.filter((c) => c.table === table && c.op === op);
  },
};
fake.reset();

function matches(row, filters) {
  for (const f of filters) {
    const v = row[f.col];
    if (f.op === 'eq' && v !== f.val) return false;
    if (f.op === 'neq' && v === f.val) return false;
    if (f.op === 'in' && !f.val.includes(v)) return false;
    if (f.op === 'gte' && !(v >= f.val)) return false;
    if (f.op === 'lte' && !(v <= f.val)) return false;
    if (f.op === 'lt' && !(v < f.val)) return false;
    if (f.op === 'is' && v !== f.val) return false;
    if (f.op === 'ilike' && !(typeof v === 'string' && v.toLowerCase().includes(f.val.slice(1, -1).toLowerCase()))) return false;
    if (f.op === 'or' && !f.val.some((condition) => matches(row, [condition]))) return false;
  }
  return true;
}

function compare(a, b, orders) {
  for (const { col, ascending } of orders) {
    if (a[col] === b[col]) continue;
    if (a[col] === null || a[col] === undefined) return 1; // PostgREST default: nulls last asc
    if (b[col] === null || b[col] === undefined) return -1;
    const r = a[col] < b[col] ? -1 : 1;
    return ascending ? r : -r;
  }
  return 0;
}

function project(table, row, columns) {
  const cols = columns.split(',').map((c) => c.trim()).filter(Boolean);
  const out = {};
  for (const col of cols) {
    if (col === '*') {
      Object.assign(out, clone(row));
    } else if (col === 'users(*)' && table === 'group_members') {
      const user = fake.tables.users.find((u) => u.id === row.user_id);
      out.users = user ? clone(user) : null;
    } else {
      out[col] = clone(row[col]);
    }
  }
  return out;
}

class Query {
  constructor(table) {
    this.table = table;
    this.op = 'select';
    this.columns = '*';
    this.returning = false;
    this.filters = [];
    this.orders = [];
    this.rangeFrom = null;
    this.rangeTo = null;
    this.limitN = null;
    this.mode = 'many';
    this.payload = null;
    this.authorization = null;
  }

  select(columns = '*') {
    if (this.op === 'select') this.columns = columns;
    else this.returning = true;
    return this;
  }
  insert(rows) { this.op = 'insert'; this.payload = Array.isArray(rows) ? rows : [rows]; return this; }
  upsert(rows) { this.op = 'upsert'; this.payload = Array.isArray(rows) ? rows : [rows]; return this; }
  update(patch) { this.op = 'update'; this.payload = patch; return this; }
  delete() { this.op = 'delete'; return this; }
  eq(col, val) { this.filters.push({ op: 'eq', col, val }); return this; }
  neq(col, val) { this.filters.push({ op: 'neq', col, val }); return this; }
  in(col, val) { this.filters.push({ op: 'in', col, val: [...val] }); return this; }
  gte(col, val) { this.filters.push({ op: 'gte', col, val }); return this; }
  lte(col, val) { this.filters.push({ op: 'lte', col, val }); return this; }
  lt(col, val) { this.filters.push({ op: 'lt', col, val }); return this; }
  is(col, val) { this.filters.push({ op: 'is', col, val }); return this; }
  ilike(col, val) { this.filters.push({ op: 'ilike', col, val }); return this; }
  or(expression) {
    const conditions = expression.split(',').map((clause) => {
      const [col, op, val] = clause.split('.');
      return { col, op, val };
    });
    this.filters.push({ op: 'or', val: conditions });
    return this;
  }
  setHeader(name, value) { if (name.toLowerCase() === 'authorization') this.authorization = value; return this; }
  order(col, opts = {}) { this.orders.push({ col, ascending: opts.ascending !== false }); return this; }
  range(from, to) { this.rangeFrom = from; this.rangeTo = to; return this; }
  limit(n) { this.limitN = n; return this; }
  single() { this.mode = 'single'; return this; }
  maybeSingle() { this.mode = 'maybeSingle'; return this; }

  then(resolve, reject) {
    return this._execute().then(resolve, reject);
  }

  async _execute() {
    const call = {
      table: this.table,
      op: this.op,
      columns: this.columns,
      filters: this.filters.map((f) => ({ ...f })),
      orders: this.orders.map((o) => ({ ...o })),
      range: this.rangeFrom === null ? null : [this.rangeFrom, this.rangeTo],
    };
    fake.calls.push(call);
    if (fake.authenticatedReads) call.account = fake.tokens.get(this.authorization);
    const sleep = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : null);
    fake.inFlight++;
    fake.maxInFlight = Math.max(fake.maxInFlight, fake.inFlight);
    try {
      // Delay before the query reaches the database to order a write after a read.
      await sleep(fake.delayBefore ? fake.delayBefore(call) : 0);
      const result = this._compute(call);
      await sleep(fake.latencyMs + (fake.delayAfter ? fake.delayAfter(call) : 0));
      return result;
    } finally {
      fake.inFlight--;
    }
  }

  _compute(call) {
    if (fake.failures.some((fn) => fn(call))) {
      return { data: null, error: { message: `injected failure on ${this.table}`, code: 'TEST' } };
    }

    if (fake.authenticatedReads && (!call.account || this.op !== 'select')) {
      return { data: null, error: { code: '42501' }, status: 403 };
    }

    const rows = fake.tables[this.table];
    if (!rows) return { data: null, error: { message: `unknown table ${this.table}` } };

    if (this.op === 'insert' || this.op === 'upsert') {
      const inserted = [];
      for (const r of this.payload) {
        const idx = this.op === 'upsert' ? rows.findIndex((x) => x.id === r.id) : -1;
        if (idx >= 0) rows[idx] = { ...rows[idx], ...clone(r) };
        else rows.push(clone(r));
        inserted.push(clone(r));
      }
      return this._shape(this.returning ? inserted : null);
    }

    if (this.op === 'update') {
      const changed = [];
      for (const r of rows) {
        if (matches(r, this.filters)) {
          Object.assign(r, clone(this.payload));
          changed.push(clone(r));
        }
      }
      return this._shape(this.returning ? changed : null);
    }

    if (this.op === 'delete') {
      fake.tables[this.table] = rows.filter((r) => !matches(r, this.filters));
      return { data: null, error: null };
    }

    // select
    let result = rows.filter((r) => matches(r, this.filters));
    if (fake.authenticatedReads) {
      const account = call.account;
      const active = new Set(fake.tables.space_members.filter((row) => row.user_id === account && row.status === 'active').map((row) => row.space_id));
      switch (this.table) {
        case 'spaces': result = result.filter((row) => active.has(row.id)); break;
        case 'space_members':
        case 'expenses':
        case 'expense_splits':
        case 'settlements': result = result.filter((row) => active.has(row.space_id)); break;
        case 'categories': result = result.filter((row) => row.space_id === null || active.has(row.space_id)); break;
        case 'savings':
        case 'budgets': result = result.filter((row) => row.user_id === account); break;
        case 'profiles': {
          if (!this.columns.split(',').every((field) => ['id', 'display_name', 'avatar', 'deleted_at'].includes(field.trim()))) {
            return { data: null, error: { code: '42501' }, status: 403 };
          }
          const visible = new Set(fake.tables.space_members.filter((row) => active.has(row.space_id)).map((row) => row.user_id));
          result = result.filter((row) => account === row.id || visible.has(row.id));
          break;
        }
        default: return { data: null, error: { code: '42501' }, status: 403 };
      }
    }
    if (this.orders.length > 0) result = [...result].sort((a, b) => compare(a, b, this.orders));
    if (this.rangeFrom !== null) result = result.slice(this.rangeFrom, this.rangeTo + 1);
    if (this.limitN !== null) result = result.slice(0, this.limitN);
    result = result.slice(0, fake.maxRows); // silent server-side cap
    return this._shape(result.map((r) => project(this.table, r, this.columns)));
  }

  _shape(data) {
    if (this.mode === 'many') return { data, error: null };
    const list = data || [];
    if (list.length === 0) {
      return this.mode === 'single'
        ? { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' } }
        : { data: null, error: null };
    }
    if (list.length > 1) {
      return { data: null, error: { message: 'multiple rows returned', code: 'PGRST116' } };
    }
    return { data: list[0], error: null };
  }
}

export const supabase = {
  auth: { async getSession() { return { data: { session: clone(fake.session) }, error: null }; } },
  from(table) {
    return new Query(table);
  },
};

export const isSupabaseConfigured = true;
export const isLocalSupabase = false;
export const pinnedSupabase = null;

// Only archived-client regression tests receive a legacy transport.
export const getLegacyClient = () => supabase;
