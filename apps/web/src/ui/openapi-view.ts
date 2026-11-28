/**
 * The OpenAPI document read for people (docs/06 §4, M4.5): `/api` renders these on the server,
 * so the page needs no JavaScript and no renderer loaded from elsewhere.
 */

type Schema = {
  type?: string | string[];
  format?: string;
  enum?: unknown[];
  items?: Schema;
  anyOf?: Schema[];
  $ref?: string;
  properties?: Record<string, Schema>;
  required?: string[];
  description?: string;
  default?: unknown;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
};

type Parameter = {
  in: string;
  name: string;
  required?: boolean;
  description?: string;
  schema?: Schema;
};
type Response = { description?: string; content?: Record<string, { schema?: Schema }> };
type Operation = {
  summary?: string;
  description?: string;
  parameters?: Parameter[];
  responses?: Record<string, Response>;
};
export type OpenApiDoc = {
  info: { title: string; version: string; description?: string };
  servers?: { url: string }[];
  paths: Record<string, Record<string, Operation>>;
  components?: { schemas?: Record<string, Schema> };
};

/** A component's name from its `$ref`, e.g. `Opportunity`. */
export const refName = (ref: string) => ref.split("/").at(-1) ?? ref;

/** The anchor a component is listed under on the page. */
export const schemaAnchor = (name: string) => `schema-${name.toLowerCase()}`;

/** One schema's type as a reader would say it: "string (date-time) or null". */
export type TypeLabel = { text: string; ref?: string; values?: string[] };

export function typeLabel(s: Schema | undefined): TypeLabel {
  if (!s) return { text: "any" };
  if (s.$ref) return { text: refName(s.$ref), ref: refName(s.$ref) };
  if (s.anyOf) {
    const parts = s.anyOf.filter((p) => p.type !== "null");
    const nullable = parts.length < s.anyOf.length;
    const inner = parts.length === 1 ? typeLabel(parts[0]) : { text: "one of several shapes" };
    return { ...inner, text: nullable ? `${inner.text} or null` : inner.text };
  }
  const types = [s.type ?? "any"].flat();
  const nullable = types.includes("null");
  const base = types.find((t) => t !== "null") ?? "null";
  let text = base;
  if (base === "array") {
    const item = typeLabel(s.items);
    return { ...item, text: `list of ${item.text}${nullable ? ", or null" : ""}` };
  }
  if (s.format) text = `${text} (${s.format})`;
  const values = s.enum?.map(String);
  return { text: nullable ? `${text} or null` : text, ...(values ? { values } : {}) };
}

/** Limits and defaults worth a reader's notice, in words. */
export function constraints(s: Schema | undefined): string[] {
  if (!s) return [];
  const out: string[] = [];
  if (s.default !== undefined) out.push(`default ${String(s.default)}`);
  if (s.minimum !== undefined && s.maximum !== undefined) out.push(`${s.minimum} to ${s.maximum}`);
  if (s.minLength !== undefined && s.minLength === s.maxLength)
    out.push(`${s.minLength} characters`);
  else if (s.maxLength !== undefined) out.push(`at most ${s.maxLength} characters`);
  return out;
}

export type EndpointView = {
  id: string;
  method: string;
  path: string;
  summary: string;
  description?: string;
  parameters: {
    name: string;
    where: string;
    required: boolean;
    type: TypeLabel;
    notes: string[];
    description?: string;
  }[];
  responses: { status: string; description: string; body?: TypeLabel }[];
};

/** Every operation, in the document's order. */
export function endpoints(doc: OpenApiDoc): EndpointView[] {
  const base = doc.servers?.[0]?.url ?? "";
  return Object.entries(doc.paths).flatMap(([path, ops]) =>
    Object.entries(ops).map(([method, op]) => ({
      id: `${method}-${path}`
        .replace(/[{}]/g, "")
        .replace(/[^a-z0-9]+/gi, "-")
        .replace(/-+$/, "")
        .toLowerCase(),
      method: method.toUpperCase(),
      path: `${base}${path}`,
      summary: op.summary ?? "",
      ...(op.description ? { description: op.description } : {}),
      parameters: (op.parameters ?? []).map((p) => ({
        name: p.name,
        where: p.in,
        required: Boolean(p.required) || p.in === "path",
        type: typeLabel(p.schema),
        notes: constraints(p.schema),
        ...((p.description ?? p.schema?.description)
          ? { description: p.description ?? p.schema?.description }
          : {}),
      })),
      responses: Object.entries(op.responses ?? {}).map(([status, r]) => {
        const schema = r.content?.["application/json"]?.schema;
        return {
          status,
          description: r.description ?? "",
          ...(schema ? { body: typeLabel(schema) } : {}),
        };
      }),
    })),
  );
}

export type FieldView = { name: string; required: boolean; type: TypeLabel; description?: string };
export type SchemaView = { name: string; anchor: string; fields: FieldView[] };

/**
 * An object's fields, with a nested object's own fields under `parent.child` and a list of
 * objects' under `parent[].child`.
 */
function fields(s: Schema, prefix = ""): FieldView[] {
  const required = new Set(s.required ?? []);
  return Object.entries(s.properties ?? {}).flatMap(([key, prop]) => {
    const name = `${prefix}${key}`;
    const own = {
      name,
      required: required.has(key),
      type: typeLabel(prop),
      ...(prop.description ? { description: prop.description } : {}),
    };
    const object =
      prop.anyOf?.find((p) => p.type === "object") ?? (prop.type === "object" ? prop : undefined);
    if (object?.properties) return [own, ...fields(object, `${name}.`)];
    // A list of objects: each item's fields under `name[].`.
    if (prop.items?.type === "object" && prop.items.properties)
      return [own, ...fields(prop.items, `${name}[].`)];
    return [own];
  });
}

/** Every named component, in the document's order. */
export function schemas(doc: OpenApiDoc): SchemaView[] {
  return Object.entries(doc.components?.schemas ?? {}).map(([name, s]) => ({
    name,
    anchor: schemaAnchor(name),
    fields: fields(s),
  }));
}
