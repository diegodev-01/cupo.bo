import { MARK_LAYERS, MARK_STROKE_WIDTH, MARK_VIEWBOX } from "@/lib/brand/mark";
import type { MarkTone } from "@/lib/brand/mark";
import { cn } from "@/lib/utils";

export type LogoVariant = "full" | "icon-only" | "text-only";
export type LogoSize = "sm" | "md" | "lg";

// Mark box in px. The wordmark font size is derived from it (see TEXT_RATIO).
const MARK_PX: Record<LogoSize, number> = { sm: 24, md: 32, lg: 48 };
// The mark is 34/48 of its box tall, which with this ratio spans roughly the x-height to the
// descender of "cupo". Mark and text scale together from the one number.
const TEXT_RATIO = 0.75;

// Literal class names so Tailwind picks them up. The CSS variables switch with the `dark`
// class (see globals.css), so no JS or theme hook is needed and nothing can mismatch on hydrate.
const TONE_CLASS: Record<MarkTone, string> = {
  teal: "stroke-brand-teal",
  lime: "stroke-brand-lime",
};

type LogoProps = {
  variant?: LogoVariant;
  /** "sm" | "md" | "lg", or the mark size in px (the text scales with it). */
  size?: LogoSize | number;
  className?: string;
  /** Accessible name of the icon-only variant. Default "cupo.bo". */
  title?: string;
  /** Icon-only variant: hide it from assistive technology (e.g. next to visible text). */
  decorative?: boolean;
};

function Mark({
  px,
  className,
  ...a11y
}: {
  px: number;
  className?: string;
  "aria-hidden"?: true;
  role?: "img";
  "aria-label"?: string;
  title?: string;
}) {
  const { title, ...svgA11y } = a11y;
  return (
    <svg
      viewBox={MARK_VIEWBOX}
      width={px}
      height={px}
      fill="none"
      strokeWidth={MARK_STROKE_WIDTH}
      strokeLinecap="round"
      focusable="false"
      className={cn("shrink-0", className)}
      {...svgA11y}
    >
      {title ? <title>{title}</title> : null}
      {MARK_LAYERS.map((layer) => (
        <path key={layer.key} d={layer.d} className={TONE_CLASS[layer.tone]} />
      ))}
    </svg>
  );
}

/**
 * cupo.bo logo. Server compatible and without a link: callers wrap it in <Link>.
 * The "full" and "text-only" variants render real text, so the accessible name is "cupo.bo".
 */
export function Logo({
  variant = "full",
  size = "md",
  className,
  title,
  decorative = false,
}: LogoProps) {
  const markPx = typeof size === "number" ? size : MARK_PX[size];

  if (variant === "icon-only") {
    const label = title ?? "cupo.bo";
    return decorative ? (
      <Mark px={markPx} className={className} aria-hidden />
    ) : (
      <Mark
        px={markPx}
        className={className}
        role="img"
        aria-label={label}
        title={label}
      />
    );
  }

  return (
    <span
      className={cn(
        "inline-flex items-center whitespace-nowrap leading-none tracking-tighter text-foreground",
        variant === "full" && "gap-[0.3em]",
        className,
      )}
      style={{ fontSize: Math.round(markPx * TEXT_RATIO * 100) / 100 }}
    >
      {variant === "full" ? <Mark px={markPx} aria-hidden /> : null}
      <span>
        <span className="font-semibold">cupo</span>
        <span className="font-medium text-brand-accent-text">.bo</span>
      </span>
    </span>
  );
}
