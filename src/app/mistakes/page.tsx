import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/ui/Skeleton";
import { MistakeLibrary } from "./MistakeLibrary";

export const metadata: Metadata = {
  title: "Mistake Library",
  description: "Positions you saved from your own games, to revisit and test whether you remember the better move.",
  alternates: { canonical: "/mistakes" },
  robots: { index: false, follow: true },
};

export default function MistakesPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <Suspense fallback={<ListSkeleton label="Loading your Mistake Library…" rows={4} />}>
        <MistakeLibrary />
      </Suspense>
    </div>
  );
}
