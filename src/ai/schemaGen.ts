/**
 * Schema descriptors (living-ecosystem-engine task 2.1, design "Shared schemas").
 *
 * Every data format shared between TypeScript and Python (artifacts, telemetry,
 * bridge messages, world and profile saves) is described once with these
 * builders. From one descriptor we get:
 * - `toJsonSchema()`: a JSON Schema (draft 2020-12) file in `schemas/`, used by
 *   Python (`jsonschema`) and committed so changes show up in review;
 * - `validate()`: a dependency-free validator used by the game at runtime
 *   (for example the model registry checking a manifest, task 2.2).
 *
 * Only the subset of JSON Schema the validator implements can be expressed, so
 * the two never disagree. Rules JSON Schema can't express (equal array lengths,
 * sorted thresholds) are checked by the code that consumes the data.
 */

export interface StringSchema {
  readonly type: 'string';
  readonly description?: string;
  readonly enum?: readonly string[];
  readonly pattern?: string;
  readonly minLength?: number;
  readonly maxLength?: number;
  /**
   * JSON Schema `default` annotation: the value a writer should use. Not a
   * validation rule; e.g. the current model API version for the Python exporter.
   */
  readonly default?: string;
}

export interface NumberSchema {
  readonly type: 'number' | 'integer';
  readonly description?: string;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly exclusiveMinimum?: number;
}

export interface BooleanSchema {
  readonly type: 'boolean';
  readonly description?: string;
}

export interface NullSchema {
  readonly type: 'null';
  readonly description?: string;
}

export interface ConstSchema {
  readonly type: 'const';
  readonly value: string | number | boolean;
  readonly description?: string;
}

export interface ArraySchema {
  readonly type: 'array';
  readonly items: Schema;
  readonly description?: string;
  readonly minItems?: number;
  readonly maxItems?: number;
}

export interface ObjectSchema {
  readonly type: 'object';
  readonly properties: Readonly<Record<string, Schema>>;
  /** Property names that may be absent. Every other property is required. */
  readonly optional: readonly string[];
  readonly description?: string;
}

/** Object with arbitrary keys whose values all match one schema (a map). */
export interface RecordSchema {
  readonly type: 'record';
  readonly values: Schema;
  readonly keyPattern?: string;
  readonly description?: string;
}

export interface AnyOfSchema {
  readonly type: 'anyOf';
  readonly options: readonly Schema[];
  readonly description?: string;
}

/** Reference to another definition in the same bundle. */
export interface RefSchema {
  readonly type: 'ref';
  readonly name: string;
  readonly description?: string;
}

export type Schema =
  | StringSchema
  | NumberSchema
  | BooleanSchema
  | NullSchema
  | ConstSchema
  | ArraySchema
  | ObjectSchema
  | RecordSchema
  | AnyOfSchema
  | RefSchema;

/** A set of named definitions written to one `schemas/<file>` JSON Schema. */
export interface SchemaBundle {
  /** File name under `schemas/`, e.g. `artifact.v1.json`. */
  readonly file: string;
  readonly title: string;
  readonly description: string;
  readonly defs: Readonly<Record<string, Schema>>;
}

type Opt<T> = Omit<T, 'type'>;

/** Schema builders. */
export const s = {
  string: (o: Opt<StringSchema> = {}): StringSchema => ({ type: 'string', ...o }),
  number: (o: Opt<NumberSchema> = {}): NumberSchema => ({ type: 'number', ...o }),
  int: (o: Opt<NumberSchema> = {}): NumberSchema => ({ type: 'integer', ...o }),
  boolean: (o: Opt<BooleanSchema> = {}): BooleanSchema => ({ type: 'boolean', ...o }),
  null: (): NullSchema => ({ type: 'null' }),
  literal: (value: string | number | boolean, description?: string): ConstSchema => ({ type: 'const', value, description }),
  enum: (values: readonly string[], description?: string): StringSchema => ({ type: 'string', enum: values, description }),
  array: (items: Schema, o: Opt<Omit<ArraySchema, 'items'>> = {}): ArraySchema => ({ type: 'array', items, ...o }),
  object: (
    properties: Record<string, Schema>,
    o: { optional?: readonly string[]; description?: string } = {},
  ): ObjectSchema => {
    for (const k of o.optional ?? []) {
      if (!(k in properties)) throw new Error(`schema: optional '${k}' is not a property`);
    }
    return { type: 'object', properties, optional: o.optional ?? [], description: o.description };
  },
  record: (values: Schema, o: Opt<Omit<RecordSchema, 'values'>> = {}): RecordSchema => ({ type: 'record', values, ...o }),
  anyOf: (...options: Schema[]): AnyOfSchema => ({ type: 'anyOf', options }),
  nullable: (schema: Schema): AnyOfSchema => ({ type: 'anyOf', options: [schema, { type: 'null' }] }),
  ref: (name: string, description?: string): RefSchema => ({ type: 'ref', name, description }),
};

