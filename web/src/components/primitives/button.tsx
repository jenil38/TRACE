"use client";

import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/**
 * Buttons.
 *
 * Two registers, matching the type system. The decisive actions - `primary` and
 * `danger` - speak in the machine's voice: mono, uppercase, widely tracked,
 * like a key on an instrument. Everything else stays in the interface sans,
 * because a screen where twelve controls all shout in letterspaced caps has no
 * hierarchy left to spend.
 *
 * No radius, no lift on hover, no scale on press. A control is a milled key:
 * what changes under the pointer is its edge and its fill, not its altitude.
 */
const buttonVariants = cva(
  [
    "inline-flex items-center justify-center gap-2 whitespace-nowrap",
    "font-medium",
    "transition-[background-color,border-color,color,box-shadow]",
    "duration-fast ease-out select-none",
    "disabled:pointer-events-none disabled:opacity-40",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0",
  ].join(" "),
  {
    variants: {
      variant: {
        primary:
          "bg-accent text-accent-contrast hover:bg-accent-hover font-mono uppercase tracking-[0.18em] [&_svg]:opacity-80",
        secondary:
          "border border-line bg-surface-3 text-ink hover:border-accent/45 hover:bg-surface-4",
        ghost: "text-ink-secondary hover:bg-surface-3 hover:text-ink",
        outline:
          "border border-line bg-transparent text-ink-secondary hover:border-accent/45 hover:bg-surface-2 hover:text-ink",
        danger:
          "bg-status-critical text-white hover:brightness-110 font-mono uppercase tracking-[0.18em]",
        link: "text-accent underline-offset-4 hover:underline px-0",
      },
      size: {
        xs: "h-7 px-2 text-xs [&_svg]:size-3.5",
        sm: "h-8 px-3 text-xs [&_svg]:size-4",
        md: "h-9 px-4 text-base [&_svg]:size-4",
        lg: "h-11 px-6 text-md [&_svg]:size-[18px]",
        icon: "h-8 w-8 [&_svg]:size-4",
        "icon-sm": "h-7 w-7 [&_svg]:size-3.5",
      },
    },
    // Letterspaced caps need a smaller optical size than the same label set in
    // the sans, or a primary button reads two steps louder than its neighbours.
    compoundVariants: [
      { variant: ["primary", "danger"], size: "lg", class: "text-[12px]" },
      { variant: ["primary", "danger"], size: "md", class: "text-[11px]" },
      { variant: ["primary", "danger"], size: "sm", class: "text-[10px]" },
      { variant: ["primary", "danger"], size: "xs", class: "text-[9px] tracking-[0.14em]" },
    ],
    defaultVariants: { variant: "secondary", size: "md" },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        ref={ref}
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      />
    );
  },
);
Button.displayName = "Button";

export { buttonVariants };
