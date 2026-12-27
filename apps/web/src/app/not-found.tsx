import type { Metadata } from "next";
import Link from "next/link";
import { actionClass } from "@/game/ui/components/Kit";
import { Stranded } from "@/game/ui/shell/Stranded";

export const metadata: Metadata = { title: "Lost in the snow" };

export default function NotFound() {
  return (
    <Stranded who="lofi" title="Lost in the snow" line="There’s nothing at this address.">
      <Link href="/" className={actionClass("primary", "md")}>
        Go to the start
      </Link>
    </Stranded>
  );
}