// ---------------------------------------------------------------------------
// JSON Schema output
// ---------------------------------------------------------------------------

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

function withDescription(out: { [k: string]: Json }, d: string | undefined): { [k: string]: Json } {
  return d ? { description: d, ...out } : out;
}

function toJson(node: Schema): { [k: string]: Json } {
  switch (node.type) {
    case 'string': {
      const out: { [k: string]: Json } = { type: 'string' };
      if (node.enum) out.enum = [...node.enum];
      if (node.pattern !== undefined) out.pattern = node.pattern;
      if (node.minLength !== undefined) out.minLength = node.minLength;
      if (node.maxLength !== undefined) out.maxLength = node.maxLength;
      if (node.default !== undefined) out.default = node.default;
      return withDescription(out, node.description);
    }
    case 'number':
    case 'integer': {
      const out: { [k: string]: Json } = { type: node.type };
      if (node.minimum !== undefined) out.minimum = node.minimum;
      if (node.maximum !== undefined) out.maximum = node.maximum;
      if (node.exclusiveMinimum !== undefined) out.exclusiveMinimum = node.exclusiveMinimum;
      return withDescription(out, node.description);
    }
    case 'boolean':
    case 'null':
      return withDescription({ type: node.type }, node.description);
    case 'const':
      return withDescription({ const: node.value }, node.description);
    case 'array': {
      const out: { [k: string]: Json } = { type: 'array', items: toJson(node.items) };
      if (node.minItems !== undefined) out.minItems = node.minItems;
      if (node.maxItems !== undefined) out.maxItems = node.maxItems;
      return withDescription(out, node.description);
    }
    case 'object': {
      const props: { [k: string]: Json } = {};
      for (const [k, v] of Object.entries(node.properties)) props[k] = toJson(v);
      const required = Object.keys(node.properties).filter((k) => !node.optional.includes(k));
      return withDescription(
        { type: 'object', properties: props, required, additionalProperties: false },
        node.description,
      );
    }
    case 'record': {
      const out: { [k: string]: Json } = { type: 'object', additionalProperties: toJson(node.values) };
      if (node.keyPattern !== undefined) out.propertyNames = { pattern: node.keyPattern };
      return withDescription(out, node.description);
    }
    case 'anyOf':
      return withDescription({ anyOf: node.options.map(toJson) }, node.description);
    case 'ref':
      return withDescription({ $ref: `#/$defs/${node.name}` }, node.description);
  }
}

/** Renders a bundle as a JSON Schema document. Consumers validate against `#/$defs/<name>`. */
export function toJsonSchema(bundle: SchemaBundle): Json {
  const defs: { [k: string]: Json } = {};
  for (const [name, node] of Object.entries(bundle.defs)) defs[name] = toJson(node);
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: bundle.file,
    title: bundle.title,
    description: bundle.description,
    $defs: defs,
  };
}

/** Exact file content written to `schemas/<bundle.file>` (stable key order, LF, trailing newline). */
export function renderSchemaFile(bundle: SchemaBundle): string {
  return JSON.stringify(toJsonSchema(bundle), null, 2) + '\n';
}

