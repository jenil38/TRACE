import type { Config } from "tailwindcss";
import animate from "tailwindcss-animate";

/**
 * FERROUS design system - Tailwind is the *application* layer for tokens.
 *
 * Colour truth lives in CSS custom properties (see globals.css) as HSL channel
 * triplets, so every utility can compose alpha: bg-surface-2/60.
 *
 * Utility names are deliberately stable across the redesign. A hundred files
 * say `shadow-lift-1` or `bg-grid`; changing what those resolve to restyles the
 * product in one place, where renaming them would be a hundred-file diff with
 * the same visual result and far more room to miss one.
 */
const withAlpha = (v: string) => `hsl(var(${v}) / <alpha-value>)`;

const config: Config = {
  darkMode: ["class"],
  content: ["./src/**/*.{ts,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        base: withAlpha("--bg-base"),
        sunken: withAlpha("--bg-sunken"),
        surface: {
          1: withAlpha("--surface-1"),
          2: withAlpha("--surface-2"),
          3: withAlpha("--surface-3"),
          4: withAlpha("--surface-4"),
        },
        line: {
          subtle: withAlpha("--line-subtle"),
          DEFAULT: withAlpha("--line"),
          strong: withAlpha("--line-strong"),
        },
        ink: {
          DEFAULT: withAlpha("--text-primary"),
          secondary: withAlpha("--text-secondary"),
          tertiary: withAlpha("--text-tertiary"),
          disabled: withAlpha("--text-disabled"),
        },
        accent: {
          DEFAULT: withAlpha("--accent"),
          hover: withAlpha("--accent-hover"),
          muted: withAlpha("--accent-muted"),
          contrast: withAlpha("--accent-contrast"),
        },
        status: {
          critical: withAlpha("--status-critical"),
          high: withAlpha("--status-high"),
          elevated: withAlpha("--status-elevated"),
          guarded: withAlpha("--status-guarded"),
          stable: withAlpha("--status-stable"),
          neutral: withAlpha("--status-neutral"),
          info: withAlpha("--status-info"),
        },
        signal: {
          warm: withAlpha("--signal-warm"),
          caution: withAlpha("--signal-caution"),
        },
        field: withAlpha("--field"),
      },
      fontFamily: {
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
        // An editorial serif, used only at display sizes. The UI grotesque and
        // the serif are from different worlds on purpose: the split is what
        // separates "the system speaking" from "a number being reported".
        display: ["var(--font-display)", "ui-serif", "Georgia", "serif"],
      },
      fontSize: {
        // Body sizes stay dense - this is an instrument. The display end of the
        // ramp is far larger and set tighter, because a serif at hero size needs
        // room to show its contrast and negative tracking to hold together.
        "2xs": ["0.625rem", { lineHeight: "0.9rem", letterSpacing: "0.14em" }],
        xs: ["0.719rem", { lineHeight: "1.05rem" }],
        sm: ["0.813rem", { lineHeight: "1.25rem" }],
        base: ["0.875rem", { lineHeight: "1.4rem" }],
        md: ["1rem", { lineHeight: "1.55rem" }],
        lg: ["1.188rem", { lineHeight: "1.7rem" }],
        xl: ["1.5rem", { lineHeight: "1.9rem", letterSpacing: "-0.012em" }],
        "2xl": ["2rem", { lineHeight: "2.2rem", letterSpacing: "-0.018em" }],
        "3xl": ["2.75rem", { lineHeight: "2.9rem", letterSpacing: "-0.022em" }],
        "4xl": ["3.75rem", { lineHeight: "3.8rem", letterSpacing: "-0.026em" }],
        "5xl": ["5.25rem", { lineHeight: "5.1rem", letterSpacing: "-0.03em" }],
      },
      // Square. Every corner in the product is a right angle: a dossier is
      // guillotined paper and a plate is milled metal, and neither has a 12px
      // radius. `rounded-full` still works where a dot or pill needs it.
      borderRadius: {
        xs: "var(--radius-xs)",
        sm: "var(--radius-sm)",
        md: "var(--radius-md)",
        lg: "var(--radius-lg)",
        xl: "var(--radius-xl)",
      },
      boxShadow: {
        e1: "var(--shadow-e1)",
        e2: "var(--shadow-e2)",
        e3: "var(--shadow-e3)",
        e4: "var(--shadow-e4)",
        glow: "var(--glow-accent)",
        "glow-warm": "var(--glow-warm)",
        "inset-hairline": "inset 0 1px 0 0 hsl(var(--line-subtle) / 0.6)",
        edge: "var(--edge-engraved)",
        // Raised surfaces take the engraved inner frame *and* their drop
        // shadow. Both in one token so a surface cannot take the shadow and
        // forget the frame - a plate without its frame reads as a flat div.
        "lift-1": "var(--edge-engraved), var(--shadow-e1)",
        "lift-2": "var(--edge-engraved), var(--shadow-e2)",
        "lift-3": "var(--edge-engraved-strong), var(--shadow-e3)",
        "lift-4": "var(--edge-engraved-strong), var(--shadow-e4)",
      },
      transitionTimingFunction: {
        // Every `transition-*` that does not name a curve gets this one.
        // Tailwind's stock default is cubic-bezier(0.4, 0, 0.2, 1), which
        // decelerates lazily and reads as slightly mushy against this
        // typeface. Overriding DEFAULT here re-eases every transition in the
        // app without touching the components, the same way the colour tokens
        // restyle it without touching the markup.
        DEFAULT: "var(--ease-out)",
        out: "var(--ease-out)",
        "in-out": "var(--ease-in-out)",
        in: "var(--ease-in)",
        precise: "var(--ease-precise)",
      },
      // Slower across the board than the previous system. Film, not UI chrome.
      transitionDuration: {
        // Tailwind defaults to 150ms. 200 is enough longer to be felt as a
        // glide rather than a snap, without putting a lag on hover states.
        DEFAULT: "200ms",
        instant: "90ms",
        fast: "160ms",
        base: "260ms",
        slow: "440ms",
        deliberate: "760ms",
      },
      spacing: {
        rail: "var(--rail-w)",
        "rail-collapsed": "3.5rem",
        intel: "var(--intel-w)",
        topbar: "var(--console-h)",
        "case-header": "3.75rem",
      },
      backgroundImage: {
        grid: "var(--pattern-rule)",
        "grid-fine": "var(--pattern-rule-fine)",
        scanline: "var(--pattern-scanline)",
        hatch: "var(--pattern-hatch)",
        sprocket: "var(--pattern-sprocket)",
      },
      keyframes: {
        shimmer: {
          "0%": { transform: "translateX(-120%)" },
          "100%": { transform: "translateX(120%)" },
        },
        "pulse-ring": {
          "0%": { transform: "scale(0.92)", opacity: "0.7" },
          "70%": { transform: "scale(1.6)", opacity: "0" },
          "100%": { transform: "scale(1.6)", opacity: "0" },
        },
        "flow-dash": { to: { strokeDashoffset: "-24" } },
        caret: {
          "0%, 45%": { opacity: "1" },
          "50%, 95%": { opacity: "0.15" },
        },
        "reveal-up": {
          from: { opacity: "0", transform: "translateY(10px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        /* A light bar crossing a plate, like a scanner pass over a document. */
        sweep: {
          "0%": { transform: "translateX(-130%) skewX(-12deg)", opacity: "0" },
          "12%": { opacity: "1" },
          "88%": { opacity: "1" },
          "100%": { transform: "translateX(230%) skewX(-12deg)", opacity: "0" },
        },
        /* The half-flip of a split-flap leaf, used on the sign-in title. */
        flap: {
          "0%": { transform: "rotateX(0deg)" },
          "100%": { transform: "rotateX(-90deg)" },
        },
        /* Projector gate flicker: brightness, never position. */
        gate: {
          "0%, 100%": { opacity: "1" },
          "42%": { opacity: "0.86" },
          "46%": { opacity: "1" },
          "71%": { opacity: "0.92" },
        },
      },
      animation: {
        shimmer: "shimmer 1.6s linear infinite",
        "pulse-ring": "pulse-ring 2.4s var(--ease-out) infinite",
        "flow-dash": "flow-dash 1.2s linear infinite",
        caret: "caret 1.1s steps(1) infinite",
        "reveal-up": "reveal-up 440ms var(--ease-out) both",
        sweep: "sweep 2.8s var(--ease-in-out) infinite",
        gate: "gate 6s steps(1) infinite",
      },
    },
  },
  plugins: [animate],
};

export default config;
