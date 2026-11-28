import { describe, expect, it } from "vitest";
import { openapiDocument } from "../../src/api/openapi";
import {
  constraints,
  endpoints,
  type OpenApiDoc,
  schemas,
  typeLabel,
} from "../../src/ui/openapi-view";

const doc = openapiDocument() as unknown as OpenApiDoc;

describe("the OpenAPI document read for people (M4.5)", () => {
  it("says a type as a reader would", () => {
    expect(typeLabel({ type: "string" })).toEqual({ text: "string" });
    expect(typeLabel({ type: ["string", "null"] })).toEqual({ text: "string or null" });
    expect(
      typeLabel({ anyOf: [{ type: "string", format: "date-time" }, { type: "null" }] }),
    ).toEqual({ text: "string (date-time) or null" });
    expect(
      typeLabel({ type: "array", items: { $ref: "#/components/schemas/Opportunity" } }),
    ).toEqual({ text: "list of Opportunity", ref: "Opportunity" });
    expect(typeLabel({ type: "string", enum: ["published", "closed"] })).toEqual({
      text: "string",
      values: ["published", "closed"],
    });
  });

  it("names limits and defaults", () => {
    expect(constraints({ type: "integer", minimum: 1, maximum: 365 })).toEqual(["1 to 365"]);
    expect(constraints({ type: "string", minLength: 2, maxLength: 2 })).toEqual(["2 characters"]);
    expect(constraints({ type: "string", default: "deadline" })).toEqual(["default deadline"]);
  });

  it("lists every operation with the server's base, path parameters required", () => {
    const ops = endpoints(doc);
    expect(ops.map((o) => `${o.method} ${o.path}`)).toContain("GET /api/v1/opportunities/{slug}");
    const one = ops.find((o) => o.path === "/api/v1/opportunities/{slug}");
    expect(one?.parameters).toEqual([
      expect.objectContaining({ name: "slug", where: "path", required: true }),
    ]);
    expect(new Set(ops.map((o) => o.id)).size).toBe(ops.length);
  });

  it("flattens a nested object's fields under its name", () => {
    const opp = schemas(doc).find((s) => s.name === "Opportunity");
    const names = opp?.fields.map((f) => f.name) ?? [];
    expect(names).toEqual(
      expect.arrayContaining(["organization", "organization.slug", "venue.lat"]),
    );
    const org = schemas(doc).find((s) => s.name === "Organization");
    expect(org?.fields.map((f) => f.name)).toEqual(
      expect.arrayContaining(["sources", "sources[].key", "sources[].health"]),
    );
    expect(opp?.fields.find((f) => f.name === "deadlineAt")?.type.text).toBe(
      "string (date-time) or null",
    );
  });
});
