import React from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

interface ProgressDialogProps {
  open: boolean;
  title: string;
  /** What is being worked on, such as an instance name. */
  description?: string;
  children: React.ReactNode;
}

/** A running operation in its own dialog, on top of the one that started it. It closes only when the work ends. */
export const ProgressDialog: React.FC<ProgressDialogProps> = ({ open, title, description, children }) => (
  <Dialog open={open} onOpenChange={() => {}} preventBackdropClose>
    <DialogContent className="max-w-md border-white/10 bg-slate-950/95 text-slate-100 backdrop-blur-xl">
      <DialogHeader>
        <DialogTitle className="text-base font-bold text-white">{title}</DialogTitle>
        {description && <DialogDescription className="truncate">{description}</DialogDescription>}
      </DialogHeader>
      {children}
    </DialogContent>
  </Dialog>
);
