"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { parsePrUrl } from "@/lib/github/parsePrUrl";
import { playerPath } from "@/lib/replay/api";

const GITHUB_MARK =
  "M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z";

/**
 * PR URL input. Validates on submit with `parsePrUrl` (client-safe), then opens the player. Below sm
 * the button drops under the field at full width, so the URL gets the whole row.
 */
export function PrUrlForm() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [going, setGoing] = useState(false);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const result = parsePrUrl(value);
    if (!result.ok) {
      setError(result.error.message);
      inputRef.current?.focus();
      return;
    }
    setError(null);
    setGoing(true);
    router.push(playerPath(result.ref));
  };

  return (
    <form onSubmit={submit} noValidate className="w-full" aria-label="Replay a pull request">
      <div
        className={`flex items-center gap-2 rounded-2xl border bg-panel/90 p-2 max-sm:flex-wrap shadow-[0_20px_60px_-20px_rgb(0_0_0/0.8)] transition focus-within:border-replay/70 focus-within:shadow-[0_0_0_4px_rgb(255_77_109/0.15)] ${
          error ? "border-replay/70" : "border-line"
        }`}
      >
        <label htmlFor="pr-url" className="sr-only">
          GitHub pull request URL
        </label>
        <svg aria-hidden viewBox="0 0 16 16" className="ml-3 size-5 shrink-0 fill-dim">
          <path d={GITHUB_MARK} />
        </svg>
        <input
          ref={inputRef}
          id="pr-url"
          name="url"
          type="text"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            if (error) setError(null);
          }}
          placeholder="https://github.com/owner/repo/pull/123"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "pr-url-error" : undefined}
          className="h-12 min-w-0 flex-1 bg-transparent font-mono text-[15px] text-chalk placeholder:text-dim/60 focus:outline-none max-sm:text-base"
        />
        <button
          type="submit"
          disabled={going}
          className="h-12 shrink-0 rounded-xl bg-replay px-6 text-base font-black text-white shadow-[0_0_30px_rgb(255_77_109/0.45)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-70 max-sm:w-full"
        >
          {going ? "Rolling…" : "Replay it"} <span aria-hidden>▶</span>
        </button>
      </div>
      <p id="pr-url-error" role="alert" className="mt-3 min-h-5 text-center text-sm text-replay">
        {error ? (
          <>
            <span aria-hidden>🙃 </span>
            {error}
          </>
        ) : null}
      </p>
    </form>
  );
}
