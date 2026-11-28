import type { Metadata } from "next";
import Link from "next/link";
import { LINK, P, ProsePage, ProseSection } from "@/components/prose-page";

export const metadata: Metadata = {
  title: "Thank you",
  robots: { index: false },
};

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const SLUG = /^[a-z0-9-]{1,120}$/;

/** Where `/api/submit` sends the reader (docs/01 §3): what happens next. */
export default async function Thanks({ searchParams }: Props) {
  const sp = await searchParams;
  const listed = one(sp.listed);
  if (SLUG.test(listed)) {
    return (
      <ProsePage title="We already list it" intro="That page is already on the site.">
        <P>
          <Link href={`/o/${listed}`} className={LINK}>
            Open the listing
          </Link>
          . If something on it is wrong, use "Report this listing" at the bottom of its page.
        </P>
      </ProsePage>
    );
  }
  if (one(sp.known) === "1") {
    return (
      <ProsePage
        title="We already have it"
        intro="That page has been sent before, and a maintainer has it. There is nothing more to do."
      >
        <P>
          <Link href="/submit" className={LINK}>
            Send another page
          </Link>
        </P>
      </ProsePage>
    );
  }
  return (
    <ProsePage title="Thank you" intro="We have the page you sent.">
      <ProseSection title="What happens next">
        <P>
          A maintainer reads it. If it is an opportunity and its own page says how to apply, we list
          it with what that page states. We do not reply, and we never decide who can apply: read
          the organisation's page for that.
        </P>
        <P>
          <Link href="/submit" className={LINK}>
            Send another page
          </Link>
        </P>
      </ProseSection>
    </ProsePage>
  );
}
