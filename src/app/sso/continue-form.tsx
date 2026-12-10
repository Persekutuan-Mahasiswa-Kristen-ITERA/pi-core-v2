"use client";

import { useEffect, useRef } from "react";
import { SpinnerIcon } from "@/components/icons";
import { actionClass } from "@/components/common/surfaces";

// Once per document: the page can mount more than once around a sign-in, and every POST mints a new
// token that voids the one before it (D-17).
let submitted = false;

/** Posts to /sso/continue as soon as it mounts; the button is the fallback without JavaScript. */
export function ContinueForm({
  app,
  handoff,
  redirecting,
  button,
}: {
  app: string;
  handoff: string;
  redirecting: string;
  button: string;
}) {
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (submitted) return;
    submitted = true;
    form.current?.submit();
  }, []);

  return (
    <form ref={form} method="post" action="/sso/continue" className="flex flex-col items-center gap-5 text-center">
      <input type="hidden" name="app" value={app} />
      <input type="hidden" name="handoff" value={handoff} />
      <p role="status" className="flex items-center gap-2.5 text-[15px] text-pmk-muted">
        <SpinnerIcon className="size-5 animate-spin" aria-hidden />
        {redirecting}
      </p>
      <noscript>
        <button type="submit" className={actionClass("primary", "h-12 px-6 bg-pmk-deep")}>
          {button}
        </button>
      </noscript>
    </form>
  );
}
