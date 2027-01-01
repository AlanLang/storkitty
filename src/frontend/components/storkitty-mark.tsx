import { cn } from "@/lib/utils";

export type KittyMood = "idle" | "shy" | "peek";

interface StorkittyMarkProps {
  mood?: KittyMood;
  size?: "sm" | "md";
  className?: string;
}

export function StorkittyMark({
  mood = "idle",
  size = "md",
  className,
}: StorkittyMarkProps) {
  const isSm = size === "sm";

  return (
    <div
      className={cn(
        "sk-brand-mark flex shrink-0 items-center justify-center transition-[transform,box-shadow] duration-200 hover:scale-[1.04]",
        isSm ? "h-8 w-8 rounded-[6px]" : "h-10 w-10 rounded-[7px]",
        className,
      )}
      style={{
        backgroundColor: "var(--sk-teal-soft)",
        border: "1px solid var(--sk-teal-border)",
        color: "var(--sk-teal)",
      }}
      data-mood={mood}
      aria-hidden="true"
    >
      <svg
        width={isSm ? 18 : 22}
        height={isSm ? 18 : 22}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M5 10.5V5.6a.6.6 0 0 1 1-.45L9.2 8h5.6L18 5.15a.6.6 0 0 1 1 .45v4.9" />
        <rect x="3.5" y="10" width="17" height="10" rx="3" />
        <line
          x1="3.5"
          y1="16.5"
          x2="20.5"
          y2="16.5"
          strokeOpacity="0.32"
        />
        <circle
          className="sk-kitty-eye sk-kitty-eye-left"
          cx="9"
          cy="13.2"
          r="1.15"
          fill="currentColor"
          stroke="none"
        />
        <circle
          className="sk-kitty-eye sk-kitty-eye-right"
          cx="15"
          cy="13.2"
          r="1.15"
          fill="currentColor"
          stroke="none"
        />
        <path className="sk-kitty-paw" d="M8.5 18.3h7" strokeWidth="1.6" />
      </svg>
    </div>
  );
}

export function PrecisionCrosshairs({
  subtle = false,
  active = false,
}: {
  subtle?: boolean;
  active?: boolean;
}) {
  const cls = cn(
    "sk-login-cross",
    subtle && "sk-cross-subtle",
    active && "is-hit",
  );
  return (
    <>
      <span className={cn(cls, "tl")} aria-hidden="true" />
      <span className={cn(cls, "tr")} aria-hidden="true" />
      <span className={cn(cls, "bl")} aria-hidden="true" />
      <span className={cn(cls, "br")} aria-hidden="true" />
    </>
  );
}
