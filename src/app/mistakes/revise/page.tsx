import type { Metadata } from "next";
import { Suspense } from "react";
import { BoardPageSkeleton } from "@/components/ui/Skeleton";
import { ReviseView } from "./ReviseView";

export const metadata: Metadata = {
  title: "Revise a mistake",
  description: "Find the better move in a position you saved from your own game, then check what you recorded.",
  alternates: { canonical: "/mistakes/revise" },
  robots: { index: false, follow: true },
};

export default function RevisePage() {
  return (
    <Suspense fallback={<BoardPageSkeleton label="Loading the position…" className="mx-auto max-w-6xl px-4 py-4" />}>
      <ReviseView />
    </Suspense>
  );
}
