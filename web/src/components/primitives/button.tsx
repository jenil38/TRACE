"use client";

import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  [
    "inline-flex items-center justify-center gap-1.5 whitespace-nowrap",
    "rounded-sm font-medium",
    "transition-[background-color,border-color,color,box-shadow,transform]",
    "duration-fast ease-out select-none",
    "active:scale-[0.985]",
    "disabled:pointer-events-none disabled:opacity-45",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0",
  ].join(" "),
  {
    variants: {
      variant: {
        primary:
          "bg-accent text-accent-contrast hover:bg-accent-hover shadow-e1 [&_svg]:opacity-90",
        secondary:
          "border border-line bg-surface-3 text-ink hover:border-line-strong hover:bg-surface-4",
        ghost:
          "text-ink-secondary hover:bg-surface-3 hover:text-ink",
        outline:
          "border border-line bg-transparent text-ink-secondary hover:border-line-strong hover:bg-surface-2 hover:text-ink",
        danger:
          "bg-status-critical text-white hover:brightness-110 shadow-e1",
        link: "text-accent underline-offset-4 hover:underline px-0",
      },
      size: {
        xs: "h-7 px-2 text-xs [&_svg]:size-3.5",
        sm: "h-8 px-2.5 text-xs [&_svg]:size-4",
        md: "h-9 px-3.5 text-base [&_svg]:size-4",
        lg: "h-11 px-5 text-md [&_svg]:size-[18px]",
        icon: "h-8 w-8 [&_svg]:size-4",
        "icon-sm": "h-7 w-7 [&_svg]:size-3.5",
      },
    },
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
