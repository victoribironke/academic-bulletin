import Image from "next/image";
import { cn } from "@/lib/utils";
import logo from "./babcock-logo.png";

/** The Babcock University logo (supplied by DAP, December 1, 2026), at a given height. */
/** `decorative` empties the alt text where a heading beside it already says what the page is. */
export function BabcockLogo({
  height = 40,
  className,
  priority = false,
  decorative = false,
}: {
  height?: number;
  className?: string;
  priority?: boolean;
  decorative?: boolean;
}) {
  const width = Math.round((height * logo.width) / logo.height);
  return (
    <Image
      src={logo}
      alt={decorative ? "" : "Babcock University"}
      width={width}
      height={height}
      priority={priority}
      className={cn("shrink-0 object-contain", className)}
    />
  );
}
