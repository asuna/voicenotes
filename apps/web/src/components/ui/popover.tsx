'use client';

import { forwardRef, type ComponentPropsWithoutRef, type ElementRef } from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { cn } from '@/lib/cn';

/**
 * shadcn/ui Popover on Radix, mapped onto this app's design tokens.
 * https://ui.shadcn.com/docs/components/popover
 *
 * Quick capture also renders inside a native <dialog>, where everything outside
 * the dialog is inert — so a body-level portal would be unclickable. Portal into
 * the open dialog when there is one.
 */
function portalContainer(): HTMLElement | undefined {
  if (typeof document === 'undefined') return undefined;
  return document.querySelector<HTMLElement>('dialog[open]') ?? undefined;
}
export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export const PopoverAnchor = PopoverPrimitive.Anchor;
export const PopoverClose = PopoverPrimitive.Close;

export const PopoverContent = forwardRef<
  ElementRef<typeof PopoverPrimitive.Content>,
  ComponentPropsWithoutRef<typeof PopoverPrimitive.Content> & { width?: number }
>(({ className, align = 'start', sideOffset = 8, width, ...props }, ref) => (
  <PopoverPrimitive.Portal container={portalContainer()}>
    <PopoverPrimitive.Content
      ref={ref}
      align={align}
      sideOffset={sideOffset}
      style={width ? { width } : undefined}
      className={cn(
        'ds-popover z-[70] rounded-[var(--radius)] border border-border bg-surface p-4 text-fg shadow-lg outline-none',
        className,
      )}
      {...props}
    />
  </PopoverPrimitive.Portal>
));
PopoverContent.displayName = 'PopoverContent';
