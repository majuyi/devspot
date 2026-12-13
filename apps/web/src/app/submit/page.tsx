import type { Metadata } from "next";
import { buttonClass } from "@/components/blocks";
import { P, ProsePage } from "@/components/prose-page";
import { HONEYPOT, NOTE_MAX, SENDER_MAX, URL_MAX } from "@/submit/submit";

export const metadata: Metadata = {
  title: "Send us an opportunity",
  description:
    "Send the address of an opportunity we do not list yet, or tell us what is wrong with a listing.",
  alternates: { canonical: "/submit" },
};

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

// 16px: iOS zooms the page on focus for anything smaller.
const INPUT =
  "w-full rounded-tile border border-line bg-surface px-3 text-[16px] text-fg placeholder:text-faint";
const LABEL = "text-[14px] font-medium";
const HINT = "text-meta m-0 text-muted";

/**
 * `/submit` (docs/01 §3, M4.3): a page address, an optional note and an optional name. A
 * plain form, so it works without JavaScript; `/api/submit` sends the reader back here with
 * what they typed when something needs fixing.
 */
export default async function Submit({ searchParams }: Props) {
  const sp = await searchParams;
  const error = one(sp.error).slice(0, 200);
  return (
    <ProsePage
      title="Send us an opportunity"
      intro="Found an internship, programme, scholarship or event for tech people in Nigeria that we do not list? Send us its page. To report a mistake in a listing, send the listing's address and say what is wrong."
    >
      <form method="post" action="/api/submit" className="flex flex-col gap-5 pt-5">
        {error ? (
          <p
            role="alert"
            className="text-body m-0 rounded-tile border border-red px-3.5 py-3 text-red"
          >
            Not sent. {error}
          </p>
        ) : null}
        <div className="flex flex-col gap-2">
          <label htmlFor="url" className={LABEL}>
            The page's address
          </label>
          <p id="url-hint" className={HINT}>
            Best is the organisation's own page, where people apply.
          </p>
          <input
            id="url"
            name="url"
            type="url"
            required
            maxLength={URL_MAX}
            inputMode="url"
            placeholder="https://"
            defaultValue={one(sp.url)}
            aria-describedby="url-hint"
            className={`${INPUT} h-target`}
          />
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="note" className={LABEL}>
            Note <span className="font-normal text-muted">(optional)</span>
          </label>
          <textarea
            id="note"
            name="note"
            rows={4}
            maxLength={NOTE_MAX}
            defaultValue={one(sp.note)}
            className={`${INPUT} py-2.5`}
          />
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="sender" className={LABEL}>
            Your name or handle <span className="font-normal text-muted">(optional)</span>
          </label>
          <input
            id="sender"
            name="sender"
            maxLength={SENDER_MAX}
            autoComplete="nickname"
            defaultValue={one(sp.sender)}
            className={`${INPUT} h-target max-w-[320px]`}
          />
        </div>
        {/* Hidden from people and screen readers; a bot that fills it is ignored. */}
        <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
          <label htmlFor={HONEYPOT}>Leave this empty</label>
          <input id={HONEYPOT} name={HONEYPOT} tabIndex={-1} autoComplete="off" />
        </div>
        <button type="submit" className={`${buttonClass("primary")} w-fit`}>
          Send
        </button>
      </form>
      <div className="flex flex-col gap-2.5 pt-5">
        <P>
          A maintainer reads every page that is sent. We list an opportunity when its own page says
          what it is and how to apply, and we copy only what that page states.
        </P>
      </div>
    </ProsePage>
  );
}
