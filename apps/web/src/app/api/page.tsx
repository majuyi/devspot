import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { openapiDocument } from "@/api/openapi";
import { LINK, P, ProsePage, ProseSection } from "@/components/prose-page";
import { REPO_URL, siteUrl } from "@/data/site";
import {
  endpoints,
  type OpenApiDoc,
  schemaAnchor,
  schemas,
  type TypeLabel,
} from "@/ui/openapi-view";

export const metadata: Metadata = {
  title: "API",
  description:
    "A free, read-only JSON API of opportunities for early-career tech people in Nigeria. No key needed.",
  alternates: { canonical: "/api" },
};

const CODE = "text-date rounded-sm bg-raise px-1 py-0.5 text-[13px] break-all";
const LIST = "m-0 flex list-none flex-col border-y border-line p-0 text-[14px]";
const ITEM = "flex flex-col gap-1 border-t border-line py-2.5 first:border-t-0";

function Type({ t }: { t: TypeLabel }) {
  const name = t.ref ? (
    <a href={`#${schemaAnchor(t.ref)}`} className={LINK}>
      {t.text}
    </a>
  ) : (
    t.text
  );
  return (
    <span className="text-muted">
      {name}
      {t.values ? (
        <>
          , one of: <span className="break-words">{t.values.map((v) => v).join(", ")}</span>
        </>
      ) : null}
    </span>
  );
}

function Label({ children }: { children: ReactNode }) {
  return <h3 className="text-[13px] font-semibold text-muted m-0 pt-2">{children}</h3>;
}

/**
 * `/api` (docs/01 §3, docs/06 §4, M4.5): the OpenAPI document of `/api/v1`, read for people.
 * Rendered on the server from the same document `/api/v1/openapi.json` serves (and
 * `docs/schema/openapi.json` commits), so it needs no JavaScript and nothing from elsewhere.
 */
export default function ApiDocs() {
  const doc = openapiDocument() as unknown as OpenApiDoc;
  const base = `${siteUrl()}${doc.servers?.[0]?.url ?? ""}`;
  const ops = endpoints(doc);
  return (
    <ProsePage title="API" intro={doc.info.description ?? ""}>
      <ProseSection title="Using it">
        <P>
          Every address below starts <code className={CODE}>{base}</code>. There is no key and no
          sign-up. Answers are JSON, any site may call it from the browser, and each answer may be
          up to 15 minutes old. Please keep to 60 requests a minute; past that the API answers 429
          with a Retry-After header.
        </P>
        <P>
          Lists come a page at a time: pass the <code className={CODE}>nextCursor</code> of one page
          as <code className={CODE}>cursor</code> to get the next, until it is null. The whole
          document is at{" "}
          <a href="/api/v1/openapi.json" className={LINK}>
            /api/v1/openapi.json
          </a>{" "}
          (OpenAPI 3.1), and a weekly copy of all the data is published as{" "}
          <a href={`${REPO_URL}/releases`} className={LINK}>
            a release on GitHub
          </a>
          , so you may not need the API at all.
        </P>
        <P>
          Requirements are the organisation's own words. Nothing here says who can apply, and
          neither should anything built on it. See{" "}
          <Link href="/about" className={LINK}>
            About
          </Link>
          .
        </P>
      </ProseSection>

      <ProseSection title="Endpoints">
        <ul className={LIST}>
          {ops.map((op) => (
            <li key={op.id} className={ITEM}>
              <a href={`#${op.id}`} className={LINK}>
                <code className="text-[13px]">
                  {op.method} {op.path}
                </code>
              </a>
              <span className="text-muted">{op.summary}</span>
            </li>
          ))}
        </ul>
      </ProseSection>

      {ops.map((op) => (
        <section key={op.id} id={op.id} className="flex flex-col gap-2 pt-6">
          <h2 className="text-section m-0">{op.summary}</h2>
          <p className="m-0">
            <code className={CODE}>
              {op.method} {op.path}
            </code>
          </p>
          {op.description ? <P>{op.description}</P> : null}
          {op.parameters.length ? (
            <>
              <Label>Parameters</Label>
              <ul className={LIST}>
                {op.parameters.map((p) => (
                  <li key={`${p.where}-${p.name}`} className={ITEM}>
                    <span>
                      <code className="text-[13px] font-semibold">{p.name}</code>{" "}
                      <span className="text-[12px] text-muted">
                        {p.where}
                        {p.required ? ", required" : ""}
                      </span>
                    </span>
                    <span className="text-[13px]">
                      <Type t={p.type} />
                      {p.notes.length ? (
                        <span className="text-muted">; {p.notes.join("; ")}</span>
                      ) : null}
                    </span>
                    {p.description ? <span className="text-[13px]">{p.description}</span> : null}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <Label>Responses</Label>
          <ul className={LIST}>
            {op.responses.map((r) => (
              <li key={r.status} className={ITEM}>
                <span>
                  <code className="text-[13px] font-semibold">{r.status}</code> {r.description}
                </span>
                {r.body ? (
                  <span className="text-[13px]">
                    <Type t={r.body} />
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ))}

      <ProseSection title="Shapes">
        <P>
          What each answer holds. Dates are ISO 8601 in UTC; a deadline the page does not state is
          null.
        </P>
      </ProseSection>
      {schemas(doc).map((s) => (
        <section key={s.name} id={s.anchor} className="flex flex-col gap-2 pt-5">
          <h3 className="text-[16px] font-semibold m-0">{s.name}</h3>
          <ul className={LIST}>
            {s.fields.map((f) => (
              <li key={f.name} className={ITEM}>
                <span>
                  <code className="text-[13px] font-semibold">{f.name}</code>
                  {f.required ? null : <span className="text-[12px] text-muted"> optional</span>}
                </span>
                <span className="text-[13px]">
                  <Type t={f.type} />
                </span>
                {f.description ? <span className="text-[13px]">{f.description}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </ProsePage>
  );
}
