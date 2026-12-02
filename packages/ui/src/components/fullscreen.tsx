import { Dialog as DialogPrimitive } from "radix-ui";
import type * as React from "react";

// A modal that fills the screen, unlike DialogContent's centred card or
// bottom sheet: the image viewer's shell. Radix still gives it the focus
// trap, Esc, aria-modal and scroll lock, and stacks it above other dialogs.

export const Fullscreen = (props: React.ComponentProps<typeof DialogPrimitive.Root>) => (
  <DialogPrimitive.Root data-slot="fullscreen" {...props} />
);

export const FullscreenContent = (props: React.ComponentProps<typeof DialogPrimitive.Content>) => (
  <DialogPrimitive.Portal>
    <DialogPrimitive.Content data-slot="fullscreen-content" {...props} />
  </DialogPrimitive.Portal>
);

export const FullscreenTitle = (props: React.ComponentProps<typeof DialogPrimitive.Title>) => (
  <DialogPrimitive.Title {...props} />
);

export const FullscreenClose = (props: React.ComponentProps<typeof DialogPrimitive.Close>) => (
  <DialogPrimitive.Close {...props} />
);