/** Every `ref` must point at a definition in the same bundle. Returns problems found. */
export function checkBundleRefs(bundle: SchemaBundle): string[] {
  const problems: string[] = [];
  const walk = (node: Schema, where: string): void => {
    switch (node.type) {
      case 'ref':
        if (!(node.name in bundle.defs)) problems.push(`${where}: unknown ref '${node.name}'`);
        break;
      case 'array':
        walk(node.items, `${where}[]`);
        break;
      case 'object':
        for (const [k, v] of Object.entries(node.properties)) walk(v, `${where}.${k}`);
        break;
      case 'record':
        walk(node.values, `${where}{}`);
        break;
      case 'anyOf':
        node.options.forEach((o, i) => walk(o, `${where}|${i}`));
        break;
      default:
        break;
    }
  };
  for (const [name, node] of Object.entries(bundle.defs)) walk(node, name);
  return problems;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const regexCache = new Map<string, RegExp>();
function regex(pattern: string): RegExp {
  let r = regexCache.get(pattern);
  if (!r) {
    r = new RegExp(pattern, 'u');
    regexCache.set(pattern, r);
  }
  return r;
}

function kindOf(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v;
}

function check(bundle: SchemaBundle, node: Schema, v: unknown, path: string, out: string[], depth: number): void {
  if (depth > 64) {
    out.push(`${path}: nesting too deep`);
    return;
  }
  switch (node.type) {
    case 'string':
      if (typeof v !== 'string') return void out.push(`${path}: expected string, got ${kindOf(v)}`);
      if (node.enum && !node.enum.includes(v)) out.push(`${path}: '${v}' is not one of ${node.enum.join(', ')}`);
      if (node.pattern !== undefined && !regex(node.pattern).test(v)) out.push(`${path}: '${v}' does not match ${node.pattern}`);
      if (node.minLength !== undefined && [...v].length < node.minLength) out.push(`${path}: shorter than ${node.minLength}`);
      if (node.maxLength !== undefined && [...v].length > node.maxLength) out.push(`${path}: longer than ${node.maxLength}`);
      return;
    case 'number':
    case 'integer':
      if (typeof v !== 'number' || !Number.isFinite(v)) return void out.push(`${path}: expected finite number, got ${kindOf(v)}`);
      if (node.type === 'integer' && !Number.isInteger(v)) out.push(`${path}: expected integer, got ${v}`);
      if (node.minimum !== undefined && v < node.minimum) out.push(`${path}: ${v} < minimum ${node.minimum}`);
      if (node.maximum !== undefined && v > node.maximum) out.push(`${path}: ${v} > maximum ${node.maximum}`);
      if (node.exclusiveMinimum !== undefined && v <= node.exclusiveMinimum) {
        out.push(`${path}: ${v} must be > ${node.exclusiveMinimum}`);
      }
      return;
    case 'boolean':
      if (typeof v !== 'boolean') out.push(`${path}: expected boolean, got ${kindOf(v)}`);
      return;
    case 'null':
      if (v !== null) out.push(`${path}: expected null, got ${kindOf(v)}`);
      return;
    case 'const':
      if (v !== node.value) out.push(`${path}: expected ${JSON.stringify(node.value)}, got ${JSON.stringify(v)}`);
      return;
    case 'array':
      if (!Array.isArray(v)) return void out.push(`${path}: expected array, got ${kindOf(v)}`);
      if (node.minItems !== undefined && v.length < node.minItems) out.push(`${path}: fewer than ${node.minItems} items`);
      if (node.maxItems !== undefined && v.length > node.maxItems) out.push(`${path}: more than ${node.maxItems} items`);
      for (let i = 0; i < v.length; i++) check(bundle, node.items, v[i], `${path}[${i}]`, out, depth + 1);
      return;
    case 'object': {
      if (kindOf(v) !== 'object') return void out.push(`${path}: expected object, got ${kindOf(v)}`);
      const o = v as Record<string, unknown>;
      for (const [k, child] of Object.entries(node.properties)) {
        if (Object.prototype.hasOwnProperty.call(o, k)) check(bundle, child, o[k], `${path}.${k}`, out, depth + 1);
        else if (!node.optional.includes(k)) out.push(`${path}: missing '${k}'`);
      }
      for (const k of Object.keys(o)) {
        if (!Object.prototype.hasOwnProperty.call(node.properties, k)) out.push(`${path}: unexpected '${k}'`);
      }
      return;
    }
    case 'record': {
      if (kindOf(v) !== 'object') return void out.push(`${path}: expected object, got ${kindOf(v)}`);
      for (const [k, child] of Object.entries(v as Record<string, unknown>)) {
        if (node.keyPattern !== undefined && !regex(node.keyPattern).test(k)) out.push(`${path}: key '${k}' does not match ${node.keyPattern}`);
        check(bundle, node.values, child, `${path}.${k}`, out, depth + 1);
      }
      return;
    }
    case 'anyOf': {
      let best: string[] | null = null;
      for (const option of node.options) {
        const errs: string[] = [];
        check(bundle, option, v, path, errs, depth + 1);
        if (errs.length === 0) return;
        if (!best || errs.length < best.length) best = errs;
      }
      // Report the closest option's errors: clearer than "matched none" for tagged unions.
      out.push(...(best ?? [`${path}: matches no option`]));
      return;
    }
    case 'ref': {
      const target = bundle.defs[node.name];
      if (!target) return void out.push(`${path}: unknown ref '${node.name}'`);
      check(bundle, target, v, path, out, depth + 1);
      return;
    }
  }
}

/** Validates a value against `bundle.defs[defName]`. Returns error strings (empty = valid). */
export function validate(bundle: SchemaBundle, defName: string, value: unknown): string[] {
  const node = bundle.defs[defName];
  if (!node) return [`unknown definition '${defName}' in ${bundle.file}`];
  const out: string[] = [];
  check(bundle, node, value, '$', out, 0);
  return out;
}
